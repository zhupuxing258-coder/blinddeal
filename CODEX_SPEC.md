# BlindDeal — Product & Engineering Specification (`CODEX_SPEC.md`)

> **One-liner:** Double-blind AI agent negotiation & mutual-match protocol inside Terminal 3 hardware TEEs — reach fair deals without ever exposing your bottom line.

## 1. Hackathon Context & Winning Objectives
- **Event:** Terminal 3 Build+Scale Agent Micro Grant (DoraHacks)
- **Scoring:** 80% Traction (T3 credits consumed across unique `did:t3n` DIDs + live analytics/proof dashboard) + 20% Visibility (X/Twitter shares tagging `@terminal3io`).
- **Core Thesis:** Solve the classic game-theory deadlock in salary negotiation, freelance/agency quoting, angel/OTC deals, and co-founder splits where whoever reveals their reserve price first loses. With Terminal 3 TEEs (`@terminal3/t3n-sdk` + Rust `wasm32-wasip2` contract), both parties seal their private mandate under their own `did:t3n` inside encrypted enclave maps (`z:<tid>:...`), delegate scoped rights to a Negotiator Agent DID, and let the TEE compute a Nash-fair settlement (or zero-leakage non-overlap + coaching hints) anchored to T3N's Merkle tree via `kv-store::set-claims-digest`.

---

## 2. Repository Structure (Monorepo Layout)

```text
blinddeal/
├── AGENTS.md
├── CODEX_SPEC.md
├── README.md
├── package.json                     # Root scripts orchestrating contract, server, web, t3n CLI
├── tsconfig.base.json
├── .env.example
├── .gitignore
├── contracts/
│   └── blinddeal-tee/               # Real Rust -> wasm32-wasip2 T3N TEE contract
│       ├── .cargo/config.toml       # Default build target = wasm32-wasip2
│       ├── Cargo.toml
│       ├── wit/
│       │   ├── world.wit            # package z:tenant-blinddeal@0.1.0
│       │   └── deps/                # Already vendored: host-interfaces@2.4.0, host-tenant@2.0.0
│       └── src/
│           ├── lib.rs               # WIT Component exports + host kv-store/audit/claims-digest
│           ├── engine.rs            # Pure Rust Nash bargaining, multi-round convergence, k-anon benchmark, SHA-256 digest
│           └── models.rs            # Strongly typed Serde structs
├── server/                          # Express + TypeScript API + T3N SDK Bridge + Enclave Simulator
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                 # HTTP API server + static serving in prod
│       ├── config.ts                # Env loader (auto / live / simulator)
│       ├── t3n/
│       │   ├── client.ts            # Real @terminal3/t3n-sdk integration (T3nClient, TenantClient, invoke, SIWE/EmailOTP)
│       │   ├── cli.ts               # `npm run t3n:setup | grant | fund | verify | usage`
│       │   └── simulator.ts         # Protocol-identical local enclave simulator & persistent JSON store
│       ├── engine/
│       │   └── negotiate.ts         # TS mirror of Rust Nash engine + AI agent negotiation commentary generator
│       ├── routes/
│       │   ├── auth.ts              # Instant ephemeral SIWE DID + Email OTP DID onboarding
│       │   ├── rooms.ts             # Create room, seal mandate, negotiate, re-seal, burn, house-agent solo challenge
│       │   ├── benchmarks.ts        # Blind salary/rate benchmark pool (k-anonymized percentile output)
│       │   └── analytics.ts         # Live Traction Dashboard API + DoraHacks export report (JSON/MD)
│       └── tests/
│           └── engine.test.ts       # Comprehensive unit + API integration tests (zero-leakage assertions!)
└── web/                             # Vite + React 19 + TypeScript + Tailwind CSS v4 frontend
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── i18n.ts                  # Full EN / 中文 dictionary & hook (default EN)
        ├── lib/api.ts               # Typed API client + local DID session store
        ├── components/
        │   ├── Navbar.tsx           # Brand mark, nav links, EN/中文 toggle, live TEE mode & DID pill
        │   ├── SealChamber.tsx      # Signature split-chamber visualization (Party A | TEE Enclave | Party B)
        │   ├── BearerReceiptCard.tsx# Downloadable PNG + X Share (@terminal3io) Cryptographic Match/Challenge Card
        │   ├── OnboardingModal.tsx  # 1-Click Ephemeral did:t3n OR Email OTP did:t3n
        │   └── AuditDrawer.tsx      # Inspect SHA-256 claims digest, seq_no, cluster timestamp, ACL proof
        └── pages/
            ├── HomePage.tsx         # Persuade hero + Instant 30-sec Solo House-Agent Challenge + Create Room CTA + Templates
            ├── RoomPage.tsx         # Live Double-Blind Room (Invite link, Seal form, Delegated Agent rounds, Receipt/Coaching)
            ├── BenchmarkPage.tsx    # Blind Salary/Rate Benchmark Pool (seal private number -> k-anon percentile)
            └── AnalyticsPage.tsx    # Live Traction & Proof Dashboard (Unique DIDs, T3 Credits, Executions, Receipts, Export)
```

---

## 3. Rust TEE Contract Specification (`contracts/blinddeal-tee`)

### 3.1 WIT Definition (`wit/world.wit`)
Vendor packages are ALREADY present in `wit/deps/host-interfaces-2.4.0/package.wit` and `wit/deps/host-tenant-2.0.0/package.wit`.
Define:
```wit
package z:tenant-blinddeal@0.1.0;

world tenant-blinddeal {
    import host:tenant/tenant-context@2.0.0;
    import host:interfaces/logging@2.4.0;
    import host:interfaces/kv-store@2.4.0;

    export contracts;
}

interface contracts {
    record generic-input {
        input:        option<list<u8>>,
        user-profile: option<list<u8>>,
        context:      option<list<u8>>,
    }

    /// Create a blind deal room. Caller becomes Party A creator. Refused on delegated calls.
    create-room: func(req: generic-input) -> result<list<u8>, string>;

    /// Seal caller's private mandate (floor/ceiling, target, deal-breakers, secret notes).
    /// Refused on delegated calls (`is_delegated()` must be false) so agents can never overwrite a human's reserve.
    seal-mandate: func(req: generic-input) -> result<list<u8>, string>;

    /// Delete caller's sealed mandate from enclave KV. Refused on delegated calls.
    burn-mandate: func(req: generic-input) -> result<list<u8>, string>;

    /// Execute blind multi-round Nash negotiation inside the TEE enclave.
    /// Callable by a delegated AI Agent DID or either participant once both mandates are sealed.
    /// Commits SHA-256 receipt digest via `kv_store::set_claims_digest` and logs `logging::audit`.
    /// NEVER outputs raw floor/ceiling/unused slack of either side!
    negotiate-room: func(req: generic-input) -> result<list<u8>, string>;

    /// Read public room metadata & receipt (if settled). NEVER returns sealed mandates.
    get-room-status: func(req: generic-input) -> result<list<u8>, string>;

    /// Submit a private compensation/rate data point to the k-anonymized benchmark pool.
    /// Refused on delegated calls. Returns caller's anonymized percentile & band.
    submit-benchmark: func(req: generic-input) -> result<list<u8>, string>;
}
```

### 3.2 Enclave Storage Layout (Maps under `z:<tid>:`)
- `rooms` (`z:<tid>:rooms`): key = `room_id`, value = public metadata (title, template, currency, unit, party_a_did_hash, party_b_did_hash, party_a_sealed, party_b_sealed, status, round_count, created_at, expires_at).
- `sealed_bids` (`z:<tid>:sealed_bids`): key = `<room_id>:<party_did_hex>`, value = private mandate JSON (`role: "buyer" | "seller"`, `reserve_value: f64`, `target_value: f64`, `flexibility_weight: f64`, `equity_or_bonus_min: Option<f64>`, `timeline_days: Option<u32>`, `must_haves: Vec<String>`, `hard_nos: Vec<String>`, `proof_hash: Option<String>`). **Strict ACL: readable & writable ONLY by this contract ID.**
- `receipts` (`z:<tid>:receipts`): key = `room_id`, value = settled `NegotiationReceipt` (outcome, agreed_value if matched, agreed_terms, round_transcript with redacted/relative convergence signals ONLY, `claims_digest_sha256`, `cluster_timestamp`, `seq_no`, `contract_id`, `party_a_did_hash`, `party_b_did_hash`, `executor_did_hash`, `is_delegated`).
- `benchmarks` (`z:<tid>:benchmarks`): key = `<category>:<role>:<region>`, value = sealed array of `{ did_hash, annual_usd }` (only aggregated stats & caller's own percentile ever leave the enclave; exact peers never exposed!).

### 3.3 Core Enclave Negotiation Algorithm (`src/engine.rs`)
Let Party Seller have `reserve = min_acceptable` and `target = ideal_high` (`target >= reserve`), and Party Buyer have `reserve = max_acceptable` and `target = ideal_low` (`target <= reserve`).
1. **Hard Deal-Breaker Check**:
   - Check if any item in Seller's `hard_nos` intersects Buyer's `must_haves` (case-insensitive trimmed match), or vice-versa.
   - If conflict exists → outcome is `NO_DEAL`, `reason_code: "TERMS_CONFLICT"`, `conflict_count` (do NOT leak which secret rule unless marked shareable).
2. **Numeric Overlap Check (Zone of Possible Agreement — ZOPA)**:
   - ZOPA exists iff `buyer.reserve_value >= seller.reserve_value`.
   - **If ZOPA exists (`MATCHED`)**:
     - Compute Nash-weighted settlement inside `[seller.reserve_value, buyer.reserve_value]`:
       - Let `alpha = seller.flexibility_weight.clamp(0.1, 0.9)` and `beta = buyer.flexibility_weight.clamp(0.1, 0.9)`.
       - Weight `w = beta / (alpha + beta)` (fair 0.5 when equal flexibility).
       - `raw_settlement = seller.reserve_value + w * (buyer.reserve_value - seller.reserve_value)`.
       - Round cleanly to appropriate increment (nearest 100 for values >= 10,000; nearest 10 for >= 500; nearest 1 otherwise), clamped strictly within `[seller.reserve_value, buyer.reserve_value]`.
     - Generate a 3-round **Zero-Leakage Convergence Transcript** showing each agent's *public opening anchor* (derived strictly from `target` + safe margin, NEVER revealing `reserve`), round 2 concession step, and round 3 TEE-verified convergence lock!
     - Compute `fairness_index` (0–100, measuring how centered the settlement sits relative to both targets without leaking raw reserves).
     - Compute deterministic **SHA-256 `claims_digest`** over canonical receipt JSON (`room_id|outcome|agreed_value|party_a_hash|party_b_hash|timestamp|seq_no`) using pure-Rust `sha2` crate (no_std/alloc compatible!).
     - Call `kv_store::set_claims_digest(&digest_bytes)` and `logging::audit(...)`.
   - **If NO ZOPA (`NO_DEAL`)**:
     - Compute relative gap ratio `r = (seller.reserve_value - buyer.reserve_value) / seller.reserve_value.max(1.0)`.
     - Bucket ONLY into coarse band (`"close"` if `r <= 0.08`, `"moderate"` if `r <= 0.20`, `"wide"` if `r > 0.20`) — **NEVER return the exact dollar gap or either side's reserve!**
     - Generate privacy-safe coaching hints (e.g. "Positions are within ~8% — consider adjusting timeline, equity, or scope and re-sealing").
     - Commit SHA-256 `claims_digest` of the `NO_DEAL` attestation too!

---

## 4. Backend & `@terminal3/t3n-sdk` Specification (`server/`)

### 4.1 Real `@terminal3/t3n-sdk` Integration (`server/src/t3n/`)
Follow the exact verified APIs from `@terminal3/t3n-sdk@5.49.0` (verified in `node_modules/@terminal3/t3n-sdk/dist/index.d.ts`):
- `setEnvironment("testnet")`
- `resolveTrustAnchor("testnet")`
- `loadWasmComponent()`
- `T3nClient`, `TenantClient`, `eth_get_address`, `metamask_sign`, `createEthAuthInput`, `createEmailOtpAuthInput`, `getNodeUrl`, `getContractVersion`, `fanOutGrant`, `invoke`, `InvokeError`, `toBaseUnits`, `createUsageReportClientFromSession`
- **Turnkey CLI (`server/src/t3n/cli.ts`)** exposed in root `package.json`:
  - `npm run t3n:setup`: Registers `contracts/blinddeal-tee/target/wasm32-wasip2/release/z_tenant_blinddeal.wasm` under tail `blinddeal` (version `0.1.0`), writes `BLINDDEAL_CONTRACT_ID` & `BLINDDEAL_CONTRACT_NAME` to `.env`, creates private maps `rooms`, `sealed_bids`, `receipts`, `benchmarks` with `{ readers: { only: [id] }, writers: { only: [id] } }`, and publishes an agent-facing contract descriptor via `tenant.contracts.setDescriptor(...)`!
  - `npm run t3n:grant`: Grants `AGENT_DID` delegated permission (`fanOutGrant`) on `["negotiate-room", "get-room-status"]` (explicitly NOT granting `seal-mandate` or `burn-mandate`, enforcing human sovereignty!).
  - `npm run t3n:fund`: Funds `AGENT_DID` with test credits (`t3n.fundAgent(agentDid, toBaseUnits(credits))`).
  - `npm run t3n:usage`: Fetches real T3N usage reports via `createUsageReportClientFromSession` / `t3n.getUsage()`.
- **Participant Onboarding (`POST /api/auth/ephemeral`, `POST /api/auth/email-otp/start`, `POST /api/auth/email-otp/verify`)**:
  - **1-Click Ephemeral DID**: Generates a fresh secp256k1 keypair, derives `did:t3n:<40-hex>` (and in `live` mode authenticates a real `T3nClient` session via `createEthAuthInput`!), registers the unique DID in the Traction Ledger, and returns a signed session token (never leaking raw private keys to other users).
  - **Email OTP DID**: Supports email-based `did:t3n` session flow (live T3N `createEmailOtpAuthInput` in `live` mode, or deterministic verifiable demo code in `simulator` mode with clear UI banner).

### 4.2 REST API Endpoints (`server/src/routes/`)
- `GET /api/health` — Returns `{ status: "ok", mode: "live" | "simulator", environment, contractName, contractVersion, wasmCompiled, wasmSha256 }`
- `POST /api/auth/ephemeral` — Mint 1-click unique `did:t3n` session (accepts optional `displayName`)
- `POST /api/auth/email/start` & `POST /api/auth/email/verify` — Email OTP DID auth
- `GET /api/auth/me` — Current DID profile, delegated agent DID, session credit usage
- `GET /api/templates` — Built-in deal templates (Salary Offer, Freelance/Agency Quote, Angel/Seed Valuation, Co-Founder Split, Custom) + Solo House-Agent Challenge scenarios
- `POST /api/rooms` — Create a double-blind room (or instant solo House-Agent room with `soloChallengeId`)
- `GET /api/rooms` — List public summary of rooms the caller participates in + featured anonymized showcase rooms
- `GET /api/rooms/:roomId` — Get room status, participant seal state, negotiation transcript & receipt (NEVER raw mandates!)
- `POST /api/rooms/:roomId/seal` — Seal caller's private mandate into TEE enclave (`seal-mandate`, consumes metered T3 credits)
- `POST /api/rooms/:roomId/negotiate` — Run delegated TEE Agent negotiation (`negotiate-room`, consumes metered T3 credits, produces SHA-256 Merkle claims digest receipt)
- `DELETE /api/rooms/:roomId/mandate` — Burn caller's sealed mandate (`burn-mandate`)
- `POST /api/benchmarks/submit` — Seal private comp/rate into TEE benchmark pool & get k-anonymized percentile + negotiation tip
- `GET /api/benchmarks/summary` — Aggregate anonymized market bands across roles (never exposes individual records)
- `GET /api/analytics/traction` — Live Traction & Proof Dashboard payload:
  - `uniqueDids`, `totalExecutions`, `totalCreditsConsumed`, `roomsCreated`, `dealsMatched`, `matchRate`, `totalSealedVolumeUsd`, `benchmarkEntries`, `mode`, `dailySeries[]`, `didActivitySample[]` (hashed/masked DIDs + tx count + credits), `recentReceipts[]` (full verifiable receipts with `claims_digest_sha256`, `seq_no`, `cluster_timestamp`)
- `GET /api/analytics/export?format=json|md` — Downloadable DoraHacks Traction Proof Bundle!

### 4.3 Realistic Seed Showcase Data (Clearly Labeled)
- Seed 3 realistic anonymized showcase receipts + 18 anonymized salary/rate benchmark entries (so the Benchmark Pool satisfies k-anonymity `k >= 5` out of the box and visitors immediately see how a verified receipt looks), while clearly separating `liveSessionDids` vs `demoSeedCount` in the analytics payload so every metric is 100% honest and auditable!

---

## 5. Frontend UX & Visual Craft Specification (`web/`)

### 5.1 Visual Identity — "Swiss Cryptographic Private Desk"
- **Palette**:
  - Canvas background: `#0B0D10` (deep obsidian ink)
  - Elevated panel: `#13171D` with `1px solid rgba(244, 241, 234, 0.09)` hairline borders
  - Subtle secondary surface: `#191F27`
  - Primary text: `#F4F1EA` (warm archival parchment)
  - Secondary text: `#9BA3B0`
  - Primary verification accent: `#10B981` (Vault Emerald — TEE verified, match locked, hardware attested)
  - Sealed/Encrypted accent: `#F59E0B` (Signal Amber — private mandate sealed)
  - Alert/Burn: `#EF4444` (Crimson — no overlap / burn mandate)
  - **STRICT BAN**: Zero purple/indigo/pink AI-slop gradients, zero cluttered neon glows.
- **Typography**:
  - Load `Space Grotesk` (display headings), `Inter` (UI copy), and `JetBrains Mono` (DIDs, SHA-256 digests, enclave map names, numbers with `font-variant-numeric: tabular-nums`) in `index.html`.
- **Navigation**: Clean, single-row top bar:
  - Brand mark (`BlindDeal` + subtle `T3N TEE` badge)
  - 4 focused links: `Arena` (Home/Solo Challenge & Create), `New Room`, `Benchmarks`, `Traction Proof` (`/analytics`)
  - Right controls: `EN / 中文` toggle + Live Mode Indicator (`T3N Testnet` / `Enclave Sim`) + Active `did:t3n:...` identity pill (click to switch/create DID).

### 5.2 Key Screens & Interactions
1. **Home / Arena (`HomePage.tsx`)**:
   - Editorial high-conviction hero: *"Negotiate without blinking. Let a hardware TEE find the deal — without revealing your bottom line."*
   - **Above-the-fold Dual Action**:
     - Primary CTA: **Try 30-Sec Solo Challenge vs. TEE House Agent** (choose from 3 thrilling real scenarios: *"Senior AI Engineer Offer Negotiation"*, *"Freelance Smart-Contract Audit Quote"*, *"Seed Round Valuation vs. Anonymous VC"* — 1 click mints unique `did:t3n`, opens the live Seal Chamber immediately!).
     - Secondary CTA: **Open Double-Blind Room for 2 Parties** (create shareable link in 10 seconds).
   - **Live Mini Proof Strip**: Real-time counters pulled from `/api/analytics/traction` (`Unique did:t3n`, `TEE Executions`, `Credits Consumed`, `Zero Bytes Leaked`).
   - **How Terminal 3 TEE Protects You**: Clean 3-column architectural schematic (`did:t3n Self-Seal` → `WASM Enclave Nash Engine` → `Merkle Claims Digest Receipt`), explicitly citing `z:<tid>:sealed_bids` & `kv_store::set_claims_digest`.
2. **Double-Blind Room (`RoomPage.tsx`)**:
   - **Signature Component (`SealChamber.tsx`)**: Split 3-panel vault layout:
     - Left: Party A status (`did:t3n:...`, Sealed/Pending badge, `[REDACTED IN TEE]` visual bars).
     - Center: Hardware Enclave Chamber (shows contract `z:<tid>:blinddeal`, live animated round-by-round AI Agent negotiation log when running, or glowing emerald lock on Match).
     - Right: Party B status (`Waiting for counterparty...` + 1-click **Copy Invite Link** & **Share Challenge on X**, OR Sealed/House Agent badge).
   - **Private Mandate Sealing Drawer/Form**: Clean, intuitive inputs with real-time validation (`Your Role`, `Walk-Away Floor / Ceiling`, `Ideal Target`, `Negotiation Stance / Flexibility slider`, `Must-Haves`, `Hard Deal-Breakers`, optional local document proof hash). Clear privacy callout: *"Sealed directly under your `did:t3n`. Not even your delegated AI Agent can overwrite or expose this number."*
   - **Post-Negotiation Result**:
     - If `MATCHED`: Displays the **Cryptographic Bearer-Bond Receipt Card (`BearerReceiptCard.tsx`)** showing Agreed Terms, Fairness Index, Zero-Leakage Guarantee (`Unused slack permanently sealed`), `claims_digest_sha256`, `seq_no`, plus **Download PNG Card** and **Share on X (pre-filled `@terminal3io`)** buttons!
     - If `NO_DEAL`: Shows coarse gap band (`Close / Moderate / Wide`), privacy-safe AI coaching advice, and 1-click **Privately Re-Seal & Retry** or **Burn Mandate**.
3. **Blind Benchmark Pool (`BenchmarkPage.tsx`)**:
   - Seal your real annual compensation or hourly freelance rate privately inside T3N TEE → immediately see your exact k-anonymized percentile bar (`Top 18%`), role median band, and AI negotiation anchor recommendation — without exposing raw data!
4. **Live Traction & Proof Dashboard (`AnalyticsPage.tsx`)**:
   - Designed so a DoraHacks judge can verify our 80% Traction score in 10 seconds:
     - KPI Grid: Unique `did:t3n` Count, Total T3N Credits Consumed, TEE Enclave Invocations, Deal Match Rate.
     - Activity Chart (clean SVG bar/area chart, zero heavy bloat) + Live Merkle-Anchored Receipts Feed (click any receipt to open `AuditDrawer` with raw `claims_digest_sha256`, `seq_no`, `contract_id`, `delegated` flag, and ACL proof).
     - **Export DoraHacks Traction Report** buttons (Download `.json` / Copy Markdown summary).
