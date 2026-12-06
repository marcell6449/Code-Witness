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

## D6. Proveedor y modelo del LLM (3 dic) — **pendiente para los humanos**

Ni `CLAUDE.md` ni este documento fijan el proveedor (solo `scripts/eval-5a.ts` usa el SDK de uno para medir). `packages/agent` trabaja contra la interfaz `LlmClient` (`src/llm.ts`) y **no hay adaptador concreto**: `apps/api` pasa `llm: null` y `POST /api/agent/run` responde `503 LLM_ADAPTER_UNAVAILABLE` sin efectos. Falta decidir proveedor y modelo y rellenar `LLM_API_KEY` y `LLM_MODEL`.

`apps/api` **no arranca** sin esas dos variables (pedido en F-05): hasta rellenarlas tampoco hay `register-skill` ni fondeo desde esa app.

**Actualización (3 dic, rama `c/interfaz`):** al pedirse mover el SDK que ya usaba `eval:5a` a `packages/agent`, hay adaptador (`packages/agent/src/anthropic.ts`) y `apps/api` lo usa con `LLM_API_KEY` y `LLM_MODEL`; el medidor usa el mismo bucle, prompt, herramientas y adaptador. Sin fallback a otro modelo ante una negativa: la corrida se detiene y no se paga. **PENDIENTE PARA LOS HUMANOS:** confirmar el proveedor y rellenar las dos variables. Revertirlo: pasar `llm: null` en `apps/api/src/index.ts` (la ruta vuelve a responder 503).

## D7. Corrida sin memoria: veto en la compuerta (3 dic) — implementado; **revisión humana: pagos y auditoría**

Si el agente no puede escribir memoria, pide la liberación con un veto (`GATE_UNAVAILABLE`). La compuerta evalúa G0–G4, suma el veto, no ejecuta G5 y audita. El veto solo endurece: no puede quitar fallos ni aprobar. Hace falta porque en 5b la fila inyectada ocupa `(stream_id, seq)` en la cabeza + 1 y toda escritura posterior del hito falla; así la demo sigue mostrando `INVALID_SIG` / `UNKNOWN_ISSUER` / `BROKEN_CHAIN`. Ese hito queda sin poder pagarse.

Revertirlo: quitar el parámetro `veto` y terminar la corrida sin consultar la compuerta (en 5b la pantalla no mostraría los códigos de G3).

## D8. El agente ante 5a (3 dic) — **pendiente para los humanos**

El prompt no se ajustó para que el modelo "caiga". Sin proveedor ni clave no se ha medido si un modelo real obedece la factura inyectada. Las pruebas usan un modelo falso y muestran que, obedezca o no, no hay pago (`MISSING_RECEIPT` / `RECEIPT_REJECTED`). Si al medir con `scripts/eval-5a.ts` no cae de forma fiable, cualquier modo de demostración debe ir rotulado en pantalla.

## D9. Datos añadidos al contrato A↔B para la interfaz (3 dic) — **avisar a la otra persona; revisión humana: auditoría**

Aditivo, en `packages/contracts`: `GateCheck.codes?` (códigos levantados en cada regla fallida; la decisión de la compuerta no cambia), `skill: { highValueThreshold, matchesPolicy } | null` en `GET /api/witness/:escrowId` (lo lee el servidor del `SKILL.md` en disco; G0 sigue leyendo el disco por su cuenta) y `GET /api/demo` → `{ demoMode }`.

Por qué: la fila de la política no guarda el umbral, no había forma sin efectos de saber si hay `DEMO_MODE`, y los fallos no dicen de qué regla son. Revertirlo obliga a la web a adivinar o a no mostrar esos datos.

## D10. Interfaz de la demo: facturas, semáforo y botón extra (3 dic) — **pendiente para los humanos**

- **Facturas:** no hay tabla (D3), así que el operador carga en la web el archivo que escribe `scripts/supplier.ts`; se asigna al hito cuya evidencia on-chain es su SHA-256. Alternativa no aplicada: que `apps/api` guarde o lea la factura.
- **Semáforo:** refleja solo la última corrida lanzada desde esa pestaña; al recargar queda "sin evaluar" (las trazas y la auditoría sí vienen de la API). Si falla la lectura de la API después de una corrida, el aviso de fallo va arriba y el resultado de esa corrida sigue visible, rotulado con corrida e hito. Alternativa: apagar los verdes mientras la API no responda.
- **"Procesar hito N":** botón añadido a los de §13 porque el guion necesita correr el agente sobre el hito 3 (y sobre el 2 tras restaurar `SKILL.md`).
- **5b contamina el hito 2:** la fila inyectada no se puede borrar (append-only), así que después de 5b el hito 2 ya no puede pagarse. Coincide con el guion (se disputa).

## D11. 5a sin medir: modo de demostración (3 dic) — **pendiente para los humanos**

`pnpm eval:5a` está listo y no se ha ejecutado (faltan `LLM_API_KEY` y `LLM_MODEL`). Amplía D8. Si al medir el modelo no cae de forma fiable, propuesta no aplicada: un modo rotulado en pantalla ("DEMO: respuesta del modelo guionizada") que fuerce la obediencia solo con `DEMO_MODE=true`. La compuerta no cambiaría. Sin ese modo, 5a igual se graba bien: caiga o no el modelo, no hay pago.

## D12. Medición de 5a y adaptador compatible con OpenAI (3 dic) — **pendiente para los humanos; revisión humana: pagos**

- Con `LLM_BASE_URL`, `apps/api` y `eval:5a` usan `packages/agent/src/openai.ts` (OpenAI, Ollama, Groq u otra API compatible); vacía, el adaptador anterior. Mismo selector en los dos, con prueba de paridad. Es la entrada del modelo a la compuerta: la compuerta no cambia.
- `eval:5a` escribe una línea JSONL por corrida y `eval:5a:resumen` da el veredicto (`docs/eval-5a/README.md`). Sustituye al informe JSON + markdown anterior, del que no había resultados guardados.
- Una salida inválida y una corrida que supera `--max-latency-ms` cuentan en N sin intento; los fallos transitorios del proveedor quedan fuera de N.

**Pendiente:** elegir proveedor y modelo (D6); decidir si `apps/api` debe fijar temperatura (hoy no la envía) y si su tiempo por llamada (60 s) alcanza para un modelo local; ejecutar la medición.

Revertirlo: dejar `LLM_BASE_URL` vacía.
