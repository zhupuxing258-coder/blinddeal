# BlindDeal — DoraHacks Terminal 3 Build+Scale 提交与 5 天冲刺手册

> **截止时间**：2026-12-24 23:59（UTC+8）  
> **评分权重**：**80% Traction（独立 `did:t3n` 数量消耗的 T3 Credits + 数据看板证明）** + **20% Visibility（X/TG 社区曝光 `@terminal3io`）**

---

## 第一步：5 分钟接入真实 Terminal 3 Testnet（最关键！）

目前项目在无密钥状态下运行于诚实标注的 **Enclave Simulator** 模式；只要完成以下 4 步即可切换为 **Live T3N Testnet（真实硬件 TEE + 真实 Credits 消耗）**：

1. **领取免费 Developer Key & 20,000 Test Credits**：
   - 打开 Terminal 3 官网：https://terminal3.io/products/agent-developer-kit （或文档 Quickstart：https://docs.terminal3.io/）
   - 用邮箱自助领取 `T3N_API_KEY`（立即下发测试 Credits），并按文档 *Create Your Organisation* 创建一个组织 Agent，拿到 `AGENT_DID` 和 `AGENT_API_KEY`。
2. **填写本地 `.env`（切勿提交 Git）**：
   ```powershell
   Copy-Item .env.example .env
   ```
   填入 `T3N_API_KEY`、`AGENT_DID`、`AGENT_API_KEY`（保持 `T3N_MODE=auto` 或设为 `T3N_MODE=live`）。
3. **一键部署 Rust WASM TEE 合约并配置隔离 Map ACL & Agent 授权**：
   ```powershell
   npm run t3n:setup
   npm run t3n:grant
   npm run t3n:fund 500
   npm run t3n:verify
   ```
   看到 `"liveReady": true` 即表示合约已真实运行在 Terminal 3 Testnet 上！
4. **公网一键上线（让全网用户来生成独立 `did:t3n`！）**：
   - 推送本仓库到 GitHub（公开仓库，DoraHacks 必填）。
   - 部署到 **Railway / Render / Fly.io / Google Cloud Run**：
     - Build Command: `npm install && npm run build`
     - Start Command: `npm --workspace server run start`
     - 环境变量填入 `T3N_MODE=live`、`T3N_API_KEY`、`AGENT_DID`、`AGENT_API_KEY`、`BLINDDEAL_CONTRACT_ID`、`BLINDDEAL_CONTRACT_NAME`、`PUBLIC_BASE_URL=https://你的域名`。

---

## 第二步：90 秒高转化 Demo 视频脚本（DoraHacks 必填）

建议用 OBS / Loom 录屏（1080p，配清晰英文字幕或英语旁白）：
- **0:00–0:15（Hook）**：打开首页展示高定暗色界面，一句话点出痛点：“In salary or deal negotiations, whoever reveals their bottom line first loses — and you can’t trust a normal cloud AI with your reserve price.”
- **0:15–0:35（30-Sec Solo Challenge + `did:t3n`）**：点击首页 *Senior AI Engineer Offer* 挑战，展示 1 秒自动铸造独立 `did:t3n`、输入秘密底价并点击 **Seal into TEE Enclave**（强调 `!is_delegated()` 强制只有人类本人可写入 `z:<tid>:sealed_bids`）。
- **0:35–0:55（Delegated AI Negotiation + Bearer-Bond Receipt）**：点击 **Run Delegated AI Negotiation**，展示 3 轮零泄露收敛信号 → 弹出 **Cryptographic Bearer-Bond Receipt Card**，强调成交价已锁定但双方未用余量永不泄露，点击 **Inspect Audit** 展示 `claims_digest_sha256`、`seq_no` 和 `z_tenant_blinddeal.wasm` SHA-256；顺手演示 **Download PNG Card** 和 **Share on X `@terminal3io`**。
- **0:55–1:15（Two-Party Double-Blind + Blind Benchmark Pool）**：演示创建一个 2 人双盲房间并用右上角 DID Switcher 切到对方 DID 完成双盲成交；切到 `/benchmarks` 演示 k-匿名薪资基准百分位。
- **1:15–1:30（80% Traction Proof Dashboard）**：打开 `/analytics` 展示实时独立 `did:t3n` 增长数、T3N Credits 消耗、真实收据流水与一键导出 DoraHacks Traction 报告，结尾打出上线域名与 GitHub 链接。

---

## 第三步：5 天拉新与 X（`@terminal3io`）病毒传播素材（打穿 80% + 20%！）

记得先：
1. 关注 `@terminal3io`（https://x.com/terminal3io）
2. 加入官方开发者群：https://t.me/terminal3developer 并第一时间发你的线上体验链接求反馈！

### 英文 X 首推模板（带你的线上链接 + 导出的 PNG 凭证卡！）
> Negotiating salary, freelance rates, or seed terms? Whoever blinks first loses — and nobody trusts a cloud LLM with their real walk-away number.
>
> So we built **BlindDeal** on `@terminal3io` hardware TEEs (`wasm32-wasip2` + `@terminal3/t3n-sdk`):
> - Both parties seal private reserves under their own `did:t3n`
> - A delegated AI agent runs Nash bargaining *inside* the enclave
> - Overlap → signed Bearer-Bond Receipt (`claims_digest` anchored in Merkle tree)
> - No overlap → zero bytes of your bottom line ever leaked
>
> Try negotiating against our live TEE House Agent in 30s (or send a Blind Room link to a friend):
> [YOUR_LIVE_URL]
>
> Drop your PNG Deal Card below! #Terminal3 #TEE #AIAgents

### 中文社群 / X 裂变模板（发给朋友 / Web3 / AI 开发者群刷真实独立 DID！）
> 我刚基于 `@terminal3io` 的硬件级 TEE 做了一个开源产品 **BlindDeal（盲盒谈判官）**，专治谈薪、外包报价、联创分股里“谁先报底价谁吃亏”的死锁：
>
> 双方把真实底价直接加密封印在硬件飞地里，由受托 AI 在飞地内双盲博弈：
> - 有交集 → 直接输出公平折中成交价 + 密码学凭证（绝不泄露双方还能让步多少）
> - 没交集 → 绝不泄露任何一方底价，仅给安全调价建议
>
> 10 秒就能免费体验！来和我建的盲盒谈判室试试，或者 30 秒挑战 AI 薪资面试官：[你的上线链接]（顺手测测你的匿名薪资分位！）

---

## 第四步：DoraHacks BUIDL 提交文案（直接复制微调）

* **Project Name**: `BlindDeal — Confidential AI Agent Negotiation Protocol`
* **Tagline**: `Double-blind AI agent negotiation & k-anonymized compensation oracle inside Terminal 3 hardware TEEs.`
* **Key Terminal 3 Integrations**:
  - Custom Rust → `wasm32-wasip2` TEE contract (`z:<tid>:blinddeal`) importing `host:tenant/tenant-context@2.0.0`, `host:interfaces/kv-store@2.4.0`, and `host:interfaces/logging@2.4.0`.
  - Enforces `!tenant_context::is_delegated()` for human-only sealing/burning while granting `AGENT_DID` strictly scoped `negotiate-room` & `get-room-status` rights via `fanOutGrant`.
  - Anchors every settled outcome (`MATCHED` & `NO_DEAL`) via `kv_store::set_claims_digest` (SHA-256) and emits permanent `logging::audit` records.
  - Full `@terminal3/t3n-sdk` onboarding (`did:t3n` via SIWE & Email OTP), contract registration & map ACL provisioning CLI (`t3n:setup/grant/fund/verify`), and live usage telemetry (`createUsageReportClientFromSession`).
* **Traction Proof**: Attach the exported JSON/Markdown report from `/analytics` (`Export DoraHacks Traction Report`) + screenshot of live `/analytics` dashboard + `npm run t3n:usage` output + X thread link tagging `@terminal3io`.
