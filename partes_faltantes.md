# Partes faltantes (software y pruebas automatizadas)

Auditoría del 3 dic 2026 contra `validacion_funcional.txt`. Solo lista lo que falta programar o probar. Lo humano o externo (Cavos real, testnet, LLM, videos, Scope of Work) queda fuera.

## Base de la auditoría

- **Rama de referencia:** `c/revision-final` @ `7daaa6b`. Contiene 34 de las 41 ramas remotas. Las otras 7 tienen commits propios y se revisan en F0.
- **Evidencia sobre una copia limpia de esa punta:**

| Comprobación | Resultado |
|---|---|
| `pnpm typecheck` · `pnpm lint` · `pnpm build` | exit 0 · exit 0 · exit 0 |
| `pnpm -r test` + `pnpm test:scripts` (sin BD) | 1056/1056: core 384, db 4, web 154, agent 86, tw 19, antifraud 12, api 180, scripts 217 |
| Suites PostgreSQL en una BD temporal recién migrada | **db 22/23 (1 falla)** · api `agent-witness.pg` 18/18 |
| Fallo de db | `anchor.pg.test.ts` › "crea el lote con las filas sin batch_id…": `duplicate key … anchor_batch_leaves_global_seq_key (global_seq)=(3)`. Lo provoca `dispute.pg.test.ts`, que corre en paralelo y deja hojas huérfanas |

**Sobre lo verificado:** C01–C38 están implementados en la punta, salvo lo que se lista abajo. La compuerta G0–G5, el patrocinio con fee-bump, xdr-guard V1–V10, la web con Cavos y la disputa están montados en `apps/api/src/index.ts`.

---

## F0. Código que existe en otras ramas pero no en la punta

| Rama | Commits fuera de la punta | ¿Hace falta? |
|---|---|---|
| `c/correcciones-d` | 8 | **Sí, crítico** (ver F1) |
| `c/desviaciones` | 1 (solo CLAUDE.md §7) | Documentación; se fusiona sin conflictos |
| `b/hardening-y-tests` | 20 (línea paralela de B, anterior a `c/*`) | No en bloque: la superan `c/pendiente-b`, `c/agente` y `c/interfaz`, y choca en 25+ archivos. Solo se rescata F6 |
| `main`, `c/entregables` | 1 y 2 (README) | Documentación |
| `integracion/1-parcial`, `a/extra-skill-desarrollador` | 2 y 1 | No. Están registradas en `.progreso/RAMAS-DESCARTADAS.md` |

---

## F1. [CRÍTICO] Integrar `c/correcciones-d` en la punta

**Por qué:** sin esta rama, la suite de PostgreSQL de la punta falla (criterio C04). Además, la punta no tiene la salida segura de una reserva huérfana (C15) ni el cierre de una disputa incierta.

**Módulos que faltan en la punta** (están en `c/correcciones-d`):

| Archivo | Qué aporta |
|---|---|
| `packages/db/test/pg-cleanup.ts`, `pg-cleanup.pg.test.ts` | Cada suite borra lo que inserta. Solo en una BD que termine en `_test`, con el superusuario y los triggers desactivados solo dentro de esa transacción |
| `packages/db/test/load-env.ts`, `pg-env.ts`, `pg-env.test.ts`; `packages/db/package.json` | Carga `packages/db/.env`; `--test-concurrency=1`; aviso `PG_TESTS_SKIPPED` por suite omitida |
| Cambios en `anchor`, `dispute`, `gate-store`, `memory` y `receipts.pg.test.ts` | El lote manual de la prueba de disputa marca su recibo en la misma transacción y no deja hojas huérfanas |
| `packages/db/src/reservation.ts` (+44), `packages/db/test/reservation.pg.test.ts` | Detecta reservas sin fila en `escrow_actions` |
| `scripts/lib/orphan-reservation.ts`, `scripts/resolve-reservation.ts` (reescrito) | Reserva huérfana: consume si el hito figura liberado; libera solo si el escrow se leyó, RPC y Horizon superan por 900 s el momento de la reserva y no hay tx de AGENT sin explicar; si no, sigue bloqueada |
| `scripts/resolve-uncertain-dispute.ts`, `scripts/lib/dispute-close.ts`, `packages/db/src/dispute.ts` (+24) | Cierra una disputa enviada o incierta: consulta por hash (RPC y Horizon), marca `success` o `failed` en una transacción y lo audita; si duda, no toca nada; `alertId` debe coincidir con la `reason` firmada |
| `scripts/lib/scale-check.ts`, `scripts/check-env.ts` | `check:env` exige que coincidan `DEMO_SCALE`, el umbral del SKILL.md y `NEXT_PUBLIC_SKILL_POLICY_HASH` |
| `apps/antifraud/.env.example`, `scripts/lib/env-check.ts` | `RISK_LIST` declarada y opcional |
| Cambios en `packages/core/test/gate-fixture.ts` y `gate.test.ts` | Casos de compuerta para la reserva huérfana |

**Conflictos previstos** (`git merge-tree`):
- `apps/api/.env.example`: conservar `LLM_*` de la punta y quitar `ESCROW_CONTRACT_ID`, como hace `c/correcciones-d`.
- `scripts/lib/env-check.ts`: unir las reglas de LLM de la punta con `RISK_LIST` opcional y `scale-check`.
- `docs/decisiones.md`: conservar D4–D5 y D6–D12.

**Criterios de aceptación:**
1. Typecheck, lint y build terminan con exit 0.
2. Con `TEST_DATABASE_URL` y `MIGRATE_DATABASE_URL` sobre una BD `_test` recién migrada, `pnpm test` da 0 fallos y 0 omitidas. Se corre **dos veces seguidas** sobre la misma BD y al final quedan 0 filas de prueba en las 9 tablas.
3. `agent-witness.pg.test.ts` sigue en 18/18 (usa su propio esquema; confirmar que la limpieza no lo afecta).
4. Las pruebas de reserva huérfana y de `dispute-close` fallan si se revierte su módulo (prueba de mutación).

---

## F2. [CRÍTICO, prueba exigida por §14] `v_chain_audit` marca la fila alterada

**Hoy:** solo existe el caso negativo, "no marca filas del stream honesto" (`packages/db/test/memory.pg.test.ts:67`). No hay prueba de que la vista detecte una manipulación.

**Archivo:** `packages/db/test/memory.pg.test.ts`, o un nuevo `chain-audit.pg.test.ts`. Usa el superusuario (`MIGRATE_DATABASE_URL`) y la guarda `_test` de `pg-cleanup.ts` (F1).

**Especificación:** escribir un stream de 3 entradas con `MemoryWriter` y, para cada caso, abrir una transacción como superusuario:
- `ALTER TABLE memory_entries DISABLE TRIGGER trg_memory_append, trg_memory_once`
- aplicar la alteración
- reactivar los triggers
- consultar `v_chain_audit`

| Caso | Alteración | Esperado en `v_chain_audit` |
|---|---|---|
| a | `canonical_payload` de la fila 2 | `hash_ok = false` solo en esa fila |
| b | `prev_hash` de la fila 3 | `link_ok = false` en la fila 3 |
| c | `stream_id` de la fila 2 movido a otro hito | `context_ok = false` |
| d | `chain_head.last_hash` cambiado (el rol de la app puede, §18) | `head_ok = false` en la última fila |
| e | todas las filas del stream borradas | fila sintética con `head_ok = false` (stream vaciado) |

**Aceptación:**
- Cada caso marca exactamente la fila esperada y ninguna del otro stream.
- La prueba falla si se quita la columna correspondiente de la vista (mutación sobre `001_init.sql` en una BD temporal).

---

## F3. [CRÍTICO, prueba exigida por §14] `policy_yaml` alterado no cambia el umbral

**Hoy:** la compuerta no lee `policy_yaml`, así que el diseño ya cumple. Pero no hay ninguna prueba que lo fije, y una regresión pasaría sin que nadie la note.

**Archivo:** `apps/api/test/agent-witness.pg.test.ts`. Usa la compuerta real con PostgreSQL y los dobles de `agent-world.ts`.

| Caso | Preparación | Esperado |
|---|---|---|
| a | Política registrada. `UPDATE skill_policies SET policy_yaml = jsonb_set(policy_yaml, '{high_value_threshold_usdc}', '"1000.0000000"')`. Hito de alto valor (≥ umbral del disco) sin recibo humano ni aprobación on-chain | Sigue bloqueado con `MISSING_RECEIPT` y `MISSING_ONCHAIN_APPROVAL` |
| b | Umbral de `policy_yaml` bajado a `"0.0000001"` y `required_receipts` alterado. Hito bajo el umbral del disco, solo con recibo antifraude | Paga; no exige `human_approval` |
| c | Fila de política intacta y SKILL.md del disco con otro umbral | `SKILL_POISONING` (el hash del disco cambia), no un umbral distinto |

**Aceptación:**
- Los tres casos pasan.
- Si `snapshotLoader` leyera el umbral de `policy_yaml` (mutación), fallan a y b.

---

## F4. [IMPORTANTE] Pruebas de G0 en la propia compuerta

**Hoy:** las condiciones de G0 se prueban al registrar la política (`register-skill.test.ts`, 26 casos). En la compuerta, en cambio, solo se prueba 5c (SKILL.md del disco). Si la política cambia después de registrarla (signer retirado en Horizon, tesorería quitada de approvers, fila editada), `checkPolicy` no tiene pruebas propias.

**Archivo:** `packages/core/test/gate.test.ts`, con la foto base de `gate-fixture.ts`.

| Caso | Mutación de la foto | Código esperado | Además |
|---|---|---|---|
| 1 | `policy = null` o política de otro escrow | `SKILL_POISONING` | G5 skipped |
| 2 | tesorería fuera de `approvers` | `UNKNOWN_ISSUER` | |
| 3 | `signers` sin la clave de control, o con peso 0 | `UNKNOWN_ISSUER` | |
| 4 | `signature` de otro mensaje o sin prefijo Cavos | `UNKNOWN_ISSUER` | |
| 5 | `signedPayload` con otro `escrowId` u otro `skillPolicyHash` | `SKILL_POISONING` | |
| 6 | `signedPayload` no canónico o con otro `domain` | `SKILL_POISONING` | |
| 7 | YAML del disco con `verifier_pubkey` ajena (y política registrada con ese disco) | `UNKNOWN_ISSUER` | |
| 8 | G0 falla en un hito de alto valor sin recibo humano | Solo `MISSING_RECEIPT` de antifraude, si falta | No aparece `MISSING_ONCHAIN_APPROVAL` (lo dependiente del YAML queda sin evaluar) |

**Aceptación:**
- Un caso por conducta, cada `assert` con su mensaje.
- `checks[0]` (G0) en `fail` con el código esperado.
- Ningún pago (`payment.reserve` nunca llamado).

---

## F5. [IMPORTANTE, requiere decisión D4] `pnpm test` no debe dar verde si omite PostgreSQL

**Hoy:** sin `TEST_DATABASE_URL`, cinco suites de db y `agent-witness.pg` se omiten y `pnpm test` sale con exit 0. Las conductas de C04, C14, C17 y C21 quedan sin probar sin que nadie lo vea.

**Especificación** (propuesta en `docs/decisiones.md` D4 de `c/correcciones-d`):
- Si falta la variable, cada suite `*.pg.test.ts` **falla**, salvo con `SKIP_PG_TESTS=1` explícito.
- Al omitirse, imprime `PG_TESTS_SKIPPED`.

**Archivos:** `packages/db/test/pg-env.ts` (F1), `apps/api/test/agent-witness.pg.test.ts`.

**Aceptación:**
- Sin variables: exit ≠ 0 con un mensaje claro.
- Con `SKIP_PG_TESTS=1`: exit 0 y el aviso impreso.
- Con la BD de pruebas: todas corren.

---

## F6. [MENOR] Endurecer el mapeo de respuestas de Trustless Work (rescate de `b/hardening-y-tests`)

**Archivos:** `packages/tw/src/response.ts`, `escrow-ops.ts`, `client.ts` y `packages/tw/test/client.test.ts`.

**Especificación:**
- `contractId` del deploy y de `send-transaction` validado con `^C[A-Z2-7]{55}$`. Si no cumple, `TW_MALFORMED_RESPONSE` en el build y `UNKNOWN` en el envío.
- `roles`: `approvers`, `serviceProviders`, `releaseSigners` y `disputeResolvers` deben ser arreglos; `admin` y `platform`, cadenas.
- `approvals.target`: entero ≥ 1.
- `amount` y `balance`: número finito ≥ 0. Si viene en notación exponencial (`1e-7`), se normaliza con `toFixed(7)` y se rechaza si se pierde precisión. Así deja de rechazarse un monto válido de 1 stroop.
- `baseUrl` sin barra final.

**Aceptación:**
- Una prueba por regla.
- Las pruebas actuales de `packages/tw` siguen pasando.
- La compuerta sigue fallando cerrada ante una respuesta mal formada.

---

## F7. [MENOR] Fijar con lint las fronteras de importación de §4

**Hoy:** ninguna regla impide que `apps/web` importe módulos de core aptos solo para Node, ni que `packages/core` importe `@cavos/kit`.

**Archivo:** `eslint.config.js`.

**Especificación:** regla `no-restricted-imports`:
- En `apps/web/**`, solo se permiten de core `@code-witness/core/{canonical,types,xdr-guard}`. Para `xdr-types` y `xdr-escrow-terms` (M01) hay dos opciones:
  - reexportarlos desde `xdr-guard.ts` y retirar esos dos subpaths de `exports`, o
  - aceptarlos y anotarlo en CLAUDE.md §4.
- En `packages/core/**`, prohibido `@cavos/kit`.
- En `apps/api/**`, prohibido leer `ADMIN_SECRET_KEY`, `SUPPLIER_SECRET_KEY` y `AUDITOR_SECRET_KEY`. Se comprueba con `no-restricted-syntax` sobre `process.env.<NOMBRE>`, o con una prueba que haga grep.

**Aceptación:**
- `pnpm lint` en verde.
- Una importación prohibida, añadida a propósito, hace fallar el lint (comprobar y revertir).

---

## Diferencias menores que no requieren código (solo alinear la documentación)

M02–M06 y M08–M09 de `validacion_funcional.txt`:
- Ruta de la prueba Merkle.
- Código de G5 cuando falla la reserva (`REPLAYED_RECEIPT`).
- Códigos aditivos de la compuerta (ya documentados en `c/desviaciones`, sin conflictos).
- Ubicación del patrocinio (`apps/api/src/sponsor`).
- `.gitkeep` sobrantes en `apps/api/src/{sponsor,tw,witness}` y `packages/db/test`.

## Orden sugerido

1. F1 (desbloquea C04 y C15).
2. F2 y F3 (exigidas por §14).
3. F4.
4. F5, tras decidir D4.
5. F6 y F7 si sobra tiempo antes del congelamiento del sáb 5.
