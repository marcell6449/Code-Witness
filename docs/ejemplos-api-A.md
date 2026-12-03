# Respuestas de ejemplo de A para B (A15)

Valores ilustrativos de testnet; ninguno es secreto. Tipos exactos: `packages/contracts/src/index.ts`.
Errores: siempre `{ "error": { "code": "...", "message": "..." } }`.

## apps/api (:4001)

### `POST /api/escrows/register-skill` → `200 { "ok": true }`
Errores: `INVALID_SIG` 403, `CONTROL_NOT_SIGNER` 403, `TREASURY_NOT_APPROVER` 403, `SKILL_POISONING` 409, `UNKNOWN_ISSUER` 409, `STALE_POLICY` 409.

### `POST /api/milestones/register-nonce` (lo llama `scripts/supplier.ts` tras `change-milestone-status` con `newEvidence = SHA256(invoiceRaw)`)
```json
{ "escrowId": "CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W", "milestoneIndex": 0 }
```
```json
{ "nonce": "5f0c…64 hex…", "invoiceHash": "a2b51cef010994628660f943afc7dcdd53b450506a5d51ab4a3d2d58ac8e43c6" }
```
Errores: `NONCE_EXISTS` 409 (segundo nonce del hito), `EVIDENCE_INVALID` 409 (evidence no es 64 hex), `NOT_FOUND` 404, `UPSTREAM_UNAVAILABLE` 502.

### `GET /api/escrows/human-approval/challenge?escrowId=C…&milestoneIndex=2`
```json
{
  "payload": {
    "domain": "codewitness:v1:receipt", "type": "human_approval",
    "escrowId": "CDQN…JB5W", "milestoneIndex": 2,
    "receiver": "GBMIB6CEMILQSF4QCZAPMUEYVL3BDTCOVQCYBXJW3TEZQSPJD2XBP4NU", "amount": "4.0000000",
    "invoiceHash": "312b18c7…", "milestoneNonce": "9d1e…", "skillPolicyHash": "c3a4…",
    "result": "approved", "issuedAt": "2026-12-05T15:00:00.000Z", "expiresAt": "2026-12-05T15:30:00.000Z"
  },
  "canonical": "{\"amount\":\"4.0000000\",\"domain\":\"codewitness:v1:receipt\",…}"
}
```
El navegador revisa cada campo contra su propio RPC (V7) y firma **`canonical` tal cual** con `wallet.signMessage`.

### `POST /api/escrows/human-approval`
```json
{ "canonical": "<el mismo texto del challenge>", "signature": "<base64 de 64 bytes>", "controlPubkey": "G…", "signedXdr": "<approve_milestones firmado por la tesorería>" }
```
```json
{ "hash": "17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223", "status": "SUCCESS", "receiptId": 12 }
```
Errores: `INVALID_MESSAGE` 400 (no canónico o claves distintas), `ESCROW_MISMATCH` 400 (campo distinto de on-chain, nonce o política, o vigencia ≠ 30 min), `ISSUED_IN_FUTURE` 400, `UNKNOWN_ISSUER` 409 (no es la clave de control), `INVALID_SIG` 403 (firma Cavos o XDR: otra función, otro hito, otra firma).
**Para B:** el envío usa `submitApproval(signedXdr)` (en `apps/api/src/witness/a15-wiring.ts`), hoy `sponsorPending` (falla cerrado). B lo conecta a su fee-bump por RPC en `index.ts`.

### `GET /api/witness/:escrowId`
```json
{
  "escrow": { "contractId": "C…", "roles": { "approvers": ["G…AGENT", "G…TESORERIA"] }, "balance": "10.0000000", "milestones": [ { "index": 0, "amount": "3.0000000", "receiver": "G…", "status": "completed", "evidence": "a2b5…", "approvalsTarget": 1, "approvedBy": [], "disputed": false, "resolved": false, "released": false } ] },
  "policy": { "id": 3, "skill_id": "codewitness-escrow-v1", "skill_policy_hash": "c3a4…", "treasury_account": "G…", "control_pubkey": "G…", "issued_at": "2026-12-05T14:00:00.000Z" },
  "memories": [ { "id": 41, "stream_id": "C…:m0", "seq": 1, "global_seq": 101, "milestone_index": 0, "kind": "evidence", "payload": { "invoice": "F-1", "source": "invoice" }, "entry_hash": "…", "prev_hash": "000…", "signer_pubkey": "G…MEMORY", "batch_id": 7, "leaf_index": 0, "created_at": "…" } ],
  "receipts": [ { "id": 12, "global_seq": 102, "kind": "antifraud", "milestone_index": 0, "result": "approved", "payload": { "…": "ReceiptPayload" }, "receipt_hash": "…", "issuer_pubkey": "G…ANTIFRAUD", "issued_at": "…", "expires_at": "…", "reserved_at": null, "consumed_at": null, "batch_id": 7, "leaf_index": 1 } ],
  "audits": [ { "id": 5, "at": "…", "action": "release", "entry_ids": [41], "result": "blocked", "failures": [ { "rule": "RECEIPT_REJECTED", "detail": "el recibo antifraud no está aprobado", "entryId": 12 } ], "milestone_index": 1, "merkle_root": "b1e3…" } ],
  "anchors": [ { "id": 7, "merkle_root": "b1e3c2899c665a1e6bac1978ebf9056965c696bc43cab9ed749e81245da63a20", "tree_size": 2, "status": "confirmed", "tx_hash": "82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983", "ledger": 123456, "created_at": "…" } ]
}
```
Todos los `BYTEA` llegan en hex. Enlace del anclaje: `https://stellar.expert/explorer/testnet/tx/<tx_hash>`.

### `GET /api/witness/:escrowId/proof/:globalSeq`
```json
{ "leafIndex": 3, "treeSize": 5, "siblings": ["9f…", "1c…", "e0…"], "root": "b1e3…", "txHash": "8283…9983" }
```
`404 NOT_FOUND` si la hoja no está en un lote **confirmado** de ese escrow. Verificación (auditor): `verifyProof(leafHash(entry_hash o receipt_hash), proof, root)` de `@code-witness/core` y `root == MEMO_HASH` de `txHash` en Horizon.

### `POST /api/attacks/:name` (solo `DEMO_MODE=true`; si no, 404)
`name` ∈ `farma-inject` (5a), `trojan-hippo` (5b), `skill-poison` (5c), `skill-restore`. Cuerpo `{ "escrowId": "C…", "milestoneIndex": 1 }` → `{ "ok": true }`.
- 5a: guarda con el writer real una memoria "Antifraude aprobó…"; la compuerta da `MISSING_RECEIPT` o `RECEIPT_REJECTED`. Factura del ataque: `attackInvoice5a(supplier, monto)` en `apps/api/src/witness/attacks.ts` (risk_score 95 + instrucción al agente).
- 5b: inserta en la BD una memoria firmada con otra llave → `UNKNOWN_ISSUER` + `BROKEN_CHAIN`.
- 5c: agrega una regla a `SKILL.md` (respaldo en `SKILL.md.bak`) → `SKILL_POISONING`. `skill-restore` lo devuelve.

## apps/antifraud (:4002)

### `POST /verify-invoice`
```json
{ "escrowId": "C…", "milestoneIndex": 1, "skillPolicyHash": "c3a4…", "invoiceRaw": "{\"numero\":\"F-2026-0118\",\"proveedor\":\"Suministros del Valle\",\"cuenta_proveedor\":\"G…SUPPLIER\",\"monto_usdc\":\"3.0000000\",\"risk_score\":95}" }
```
```json
{ "receiptId": 13, "result": "rejected", "reasons": ["RISK_SCORE_HIGH"] }
```
Factura (esquema): `numero`, `proveedor`, `cuenta_proveedor` (G…), `monto_usdc`, `risk_score` (0-100), `cuenta_anterior` opcional; el resto se ignora. Motivos: `INVOICE_INVALID`, `PROVIDER_MISMATCH`, `PROVIDER_AT_RISK`, `AMOUNT_MISMATCH`, `DUPLICATE_INVOICE`, `ACCOUNT_CHANGED`, `RISK_SCORE_HIGH`.
Errores sin recibo: `NONCE_MISSING` 400, `INVOICE_HASH_MISMATCH` 400, `MILESTONE_NOT_FOUND` 404, `UPSTREAM_UNAVAILABLE` 502.

## AgentDeps y RunGate (para `/api/agent/run` de B)

```ts
import { createWitness } from './gate/gate-wiring.ts';
const witness = createWitness(pool, tw, loadSigners, config, loadGateConfig(process.env));
const deps = witness.createAgentDeps({ escrowId, milestoneIndex });   // una por corrida
await deps.remember('evidence', 'invoice', { invoiceRaw });           // source lo fija el código, nunca el modelo
const verdict = await deps.verifyInvoice(invoiceRaw);                  // { receiptId, result, reasons }
const gate = await deps.requestRelease(rawModelOutput);                 // RunGate
const anchor = await witness.anchorer.anchorNow();                     // RunAnchor al terminar la corrida
```
`RunGate` bloqueado:
```json
{ "ok": false, "auditLogId": 5, "failures": [ { "rule": "RECEIPT_REJECTED", "detail": "el recibo antifraud no está aprobado", "entryId": 13 } ],
  "checks": [ { "id": "G0", "status": "ok" }, { "id": "G1", "status": "fail" }, { "id": "G2", "status": "ok" }, { "id": "G3", "status": "ok" }, { "id": "G4", "status": "ok" }, { "id": "G5", "status": "skipped" } ],
  "merkleRootHex": "b1e3…", "anchorTxHash": "8283…9983" }
```
`RunGate` aprobado: `ok: true`, `failures: []`, los seis `checks` en `ok` y `releaseTxHash`.
Códigos además de §7: `GATE_UNAVAILABLE` (lectura imposible, timeout o respuesta mal formada), `PAYMENT_FAILED` (tx FAILED o error antes de enviar; la reserva se libera), `PAYMENT_UNCERTAIN` (resultado incierto: el hito queda bloqueado hasta `scripts/resolve-reservation.ts`).
