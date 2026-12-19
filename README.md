# BlindDeal

**Double-blind AI agent negotiation & mutual-match protocol inside Terminal 3 hardware Trusted Execution Environments (TEEs).**

- **Live App (T3N Testnet):** https://blinddeal.onrender.com/
- **Demo Video (55s 720p MP4):** https://github.com/zhupuxing258-coder/blinddeal/releases/download/v0.1.0/blinddeal-demo.mp4
- **Live T3N Testnet Contract:** `z:92149a628b1ba1d19645f166e13f489008b358d8:blinddeal` (`contractId: 1322`, `v0.1.0`)
- **Verified WASM SHA-256:** `3ada0a30ba0c86255da3bc96a56681080078e416629189a355f55d20fcfb7228`
- **Live Traction Proof Dashboard:** https://blinddeal.onrender.com/analytics

![BlindDeal Cryptographic Bearer-Bond Receipt](https://github.com/zhupuxing258-coder/blinddeal/releases/download/v0.1.0/blinddeal-card.png)

> Built for the **Terminal 3 Build+Scale Agent Micro Grant** on DoraHacks.  
> Negotiate salaries, freelance quotes, angel valuations, or co-founder splits without ever exposing your bottom line — not to the counterparty, not to the app server, and not even to your delegated AI agent.

---

## Why BlindDeal?

In high-stakes negotiations, **whoever reveals their reserve price first loses**. Traditional cloud AI mediators don't solve this because both parties must trust a central server and LLM provider with raw walk-away floors, equity bounds, and offer letters.

**BlindDeal** eliminates that trust bottleneck using **Terminal 3 Network (`T3N`)**:
1. **Self-Sovereign `did:t3n` Sealing**: Each party signs in (1-click ephemeral SIWE wallet or Email OTP → unique `did:t3n`) and seals their private mandate directly into hardware-encrypted TEE storage (`z:<tid>:sealed_bids`). Our Rust WASM contract enforces `!tenant_context::is_delegated()` on every write/burn call — **no AI agent can overwrite or read a human's private reserve**.
2. **Confidential Multi-Round Nash Bargaining**: A delegated AI Negotiator Agent (`AGENT_DID`, granted strictly `negotiate-room` & `get-room-status`) triggers settlement inside the `wasm32-wasip2` TEE contract.
   - **ZOPA Exists (`MATCHED`)**: Computes a Nash-weighted fair settlement clamped strictly inside the overlap, outputs 3-round relative convergence signals (never raw offers/slack), and anchors a deterministic **SHA-256 `claims_digest`** into T3N's Merkle tree via `kv_store::set_claims_digest` + `logging::audit`.
   - **No Overlap (`NO_DEAL`)**: Outputs only a coarse gap band (`close` ≤ 8%, `moderate` ≤ 20%, `wide` > 20%) and privacy-safe coaching hints. Both parties must re-seal before retrying to block repeated probing / oracle attacks.
3. **Zero-Friction Adoption Loops**:
   - **30-Sec Solo House-Agent Arena**: Instant playable negotiations against pre-sealed TEE counterparty agents.
   - **Blind Benchmark Pool**: Seal your real salary or rate to receive a k-anonymized (`k ≥ 5`) percentile & market band without exposing raw numbers.
   - **Bearer-Bond Share Cards**: One-click 1200×630 PNG export & X share tagging `@terminal3io`.
   - **Live Traction Proof Dashboard (`/analytics`)**: Real-time unique `did:t3n` counter, T3N credits consumed, Merkle-anchored receipt inspector, and one-click `.json`/`.md` DoraHacks traction exports.

---

## Architecture

```mermaid
flowchart LR
    A["Party A (did:t3n)"] -- "seal-mandate (direct only)" --> TEE
    B["Party B / House Agent (did:t3n)"] -- "seal-mandate (direct only)" --> TEE
    AG["Delegated Negotiator Agent (AGENT_DID)"] -- "negotiate-room (scoped grant)" --> TEE
    subgraph TEE["Terminal 3 Hardware TEE · z:<tid>:blinddeal (wasm32-wasip2)"]
        KV["z:<tid>:sealed_bids (Contract-Only ACL)"]
        NASH["Nash Engine + Deal-Breaker Guard + Zero-Leakage Signals"]
        DIG["SHA-256 claims_digest + logging::audit"]
        KV --> NASH --> DIG
    end
    DIG --> REC["Bearer-Bond Receipt + Live Traction Proof (/analytics)"]
```

### Repository Layout

| Path | Description |
|---|---|
| `contracts/blinddeal-tee/` | Real Rust → `wasm32-wasip2` T3N TEE contract vendoring `host:interfaces@2.4.0` & `host:tenant@2.0.0` |
| `server/` | Express + TypeScript API, real `@terminal3/t3n-sdk` client & deployment CLI, protocol-identical local Enclave Simulator, and 43 Vitest tests |
| `web/` | React 19 + TypeScript + Tailwind CSS v4 frontend (`EN / 中文`), Split SealChamber, Canvas PNG Bearer-Bond Cards, Benchmarks & Traction Proof Dashboard |

---

## Quickstart (Local Enclave Simulator — Runs in 30 Seconds)

Prerequisites: **Node.js ≥ 22** (and **Rust with `wasm32-wasip2`** if rebuilding the WASM contract).

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Rebuild the Rust -> wasm32-wasip2 TEE contract
cd contracts/blinddeal-tee
cargo test --target x86_64-pc-windows-gnu   # or x86_64-unknown-linux-gnu / aarch64-apple-darwin
cargo build --target wasm32-wasip2 --release
cd ../..

# 3. Build backend & frontend
npm run build

# 4. Run full automated tests (43 Vitest tests)
npm run test

# 5. Start production server (serves API + built React UI on http://localhost:8787)
npm --workspace server run start
```

For hot-reload development, run `npm run dev:server` and `npm run dev:web` in two terminals (`http://localhost:5173`).

---

## Switching to Live Terminal 3 Testnet (`T3N_MODE=live`)

1. Claim your free **T3N Sandbox Developer Key** + **20,000 test credits** at https://terminal3.io/products/agent-developer-kit and create an Organisation Agent (`AGENT_DID`, `AGENT_API_KEY`).
2. Copy `.env.example` to `.env` and fill in `T3N_API_KEY`, `AGENT_DID`, and `AGENT_API_KEY` (never commit `.env`).
3. Register the compiled WASM contract, create contract-only private maps, publish the agent descriptor, grant scoped delegation, and fund your agent:

```bash
npm run t3n:setup     # Registers z:<tid>:blinddeal, locks 4 private maps to contract-only ACL, publishes descriptor
npm run t3n:grant     # Grants AGENT_DID strictly [negotiate-room, get-room-status] (never write/seal!)
npm run t3n:fund 300  # Funds AGENT_DID with 300 T3N test credits
npm run t3n:verify    # Verifies local WASM SHA-256 matches active on-chain T3N registration
npm run t3n:usage     # Fetches live T3N credit usage report
```

4. Start the server (`T3N_MODE=auto` automatically promotes to **Live T3N Testnet** as soon as `T3N_API_KEY` is configured!).

---

## Verification Status

- **Rust TEE Contract (`contracts/blinddeal-tee`)**: `15/15` host unit tests passing + `wasm32-wasip2` release component compiled cleanly (`z_tenant_blinddeal.wasm`).
- **TypeScript Server & SDK Bridge (`server/`)**: `43/43` Vitest tests passing (including Rust/TS SHA-256 claims-digest parity, strict zero-leakage HTTP assertions, delegated ACL enforcement, re-seal anti-probing, solo challenges, k-anonymized benchmarks, and traction exports).
- **Web App (`web/`)**: TypeScript strict check + Vite production bundle passing cleanly across desktop & mobile viewports (`320px–1280px`).

---

## License

MIT
