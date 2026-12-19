# AGENTS.md — BlindDeal Engineering Rules for Codex

You are building **BlindDeal**, a production-grade **Confidential AI Agent Negotiation & Mutual-Match Protocol** powered by **Terminal 3 Network (T3N)** hardware Trusted Execution Environments (TEEs), competing in the **Terminal 3 Build+Scale Agent Micro Grant** on DoraHacks.

Read `CODEX_SPEC.md` thoroughly before editing any files.

## Non-Negotiable Technical & Security Standards
1. **Real Terminal 3 Protocol Fidelity**:
   - The Rust TEE contract in `contracts/blinddeal-tee` MUST compile cleanly to `wasm32-wasip2` (`cargo build --release`) against the vendored WIT files in `contracts/blinddeal-tee/wit/deps/` (`host:interfaces@2.4.0` and `host:tenant@2.0.0`).
   - Do NOT invent fake `@terminal3/t3n-sdk` APIs. Inspect `./node_modules/@terminal3/t3n-sdk/dist/index.d.ts` directly for exact imports and signatures.
   - Zero-leakage invariant: Neither API responses, logs, database tables (in public queries), nor UI payloads may EVER expose a party's raw `min_acceptable` / `max_acceptable` / `secret_terms` to the counterparty or unauthenticated callers.
2. **Dual-Mode Integrity (`live` vs `simulator`)**:
   - When `T3N_API_KEY` is configured (`live` mode), execute against real Terminal 3 Testnet via `@terminal3/t3n-sdk`.
   - When `T3N_API_KEY` is absent (`simulator` mode), run an in-process cryptographic Enclave Simulator with identical schemas, SHA-256 `claims_digest`, `did:t3n:<40-hex>` identities, strict ACLs, and metered credit accounting, and report `mode: "simulator"` transparently in API & UI.
3. **Strict TypeScript & Automated Tests**:
   - Run `cargo test` (native host target) and `cargo build --target wasm32-wasip2 --release` for Rust changes.
   - Run `npm run typecheck`, `npm run test`, and `npm run build` after TypeScript/Frontend changes.
   - Leave zero TypeScript errors, zero unhandled rejections, and zero broken imports.
4. **Design Craft (No AI Slop)**:
   - Follow the **Swiss Cryptographic Private Desk** aesthetic defined in `CODEX_SPEC.md`.
   - Warm obsidian (`#0B0D10`), brushed slate (`#13171D`), archival parchment (`#F4F1EA`), Vault Emerald (`#10B981`), Signal Amber (`#F59E0B`).
   - NEVER use generic purple/violet gradients or cheesy floating neon blobs.
   - Support crisp `EN / 中文` language toggle (default `EN`).
5. **Windows PowerShell Compatibility**:
   - Keep npm scripts cross-platform (avoid bash-only syntax like `FOO=bar cmd` or `rm -rf`). Use Node scripts or standard npm/vite/tsx commands.
