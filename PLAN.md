# Plan de trabajo (2–8 dic 2026, hora de Costa Rica)

Entrega: **mar 8 antes del mediodía** (límite 11:59 p. m.). Detalle técnico en `CLAUDE.md` (`§n`). Premios Trustless Work (TW) y Cavos primero.

**A** (BD y criptografía): `db`, `core` (incluye `xdr-guard`), gate, anclaje, `antifraud`, rutas de skill, nonces, aprobación humana, rutas `witness` y ataques.
**B** (agente y frontend): `agent`, `web`, Cavos, `tw`, rutas `build`, `sponsor-and-submit` y `dispute`, `seed`, `deploy-escrow`, `supplier`.
Ajuste del corte: `tw` y sus scripts pasan a B, porque B necesita temprano el XDR real para Cavos y A ya carga criptografía y gate.

## Pendiente hoy (mié 2)
- [ ] A: arreglar la clave en `packages/db/.env` (la autenticación de `postgres` falla) y correr `pnpm db:migrate` en las dos máquinas.
- [ ] B: subir al repo el cliente y los scripts del ciclo TW y guardar los XDR reales en `packages/core/test/fixtures/`.
- [ ] B: poner el `appId` en `apps/web/.env.local`, registrar `http://localhost:3000` y revisar Approvals.
- [ ] Ambos: rotar `TW_API_KEY`, ignorar `CLAUDE.zip` en git, preguntar al organizador (§15). Mañana: borrar `AGENT_SECRET_KEY` de `scripts/.env` (§5).

## Contratos A ↔ B (no se cambian sin avisar al otro)
**Formatos:** JSON; montos string con 7 decimales; hashes y nonces hex de 64; XDR y firmas base64; fechas ISO 8601 UTC; error `{error:{code,message}}`; CORS solo `http://localhost:3000`. Tipos base en `core/src/types.ts`.

```ts
type EscrowView = { contractId: string; roles: Record<string, string | string[]>; balance: string;
  milestones: { index: number; amount: string; receiver: string; status: string; evidence: string;
    approvalsTarget: number; approvedBy: string[]; disputed: boolean; resolved: boolean; released: boolean }[] };
interface Tw { getEscrow(id: string): Promise<EscrowView>;                       // B implementa, A consume
  buildApproveAndRelease(id: string, i: number, signer: string): Promise<{ unsignedXdr: string }>;
  buildDispute(id: string, i: number, signer: string, reason: string): Promise<{ unsignedXdr: string }>;
  submit(signedXdr: string): Promise<{ hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN' }> }
interface AgentDeps {                                                            // A implementa, B consume
  remember(escrowId: string, i: number, kind: MemoryKind, payload: object): Promise<{ entryId: number }>;
  verifyInvoice(escrowId: string, i: number, invoiceRaw: string): Promise<{ receiptId: number; result: ReceiptResult; reasons: string[] }>;
  requestRelease(intent: AgentReleaseIntent): Promise<RunGate> }
type RunGate = GateResult & { checks: { id: 'G0'|'G1'|'G2'|'G3'|'G4'|'G5'; status: 'ok'|'fail'|'skipped' }[]; releaseTxHash?: string };
// core/xdr-guard (A implementa, B consume)
validateXdr(xdr, expected): Promise<{ ok: true; summary } | { ok: false; layer: 'V1'…'V8'; detail: string }>
validateSigned(unsignedXdr, signedXdr, expected): Promise<igual, capa 'V10'>
// expected = { action: 'fund'|'approve', contractId, treasury, milestoneIndex?, amount?, escrow: EscrowView, rpcUrl, horizonUrl }
```

| Endpoint (`api`, :4001) | Entrada → salida | Hace |
|---|---|---|
| `POST /api/escrows/register-skill` | `{escrowId, treasuryAccount, controlPubkey, signedPayload, signature}` → `{ok}` | A |
| `POST /api/escrows/fund/build` · `/approve/build` | `{escrowId, signer, amount}` · `{escrowId, signer, milestoneIndex}` → `{unsignedXdr}` | B |
| `POST /api/tx/sponsor-and-submit` | `{action, escrowId, milestoneIndex?, signedXdr}` → `{hash, status}` | B |
| `POST /api/milestones/register-nonce` | `{escrowId, milestoneIndex}` → `{nonce, invoiceHash}` | A |
| `GET /api/escrows/human-approval/challenge?escrowId&milestoneIndex` | → `{payload: ReceiptPayload, canonical}` | A |
| `POST /api/escrows/human-approval` | `{canonical, signature, controlPubkey, signedXdr}` → `{receiptId, hash, status}` | A (envía con `tw` de B) |
| `POST /api/agent/run` | `{escrowId, milestoneIndex, invoiceRaw}` → `{events:[{at,type,text}], gate: RunGate \| null}` | B (ruta y agente) |
| `POST /api/escrows/dispute` | `{escrowId, milestoneIndex}` → `{hash, reason}` | B (anclaje de A) |
| `GET /api/witness/:escrowId` · `/proof/:globalSeq` | → `{escrow, policy, memories, receipts, audits, anchors}` · `{leafIndex, treeSize, siblings, root, txHash}` | A |
| `POST /api/attacks/*` | `{escrowId, milestoneIndex}` → `{ok}` (solo `DEMO_MODE`) | A |
| `POST /verify-invoice` (:4002) | §9 → `{receiptId, result, reasons}`; 400 si el hash no coincide | A |

## Persona A
| Día | Entrega | Terminado cuando | Mock |
|---|---|---|---|
| Jue 3 | `canonical`, `skill`, `cavos-prefix`, `xdr-guard`, ruta `register-skill` | Tests `canonical`, `cavos-signature` y `xdr-guard` (XDR real aceptado, mutaciones rechazadas) | XDR armado con el SDK hasta tener los de B (12:00) |
| Vie 4 | `chain`, `merkle`, `memory-writer`, `anchor`, `antifraud`, nonces, `gate` | Hito 1 pagado por CLI; `MEMO_HASH` visible en `stellar.expert` | `EscrowView` fijo en JSON |
| Sáb 5 | Aprobación humana, rutas `witness`, ataques, `auditor.ts` | 5a, 5b, 5c y restauración dan los códigos de §14 | Firma de `TEST_TREASURY` |
| Dom 6 | Correcciones y tests restantes | `pnpm test` en verde | — |
| Lun 7 | Scope of Work (§18) y secciones técnicas del README | Revisado con Raven | — |
| Mar 8 | Revisión final y envío | Confirmación de envío antes de 12:00 | — |

## Persona B
| Día | Entrega | Terminado cuando | Mock |
|---|---|---|---|
| Jue 3 | `tw`, `seed`, `deploy-escrow`, XDR reales (12:00); Cavos: login, `create`, trustline, `signXdr`, `signMessage`; ruta de comisiones (§6) | `fund` firmado con Cavos confirmado en testnet; `signMessage` real guardado como fixture para A | `validateXdr` que muestra el resumen y se marca "SIN VALIDAR" |
| Vie 4 | Rutas `build` y `sponsor-and-submit`, `supplier.ts`, agente con `AgentDeps` | Agente corre contra mocks y emite solo `AgentReleaseIntent` | `AgentDeps` falso (aprueba y bloquea) |
| Sáb 5 | UI de 3 columnas, validación V9, co-aprobación, disputa | Guion de §14 clicable en la UI a 1080p | JSON fijo de `witness` y `RunGate` |
| Dom 6 | Correcciones; ensayo de la demo | Demo completa dos veces seguidas | Ninguno |
| Lun 7 | README (integración TW y Cavos, enlaces), videos de demo y pitch | Videos exportados, demo < 5 min | — |
| Mar 8 | Revisión final y envío | Igual que A | — |

## Puntos de integración (fijos)
1. **Jue 3, 20:00:** XDR real de TW → `xdr-guard` → firma Cavos → testnet; `signMessage` verificado en servidor.
2. **Vie 4, 20:00:** agente → antifraude → memoria → anclaje → gate → pago del hito 1.
3. **Sáb 5, 15:00:** guion completo en la UI, grabación de ensayo y congelación de funciones.

## Tareas compartidas [COMPARTIDA]
| Tarea | Cuándo | Terminado cuando |
|---|---|---|
| E2E con XDR real de TW firmado por Cavos | 3 y 5 dic | `fund` y `approve-milestones` confirmados |
| Escrow de ensayo (`DEMO_SCALE=rehearsal`) | desde 3 dic | Ciclo con disputa y resolución |
| Scope of Work | borrador 6, final 7 | Plantilla oficial, revisado con Raven antes de entregar |
| Video de pitch (~3 min) | 7 dic | Nombra TW y Cavos en voz y pantalla |
| Video de demo (~3 min) en `final` (pedir USDC desde el 4) | 7 dic | Muestra `contractId`, cuenta Cavos y monto neto |

## Si falta tiempo
**Recortar en este orden:** ataque 5b → `auditor.ts` con prueba Merkle (mostrar solo la resolución) → pulido visual.
**Nunca:** ciclo completo de TW con disputa y resolución; login, trustline y firma con Cavos; aprobación humana con Cavos; `SKILL.md` verificado; recibos atados a parámetros y evidencia on-chain; ataque 5a; Scope of Work.

**Si falla Cavos:** rutas de §6 en orden y con sus límites de tiempo.
