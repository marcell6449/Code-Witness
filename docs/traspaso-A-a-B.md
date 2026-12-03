# Traspaso de A a B (fase 1)

Fecha: 2 dic 2026. Especificación: `CLAUDE.md`. Respuestas de ejemplo de cada ruta de A: `docs/ejemplos-api-A.md`.

## a) Ramas de A, en orden

Cada rama parte de la anterior. La última contiene todas.

1. `a/bloque-00-preparacion` (S0)
2. `a/bloque-01-base-datos` (A01)
3. `a/bloque-02-canonical-skill` (A02)
4. `a/bloque-05-xdr-guard` (A05)
5. `a/bloque-07-register-skill` (A07)
6. `a/bloque-12-xdr-guard-final` (A12; fusiona A05 en A07)
7. `a/bloque-08-memoria` (A08)
8. `a/bloque-09-anclaje` (A09)
9. `a/bloque-10-antifraud` (A10)
10. `a/bloque-11-gate` (A11)
11. `a/bloque-15-aprobacion-ataques` (A15)
12. `a/bloque-17-auditor` (A17)
13. `a/traspaso-a-b` (este documento)

**Base para B:** `a/traspaso-a-b`. Es `a/bloque-17-auditor` más este archivo.

```
git fetch origin
git checkout -b b/bloque-03-trustless-work origin/a/traspaso-a-b
```

## b) Estado por bloque y qué revalidar en I1

| Bloque | Estado | Revalidar en I1 con fixtures reales de B |
|---|---|---|
| S0 | HECHO | — |
| A01 | HECHO | — |
| A02 | HECHO | — |
| A05 | HECHO-CON-MOCK | V1–V6 contra los `unsignedXdr` frescos de B03 (`fund` y `approve`) |
| A07 | HECHO-CON-MOCK | `register-skill` con la firma `signMessage` real de B04 (texto con tilde y ñ) y `signers`/`thresholds` reales en Horizon |
| A12 | HECHO-CON-MOCK | V7 y V8 con una simulación real de `fund` y `approve` (E9 sigue parcial). V10 con el XDR firmado por Cavos (E7) |
| A08 | HECHO | Probado en PostgreSQL real (`code_witness_test`) |
| A09 | HECHO | Anclaje real en testnet, tx `82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983`, hecha con una cuenta ANCHOR desechable. Repetirlo con la ANCHOR del seed en la BD de desarrollo |
| A10 | HECHO-CON-MOCK | `verify-invoice` con `Tw.getEscrow` real (hoy simulado) |
| A11 | HECHO-CON-MOCK | Compuerta de punta a punta con TW, Horizon y RPC reales: hitos 1 y 3, 5a, 5b, 5c y restaurar |
| A15 | HECHO-CON-MOCK | Aprobación humana con firma Cavos real. `submitApproval` queda conectado al patrocinio de B12 |
| A17 | HECHO | `auditor.ts --verify` contra un anclaje real de la BD de desarrollo. `resolve-reservation.ts` con una acción incierta real |

Pruebas al cerrar A17:
- `pnpm typecheck` y `pnpm lint` limpios.
- `pnpm test`: core 317, db 4, tw 19, antifraud 12, api 69, scripts 70.
- Pruebas de PostgreSQL: 15. Se corren con `TEST_DATABASE_URL=postgres://code_witness_app:<clave>@localhost:5432/code_witness_test`. Sin esa variable se omiten.

## c) ENTREGAS PARA B

### Rutas de A en `apps/api`
Ejemplos completos de petición y respuesta en `docs/ejemplos-api-A.md`.

| Ruta | Archivo |
|---|---|
| `POST /api/escrows/register-skill` | `apps/api/src/witness/routes.ts` |
| `POST /api/milestones/register-nonce` | `apps/api/src/witness/nonce-routes.ts` |
| `GET /api/escrows/human-approval/challenge` | `apps/api/src/witness/a15-routes.ts` |
| `POST /api/escrows/human-approval` | `apps/api/src/witness/a15-routes.ts` |
| `GET /api/witness/:escrowId` | `apps/api/src/witness/a15-routes.ts` |
| `GET /api/witness/:escrowId/proof/:globalSeq` | `apps/api/src/witness/a15-routes.ts` |
| `POST /api/attacks/{farma-inject,trojan-hippo,skill-poison,skill-restore}` (solo `DEMO_MODE=true`) | `apps/api/src/witness/a15-routes.ts` |
| `POST /verify-invoice` | `apps/antifraud` (:4002) |

### Interfaces en `packages/contracts`
- `src/index.ts`:
  - `Tw` y `EscrowView`/`MilestoneView`.
  - `AgentDeps` y `CreateAgentDeps`.
  - `RunGate`/`GateCheck`, `RunAnchor`.
  - `ApiContract` (con el dueño de cada ruta) y `AntifraudContract`.
- `src/mocks.ts`: `mockEscrow`, `mockFundExpected`, `mockTw` y `mockAgentDeps(approve, run)`.

### Piezas que B conecta

**Agente (B13).** `createWitness(pool, tw, loadSigners, config, loadGateConfig(process.env))` en `apps/api/src/gate/gate-wiring.ts` devuelve `{ createAgentDeps, anchorer }`.
- `createAgentDeps(run)` expone solo `remember`, `verifyInvoice` y `requestRelease`. `requestRelease` pasa siempre por la compuerta.
- Al terminar cada corrida, `anchorer.anchorNow()`.
- Hay que montarlo en `index.ts` junto con `/api/agent/run`.

**Patrocinio (B12).**
- `checkSignedEnvelope(signed, expected, chain)` de `@code-witness/core` aplica V1–V6 con la variante de §8: exactamente una firma de control.
- `createXdrGuard({ rpc })` aplica V1–V8; `validateSigned` aplica además V10. No reimplementar.

**Aprobación humana.**
- `apps/api/src/witness/a15-wiring.ts` exporta `SubmitApproval` y `sponsorPending`.
- Hoy `index.ts` pasa `sponsorPending`, que falla cerrado: el recibo humano se guarda, pero la aprobación on-chain no se envía.
- B12 lo reemplaza por su fee-bump enviado por RPC.

**Ataque 5a.** `attackInvoice5a(supplier, monto)` en `apps/api/src/witness/attacks.ts` da la factura para `scripts/supplier.ts`.

**Códigos de la compuerta además de los de §7:**
- `GATE_UNAVAILABLE`
- `PAYMENT_FAILED`
- `PAYMENT_UNCERTAIN`: el hito queda bloqueado hasta `scripts/resolve-reservation.ts`.

**Scripts.**
- `tsx scripts/auditor.ts --escrow C… --milestone N --verify <global_seq>… --distribute G…=monto…`: verifica antes de resolver. Si una prueba falla, no resuelve.
- `tsx scripts/resolve-reservation.ts --escrow C… --milestone N [--apply]`: sin `--apply` solo informa.

## d) Variables y servicios para arrancar

Sin valores aquí: los secretos los escribe `pnpm seed:testnet` en el `.env` de cada carpeta. Revisar con `pnpm check:env`.

**Servicios:**
- PostgreSQL local, servicio `postgresql-x64-19`, puerto 5432, BD `code_witness`. Después, `pnpm db:migrate`.
- Para las pruebas de BD: `code_witness_test`.
- `apps/api` en :4001, `apps/antifraud` en :4002, `apps/web` en :3000. Se levantan con `pnpm dev`.

**Variables por carpeta:**

| Carpeta | Variables |
|---|---|
| `apps/api/.env` | `PORT`, `DEMO_MODE`, `DATABASE_URL`, `STELLAR_RPC_URL`, `STELLAR_HORIZON_URL`, `TW_BASE_URL`, `TW_API_KEY`, `ANTIFRAUD_URL`, `ANTIFRAUD_PUBKEY`, `AGENT_SECRET_KEY`, `SPONSOR_SECRET_KEY`, `MEMORY_SIGNING_PUBKEY`, `MEMORY_SIGNING_SECRET_KEY`, `ANCHOR_PUBKEY`, `ANCHOR_SECRET_KEY`, `ANCHOR_SINK_PUBKEY`, `USDC_SAC_ID`, `ESCROW_CONTRACT_ID`, `SKILL_FILE_PATH`, `LLM_API_KEY`, `LLM_MODEL` |
| `apps/antifraud/.env` | `PORT`, `DATABASE_URL`, `TW_BASE_URL`, `TW_API_KEY`, `ANTIFRAUD_PUBKEY`, `ANTIFRAUD_SECRET_KEY`; `RISK_LIST` opcional, fuera del ejemplo |
| `apps/web/.env.local` | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_CAVOS_APP_ID`, `NEXT_PUBLIC_CAVOS_ENV`, `NEXT_PUBLIC_STELLAR_RPC_URL`, `NEXT_PUBLIC_STELLAR_HORIZON_URL`, `NEXT_PUBLIC_USDC_ISSUER`, `NEXT_PUBLIC_USDC_SAC_ID`, `NEXT_PUBLIC_ESCROW_CONTRACT_ID`, `NEXT_PUBLIC_SUPPLIER_PUBKEY`, `NEXT_PUBLIC_AGENT_PUBKEY`, `NEXT_PUBLIC_ADMIN_PUBKEY`, `NEXT_PUBLIC_PLATFORM_PUBKEY`, `NEXT_PUBLIC_AUDITOR_PUBKEY`, `NEXT_PUBLIC_DEMO_SCALE` |
| `scripts/.env` | Las de `scripts/.env.example`. `ANCHOR_PUBKEY` es obligatoria: el auditor solo acepta raíces ancladas por esa cuenta |
| `packages/db/.env` | `MIGRATE_DATABASE_URL` |

`apps/api` falla al arrancar si falta alguna variable de la compuerta: `ANTIFRAUD_URL`, `AGENT_SECRET_KEY`, `MEMORY_SIGNING_SECRET_KEY`, `ANCHOR_SECRET_KEY`, `ANCHOR_SINK_PUBKEY` o `STELLAR_RPC_URL`.

## e) Bloques de B

| Bloque | ¿Ya? | Depende de |
|---|---|---|
| B03 Trustless Work y ensayo | Sí | — (`packages/tw` y `rehearsal.ts` ya existen; falta guardar los XDR frescos en `packages/core/test/fixtures`) |
| B04 Cavos mínimo | Sí | — (entregar a A la fixture de `signMessage`) |
| B12 Rutas de pago | Sí | xdr-guard listo (A05/A12). El `fund` real necesita el escrow de B03 |
| B13 Agente | Sí | `createWitness` listo (A11). Puede empezar con `mockAgentDeps` |
| B16 Interfaz | Sí, con las respuestas de ejemplo | B04 (Cavos) y B12 para firmar de verdad |
| B06 Fund con Cavos y fee-bump | No | B04 (cuenta Cavos con trustline) y B12 (patrocinio). E7 pendiente |
| B18 Evaluación | No | B13 (agente) y los ataques de A15 (listos) |

## f) Decisiones pendientes y adaptaciones respecto a CLAUDE.md

**Pendiente (§19):** orden de las rutas de comisiones. Evaluar `signXdr` + fee-bump antes que `invokeContract`.

**Adaptaciones:**
- **Ramas.** A12 parte de A07 y fusiona A05, porque A07 no partía de A05.
- **V8.**
  - Acepta `auth` vacío en la simulación: el modo enforcing ya aplica las autorizaciones del XDR.
  - Eventos esperados: `fund` → `transfer` del SAC + `tw_fund`; `approve` → `tw_ms_approve`.
  - Escrituras permitidas: datos del escrow, `Balance[escrow]` del SAC y la trustline de tesorería (solo en `fund`).
- **Memoria.**
  - Citar una memoria fuera del stream da `BROKEN_CHAIN`; CLAUDE.md no fija el código.
  - `chain.ts` usa el hash y `Keypair` del SDK de Stellar para seguir siendo apto para navegador.
- **Prueba Merkle.** La prueba RFC no ata `treeSize` cuando el subárbol izquierdo está lleno, así que G4 compara `proof.treeSize` con `anchor_batches.tree_size`.
- **Compuerta, códigos nuevos.** `GATE_UNAVAILABLE`, `PAYMENT_FAILED` y `PAYMENT_UNCERTAIN` son aditivos en `GateFailure`.
- **Compuerta, códigos reutilizados.**
  - Hito ya liberado → `MILESTONE_NOT_COMPLETED`.
  - Nonce de otro hito → `NONCE_MISMATCH`.
  - `evidence` cambiada en la relectura de G5 → `EVIDENCE_MISMATCH`.
- **Compuerta, citas.** Toma `citedEntryIds` del intent validado.
- **Antifraude.**
  - Esquema de factura y motivos según `docs/ejemplos-api-A.md`.
  - `DUPLICATE_INVOICE` = mismo `invoice_hash` en otro hito.
  - `RISK_LIST` queda fuera de `.env.example`, porque `check:env` exige todas las claves del ejemplo.
- **Aprobación humana.**
  - `approve_milestones` se valida en el servidor con `checkSignedApprove`: una firma de control, función, argumentos y auth.
  - La secuencia y las comisiones las revisa el patrocinio con V1–V6.
- **5c.** El original se respalda en `SKILL.md.bak`.
- **`resolve-reservation`.**
  - Margen de 60 s tras `maxTime`.
  - Una acción que quedó en `submitting` (proceso caído) cuenta como incierta.
  - Sin `--apply` no cambia nada.
