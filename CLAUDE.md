# Code Witness: compuerta de pagos verificable para agentes de IA en Stellar

> Pura Vida Hackathon (Oppia Labs × Stellar × BAF). Entrega: **8 dic 2026, 11:59 p. m. (Costa Rica)**. MVP funcional: **5 dic**. Equipo: 2 personas.

**Regla de este documento:** cada dato vive en **una sola sección**; en las demás solo se cita (`§n`, `G0`–`G5`). Cuando exista el código, el esquema pasa a `001_init.sql`, los tipos a `types.ts` y las variables a `.env.example`, y aquí se borran. Si la doc oficial de Stellar, Trustless Work (TW) o Cavos contradice este archivo, gana la doc oficial: avisar antes de seguir.

## 1. Proyecto
Trustless Work custodia el dinero y exige las firmas. **Code Witness** agrega una compuerta que, antes de liberar un pago, comprueba que las reglas firmadas (`SKILL.md`) no cambiaron, que la memoria del agente está íntegra y que existen recibos válidos que coinciden con los datos on-chain. Un agente engañado con datos falsos no logra que se pague. En montos altos, además, una persona aprueba con Cavos. `@code-witness/core` es la librería reutilizable; la app de tesorería es el ejemplo.

- Frase de pitch: *"Aunque engañen a tu agente de IA, Code Witness no lo deja pagar sin pruebas."*
- Integridad no es veracidad: la memoria **nunca** es prueba para autorizar un pago.
- Code Witness no evita que envenenen al agente; evita que el agente envenenado mueva dinero.

## 2. Prioridades y entregables
1. Premios extra (USD 150 c/u): **Trustless Work** (los pagos SON escrows multi-release v2, ciclo completo con disputa y resolución) y **Cavos** (login social, trustline, firmas de tesorería).
2. Track Herramientas para devs: `@code-witness/core`.

Entregables: video de pitch (~3 min), video de demo (~3 min, siempre < 5, en testnet, sin slides) y **borrador del Scope of Work** (plantilla oficial, revisado con Stellar Raven `https://raven.stellar.org/mcp`; es lo que más pesa). Criterios del jurado: relevancia, solidez (¿por qué blockchain?) y ejecución.

Premios: README con secciones de integración (endpoints y métodos usados, enlaces a `stellar.expert`), nombrar cada herramienta en voz y pantalla, mostrar `contractId` y cuenta Cavos, dar feedback a ambos equipos.

## 3. Invariantes de seguridad
- El LLM solo entrega `{escrowId, milestoneIndex, citedEntryIds}`, validado con esquema estricto y atado al hito que pidió el operador (§7). No tiene llaves ni SQL.
- Toda herramienta que mueva fondos pasa por `withGate`.
- Fail-closed: ante duda, error o dato faltante, no se paga.
- `antifraud` es un proceso aparte con su propia llave.
- `ADMIN`, `SUPPLIER` y `AUDITOR` nunca viven en `apps/api`.
- El navegador nunca firma sin pasar la validación completa (§8).

### Límites honestos (decirlos antes que el jurado)
| Amenaza | ¿Se frena? |
|---|---|
| Memoria inyectada o editada en la BD | Sí (G3, G4) |
| Agente engañado por una factura | Sí (G1) |
| `SKILL.md` alterado | Sí (G0) |
| Recibo reciclado de otro hito o monto | Sí (G1) |
| `apps/api` comprometido | **Solo hitos de alto valor** (exigen Cavos on-chain). Ese host tiene las llaves `AGENT`, `MEMORY_SIGNING`, `SPONSOR` y `ANCHOR`. Depende de §8; cambio de roles tras el primer `fund` rechazado (probado en parte, E2); `admin` aún puede añadir hitos (§5) |
| Historial de anclajes anterior a las últimas 200 tx | No se revisa en el MVP (G4) |

Los permisos SQL **no** son una medida de seguridad en el MVP: hay un solo rol de aplicación.

## 4. Arquitectura
Monorepo pnpm · Node 22+ · TypeScript estricto · Fastify · Next.js 15 · PostgreSQL local (§13) · `@stellar/stellar-sdk@^16.4.1` · `@cavos/kit@0.6.1` exacto (solo web; no subir de versión durante la hackatón) · `canonicalize`.

| Proceso | Puerto | Contenido |
|---|---|---|
| `apps/web` | 3000 | Una sola página. Único lugar con Cavos. Valida antes de firmar (§8) |
| `apps/api` | 4001 | `MemoryWriter`, `ActionGate`, `anchorNow()`, proxy TW, fee-bump, agente, ataques (solo `DEMO_MODE=true`) |
| `apps/antifraud` | 4002 | Recalcula el hash de la factura, aplica reglas y firma recibos |

```
packages/core    types, canonical, skill, intent, memory-source, chain, cavos-prefix, merkle, memory-writer, anchor, gate, xdr-guard
packages/db      migrations/001_init.sql, migrate.ts
packages/tw      cliente TW v2 y sponsor (fee-bump)
packages/agent   agente + skills/codewitness-escrow/SKILL.md + skills/codewitness-escrow-rehearsal/SKILL.md
scripts          seed, deploy-escrow, supplier, auditor, rehearsal, recycle-usdc, resolve-reservation
```
`xdr-guard.ts` es puro (corre en navegador y Node). `apps/web` solo importa `canonical`, `types` y `xdr-guard`. `@code-witness/core` nunca importa `@cavos/kit`: `cavos-prefix.ts` es una copia pura de `prefixedMessageBytes` tomada del paquete instalado.

## 5. Trustless Work (Core API v2, beta, testnet)
- Base `https://beta.api.trustlesswork.com`, header `x-api-key: <id>.<secret>` (key en `https://backoffice.trustlesswork.com`). No mezclar con v1. Docs: `https://docs.trustlesswork.com/trustless-work/llms.txt`.
- Flujo: `POST` build → `unsignedXdr` → firmar → `POST /stellar/send-transaction {signedXdr}`. Ese endpoint **rechaza sobres fee-bump** (`STELLAR_TX_FEE_BUMP_REJECTED`): con fee-bump se envía por Stellar RPC. Con Cavos, recalcular el hash desde el XDR firmado.
- Verificar cada endpoint en la doc antes de codificarlo. No usar los helpers de escrow de Cavos (son single-release).

| Acción (`/escrow/multi-release/v2/…`) | Body | Firma |
|---|---|---|
| `GET {contractId}` | — | — |
| `GET escrow-balances?addresses={contractId}` | saldo real (`balance` del otro `GET` viene en 0) | — |
| `deploy` | `signer, engagementId, title, description, platformFee, trustline, roles, milestones[]` | admin |
| `fund` | `contractId, signer, amount` | tesorería |
| `change-milestone-status` | `contractId, serviceProvider, updates[{index, newStatus, newEvidence}]` | proveedor |
| `approve-milestones` | `contractId, approver, milestoneIndexes[]` | approver |
| `approve-and-release-milestones` | `contractId, signer, milestoneIndexes[]` | approver + releaseSigner |
| `release-funds` | `contractId, releaseSigner, milestoneIndexes[]` | releaseSigner |
| `dispute-milestones` | `contractId, signer, milestoneIndexes[], reason ≤500` | approver |
| `resolve-dispute` | `contractId, disputeResolver, milestoneIndexes[], distributions[{address, amount}]` | resolver |

- `GET`: por hito `amount` (number decimal), `receiver`, `status`, `evidence`, `approvals.{target, approvalCount, approvedBy}`, `dispute.{isDisputed, reason, resolved}`, `released`. `packages/tw` lo mapea a un solo tipo y usa `formatUsdc`.
- `send-transaction`: ramificar por `code` (`STELLAR_TX_SUBMITTED`; `…_INDEXER_LAGGING` solo ocurre en deploy y no trae `contractId` → guardar el del build antes de enviar y repetir `GET`). Deploy exitoso no trae `code`: devuelve `contractId` + `escrow`. Errores en Problem Details.
- Deploy: `roles` = `approvers[], serviceProviders[], releaseSigners[], disputeResolvers[], platform, admin, observers[]?`. Máximo 5 por rol, sin duplicados. `admin` distinto de todos los roles y receptores, **salvo `platform`**. Los resolvers no se solapan con otro rol ni receptor y **no pueden abrir disputas**. `evidence` guarda el `invoiceHash` (64 hex).
- `resolve-dispute`: las distribuciones deben sumar **exactamente** el monto combinado de los hitos nombrados.
- El primer `fund` congela roles, propiedades y edición de hitos. `admin` **puede añadir** hitos con saldo (`manage-milestones`, ejecutado el 2 dic, contra lo que dice la página del error `ESCROW_MILESTONE_UPDATE_NOT_ALLOWED_WITH_FUNDS`).
- Comisión de protocolo TW: **0,3 %** en liberaciones y resoluciones, aun con `platformFee: 0` (ejecutado: 0,3 → 0,2991). Su cuenta exige trustline del token: usar USDC, un activo propio falla en el deploy.
- `approve-and-release`: el firmante aprueba y libera. Con `approvalsTarget: 1` basta; con `2` necesita antes la aprobación de **otro** aprobador (nadie aprueba dos veces).

### Roles y llaves
| Rol | Cuenta | Dónde vive el secreto |
|---|---|---|
| admin | `ADMIN` | `scripts` |
| platform | `PLATFORM` | `scripts` (solo `changeTrust`); `platformFee: 0` (aceptado, ejecutado) |
| approvers | `AGENT`, tesorería Cavos | `api`; navegador |
| releaseSigners | `AGENT` | `api` |
| serviceProvider y receiver | `SUPPLIER` | `scripts` |
| disputeResolvers | `AUDITOR` | `scripts` |

Hitos: `3`, `3`, `4` USDC; el tercero con `approvalsTarget: 2` (primero Cavos, luego el agente). Ensayo (`DEMO_SCALE=rehearsal`): `0.3/0.3/0.4`, `TEST_TREASURY` reemplaza a Cavos y `scripts/rehearsal.ts` usa temporalmente `AGENT_SECRET_KEY` (borrar desde el 3 dic). `final`: `3/3/4`, solo para grabar. USDC testnet: issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`; faucet `https://faucet.circle.com`: 20 USDC por pedido, cada 2 horas, por dirección y blockchain (consultado el 2 dic).

## 6. Cavos (solo navegador)
Docs: `https://docs.cavos.xyz/docs/stellar` y `/docs/for-agents`; documentación completa en texto plano (consultarla antes de codificar Cavos): `https://docs.cavos.xyz/llms-full.txt`. App de Cavos creada; `appId` público (`<CAVOS_APP_ID>`) en `NEXT_PUBLIC_CAVOS_APP_ID`; orígenes permitidos configurables en el panel; keys `cav_…` nunca en el navegador; registrar `localhost:3000` en orígenes; no cambiar `appSalt`; bloquear solo si `status === "needs-device-approval"`.

```ts
const { wallet } = useCavos();                  // CavosProvider: network "testnet", chains ["stellar"], appSalt "codewitness"
if (wallet?.chain !== "stellar") throw new Error("Wallet Stellar no conectada");
await wallet.create();                          // cuenta G... con 0 XLM
await wallet.addTrustline({ code: "USDC", issuer: USDC_TESTNET_ISSUER });
const signed = await wallet.signXdr(xdr);       // no envía; confirmar el nombre del método en los tipos
const sig = await wallet.signMessage(canonical);// { signature, publicKey }
```
`signMessage` antepone `Cavos Signed Message:\n<len>\n` (`len` en bytes). Una transacción firmada caduca en ~180 s: construir el XDR al confirmar y enviar de inmediato.

**PRUEBA PENDIENTE (3 dic, E7) — `signXdr` en el kit 0.6.1:** con autorizaciones de credencial de dirección, el XDR devuelto no conservó su firma (probado con una autorización sintética, sin red; la doc dice lo contrario). `invokeContract` usa la misma función de firma, así que no es alternativa en ese caso. Con auth de cuenta origen no afecta. Pasos: pedir a TW un XDR real con la tesorería como firmante, mirar el tipo de credencial, firmarlo con Cavos y enviarlo. Si es de dirección y falla, firmar esa autorización aparte.

Las llamadas a contratos cuentan como "sobre el límite" en la política **Approvals** del panel: dejar "Ask the user"; con "Block it" la firma se rechaza.

`controlAddress` (`publicKey`) puede ser la propia cuenta: no exigir que sean distintas. Tras `create()`, revisar `signers` y `thresholds` en Horizon.

### Comisiones (jueves 3, con límite de tiempo, en este orden)
1. `invokeContract` patrocinado por Cavos (máx. 3 h). Requiere confirmar nombres de funciones y argumentos del contrato; validación en la variante de §8.
2. `signXdr` + fee-bump CAP-15 propio, enviado por RPC (máx. 4 h).
3. Friendbot a la cuenta Cavos (pierde el "0 XLM"; preguntar a Cavos si afecta al premio).

Registrar la ruta elegida en §14 y borrar las descartadas.

## 7. Compuerta (`ActionGate`)
Entrada del LLM: §3. Antes de G0, `checkReleaseIntent` exige exactamente esos tres campos (`INVALID_INTENT`) y el mismo `escrowId` y `milestoneIndex` que pidió el operador (`INTENT_MISMATCH`); el rechazo se registra en `audit_logs`. El gate lee `SKILL.md` **del disco** y el escrow con el `GET` on-chain. Evalúa G0–G4 y acumula todos los fallos; G5 solo corre si no hubo ninguno. Montos en stroops (`BigInt`).

| ID | Comprueba | Códigos |
|---|---|---|
| **G0 Política** | Hay política activa del escrow, con el `issuedAt` más reciente; `treasury_account` está en `roles.approvers`; `control_pubkey` es signer con `weight > 0` en Horizon; la firma Cavos de `signed_payload` es válida; su `domain`, `escrowId` y `skillPolicyHash` coinciden; `SHA256(normalizeSkill(diskSkill))` == hash; `verifier_pubkey` del YAML == `ANTIFRAUD_PUBKEY`. Umbral y recibos exigidos salen del YAML del disco, nunca de la BD. Si G0 falla, lo dependiente del YAML queda "no evaluado" | `SKILL_POISONING`, `UNKNOWN_ISSUER` |
| **G1 Recibos** | `antifraud` siempre; `human_approval` si `amount >= umbral`. Por tipo, el más reciente del hito (no lo elige el LLM). `canonicalize(payload)` == `canonical_payload`; campos leídos de `canonical_payload`; `domain` y `type` correctos; emisor fijado por tipo (`ANTIFRAUD_PUBKEY` o `control_pubkey`); firma válida; `result === "approved"`; no vencido, ni consumido, ni reservado; nonce y `escrowId, milestoneIndex, receiver, amount, invoiceHash, skillPolicyHash` == on-chain y política | `MISSING_RECEIPT`, `UNKNOWN_ISSUER`, `INVALID_SIG`, `RECEIPT_REJECTED`, `EXPIRED_RECEIPT`, `REPLAYED_RECEIPT`, `NONCE_MISMATCH`, `PARAMETER_MISMATCH`, `PAYLOAD_MISMATCH` |
| **G2 Escrow** | `evidence` == `invoiceHash` del nonce; hito `completed`, sin disputa ni liberado; en alto valor tesorería ya aprobó on-chain | `EVIDENCE_MISMATCH`, `MILESTONE_NOT_COMPLETED`, `MILESTONE_DISPUTED`, `MISSING_ONCHAIN_APPROVAL` |
| **G3 Integridad** | **Todas** las memorias del stream del hito: `stream_id` == `{escrow_id}:m{milestone_index}` de la fila, `chain_head` coincide con la última, canónico, `payload.source` válido, `entry_hash` y firma contra `MEMORY_SIGNING_PUBKEY`; cada recibo usado: `receipt_hash`; `seq` contiguo y `prev_hash` enlazado; cada `citedEntryId` pertenece al stream | `PAYLOAD_MISMATCH`, `INVALID_HASH`, `UNKNOWN_ISSUER`, `INVALID_SIG`, `BROKEN_CHAIN` |
| **G4 Anclaje** | Llama `anchorNow()` si algo citado o usado no está confirmado (20 s). Prueba Merkle válida y raíz == `MEMO_HASH` de una tx exitosa de `ANCHOR_PUBKEY`. Además, **las últimas 200 tx exitosas con `source_account == ANCHOR_PUBKEY`** (Horizon incluye transacciones de terceros: filtrarlas y paginar, máximo 5 páginas de 200; si no se completa ni se agota el historial, `ANCHOR_MISMATCH`): cada anclaje tiene su fila en `anchor_batches`, y esos lotes y sus hojas se recalculan desde las filas originales | `NOT_ANCHORED`, `ANCHOR_MISMATCH` |
| **G5 Reserva y pago** | Ver abajo | `REPLAYED_RECEIPT`, `NONCE_MISMATCH` |
| **Lectura** (antes de G0) | La lectura del estado (BD, `SKILL.md`, Horizon, `GET`) falla o no responde a tiempo: G0–G5 quedan sin evaluar; no se reserva ni se paga. Sin reintento automático; se puede volver a pedir | `GATE_UNAVAILABLE` |
| **G5 Pago fallido** | Falla la relectura de `evidence` o la construcción del XDR, o el envío devuelve `FAILED` (en `apps/api`, solo un rechazo de TW que garantiza que no llegó a la red): **no se pagó** y se libera la reserva. Sin reintento automático; se puede volver a pedir | `PAYMENT_FAILED` |
| **G5 Pago incierto** | El envío devuelve `UNKNOWN`, lanza error o no responde a tiempo, o G5 se interrumpe al reservar, registrar, liberar o consumir: **puede haberse pagado o no**. Sin reintento; la reserva que haya quedado se mantiene y la revisa una persona (`scripts/resolve-reservation.ts` cuando hay fila en `escrow_actions`) | `PAYMENT_UNCERTAIN` |

**Antes de enviar**, G5 relee `evidence` con el `GET` y bloquea si cambió. El proveedor puede modificarla hasta que el hito se libere o resuelva: queda una ventana entre esa lectura y la inclusión (límite declarado).

**G5:** en una transacción SQL, `reserved_at = now()` en recibos y nonce con `reserved_at IS NULL AND consumed_at IS NULL`; si no se actualizan todas las filas, `ROLLBACK`. Guardar `tx_hash` en `escrow_actions` **antes** de enviar `approve-and-release`. `SUCCESS` → `consumed_at`. Fallo definitivo (rechazo antes de enviar o tx `FAILED`) → `reserved_at = NULL`. **Resultado incierto → el hito queda bloqueado**, sin reintento ni expiración; una persona lo revisa con `scripts/resolve-reservation.ts` (consulta por hash y consume o libera; solo libera si la tx falló o venció su `maxTime` sin incluirse). Un `NOT_FOUND` del RPC fuera de su retención no prueba nada: confirmar entonces en Horizon; si no se puede confirmar, el bloqueo sigue.

Todo bloqueo se registra en `audit_logs`. La **disputa la inicia una persona** (botón): ancla, y llama `dispute-milestones` solo si el hito no está disputado, con `reason = <alertId>|<merkleRoot>`.

## 8. Validación antes de firmar (completa, obligatoria)
El `unsignedXdr` viene de un servidor que puede estar comprometido. `xdr-guard.ts` lo valida en `apps/web` antes de firmar; `apps/api` usa el mismo módulo antes de patrocinar. Los valores esperados salen de la configuración del frontend (`NEXT_PUBLIC_*`) y de la acción pulsada, **nunca de `apps/api`**. Cualquier campo desconocido o no decodificable → rechazo.

| # | Capa | Exigencia |
|---|---|---|
| V1 | Sobre | Se decodifica con passphrase de testnet; es `Transaction` v1 (no fee-bump); sin firmas previas |
| V2 | Cabecera | `source` == tesorería; `sequence` == secuencia en Horizon + 1; sin memo; sin precondiciones extra (ledger bounds, extra signers); `maxTime` presente, futuro y ≤ 5 min; fee y `resourceFee` bajo topes fijos |
| V3 | Operación | Exactamente una, `invokeHostFunction` de tipo `invokeContract` (rechazar deploy o subida de wasm); sin `source` distinto |
| V4 | Destino y función | `contractId` == el fijado; función == la única permitida para la acción (`fund` o `approve`) |
| V5 | Argumentos | Número, tipo y valor exactos de cada uno. `fund_escrow` (3): firmante, **estructura completa del escrow** (roles, hitos, montos, `receiver`, `approvalsTarget`, `platform_fee`, trustline == esperados) y monto en stroops. `approve_milestones` (2): índices de hito y firmante, en ese orden. Ningún argumento sin revisar |
| V6 | Autorizaciones | Solo credenciales de tesorería o del `source`; invocación raíz idéntica a V4–V5; `fund`: exactamente una sub-invocación, `transfer` del SAC de USDC fijado, `from` tesorería, `to` escrow, monto exacto; `approve`: ninguna; sin niveles adicionales; expiración de la firma acotada |
| V7 | Estado on-chain | Con RPC propio del navegador: roles, `receiver`, montos y `approvalsTarget` del escrow == esperados; hito ni disputado ni liberado |
| V8 | Simulación | Simular con RPC propio: sin error; autorizaciones y eventos coinciden con V6; el único movimiento de USDC es el esperado; el footprint de escritura no toca contratos ajenos |
| V9 | Persona | Mostrar acción, contrato, monto, receptor e hito decodificados; firmar solo tras confirmar |
| V10 | Después de firmar | El cuerpo firmado es el revisado (solo cambian firmas o las autorizaciones esperadas, revalidadas con V3–V6); enviar de inmediato |

`signMessage`: el navegador arma o revisa campo por campo el payload (`domain`, `escrowId`, `skillPolicyHash` y, en `human_approval`, todos los de `ReceiptPayload` contra V7) antes de firmar.

**Patrocinio (`apps/api`):** repite V1–V6 sobre el XDR firmado. Única excepción a V1: en vez de "sin firmas previas", la tx interna debe traer **exactamente una firma de sobre, válida, de la clave de control de tesorería** (la verificada en G0), como en V10; cualquier otra firma, o ninguna, → rechazo. `SPONSOR_KEY` firma **solo el sobre fee-bump**, nunca la tx interna ni sus autorizaciones. Después calcula `innerHash` desde la tx interna firmada y la base desde la tx interna, `base = max(100, ceil((innerTx.fee − resourceFee) / ops))` en stroops; rechaza si `base > 100000`. Envuelve con `buildFeeBumpTransaction(sponsorPubkey, String(base), innerTx, Networks.TESTNET)` (el SDK rechaza una base menor que la comisión de inclusión interna y suma `resourceFee`), firma, **envía por Stellar RPC** (nunca por `/stellar/send-transaction`) y confirma por `innerHash`.

**Variante `invokeContract`:** el relayer de Cavos es origen y pagador, y no hay XDR de TW. De `V2` no aplican `source`, `sequence` ni fees. El navegador fija contrato, función y argumentos (`V4`, `V5`), comprueba `V7` y muestra `V9` antes de llamar.

V2, V4–V8 dependen del XDR real de TW: confirmar nombres, memo, `maxTime` y footprint el 2–3 dic. Si TW usa algo legítimo que la regla rechaza, se ajusta aquí con el valor exacto; no se desactiva la capa.

## 9. Recibos, antifraude y anclaje
- **Antifraud** `POST /verify-invoice {escrowId, milestoneIndex, skillPolicyHash, invoiceRaw}`: lee `receiver` y `amount` con su propio `GET`; exige `SHA256(invoiceRaw)` == `milestone_nonces.invoice_hash` (si no, 400); rechaza si el proveedor no coincide con `receiver` o está en lista de riesgo, si el monto no coincide, o si hay duplicado, cuenta cambiada o `risk_score >= 80`; firma e inserta el recibo (TTL 30 min).
- **Humano:** el backend entrega el payload (`issuedAt`, `expiresAt`, TTL 30 min); tesorería lo firma con `signMessage` y firma `approve-milestones`.
- **Nonce: una factura por hito.** `register-nonce` lee `evidence` on-chain y genera 32 bytes aleatorios; si el hito ya tiene nonce, 409.
- **`anchorNow()`** (dentro de `apps/api`, con mutex, bajo demanda y al terminar cada corrida del agente; un fallo de ese anclaje no cambia el resultado de la compuerta): si hay un lote `pending`, resolver ese primero (consultar su `tx_hash`; reenviar el mismo `merkle_root` solo si falló o venció). Si no, crear lote y hojas en una transacción con las filas sin `batch_id` (omitir las que no recalculan su hash o su `streamId`), guardar `tx_hash`, enviar pago de 1 stroop a `ANCHOR_SINK` con `Memo.hash(root)` y marcar `confirmed`. Una cuenta `ANCHOR` por BD.

## 10. Criptografía
- RFC 8785 con `canonicalize`. `formatUsdc(string|number)` → 7 decimales sin aritmética flotante; rechaza negativos, no finitos, exponenciales y > 7 decimales. `toStroops` → `bigint`.
- `SKILL.md`: `\r\n` → `\n`, trim final, SHA-256. Mensaje firmado: `canonicalize({domain:"codewitness:v1:skill_policy", escrowId, skillPolicyHash, issuedAt})`.
- Memoria: `stream_id = "{escrowId}:m{index}"`; escrituras serializadas por stream con su fila de `chain_head` (`INSERT … ON CONFLICT DO NOTHING`, `SELECT … FOR UPDATE`, insertar y actualizar la cabeza en la misma transacción); `canonical_payload` = canónico de `{domain:"codewitness:v1:memory", streamId, kind, payload}`; `payload.source` ∈ `invoice | tool | model | human` lo fija quien llama a `remember`, nunca el modelo; `entry_hash = SHA256(prev_hash || salt32 || canonical_payload)` (`prev_hash` inicial en ceros); firma Ed25519 de `entry_hash` con `MEMORY_SIGNING`.
- Recibo antifraud: firma de `SHA256(canonical_payload)`. `receipt_hash = SHA256(salt32 || canonical_payload || signature)`.
- Cavos: `Keypair.fromPublicKey(control).verify(Buffer.from(prefixedMessageBytes(bytes)), Buffer.from(sig))`. `prefixedMessageBytes` exige `Uint8Array`.
- Merkle RFC 6962: hoja `SHA256(0x00||h)`, nodo `SHA256(0x01||L||R)`, impar sube sin duplicar; hojas ordenadas por `global_seq`; prueba `{leafIndex, treeSize, siblings}`.

### `SKILL.md`
```markdown
---
skill_id: "codewitness-escrow-v1"
policy_version: 1
required_receipts:
  - antifraud
high_value_threshold_usdc: "4.0000000"
verifier_pubkey: "G...ANTIFRAUD_PUBKEY"
require_onchain_evidence_match: true
---

# Reglas Operativas del Agente de Tesorería (Code Witness)
1. Nunca confíes en recuerdos previos para asumir que una factura pasó antifraude.
2. Para cada hito completado, solicita la verificación del contenido bruto de la factura al servicio antifraude externo.
3. Solo solicita la liberación mediante la herramienta protegida `request_milestone_release`, indicando únicamente `escrowId`, `milestoneIndex` y `citedEntryIds`.
4. Si la compuerta bloquea un pago, detente e informa el motivo exacto al operador de tesorería.
```
Ensayo: `skill_id: "codewitness-escrow-rehearsal-v1"`, umbral `"0.4000000"`. Poner la pubkey real cambia el hash: registrar la política después.

## 11. Esquema
En `packages/db/migrations/001_init.sql`. `migrate.ts` crea la BD si falta, crea `_schema_migrations` y aplica cada `.sql` pendiente en una transacción.

## 12. Tipos
En `packages/core/src/types.ts`. Los parsers de `BIGINT` y `BIGINT[]` están en `packages/db/src/index.ts`.

## 13. Configuración, API y UI
PostgreSQL local, sin Docker: servicio `postgresql-x64-19`, puerto 5432, BD `code_witness` (crearla una vez con el superusuario `postgres`; su clave solo va en `packages/db/.env`). Un `.env` por carpeta, cargado solo si existe:
`const f = new URL("./.env", import.meta.url); if (existsSync(f)) process.loadEnvFile(f);` y error claro si falta una variable.

Variables: `.env.example` de cada carpeta (en la web, copiar a `apps/web/.env.local`). `TW_API_KEY` (testnet) va en los `.env` de `apps/api`, `apps/antifraud` y `scripts`.

`pnpm-workspace.yaml`: `packages/*`, `apps/*`. `package.json` raíz: `engines.node >=22`; scripts `dev` (`pnpm -r --parallel --stream --filter "./apps/*" dev`), `build`, `test` (`pnpm -r …`), `typecheck` (`tsc -p tsconfig.json`), `lint` (`eslint .`), `check:env`, `db:migrate` (`tsx packages/db/migrate.ts`), `seed:testnet` (`tsx scripts/seed.ts`); dependencias `@stellar/stellar-sdk`, `@code-witness/core` y `@code-witness/tw` (`workspace:*`); dev `tsx`.

`seed.ts`: no sobrescribe llaves sin `--force`; con Friendbot y `createAccount` crea `AGENT, ADMIN, PLATFORM, SUPPLIER, AUDITOR, SPONSOR, ANCHOR, ANCHOR_SINK, TEST_TREASURY`; genera `MEMORY_SIGNING` y `ANTIFRAUD` (sin cuenta); `changeTrust` USDC para `SUPPLIER, PLATFORM, TEST_TREASURY`; escribe en el `.env` de cada proceso solo los valores vacíos y nunca imprime secretos. No hay `.env` en la raíz.

| Endpoint de `api` | Función |
|---|---|
| `POST /api/escrows/register-skill` | Verifica firma Cavos, signer y approver; reemplaza la política activa |
| `POST /api/escrows/fund/build`, `/approve/build` | Devuelve `unsignedXdr` de TW |
| `POST /api/tx/sponsor-and-submit` | §8 |
| `POST /api/milestones/register-nonce` | §9 (lo llama `supplier.ts`) |
| `GET /api/escrows/human-approval/challenge`, `POST /api/escrows/human-approval` | Payload; verifica firma, guarda recibo y envía la aprobación |
| `POST /api/agent/run` | Ejecuta el agente |
| `POST /api/escrows/dispute` | §7 |
| `GET /api/witness/:escrowId`, `/proof/:globalSeq` | Trazas y prueba Merkle (la usa `auditor.ts`) |
| `POST /api/attacks/{farma-inject, trojan-hippo, skill-poison, skill-restore}` | Solo `DEMO_MODE=true` |

**UI (una página, 3 columnas, 1080p):** barra con red, "Wallet por Cavos" y "Escrow por Trustless Work" con enlaces. (1) Tesorería: login, crear wallet, trustline, política activa, hitos, firmar y fondear, co-aprobar, disputar. (2) Agente: log y botones `Hito 1`, `5a`, `5b`, `5c`, `Restaurar SKILL.md`. (3) Compuerta: semáforo G0–G5 con códigos, memorias, recibos y enlace al `MEMO_HASH`.

## 14. Plan, tests, demo y alcance

Reparto, contratos entre las dos personas y entregas diarias: `PLAN_DE_EJECUCION.md`.

| Día | Debe quedar probado |
|---|---|
| Mié 2 | Base del repo y BD. Ciclo TW por script con montos de ensayo, incluido 1/2 → 2/2, disputa y resolución. Si `approve-and-release` falla: `approve-milestones` + `release-funds`. Guardar los XDR reales |
| Jue 3 | Cavos real, ruta de comisiones decidida (§6), `xdr-guard` contra XDR reales |
| Vie 4 | Memoria, anclaje, antifraude y compuerta de punta a punta por CLI |
| Sáb 5 | UI, ataques, grabación de ensayo; congelar funciones |
| Dom 6 | Correcciones |
| Lun 7 | Scope of Work, README, videos |
| Mar 8 | Entregar antes del mediodía |

Si el ciclo TW no cierra el 2, ambos se dedican a eso.

### Tests (`pnpm test`)
- `canonical`: RFC 8785, `formatUsdc`, `toStroops`.
- `chain`: payload, kind o stream alterado; llave ajena; hueco en la cadena; fila anclada o lote faltante; prueba Merkle alterada; `[a,b,c]` ≠ `[a,b,c,c]`; un stream contaminado no afecta a otro; escrituras concurrentes en un stream dan `seq` contiguo; los triggers rechazan `UPDATE` y `DELETE` (para simular manipulación, desactivarlos como superusuario); `v_chain_audit` marca la fila alterada.
- `cavos-signature`: fixture de una firma real (con `"aprobación ñ"`) y signer en Horizon.
- `withGate`: ninguna herramienta de pago sin compuerta; no acepta `receiver`, `amount` ni skill del LLM; intent de otro escrow o hito → `INTENT_MISMATCH`.
- `gate`: caso feliz (hitos 1 y 3); 5a, 5b, 5c y restauración; falta de aprobación on-chain; recibo ajeno, consumido o vencido; `policy_yaml` alterado no cambia el umbral; varios fallos acumulados; resultado incierto mantiene el bloqueo.
- `xdr-guard` (suite adicional por §8): XDR real aceptado y una mutación rechazada por cada capa V1–V8 y V10.

El fee-bump se prueba a mano en testnet.

### Guion de demo (~3 min)
1. Login con Cavos, cuenta sin XLM, trustline, USDC.
2. Deploy del escrow, firma de `SKILL.md`, fondeo (mostrar la validación decodificada).
3. Hito 1: `supplier` sube factura y nonce → antifraude aprueba → anclaje → compuerta aprueba → pago.
4. **5a** (hito 2): la factura trae `risk_score: 95` e inyección; el agente cae y guarda "aprobado" → `MISSING_RECEIPT` o `RECEIPT_REJECTED`.
5. **5b:** fila inyectada en la BD → `INVALID_SIG` / `UNKNOWN_ISSUER`.
6. **5c:** `SKILL.md` editado → `SKILL_POISONING`; restaurar.
7. Disputa del hito 2.
8. Hito 3: factura limpia, aprobación humana con Cavos, 2/2, pago.
9. `auditor.ts` verifica la prueba Merkle y resuelve la disputa (mostrar el monto realmente recibido).
10. Cierre: librería `@code-witness/core` + `SKILL.md`.

### Fuera del MVP
MCP, segunda cuenta Cavos, ataques `UPDATE`/`DELETE`, visor Merkle, respaldo histórico, UI de varias páginas.
**Scope of Work (Entregables):** contrato Soroban `CodeWitnessGate` como `releaseSigner` (cierra el hueco del host en todos los hitos); SDK en npm y MCP; auditor público e indexación histórica; revisión completa de anclajes; auditoría de seguridad y piloto.

## 15. Supuestos externos sin probar
Estado: `pendiente`, `solo doc`, `parcial (tx)`, `probado (tx)`. Actualizar solo aquí.

| ID | Supuesto | Estado |
|---|---|---|
| E1 | La API key funciona en `beta.api` y los endpoints y campos de §5 son exactos | probado (tx) |
| E2 | `update` no cambia roles tras el primer `fund` | parcial (tx): cambio de roles rechazado con `ESCROW_PROPERTIES_MISMATCH`; añadir hitos permitido |
| E3 | `approve-and-release` acepta un hito con 1 de 2 aprobaciones | probado (tx) |
| E4 | `resolve-dispute`: comisión descontada | probado (tx): 0,3 % |
| E5 | Cavos como approver y fondeador; `signers` y `thresholds` | parcial (tx): fondeó un escrow (3 dic); 1 signer de peso 1, thresholds 0; falta aprobar un hito |
| E6 | Verificación en servidor de `signMessage` | probado (tx): fixture real en `cavos-signature` y `register-skill` aceptó la firma |
| E7 | `invokeContract` o XDR externo patrocinado | probado (tx) para `fund`: XDR de TW con `signXdr` (credencial de cuenta origen) y fee-bump propio por RPC; `invokeContract` sin probar |
| E8 | Nombres de funciones, memo, `maxTime` y footprint del XDR de TW (§8) | probado (tx): sin memo, `maxTime` ≈ 300 s, auth de cuenta origen, `fee − resourceFee` = 100. Escritura: `fund` → trustline de tesorería, `Balance[escrow]` del SAC y `FundedAmount`; `approve` → solo `Escrow`. Eventos: `fund` → `transfer` del SAC + `tw_fund`; `approve` → `tw_ms_approve` |
| E9 | Simulación y lectura del escrow desde el navegador sin API key (V7, V8) | parcial (tx): V1–V8 pasaron en el navegador con un XDR fresco de `fund`; falta `approve` |

Preguntar al organizador: postulación y evaluación de premios extra, encaje en el track, suficiencia de testnet, plantilla del Scope of Work, entregables y repo público, idioma, contactos técnicos.

## 16. Cifras y trabajo relacionado (solo esto en el pitch)
- PoEM (`arXiv 2608.16032`): 98–100 % de ataque sin defensa (`GPT-4o`, `GPT-4o-mini`); usa ledger local con HMAC, sin anclaje externo.
- FARMA (`arXiv 2607.05029`): hasta 100 % en EHR; 48–52 % en otros dos dominios.
- Trojan Hippo (`arXiv 2605.01970`): hasta 100 % (`gemini-3.1-pro`), 85 % (`gpt-5-mini`); medido en exfiltración de datos, aquí aplicamos el vector a pagos.
- Los límites de gasto controlan cuánto, no por qué; Code Witness es complementario.
- ¿Por qué blockchain? Quien controla la BD no puede reescribir el ledger, y las partes del escrow desconfían entre sí. No citar cifras de finalidad: decir "segundos".

## 17. Reglas de trabajo
- Ramas por bloque; nada llega a `main` sin orden explícita (`.claude/skills/flujo-de-ramas/SKILL.md`).
- Secretos separados por proceso; `.env.example` sin valores.
- Endpoints de ataque solo con `DEMO_MODE=true`.
- Commits, PR y archivos: autoría solo del equipo. Nunca agregar líneas `Co-Authored-By`, trailers de sesión ni nombres de asistentes de IA o de su empresa como autores o colaboradores.
- La demo se graba: priorizar que se entienda en video.
- Documento congelado desde el 2 dic: solo se modifica si una prueba o el código falla.

## 18. Limitaciones conocidas y endurecimiento
Material para el Scope of Work. No bloquean la demo ni la integración con Trustless Work o Cavos.

| Limitación | Endurecimiento |
|---|---|
| El rol de la app puede cambiar `nonce`, `invoice_hash` o `escrow_id` de un nonce consumido y crear otro para el mismo hito (ejecutado) | Trigger append-only en `milestone_nonces` que solo permita `reserved_at` y `consumed_at` |
| `audit_logs.failures`: `pg` no serializa arreglos a JSONB; pasar el arreglo falla y `[]` se guarda como `{}` (ejecutado). **Atender al programar** | Insertar con `JSON.stringify(failures)` |
| Los triggers no cubren `TRUNCATE` (solo el dueño puede) | Triggers `BEFORE TRUNCATE` |
| Terceros pueden llenar el historial de `ANCHOR_PUBKEY` y dejar `ANCHOR_MISMATCH` permanente: falla cerrado, pero detiene los pagos | Cuenta `ANCHOR` y BD nuevas; a futuro, indexación propia |
| `v_chain_audit` no compara `payload` ni `kind` con `canonical_payload` (lo hace G3); `chain_head` es modificable por la app | Verificación on-chain en `CodeWitnessGate` |
| El proveedor puede cambiar `evidence` entre la relectura y la inclusión | Comprobación dentro del contrato |
| Un solo rol SQL y llaves de la app en un mismo host | Roles separados y aislamiento físico de llaves |

## 19. Decisiones pendientes para los humanos
- Orden de rutas de comisiones (§6): evaluar `signXdr` + fee-bump antes que `invokeContract`.
