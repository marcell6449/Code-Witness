# Decisiones de implementación

Complementa `CLAUDE.md` (que manda). Cada entrada: decisión, evidencia y qué la revertiría.

## D1. `release-funds` no se implementa (3 dic)

**Decisión:** no hay cliente ni ruta para `POST /escrow/multi-release/v2/release-funds`. Los pagos usan solo `approve-and-release-milestones`, firmado por `AGENT` (approver y `releaseSigner`) desde `ActionGate` (G5).

**Por qué:** CLAUDE.md §14 (mié 2) lo dejaba como respaldo: "Si `approve-and-release` falla: `approve-milestones` + `release-funds`". No falló. E3 quedó en **probado (tx)** (§15).

**Evidencia** (`packages/core/test/fixtures/rehearsal/run.json`, escrow `CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`, testnet, 2 dic):

| Paso | Caso | Tx |
|---|---|---|
| `approve-and-release-1` | hito 1, `approvalsTarget: 1`: el agente aprueba y libera (1/1) | [`57afb8ba…ef50`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) |
| `approve-milestones-3` | hito 3, `approvalsTarget: 2`: aprueba la tesorería (1/2) | [`17b16ac4…0223`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) |
| `approve-and-release-3` | hito 3: el agente aprueba y libera (2/2) | [`513ceae9…58f6`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6) |

Los XDR están en `packages/core/test/fixtures/rehearsal/approve-and-release-{1,3}.xdr`.

**Qué la revertiría:** que `approve-and-release-milestones` empiece a fallar en testnet con la escala `final` (3/3/4) o con la tesorería Cavos como segundo aprobador. Entonces: `approve-milestones` del agente + `release-funds` del `releaseSigner`, ambos dentro de G5 (reserva, `tx_hash` antes de enviar, incierto → bloqueo).

## D2. Disputa: qué es `alertId` (3 dic) — **pendiente de confirmar por los humanos**

CLAUDE.md §7 fija `reason = <alertId>|<merkleRoot>` pero no define `alertId`. Implementación (`apps/api/src/dispute/open-dispute.ts`):

- `alertId` = `id` del **último** registro de `audit_logs` del hito con `action = 'release'` y `result = 'blocked'` (el último bloqueo de la compuerta). Si el hito nunca se bloqueó, la disputa se rechaza con `NO_ALERT` (409): no hay alerta que respalde la disputa.
- `merkleRoot` = raíz del lote **confirmado** más reciente que contiene una memoria o un recibo de ese hito, leída después de `anchorNow()`. Si el anclaje falla → `ANCHOR_FAILED`; si ninguna fila del hito está anclada → `NOT_ANCHORED`. En ambos casos no se disputa.
- Firma `AGENT` (approver; los resolvers no pueden abrir disputas, §5). El XDR de TW se valida con `checkDisputeXdr` (forma del XDR real del ensayo) antes de firmar.
- Una disputa previa del hito en `escrow_actions` con estado `submitting`, `uncertain` o `success` bloquea otra (`DISPUTE_PENDING`): una persona revisa el hash en la red. Una disputa enviada o incierta se cierra con `scripts/resolve-uncertain-dispute.ts --escrow C... --milestone N --alert <alertId> [--apply]` (**revisión humana: auditoría**): consulta la tx guardada en RPC y Horizon y la marca `success` (incluida) o `failed` (falló, o venció su `maxTime` sin incluirse), con registro en `audit_logs`; ante duda no cambia nada.

Suposición del script, **pendiente para los humanos**: no define `alertId`; lo recibe como parámetro y solo exige que coincida con el de la `reason` ya firmada (`<alertId>|<merkleRoot>`). Si el equipo cambia la definición, el script sigue valiendo.

Pregunta para los humanos: ¿se acepta disputar un hito sin bloqueo previo (p. ej. con `alertId` vacío)?

## D3. Factura del proveedor (3 dic)

`scripts/supplier.ts` guarda `invoiceRaw` en `scripts/out/invoice-<escrowId>-m<N>.json` (ignorado por git) y lo imprime. No hay tabla de facturas: `POST /api/agent/run` la recibe en el cuerpo (`invoiceRaw`) y antifraude recalcula su hash contra el nonce.

## D4. Suites PostgreSQL sin `TEST_DATABASE_URL` (3 dic) — **pendiente para los humanos**

Hoy `packages/db` carga su `.env` en el script `test` y, si falta la variable, omite las suites PG imprimiendo `PG_TESTS_SKIPPED` por cada una (`node --test` las cuenta como `skipped 0`).

Propuesta **no aplicada**: que sin la variable las suites **fallen**, salvo `SKIP_PG_TESTS=1`. A favor: una corrida en verde garantiza que PG se probó. En contra: quien no tenga PostgreSQL necesita la variable de escape para `pnpm test`.

Precarga: `test/load-env.ts` en lugar de `--env-file-if-exists`, porque esa opción se añadió en Node 22.9 y el proyecto declara `>=22`; la precedencia es la misma (gana el entorno).

## D5. Reserva huérfana en G5 (3 dic) — implementado; **revisión humana: pagos**

Si el proceso cae, o `recordAction` falla, después de reservar, la reserva queda sin fila en `escrow_actions` y sin hash. La compuerta no cambia (el hito queda bloqueado). `scripts/resolve-reservation.ts` ahora la reconoce (`scripts/lib/orphan-reservation.ts`):

- **Consume** si el hito ya figura liberado en el escrow.
- **Libera** solo si: el escrow se leyó y el hito no está liberado; el ledger de RPC y el de Horizon pasaron la reserva en más de 900 s (maxTime del XDR de TW ≈ 300 s, E8); y Horizon, agotado desde la reserva, no tiene ninguna tx exitosa con origen `AGENT` que no esté registrada en `escrow_actions` (los pagos del propio hito no cuentan como explicación).
- En cualquier otro caso **mantiene el bloqueo**. Sin `--apply` solo informa. Al aplicar, bloquea la fila del nonce y no toca nada si la reserva cambió.

**Pendiente para los humanos:** ¿se acepta este criterio? Alternativa no aplicada: que la compuerta libere sola cuando falla `recordAction` (nada se envió), lo que cambia G5.
