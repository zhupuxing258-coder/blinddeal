//! Only public room metadata, receipts and benchmark results cross the return boundary.
//! Private inputs and KV entries deliberately have no Debug implementation.

use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateRoom {
    pub room_id: String,
    pub title: String,
    pub template: String,
    pub currency: String,
    pub unit: String,
    /// Optional pre-bound invitee. Otherwise the first other sealer claims party B.
    pub party_b_did: Option<String>,
    /// Absolute cluster time in seconds.
    pub expires_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoomRequest {
    pub room_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SealMandate {
    pub room_id: String,
    pub mandate: SealedMandate,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RoomStatus {
    Open,
    Ready,
    Matched,
    NoDeal,
    Expired,
}

#[derive(Serialize, Deserialize)]
pub struct Room {
    pub room_id: String,
    pub title: String,
    pub template: String,
    pub currency: String,
    pub unit: String,
    pub party_a_did_hash: String,
    pub party_b_did_hash: Option<String>,
    pub party_a_sealed: bool,
    pub party_b_sealed: bool,
    pub status: RoomStatus,
    pub round_count: u8,
    pub created_at: u64,
    pub expires_at: Option<u64>,
}

#[derive(Serialize)]
pub struct RoomView {
    pub room: Room,
    pub receipt: Option<NegotiationReceipt>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Buyer,
    Seller,
}

/// Private, keyed by room and compact DID in sealed_bids.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SealedMandate {
    pub role: Role,
    pub reserve_value: f64,
    pub target_value: f64,
    pub flexibility_weight: f64,
    pub equity_or_bonus_min: Option<f64>,
    pub timeline_days: Option<u32>,
    #[serde(default)]
    pub must_haves: Vec<String>,
    #[serde(default)]
    pub hard_nos: Vec<String>,
    pub proof_hash: Option<String>,
    pub secret_terms: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct Execution {
    pub cluster_timestamp: u64,
    pub seq_no: u64,
    pub contract_id: u32,
    pub executor_did_hash: String,
    pub is_delegated: bool,
}

#[derive(Serialize, Deserialize)]
pub struct NegotiationReceipt {
    pub room_id: String,
    pub party_a_did_hash: String,
    pub party_b_did_hash: String,
    pub round_transcript: Vec<Round>,
    pub claims_digest_sha256: String,
    #[serde(flatten)]
    pub execution: Execution,
    #[serde(flatten)]
    pub outcome: Outcome,
}

/// Disjoint shapes keep price and fairness out of every NO_DEAL response.
#[derive(Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Outcome {
    Matched {
        agreed_value: f64,
        agreed_terms: AgreedTerms,
        fairness_index: u8,
    },
    NoDeal {
        #[serde(flatten)]
        reason: NoDealReason,
        coaching_hint: String,
    },
}

#[derive(Serialize, Deserialize)]
pub struct AgreedTerms {
    pub currency: String,
    pub unit: String,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "reason_code", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum NoDealReason {
    TermsConflict { conflict_count: usize },
    NoOverlap { gap_band: GapBand },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GapBand {
    Close,
    Moderate,
    Wide,
}

/// Relative to the public lock, without numeric offers or concession distances.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Signal {
    Above,
    Near,
    Below,
    Locked,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Opening,
    Concession,
    Locked,
}

#[derive(Serialize, Deserialize)]
pub struct Round {
    pub round: u8,
    pub phase: Phase,
    pub seller_signal: Signal,
    pub buyer_signal: Signal,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SubmitBenchmark {
    pub category: String,
    pub role: String,
    pub region: String,
    pub annual_usd: f64,
}

#[derive(Serialize, Deserialize)]
pub struct BenchmarkEntry {
    pub did_hash: String,
    pub annual_usd: f64,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum BenchmarkResult {
    Collecting,
    Ready { percentile: u8, band: String },
}
