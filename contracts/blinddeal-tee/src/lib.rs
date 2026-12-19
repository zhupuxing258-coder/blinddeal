//! Terminal 3 tenant contract. Deploy rooms, sealed_bids, receipts and benchmarks
//! with reader and writer ACLs restricted to this contract ID. Map creation and
//! ACL provisioning belong to tenant setup, outside the guest WIT surface.
//!
//! Each generic input carries UTF-8 JSON in `input`. See models for the wire
//! types. Only tenant-context supplies identities, grants and execution metadata.

pub mod engine;
pub mod models;

#[cfg(target_arch = "wasm32")]
extern crate alloc;

#[cfg(target_arch = "wasm32")]
wit_bindgen::generate!({
    world: "tenant-blinddeal",
    path: "wit",
    generate_all,
});

#[cfg(any(target_arch = "wasm32", test))]
mod contract {
    use crate::{engine, models::*};
    use serde::{de::DeserializeOwned, Serialize};
    use sha2::{Digest, Sha256};

    pub(super) type Result<T> = std::result::Result<T, &'static str>;
    pub(super) type Did = [u8; 20];

    // Keep the host boundary byte-oriented so host errors and stored JSON
    // never pass through to callers, even on decoding or attestation failure.
    pub(super) trait Host {
        fn get(&self, map: &str, key: &str) -> Result<Option<Vec<u8>>>;
        fn put(&mut self, map: &str, key: &str, value: &[u8]) -> Result<()>;
        fn delete(&mut self, map: &str, key: &str) -> Result<()>;
        fn attest(&mut self, digest: [u8; 32], outcome: &'static str) -> Result<()>;
    }

    #[derive(Clone, Copy)]
    pub(super) enum Action {
        Create,
        Seal,
        Burn,
        Negotiate,
        Status,
        Benchmark,
    }

    pub(super) struct Call {
        pub tenant: Did,
        pub subject: Did,
        pub actor: Did,
        pub delegated: bool,
        pub grants: Vec<String>,
        pub timestamp: u64,
        pub seq_no: u64,
        pub contract_id: u32,
    }

    impl Call {
        fn authorize(&self, action: Action) -> Result<()> {
            if self.delegated != (self.subject != self.actor) {
                return Err("inconsistent session");
            }
            if !self.delegated {
                return Ok(());
            }
            let function = match action {
                Action::Status => "get-room-status",
                Action::Negotiate => "negotiate-room",
                _ => return Err("direct owner call required"),
            };
            if !self.grants.iter().any(|f| f == function || f == "*") {
                return Err("delegation required");
            }
            Ok(())
        }
    }

    pub(super) struct Contract<H> {
        pub host: H,
        pub call: Call,
    }

    fn did_hash(did: &Did) -> String {
        hex::encode(Sha256::digest(did))
    }

    fn invitee_hash(did: &str) -> Result<String> {
        let hex_did = did.strip_prefix("did:t3n:").ok_or("invalid invitee")?;
        let mut raw = [0; 20];
        hex::decode_to_slice(hex_did, &mut raw).map_err(|_| "invalid invitee")?;
        Ok(did_hash(&raw))
    }

    fn parse<T: DeserializeOwned>(input: &[u8]) -> Result<T> {
        serde_json::from_slice(input).map_err(|_| "invalid request")
    }

    fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>> {
        serde_json::to_vec(value).map_err(|_| "encoding failed")
    }

    fn valid_text(s: &str) -> bool {
        !s.trim().is_empty() && s.len() <= 256 && !s.chars().any(char::is_control)
    }

    fn cohort_key(entry: &SubmitBenchmark) -> Result<String> {
        let mut parts = Vec::new();
        for field in [&entry.category, &entry.role, &entry.region] {
            if !valid_text(field) || field.contains(':') {
                return Err("invalid benchmark cohort");
            }
            parts.push(field.trim().to_lowercase());
        }
        Ok(parts.join(":"))
    }

    impl<H: Host> Contract<H> {
        pub fn dispatch(&mut self, action: Action, input: &[u8]) -> Result<Vec<u8>> {
            self.call.authorize(action)?;
            if input.len() > 64 * 1024 {
                return Err("request too large");
            }
            match action {
                Action::Create => self.create(parse(input)?),
                Action::Seal => self.seal(parse(input)?),
                Action::Benchmark => self.benchmark(parse(input)?),
                Action::Burn | Action::Negotiate | Action::Status => {
                    let req: RoomRequest = parse(input)?;
                    let room = self.room(&req.room_id, false)?;
                    match action {
                        Action::Burn => self.burn(room),
                        Action::Negotiate => self.negotiate(room),
                        _ => self.status(room),
                    }
                }
            }
        }

        fn map(&self, tail: &str) -> String {
            format!("z:{}:{tail}", hex::encode(self.call.tenant))
        }

        fn read<T: DeserializeOwned>(&self, map: &str, key: &str) -> Result<Option<T>> {
            self.host
                .get(&self.map(map), key)?
                .map(|bytes| serde_json::from_slice(&bytes).map_err(|_| "invalid stored record"))
                .transpose()
        }

        fn write<T: Serialize>(&mut self, map: &str, key: &str, value: &T) -> Result<()> {
            self.host.put(&self.map(map), key, &encode(value)?)
        }

        fn create(&mut self, req: CreateRoom) -> Result<Vec<u8>> {
            engine::validate_room_id(&req.room_id)?;
            if ![&req.title, &req.template, &req.currency, &req.unit]
                .iter()
                .all(|s| valid_text(s))
                || req.expires_at.is_some_and(|end| end <= self.call.timestamp)
            {
                return Err("invalid room metadata");
            }
            let owner = did_hash(&self.call.subject);
            let invitee = req.party_b_did.as_deref().map(invitee_hash).transpose()?;
            if invitee.as_ref() == Some(&owner) {
                return Err("participants must differ");
            }
            if self.host.get(&self.map("rooms"), &req.room_id)?.is_some() {
                return Err("room unavailable");
            }
            let room = Room {
                room_id: req.room_id,
                title: req.title,
                template: req.template,
                currency: req.currency,
                unit: req.unit,
                party_a_did_hash: owner,
                party_b_did_hash: invitee,
                party_a_sealed: false,
                party_b_sealed: false,
                status: RoomStatus::Open,
                round_count: 0,
                created_at: self.call.timestamp,
                expires_at: req.expires_at,
            };
            self.save_room(&room)
        }

        fn save_room(&mut self, room: &Room) -> Result<Vec<u8>> {
            let bytes = encode(room)?;
            self.host.put(&self.map("rooms"), &room.room_id, &bytes)?;
            Ok(bytes)
        }

        fn room(&self, id: &str, join: bool) -> Result<Room> {
            engine::validate_room_id(id)?;
            let mut room: Room = self.read("rooms", id)?.ok_or("room unavailable")?;
            if room.room_id != id {
                return Err("room unavailable");
            }
            let subject = did_hash(&self.call.subject);
            if subject != room.party_a_did_hash && room.party_b_did_hash.as_ref() != Some(&subject)
            {
                if !join || room.party_b_did_hash.is_some() {
                    return Err("room unavailable");
                }
                room.party_b_did_hash = Some(subject);
            }
            if matches!(room.status, RoomStatus::Open | RoomStatus::Ready) && self.expired(&room) {
                room.status = RoomStatus::Expired;
            }
            Ok(room)
        }

        fn expired(&self, room: &Room) -> bool {
            room.expires_at
                .is_some_and(|end| self.call.timestamp >= end)
        }

        fn seal(&mut self, req: SealMandate) -> Result<Vec<u8>> {
            engine::validate_mandate(&req.mandate)?;
            let mut room = self.room(&req.room_id, true)?;
            if self.expired(&room) || room.status == RoomStatus::Matched {
                return Err("room closed");
            }
            let subject = did_hash(&self.call.subject);
            if room.status == RoomStatus::NoDeal {
                // A failed round consumes both authorizations. Keep the other
                // owner's private record intact, but never reuse it for probing.
                room.party_a_sealed = false;
                room.party_b_sealed = false;
            }
            if subject == room.party_a_did_hash {
                room.party_a_sealed = true;
            } else {
                room.party_b_sealed = true;
            }
            // The public room holds hashes only. A private locator allows either
            // participant's agent to load both DID-keyed bids without scanning.
            let key = format!("{}:{}", room.room_id, hex::encode(self.call.subject));
            let locator = format!("{}:@{subject}", room.room_id);
            self.write("sealed_bids", &key, &req.mandate)?;
            let owner = self.call.subject;
            self.write("sealed_bids", &locator, &owner)?;
            if room.status == RoomStatus::NoDeal {
                self.host.delete(&self.map("receipts"), &room.room_id)?;
            }
            room.status = if room.party_a_sealed && room.party_b_sealed {
                RoomStatus::Ready
            } else {
                RoomStatus::Open
            };
            room.round_count = 0;
            self.save_room(&room)
        }

        fn burn(&mut self, mut room: Room) -> Result<Vec<u8>> {
            // Erasure remains available after expiry and settlement.
            let subject = did_hash(&self.call.subject);
            let key = format!("{}:{}", room.room_id, hex::encode(self.call.subject));
            let locator = format!("{}:@{subject}", room.room_id);
            let map = self.map("sealed_bids");
            self.host.delete(&map, &key)?;
            self.host.delete(&map, &locator)?;
            if subject == room.party_a_did_hash {
                room.party_a_sealed = false;
            } else {
                room.party_b_sealed = false;
            }
            if room.status == RoomStatus::Ready {
                room.status = RoomStatus::Open;
            }
            self.save_room(&room)
        }

        fn bid(&self, room_id: &str, hash: &str) -> Result<SealedMandate> {
            let locator = format!("{room_id}:@{hash}");
            let did: Did = self
                .read("sealed_bids", &locator)?
                .ok_or("missing mandate")?;
            if did_hash(&did) != hash {
                return Err("invalid mandate owner");
            }
            let key = format!("{room_id}:{}", hex::encode(did));
            self.read("sealed_bids", &key)?.ok_or("missing mandate")
        }

        fn negotiate(&mut self, mut room: Room) -> Result<Vec<u8>> {
            if room.status != RoomStatus::Ready || !room.party_a_sealed || !room.party_b_sealed {
                return Err("room not ready");
            }
            let b_hash = room
                .party_b_did_hash
                .as_deref()
                .ok_or("missing participant")?;
            let a = self.bid(&room.room_id, &room.party_a_did_hash)?;
            let b = self.bid(&room.room_id, b_hash)?;
            let execution = Execution {
                cluster_timestamp: self.call.timestamp,
                seq_no: self.call.seq_no,
                contract_id: self.call.contract_id,
                executor_did_hash: did_hash(&self.call.actor),
                is_delegated: self.call.delegated,
            };
            let (receipt, digest) = engine::negotiate(&room, &a, &b, execution)?;
            room.status = match &receipt.outcome {
                Outcome::Matched { .. } => RoomStatus::Matched,
                Outcome::NoDeal { .. } => RoomStatus::NoDeal,
            };
            room.round_count = receipt.round_transcript.len() as u8;
            // All mutations share the host's transaction. Propagate any failure,
            // including digest or audit failure, to abort the entire invocation.
            let bytes = encode(&receipt)?;
            self.host
                .put(&self.map("receipts"), &room.room_id, &bytes)?;
            self.save_room(&room)?;
            self.host.attest(digest, receipt.outcome.label())?;
            Ok(bytes)
        }

        fn status(&self, room: Room) -> Result<Vec<u8>> {
            let receipt = if matches!(room.status, RoomStatus::Matched | RoomStatus::NoDeal) {
                let r: NegotiationReceipt = self
                    .read("receipts", &room.room_id)?
                    .ok_or("missing receipt")?;
                if r.room_id != room.room_id
                    || r.party_a_did_hash != room.party_a_did_hash
                    || Some(&r.party_b_did_hash) != room.party_b_did_hash.as_ref()
                    || hex::encode(engine::claims_digest(&r)?) != r.claims_digest_sha256
                {
                    return Err("invalid receipt");
                }
                Some(r)
            } else {
                None
            };
            encode(&RoomView { room, receipt })
        }

        fn benchmark(&mut self, req: SubmitBenchmark) -> Result<Vec<u8>> {
            let key = cohort_key(&req)?;
            let mut pool: Vec<BenchmarkEntry> = self.read("benchmarks", &key)?.unwrap_or_default();
            let count = pool.len();
            let result =
                engine::record_benchmark(&mut pool, &did_hash(&self.call.subject), req.annual_usd)?;
            if pool.len() != count {
                self.write("benchmarks", &key, &pool)?;
            }
            encode(&result)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::{json, Value};
        use std::collections::BTreeMap;

        #[derive(Default)]
        struct Memory {
            data: BTreeMap<(String, String), Vec<u8>>,
            attestations: Vec<([u8; 32], &'static str)>,
        }

        impl Host for Memory {
            fn get(&self, map: &str, key: &str) -> Result<Option<Vec<u8>>> {
                Ok(self.data.get(&(map.into(), key.into())).cloned())
            }

            fn put(&mut self, map: &str, key: &str, value: &[u8]) -> Result<()> {
                self.data.insert((map.into(), key.into()), value.to_vec());
                Ok(())
            }

            fn delete(&mut self, map: &str, key: &str) -> Result<()> {
                self.data.remove(&(map.into(), key.into()));
                Ok(())
            }

            fn attest(&mut self, digest: [u8; 32], outcome: &'static str) -> Result<()> {
                self.attestations.push((digest, outcome));
                Ok(())
            }
        }

        fn desk() -> Contract<Memory> {
            Contract {
                host: Memory::default(),
                call: Call {
                    tenant: [9; 20],
                    subject: [1; 20],
                    actor: [1; 20],
                    delegated: false,
                    grants: Vec::new(),
                    timestamp: 100,
                    seq_no: 9,
                    contract_id: 12,
                },
            }
        }

        fn invoke(
            c: &mut Contract<Memory>,
            subject: u8,
            actor: u8,
            action: Action,
            data: Value,
        ) -> Result<Value> {
            c.call.subject = [subject; 20];
            c.call.actor = [actor; 20];
            c.call.delegated = subject != actor;
            c.call.grants = vec!["negotiate-room".into(), "get-room-status".into()];
            let bytes = c.dispatch(action, &serde_json::to_vec(&data).unwrap())?;
            Ok(serde_json::from_slice(&bytes).unwrap())
        }

        fn create() -> Value {
            json!({"room_id":"r", "title":"Offer", "template":"salary", "currency":"USD",
                "unit":"year", "expires_at":200})
        }

        fn seal(role: &str, reserve: u32) -> Value {
            json!({"room_id":"r", "mandate":{"role":role, "reserve_value":reserve,
                "target_value":reserve, "flexibility_weight":0.5, "secret_terms":"PRIVATE"}})
        }

        fn id() -> Value {
            json!({"room_id":"r"})
        }

        #[test]
        fn writes_reject_delegation_even_with_wildcard_and_reads_require_the_right_grant() {
            let mut c = desk();
            c.call.delegated = true;
            c.call.actor = [3; 20];
            c.call.grants = vec!["*".into()];
            for action in [
                Action::Create,
                Action::Seal,
                Action::Burn,
                Action::Benchmark,
            ] {
                assert_eq!(
                    c.dispatch(action, b"{}").unwrap_err(),
                    "direct owner call required"
                );
            }
            c.call.grants = vec!["get-room-status".into()];
            assert!(c.call.authorize(Action::Status).is_ok());
            assert!(c.call.authorize(Action::Negotiate).is_err());
            c.call.delegated = false;
            assert!(c.call.authorize(Action::Seal).is_err());
            assert!(c.host.data.is_empty());
        }

        #[test]
        fn participant_only_status_and_agent_settlement_preserve_attribution_and_privacy() {
            let mut c = desk();
            invoke(&mut c, 1, 1, Action::Create, create()).unwrap();
            assert!(invoke(&mut c, 2, 2, Action::Create, create()).is_err());
            assert!(invoke(&mut c, 2, 2, Action::Status, id()).is_err());
            invoke(&mut c, 1, 1, Action::Seal, seal("buyer", 13753)).unwrap();
            assert!(invoke(&mut c, 1, 3, Action::Negotiate, id()).is_err());
            invoke(&mut c, 2, 2, Action::Seal, seal("seller", 11349)).unwrap();
            for action in [Action::Status, Action::Negotiate, Action::Burn] {
                assert!(invoke(&mut c, 4, 4, action, id()).is_err());
            }
            assert!(invoke(&mut c, 4, 3, Action::Status, id()).is_err());
            assert!(invoke(&mut c, 4, 4, Action::Seal, seal("buyer", 12500)).is_err());
            let r = invoke(&mut c, 2, 3, Action::Negotiate, id()).unwrap();
            assert_eq!(r["is_delegated"], true);
            assert_eq!(r["executor_did_hash"], did_hash(&[3; 20]));
            assert_eq!(r["party_b_did_hash"], did_hash(&[2; 20]));
            assert_eq!(r["contract_id"], 12);
            assert_eq!(r["outcome"], "MATCHED");
            assert_eq!(c.host.attestations.len(), 1);
            assert_eq!(c.host.attestations[0].1, "MATCHED");
            assert_eq!(
                r["claims_digest_sha256"],
                hex::encode(c.host.attestations[0].0)
            );
            let view = invoke(&mut c, 1, 3, Action::Status, id()).unwrap();
            assert_eq!(view["receipt"], r);
            assert_eq!(view["room"]["round_count"], 3);
            for secret in [
                "PRIVATE",
                "13753.0",
                "11349.0",
                "reserve_value",
                "secret_terms",
            ] {
                assert!(!view.to_string().contains(secret));
            }
            assert!(invoke(&mut c, 1, 1, Action::Seal, seal("buyer", 15000)).is_err());
            assert!(invoke(&mut c, 1, 1, Action::Negotiate, id()).is_err());
            c.call.timestamp = 201;
            invoke(&mut c, 2, 2, Action::Burn, id()).unwrap();
            let view = invoke(&mut c, 1, 1, Action::Status, id()).unwrap();
            assert_eq!(view["receipt"], r);
            assert_eq!(view["room"]["party_b_sealed"], false);
            let map = format!("z:{}:sealed_bids", "09".repeat(20));
            assert!(c
                .host
                .get(&map, &format!("r:{}", "02".repeat(20)))
                .unwrap()
                .is_none());
            assert!(c
                .host
                .get(&map, &format!("r:{}", "01".repeat(20)))
                .unwrap()
                .is_some());
        }

        #[test]
        fn no_deal_is_attested_and_resealing_invalidates_stale_receipt() {
            let mut c = desk();
            let mut request = create();
            request["party_b_did"] = json!(format!("did:t3n:{}", "02".repeat(20)));
            invoke(&mut c, 1, 1, Action::Create, request).unwrap();
            assert!(invoke(&mut c, 4, 4, Action::Seal, seal("buyer", 9000)).is_err());
            invoke(&mut c, 2, 2, Action::Seal, seal("buyer", 9000)).unwrap();
            invoke(&mut c, 1, 1, Action::Seal, seal("seller", 12000)).unwrap();
            let r = invoke(&mut c, 1, 1, Action::Negotiate, id()).unwrap();
            assert_eq!(r["outcome"], "NO_DEAL");
            assert_eq!(c.host.attestations[0].1, "NO_DEAL");
            assert_eq!(
                r["claims_digest_sha256"],
                hex::encode(c.host.attestations[0].0)
            );
            invoke(&mut c, 1, 1, Action::Seal, seal("seller", 8500)).unwrap();
            let view = invoke(&mut c, 2, 2, Action::Status, id()).unwrap();
            assert!(view["receipt"].is_null());
            assert_eq!(view["room"]["party_b_sealed"], false);
            assert!(invoke(&mut c, 1, 1, Action::Negotiate, id()).is_err());
            invoke(&mut c, 2, 2, Action::Seal, seal("buyer", 9000)).unwrap();
            let view = invoke(&mut c, 1, 1, Action::Status, id()).unwrap();
            assert_eq!(view["room"]["status"], "READY");
            c.call.timestamp = 200;
            assert!(invoke(&mut c, 2, 2, Action::Negotiate, id()).is_err());
            assert!(invoke(&mut c, 1, 1, Action::Seal, seal("seller", 8100)).is_err());
        }

        #[test]
        fn untrusted_payloads_cannot_supply_identity_or_echo_secrets_in_errors() {
            let mut c = desk();
            let mut input = create();
            input["subject"] = json!("forged");
            assert!(invoke(&mut c, 1, 1, Action::Create, input).is_err());
            let err = c
                .dispatch(
                    Action::Seal,
                    br#"{"room_id":"r","mandate":{"role":"PRIVATE"}}"#,
                )
                .unwrap_err();
            assert!(!err.contains("PRIVATE"));
            assert!(c.host.data.is_empty());
        }

        #[test]
        fn collecting_persists_in_one_tenant_and_cohort_only() {
            let mut c = desk();
            let mut entry =
                json!({"role":"Engineer", "category":"rate", "region":" US ", "annual_usd":95});
            for i in 1..=4 {
                let r = invoke(&mut c, i, i, Action::Benchmark, entry.clone()).unwrap();
                assert_eq!(r, json!({"status":"collecting"}));
            }
            entry["region"] = json!("us");
            let r = invoke(&mut c, 5, 5, Action::Benchmark, entry.clone()).unwrap();
            assert_eq!(r["percentile"], 50);
            c.call.tenant = [8; 20];
            assert_eq!(
                invoke(&mut c, 5, 5, Action::Benchmark, entry.clone()).unwrap()["status"],
                "collecting"
            );
            entry["role"] = json!("other:role");
            assert!(invoke(&mut c, 5, 5, Action::Benchmark, entry).is_err());
        }
    }
}

#[cfg(target_arch = "wasm32")]
struct Component;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::contract::{Action, Call, Contract, Did, Host, Result as ContractResult};
    use super::exports::z::tenant_blinddeal::contracts::{GenericInput, Guest};
    use super::host::{
        interfaces::{kv_store, logging},
        tenant::tenant_context,
    };
    use super::Component;

    struct Terminal3;

    impl Host for Terminal3 {
        fn get(&self, map: &str, key: &str) -> ContractResult<Option<Vec<u8>>> {
            kv_store::get(map, key.as_bytes()).map_err(|_| "storage read failed")
        }

        fn put(&mut self, map: &str, key: &str, value: &[u8]) -> ContractResult<()> {
            kv_store::put(map, key.as_bytes(), value).map_err(|_| "storage write failed")
        }

        fn delete(&mut self, map: &str, key: &str) -> ContractResult<()> {
            kv_store::delete(map, key.as_bytes())
                .map(|_| ())
                .map_err(|_| "storage deletion failed")
        }

        fn attest(&mut self, digest_bytes: [u8; 32], outcome: &'static str) -> ContractResult<()> {
            kv_store::set_claims_digest(&digest_bytes).map_err(|_| "claims commitment failed")?;
            logging::audit(&logging::AuditEvent {
                action: "negotiate-room".into(),
                target: hex::encode(digest_bytes),
                outcome: outcome.into(),
                details: None,
            })
            .map_err(|_| "audit failed")
        }
    }

    fn compact(raw: Vec<u8>) -> ContractResult<Did> {
        raw.try_into().map_err(|_| "invalid session identity")
    }

    fn run(action: Action, req: GenericInput) -> Result<Vec<u8>, String> {
        // A subjectless dispatch is never a self-call, even if is_delegated is false.
        let subject = compact(tenant_context::calling_user_did().ok_or("session required")?)?;
        let actor = compact(tenant_context::authenticated_did().ok_or("session required")?)?;
        let delegated = tenant_context::is_delegated();
        let call = Call {
            tenant: compact(tenant_context::tenant_did())?,
            subject,
            actor,
            delegated,
            grants: if delegated {
                tenant_context::delegated_functions()
            } else {
                Vec::new()
            },
            timestamp: tenant_context::cluster_timestamp_secs(),
            seq_no: tenant_context::seq_no(),
            contract_id: tenant_context::contract_id(),
        };
        Contract {
            host: Terminal3,
            call,
        }
        .dispatch(action, req.input.as_deref().ok_or("missing input")?)
        .map_err(String::from)
    }

    impl Guest for Component {
        fn create_room(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Create, req)
        }

        fn seal_mandate(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Seal, req)
        }

        fn burn_mandate(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Burn, req)
        }

        fn negotiate_room(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Negotiate, req)
        }

        fn get_room_status(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Status, req)
        }

        fn submit_benchmark(req: GenericInput) -> Result<Vec<u8>, String> {
            run(Action::Benchmark, req)
        }
    }
}

#[cfg(target_arch = "wasm32")]
export!(Component);
