import { useCallback } from 'react'
import { CopyButton, Dialog, useLoad, useNetwork } from '../lib/ui'
import { useI18n } from '../i18n'
import { checkClaims, type Mode, type Receipt } from '../lib/api'

export function AuditDrawer({ receipt, mode, close, demo }: { receipt?: Receipt | null, mode: Mode, close: () => void, demo?: boolean }) {
  const network = useNetwork()
  const verified = useLoad(useCallback(async () => receipt ? checkClaims(receipt) : undefined, [receipt]))
  const { t, modeName } = useI18n()
  const fields = {
    claims_digest_sha256: receipt?.claims_digest_sha256,
    seq_no: receipt?.seq_no, cluster_timestamp: receipt?.cluster_timestamp,
    contract_id: receipt?.contract_id, executor_did_hash: receipt?.executor_did_hash,
    is_delegated: receipt?.is_delegated?.toString(), room_id: receipt?.room_id,
    party_a_did_hash: receipt?.party_a_did_hash, party_b_did_hash: receipt?.party_b_did_hash,
    contract: network?.contractName, 'WASM SHA-256': network?.wasmSha256,
  }
  return <Dialog drawer title={t('Cryptographic audit', '加密审计')} close={close}>
    <p className={mode === 'live' ? 'green' : 'amber'}>{modeName(mode)} {demo && t('· Demo receipt', '· 演示凭证')}</p>
    {!receipt && <p>{t('Execution fields become available after negotiation.', '谈判完成后可查看执行信息。')}</p>}
    {receipt && <p role="status" className={verified.data ? 'green' : 'danger'}>
      {verified.failure ? t('Local verification unavailable.', '无法在本地验证。') :
        verified.data === undefined ? '…' : verified.data ? t('Local SHA-256 check passed', '本地 SHA-256 校验通过') :
          t('Digest mismatch. Do not rely on this receipt.', '摘要不一致，请勿采信此凭证。')}
    </p>}
    <dl>{Object.entries(fields).map(([key, value]) => <div className="audit-field" key={key}><dt>{key}</dt><dd><code>{value ?? '—'}</code></dd></div>)}</dl>
    {receipt && <CopyButton value={receipt.claims_digest_sha256} label={t('Copy digest', '复制摘要')} />}
    <h3>{t('Map access policy', '数据映射访问策略')}</h3>
    <code>{network?.contractName?.replace(/:blinddeal$/, ':sealed_bids') || 'z:<tid>:sealed_bids'}</code>
    <p>{t('Contract-only reads and writes. The API reports receipt fields and the local WASM hash. It does not return a signed ACL or Merkle inclusion proof.', '仅合约可读写。接口返回凭证字段和本地 WASM 哈希，不提供经签名的访问策略或默克尔树包含证明。')}</p>
  </Dialog>
}
