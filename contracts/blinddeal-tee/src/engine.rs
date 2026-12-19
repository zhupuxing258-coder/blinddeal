//! Deterministic negotiation and benchmark calculations. No host calls or wall clock.

use crate::models::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

pub fn validate_room_id(id: &str) -> Result<(), &'static str> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("invalid room id");
    }
    Ok(())
}

pub fn validate_mandate(m: &SealedMandate) -> Result<(), &'static str> {
    if [m.reserve_value, m.target_value, m.flexibility_weight]
        .iter()
        .any(|v| !v.is_finite() || *v <= 0.0)
        || m.equity_or_bonus_min
            .is_some_and(|v| !v.is_finite() || v < 0.0)
        || m.timeline_days == Some(0)
    {
        return Err("invalid mandate number");
    }
    if (m.role == Role::Seller && m.target_value < m.reserve_value)
        || (m.role == Role::Buyer && m.target_value > m.reserve_value)
    {
        return Err("target incompatible with role");
    }
    if m.must_haves.len() > 64
        || m.hard_nos.len() > 64
        || m.must_haves
            .iter()
            .chain(&m.hard_nos)
            .any(|s| s.trim().is_empty() || s.len() > 256)
        || m.proof_hash.as_ref().is_some_and(|v| v.len() > 256)
        || m.secret_terms.as_ref().is_some_and(|v| v.len() > 4096)
    {
        return Err("invalid private terms");
    }
    Ok(())
}

fn conflict_count(seller: &SealedMandate, buyer: &SealedMandate) -> usize {
    let normalized = |terms: &[String]| -> BTreeSet<String> {
        terms.iter().map(|s| s.trim().to_lowercase()).collect()
    };
    let mut conflicts = BTreeSet::new();
    for (a, b) in [(seller, buyer), (buyer, seller)] {
        let blocked = normalized(&a.hard_nos);
        conflicts.extend(
            normalized(&b.must_haves)
                .into_iter()
                .filter(|s| blocked.contains(s)),
        );
    }
    conflicts.len()
}

fn gap_reason(floor: f64, ceiling: f64) -> (NoDealReason, &'static str) {
    let ratio = (floor - ceiling) / floor.max(1.0);
    let (gap_band, hint) = if ratio <= 0.08 {
        (
            GapBand::Close,
            "Consider a small scope or timeline adjustment before re-sealing.",
        )
    } else if ratio <= 0.20 {
        (
            GapBand::Moderate,
            "Consider a phased agreement or a different mix of benefits.",
        )
    } else {
        (
            GapBand::Wide,
            "Revisit the scope and expectations before opening another negotiation.",
        )
    };
    (NoDealReason::NoOverlap { gap_band }, hint)
}

fn transcript(seller_target: f64, buyer_target: f64, agreed: f64) -> Vec<Round> {
    // Keep padded opening anchors and halfway concessions inside the enclave.
    // Publish only their direction within a coarse corridor around the lock.
    fn signal(ratio: f64, tolerance: f64) -> Signal {
        if ratio > 1.0 + tolerance {
            Signal::Above
        } else if ratio < 1.0 - tolerance {
            Signal::Below
        } else {
            Signal::Near
        }
    }
    let seller = seller_target / agreed * 1.05;
    let buyer = buyer_target / agreed * 0.95;
    vec![
        Round {
            round: 1,
            phase: Phase::Opening,
            seller_signal: signal(seller, 0.1),
            buyer_signal: signal(buyer, 0.1),
        },
        Round {
            round: 2,
            phase: Phase::Concession,
            seller_signal: signal((seller + 1.0) * 0.5, 0.1),
            buyer_signal: signal((buyer + 1.0) * 0.5, 0.1),
        },
        Round {
            round: 3,
            phase: Phase::Locked,
            seller_signal: Signal::Locked,
            buyer_signal: Signal::Locked,
        },
    ]
}

impl Outcome {
    pub fn label(&self) -> &'static str {
        match self {
            Self::Matched { .. } => "MATCHED",
            Self::NoDeal { .. } => "NO_DEAL",
        }
    }
}

/// Fixed-order, compact UTF-8 JSON. Use serde_json's f64 spelling (e.g. 11000.0)
/// and explicit null for NO_DEAL. Only these seven fields are attested.
pub fn claims_digest(receipt: &NegotiationReceipt) -> Result<[u8; 32], &'static str> {
    #[derive(Serialize)]
    struct Claims<'a> {
        room_id: &'a str,
        outcome: &'static str,
        agreed_value: Option<f64>,
        party_a_hash: &'a str,
        party_b_hash: &'a str,
        timestamp: u64,
        seq_no: u64,
    }
    let claims = Claims {
        room_id: &receipt.room_id,
        outcome: receipt.outcome.label(),
        agreed_value: match &receipt.outcome {
            Outcome::Matched { agreed_value, .. } => Some(*agreed_value),
            Outcome::NoDeal { .. } => None,
        },
        party_a_hash: &receipt.party_a_did_hash,
        party_b_hash: &receipt.party_b_did_hash,
        timestamp: receipt.execution.cluster_timestamp,
        seq_no: receipt.execution.seq_no,
    };
    let payload = serde_json::to_vec(&claims).map_err(|_| "claims encoding failed")?;
    Ok(Sha256::digest(payload).into())
}

pub fn negotiate(
    room: &Room,
    a: &SealedMandate,
    b: &SealedMandate,
    execution: Execution,
) -> Result<(NegotiationReceipt, [u8; 32]), &'static str> {
    validate_room_id(&room.room_id)?;
    validate_mandate(a)?;
    validate_mandate(b)?;
    let party_b = room
        .party_b_did_hash
        .as_ref()
        .ok_or("missing participant")?;
    if &room.party_a_did_hash == party_b {
        return Err("participants must differ");
    }
    let (seller, buyer) = match (a.role, b.role) {
        (Role::Seller, Role::Buyer) => (a, b),
        (Role::Buyer, Role::Seller) => (b, a),
        _ => return Err("opposite roles required"),
    };
    let floor = seller.reserve_value;
    let ceiling = buyer.reserve_value;
    let conflicts = conflict_count(seller, buyer);
    let mut round_transcript = Vec::new();
    let outcome = if conflicts > 0 {
        Outcome::NoDeal {
            reason: NoDealReason::TermsConflict {
                conflict_count: conflicts,
            },
            coaching_hint: "Review non-negotiable terms and consider alternative arrangements."
                .into(),
        }
    } else if floor > ceiling {
        let (reason, hint) = gap_reason(floor, ceiling);
        Outcome::NoDeal {
            reason,
            coaching_hint: hint.into(),
        }
    } else {
        let agreed_value = arithmetic::settlement(
            floor,
            ceiling,
            seller.flexibility_weight,
            buyer.flexibility_weight,
        )
        .ok_or("insufficient settlement precision")?;
        round_transcript = transcript(seller.target_value, buyer.target_value, agreed_value);
        Outcome::Matched {
            agreed_value,
            agreed_terms: AgreedTerms {
                currency: room.currency.clone(),
                unit: room.unit.clone(),
            },
            fairness_index: arithmetic::fairness(
                agreed_value,
                seller.target_value,
                buyer.target_value,
            ),
        }
    };
    let mut receipt = NegotiationReceipt {
        room_id: room.room_id.clone(),
        party_a_did_hash: room.party_a_did_hash.clone(),
        party_b_did_hash: party_b.clone(),
        round_transcript,
        claims_digest_sha256: String::new(),
        execution,
        outcome,
    };
    let digest = claims_digest(&receipt)?;
    receipt.claims_digest_sha256 = hex::encode(digest);
    Ok((receipt, digest))
}

/// Fixed public intervals for both rates and annual compensation. No sample
/// amount, exact median, participant list or pool size is sent to a caller.
fn median_band(median: f64) -> String {
    const CUTS: &[u32] = &[
        25, 50, 75, 100, 150, 200, 300, 500, 1000, 5000, 10000, 25000, 50000, 75000, 100000,
        125000, 150000, 200000, 250000, 350000, 500000, 1000000,
    ];
    let mut lower = 0;
    for &upper in CUTS {
        if median < f64::from(upper) {
            return format!("{lower}-{upper}");
        }
        lower = upper;
    }
    format!("{lower}+")
}

/// One immutable observation per compact DID per cohort. Idempotent resubmission
/// lets an early participant obtain a later result without probing arbitrary ranks.
pub fn record_benchmark(
    entries: &mut Vec<BenchmarkEntry>,
    did_hash: &str,
    annual_usd: f64,
) -> Result<BenchmarkResult, &'static str> {
    if did_hash.is_empty() || !annual_usd.is_finite() || annual_usd <= 0.0 {
        return Err("invalid benchmark entry");
    }
    let mut seen = BTreeSet::new();
    for entry in entries.iter() {
        if entry.did_hash.is_empty()
            || !entry.annual_usd.is_finite()
            || entry.annual_usd <= 0.0
            || !seen.insert(entry.did_hash.as_str())
        {
            return Err("invalid benchmark pool");
        }
        if entry.did_hash == did_hash && entry.annual_usd != annual_usd {
            return Err("benchmark already recorded");
        }
    }
    if !seen.contains(did_hash) {
        entries.push(BenchmarkEntry {
            did_hash: did_hash.into(),
            annual_usd,
        });
    }
    if entries.len() < 5 {
        return Ok(BenchmarkResult::Collecting);
    }

    let mut values: Vec<_> = entries.iter().map(|e| e.annual_usd).collect();
    values.sort_unstable_by(f64::total_cmp);
    let below = values.partition_point(|&v| v < annual_usd);
    let through = values.partition_point(|&v| v <= annual_usd);
    let n = values.len();
    let percentile = (50.0 * (below + through) as f64 / n as f64).round() as u8;
    let low = values[(n - 1) / 2];
    let high = values[n / 2];
    let band = median_band(low + (high - low) / 2.0);
    Ok(BenchmarkResult::Ready { percentile, band })
}

mod arithmetic {
    /// Round to the nearest admissible grid point. When the default grid
    /// misses the open interval, try progressively finer decimal grids.
    pub(super) fn settlement(lo: f64, hi: f64, alpha: f64, beta: f64) -> Option<f64> {
        if lo == hi {
            return Some(lo);
        }
        // Adjacent floats have no representable private settlement.
        let first = lo.next_up();
        let last = hi.next_down();
        if first > last {
            return None;
        }
        let alpha = alpha.clamp(0.1, 0.9);
        let beta = beta.clamp(0.1, 0.9);
        let raw = lo + beta / (alpha + beta) * (hi - lo);
        let step = if raw >= 10_000.0 {
            100.0
        } else if raw >= 500.0 {
            10.0
        } else {
            1.0
        };
        for (grid, scale) in [
            (100.0, 1.0),
            (10.0, 1.0),
            (1.0, 1.0),
            (1.0, 10.0),
            (1.0, 100.0),
        ] {
            if grid > step {
                continue;
            }
            let min = (first * scale / grid).ceil();
            let max = (last * scale / grid).floor();
            if min <= max {
                let value = (raw * scale / grid).round().clamp(min, max) * grid / scale;
                if lo < value && value < hi {
                    return Some(value);
                }
            }
        }
        Some(raw.clamp(first, last))
    }

    /// Target-centered score, quantized to five points. Targets may cross.
    pub(super) fn fairness(value: f64, a: f64, b: f64) -> u8 {
        let low = a.min(b);
        let high = a.max(b);
        if low == high {
            return if value == low { 100 } else { 0 };
        }
        let fraction = ((value - low) / (high - low)).clamp(0.0, 1.0);
        (40.0 * fraction.min(1.0 - fraction)).round() as u8 * 5
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn nash_weights_and_increment_transitions() {
            for (floor, ceiling, alpha, beta, expected) in [
                (10000.0, 12000.0, 0.5, 0.5, 11000.0),
                (10000.0, 12000.0, 0.25, 0.75, 11500.0),
                (10000.0, 12000.0, 1.0, 0.01, 10200.0),
                (499.0, 550.0, 0.5, 0.5, 520.0),
                (110.0, 121.0, 0.5, 0.5, 116.0),
                (10000.0, 10100.0, 0.5, 0.5, 10050.0),
                (777.25, 777.25, 0.5, 0.5, 777.25),
            ] {
                assert_eq!(settlement(floor, ceiling, alpha, beta), Some(expected));
            }
        }

        #[test]
        fn no_endpoint_even_at_machine_precision() {
            let lo = 1.0_f64;
            assert_eq!(settlement(lo, lo.next_up(), 0.1, 0.9), None);
            let hi = lo.next_up().next_up();
            assert_eq!(settlement(lo, hi, 0.9, 0.1), Some(lo.next_up()));
            for floor in [1e-300_f64, 0.01, 1.0, 499.0, 500.0, 9999.0, 10000.0, 1e307] {
                for delta in [0.000001, 0.01, 0.5, 1.0, 10.0, 100.0, 50000.0, 1e307] {
                    let ceiling = floor + delta;
                    if ceiling <= floor.next_up() {
                        continue;
                    }
                    for alpha in [0.001, 0.1, 0.45, 0.9, 1.0] {
                        let amount = settlement(floor, ceiling, alpha, 0.7).unwrap();
                        assert!(floor < amount && amount < ceiling);
                    }
                }
            }
        }

        #[test]
        fn centering_is_symmetric_bounded_and_defined_for_equal_targets() {
            assert_eq!(fairness(110.0, 120.0, 100.0), 100);
            assert_eq!(fairness(110.0, 110.0, 110.0), 100);
            assert_eq!(fairness(115.0, 120.0, 100.0), 50);
            assert_eq!(fairness(115.0, 100.0, 120.0), 50);
            assert_eq!(fairness(180.0, 120.0, 100.0), 0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn room() -> Room {
        Room {
            room_id: "case-1".into(),
            title: "Offer".into(),
            template: "salary".into(),
            currency: "USD".into(),
            unit: "year".into(),
            party_a_did_hash: "a".into(),
            party_b_did_hash: Some("b".into()),
            party_a_sealed: true,
            party_b_sealed: true,
            status: RoomStatus::Ready,
            round_count: 0,
            created_at: 100,
            expires_at: None,
        }
    }

    fn execution() -> Execution {
        Execution {
            cluster_timestamp: 123,
            seq_no: 9,
            contract_id: 7,
            executor_did_hash: "agent".into(),
            is_delegated: true,
        }
    }

    fn bid(role: Role, value: f64) -> SealedMandate {
        SealedMandate {
            role,
            reserve_value: value,
            target_value: value,
            flexibility_weight: 0.5,
            equity_or_bonus_min: Some(3417.25),
            timeline_days: Some(312),
            must_haves: vec!["PRIVATE REQUIREMENT".into()],
            hard_nos: vec!["PRIVATE EXCLUSION".into()],
            proof_hash: Some("private-proof".into()),
            secret_terms: Some("sealed notes".into()),
        }
    }

    fn result(seller: &SealedMandate, buyer: &SealedMandate) -> serde_json::Value {
        let (receipt, digest) = negotiate(&room(), seller, buyer, execution()).unwrap();
        assert_eq!(receipt.claims_digest_sha256, hex::encode(digest));
        assert_eq!(claims_digest(&receipt).unwrap(), digest);
        let json = serde_json::to_string(&receipt).unwrap();
        for private in [
            "reserve",
            "target_value",
            "slack",
            "hard_nos",
            "must_haves",
            "secret_terms",
            "PRIVATE",
            "sealed notes",
            "private-proof",
            "3417.25",
            "timeline_days",
            "flexibility_weight",
            "equity_or_bonus_min",
            "proof_hash",
        ] {
            assert!(!json.contains(private), "leaked field or value: {private}");
        }
        let parsed: NegotiationReceipt = serde_json::from_str(&json).unwrap();
        assert_eq!(claims_digest(&parsed).unwrap(), digest);
        serde_json::from_str(&json).unwrap()
    }

    #[test]
    fn rejects_invalid_mandates_and_identifiers() {
        for id in ["", "   ", "a:b", "room|x", "x\n"] {
            assert!(validate_room_id(id).is_err());
        }
        for value in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut seller = bid(Role::Seller, 15.0);
            seller.reserve_value = value;
            assert!(validate_mandate(&seller).is_err());
            seller = bid(Role::Seller, 15.0);
            seller.target_value = value;
            assert!(validate_mandate(&seller).is_err());
            seller = bid(Role::Seller, 15.0);
            seller.flexibility_weight = value;
            assert!(validate_mandate(&seller).is_err());
        }
        let mut seller = bid(Role::Seller, 15.0);
        let mut buyer = bid(Role::Buyer, 18.0);
        assert!(negotiate(&room(), &buyer, &buyer, execution()).is_err());
        seller.target_value = 14.0;
        buyer.target_value = 20.0;
        assert!(validate_mandate(&seller).is_err());
        assert!(validate_mandate(&buyer).is_err());
        seller.target_value = 17.0;
        seller.equity_or_bonus_min = Some(f64::NAN);
        assert!(validate_mandate(&seller).is_err());
        seller.equity_or_bonus_min = None;
        seller.timeline_days = Some(0);
        assert!(validate_mandate(&seller).is_err());
        seller.timeline_days = None;
        seller.hard_nos.push("  ".into());
        assert!(validate_mandate(&seller).is_err());
    }

    #[test]
    fn redacted_match_is_independent_of_party_order() {
        let mut seller = bid(Role::Seller, 103_719.25);
        let mut buyer = bid(Role::Buyer, 138_631.75);
        seller.target_value = 155_811.5;
        buyer.target_value = 93_421.25;
        let receipt = result(&seller, &buyer);
        assert_eq!(receipt, result(&buyer, &seller));
        assert_eq!(receipt["outcome"], "MATCHED");
        assert_eq!(receipt["agreed_value"], 121_200.0);
        assert_eq!(receipt["agreed_terms"]["currency"], "USD");
        let rounds = receipt["round_transcript"].as_array().unwrap();
        assert_eq!(rounds.len(), 3);
        assert_eq!(rounds[0]["phase"], "opening");
        assert_eq!(rounds[1]["phase"], "concession");
        assert_eq!(rounds[2]["phase"], "locked");
        assert!(receipt["fairness_index"].as_u64().unwrap() <= 100);
        for secret in [
            "103719.25",
            "138631.75",
            "155811.5",
            "93421.25",
            "17480.75",
            "17431.75",
        ] {
            assert!(!receipt.to_string().contains(secret));
        }
    }

    #[test]
    fn strict_interior_even_when_rounding_would_disclose_an_endpoint() {
        for (low, high) in [
            (10123.25, 10123.75),
            (10100.0, 10101.0),
            (10099.0, 10100.0),
            (700.05, 700.06),
            (0.001, 0.002),
        ] {
            let r = result(&bid(Role::Seller, low), &bid(Role::Buyer, high));
            let amount = r["agreed_value"].as_f64().unwrap();
            assert!(low < amount && amount < high);
            let json = r.to_string();
            for value in [low, high] {
                let token = serde_json::to_string(&value).unwrap();
                assert!(!json.contains(&format!(":{token},")));
                assert!(!json.contains(&format!(":{token}}}")));
            }
        }
        let r = result(&bid(Role::Seller, 10123.25), &bid(Role::Buyer, 10123.25));
        assert_eq!(r["agreed_value"], 10123.25);
        assert_eq!(r.to_string().matches("10123.25").count(), 1);
    }

    #[test]
    fn conflicts_take_precedence_and_never_identify_a_rule_or_gap() {
        let mut seller = bid(Role::Seller, 17083.25);
        let mut buyer = bid(Role::Buyer, 13047.75);
        seller.hard_nos = vec!["  ON-Site ".into(), "on-site".into()];
        buyer.must_haves = vec!["On-site".into()];
        buyer.hard_nos = vec![" ÉQUITY".into()];
        seller.must_haves = vec!["équity ".into()];
        let r = result(&seller, &buyer);
        assert_eq!(r["outcome"], "NO_DEAL");
        assert_eq!(r["reason_code"], "TERMS_CONFLICT");
        assert_eq!(r["conflict_count"], 2);
        assert!(r.get("gap_band").is_none());
        for secret in ["on-site", "équity", "17083.25", "13047.75", "4035.5"] {
            assert!(!r.to_string().to_lowercase().contains(secret));
        }
        buyer.must_haves.clear();
        assert_eq!(result(&seller, &buyer)["conflict_count"], 1);
    }

    #[test]
    fn gap_disclosure_stops_at_inclusive_band_boundaries() {
        for (high, band) in [
            (92000.0, "close"),
            (91999.0, "moderate"),
            (80000.0, "moderate"),
            (79999.0, "wide"),
        ] {
            let r = result(&bid(Role::Seller, 100000.0), &bid(Role::Buyer, high));
            assert_eq!(r["outcome"], "NO_DEAL");
            assert_eq!(r["gap_band"], band);
            assert!(r["coaching_hint"].as_str().is_some_and(|s| !s.is_empty()));
            assert!(r.get("agreed_value").is_none());
            assert!(r["round_transcript"].as_array().unwrap().is_empty());
            let json = r.to_string();
            for secret in [100000.0, high, 100000.0 - high] {
                assert!(!json.contains(&serde_json::to_string(&secret).unwrap()));
            }
        }
    }

    #[test]
    fn claims_have_stable_independently_computed_vectors_for_both_outcomes() {
        let seller = bid(Role::Seller, 10000.0);
        for (ceiling, expected) in [
            (
                12000.0,
                "a807f88121c90860e4d82411b998e96bcb84f826d3a8a690149c3d7ba036c048",
            ),
            (
                9700.0,
                "720776671859bddd38c5f16cb77761fb8bdef21adaecb6bcbd517d507cfd5353",
            ),
        ] {
            let (mut receipt, bytes) =
                negotiate(&room(), &seller, &bid(Role::Buyer, ceiling), execution()).unwrap();
            assert_eq!(hex::encode(bytes), expected);
            assert_eq!(receipt.claims_digest_sha256, expected);
            receipt.execution.seq_no += 1;
            assert_ne!(claims_digest(&receipt).unwrap(), bytes);
        }
    }

    #[test]
    fn benchmark_counts_distinct_callers_and_reveals_only_aggregate_fields() {
        let mut pool = Vec::new();
        assert!(record_benchmark(&mut pool, "a", f64::INFINITY).is_err());
        assert!(record_benchmark(&mut pool, "a", -1.0).is_err());
        assert!(pool.is_empty());
        for i in 1..=4 {
            let hash = format!("did-{i}");
            for _ in 0..2 {
                let r = record_benchmark(&mut pool, &hash, 30123.0 * i as f64).unwrap();
                assert_eq!(
                    serde_json::to_string(&r).unwrap(),
                    r#"{"status":"collecting"}"#
                );
            }
        }
        assert_eq!(pool.len(), 4);
        assert!(record_benchmark(&mut pool, "did-1", 999.0).is_err());
        let r = record_benchmark(&mut pool, "did-5", 90369.0).unwrap();
        assert_eq!(pool.len(), 5);
        let json = serde_json::to_value(r).unwrap();
        assert_eq!(json["status"], "ready");
        assert_eq!(json["percentile"], 60);
        assert_eq!(json["band"], "75000-100000");
        assert_eq!(json.as_object().unwrap().len(), 3);
        for secret in ["did-", "30123", "60246", "90369", "120492"] {
            assert!(!json.to_string().contains(secret));
        }
    }
}
