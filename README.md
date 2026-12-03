# Code Witness

> *"Aunque engañen a tu agente de IA, Code Witness no lo deja pagar sin pruebas."*

Compuerta de pagos verificable (*Action Gate*), memoria encadenada anclada en Stellar (*Trustless Witness*) y políticas ejecutables firmadas (`SKILL.md`) para agentes de IA sobre **Stellar Testnet**.

- **Trustless Work** custodia los fondos en escrows *multi-release* v2.
- **Cavos** habilita la tesorería humana sin *seed phrase* (login social, 0 XLM, firmas off-chain y co-aprobación on-chain).
- **`@code-witness/core`** es la librería reutilizable (puro TypeScript + `xdr-guard` V1–V6 en navegador y Node, complementado con V9–V10 en `apps/web` y en proceso de integración de V7–V8).

---

## Arquitectura

| Paquete / App | Puerto | Responsabilidad |
|---|---|---|
| `apps/web` | `:3000` | Interfaz única de 3 columnas (1080p): Tesorería (Cavos), Agente y Compuerta (`G0–G5`). Valida `fund` y `approve` con `xdr-guard` V1–V6 + V9–V10 fail-closed antes y después de firmar. |
| `apps/api` | `:4001` | Fastify: proxy de construcción TW, patrocinio fee-bump CAP-15 por RPC, ejecución del agente, disputas idempotentes y (en integración) registro de política, compuerta y anclaje. |
| `apps/antifraud` | `:4002` | Servicio aislado con llave propia (integración de Persona A): recalcula `SHA-256(invoiceRaw)`, aplica reglas deterministas y firma recibos. |
| `packages/core` | — | Tipos, formato USDC, `intent`, `memory-source`, `xdr-guard` V1–V6 y (en integración de Persona A) RFC 8785, `SKILL.md`, cadena de memoria y Merkle RFC 6962. |
| `packages/tw` | — | Cliente tipado de Trustless Work Core API v2 (`Tw` y `TwOps`) con timeouts, validación estricta y estado `UNKNOWN` fail-closed. |
| `packages/agent` | — | Bucle del agente sin llaves ni SQL: lee `SKILL.md`, expone solo `verify_invoice`, `remember` y `request_milestone_release`, sin reintentos de pago. |
| `packages/db` | `:5432` | Migraciones SQL (`001_init.sql`) y utilidades de conexión PostgreSQL. |
| `scripts/` | — | `seed.ts`, `deploy-escrow.ts`, `rehearsal.ts`, `supplier.ts`, `auditor.ts`, `check-env.ts`, `eval-5a.ts`, `eval-b18.ts`. |

---

## Integración con Trustless Work

Los pagos del agente **son** escrows *multi-release* v2 de Trustless Work (`https://beta.api.trustlesswork.com`, header `x-api-key`). Implementado en [`packages/tw`](packages/tw/src/), [`apps/api/src/tw`](apps/api/src/tw/) y [`scripts/`](scripts/):

### Endpoints utilizados (Core API v2)
- `GET /escrow/multi-release/v2/{contractId}` y `GET /escrow/multi-release/v2/escrow-balances?addresses={contractId}`: lectura del estado on-chain (`roles`, `milestones`, `evidence`, `approvals`, `dispute`, `balance`).
- `POST /escrow/multi-release/v2/deploy`: despliegue de 3 hitos (`0.3/0.3/0.4` USDC en ensayo, `3/3/4` USDC en demo final; hito 3 con `approvalsTarget: 2` y tesorería Cavos en `roles.approvers`).
- `POST /escrow/multi-release/v2/fund`: fondeo firmado por tesorería vía Cavos + fee-bump CAP-15 enviado por Stellar RPC.
- `POST /escrow/multi-release/v2/change-milestone-status`: el proveedor (`scripts/supplier.ts`, llave fuera de `apps/api`) sube `newEvidence = SHA256(invoiceRaw)`.
- `POST /escrow/multi-release/v2/approve-milestones`: aprobación 1/2 de tesorería en el hito de alto valor.
- `POST /escrow/multi-release/v2/approve-and-release-milestones`: liberación 1/1 (hito 1) y 2/2 (hito 3) protegida por `ActionGate`.
- `POST /escrow/multi-release/v2/dispute-milestones`: disputa idempotente disparada desde la UI con `reason = <alertId>|<merkleRoot>`.
- `POST /escrow/multi-release/v2/resolve-dispute`: resolución por el auditor (`scripts/auditor.ts`) tras verificar la prueba Merkle; la UI muestra el monto neto tras la comisión de protocolo del **0,3 %**.
- `POST /stellar/send-transaction`: envío de transacciones simples (los sobres fee-bump se envían por Stellar RPC porque este endpoint devuelve `STELLAR_TX_FEE_BUMP_REJECTED`).

### Evidencia en testnet y feedback para Trustless Work
- **Probado en testnet (`rehearsal.ts`):** ciclo completo `deploy` → `fund` → `change-milestone-status` → `approve-and-release` (1/1) → `dispute` → `resolve-dispute` → `approve-milestones` (1/2) → `approve-and-release` (2/2) con `platformFee: 0` y comisión de protocolo verificada de 0,3 % (`0.3 → 0.2991` USDC).
- **Enlaces `stellar.expert` (demo final):** *(se completan al ejecutar la corrida `DEMO_SCALE=final` de la grabación)*.
- **Feedback técnico preparado para TW (por enviar):**
  1. `GET /escrow/multi-release/v2/{contractId}` devuelve `balance: 0` y obliga a consultar `escrow-balances` aparte.
  2. `POST /stellar/send-transaction` rechaza sobres fee-bump (`STELLAR_TX_FEE_BUMP_REJECTED`), obligando a enrutar fee-bump directamente al RPC.
  3. El error documentado `ESCROW_MILESTONE_UPDATE_NOT_ALLOWED_WITH_FUNDS` contrasta con el comportamiento observado en `manage-milestones`, donde `admin` pudo añadir hitos con saldo.

---

## Integración con Cavos

La tesorería humana opera exclusivamente desde el navegador con **`@cavos/kit@0.6.1`** en [`apps/web`](apps/web/src/):

### Métodos utilizados (`@cavos/kit/react`)
- `<CavosProvider config={{ appId, environment, network: 'testnet', chains: ['stellar'], appSalt: 'codewitness' }}>`: login social (Google / correo), sin *seed phrase* y sin llaves `cav_…` en cliente.
- `wallet.create()`: creación patrocinada de la cuenta Stellar `G...` con **0 XLM**.
- `wallet.addTrustline({ code: 'USDC', issuer })`: activación patrocinada de trustline USDC testnet.
- `wallet.signMessage(canonical)`:
  1. Firma de política `SKILL.md` (`{ domain: "codewitness:v1:skill_policy", escrowId, skillPolicyHash, issuedAt }`).
  2. Firma de recibo de co-aprobación humana (`{ domain: "codewitness:v1:receipt", type: "human_approval", ... }`), revisada campo por campo en el navegador antes de firmar.
- `wallet.signXdr(unsignedXdr)`: firma de `fund_escrow` y `approve_milestones` después de pasar validación cliente (`xdr-guard` + confirmación V9 con acción, contrato, monto, receptor e hitos decodificados) y verificación V10 de preservación de cuerpo y autorizaciones antes del fee-bump CAP-15.
- Consulta directa a **Horizon** (`GET /accounts/{address}`) para inspeccionar `signers`, `thresholds` y `num_sponsored` tras `create()`.

### Feedback técnico para Cavos
1. En `@cavos/kit@0.6.1`, `prefixedMessageBytes` exige `Uint8Array`; documentar explícitamente la verificación Ed25519 en backend con `@stellar/stellar-sdk` simplifica el lado servidor.
2. En el patrocinio de transacciones Soroban externas (`signXdr` sobre XDR de terceros), soportar o documentar el flujo de fee-bump CAP-15 + re-firma de `SorobanAuthorizationEntry` reduce fricción con protocolos de escrow como Trustless Work.

---

## Límites honestos del MVP
- **Integridad no es veracidad:** la memoria encadenada prueba que un registro no se alteró, nunca sirve como prueba de autorización de pago.
- **Host `apps/api` comprometido:** en hitos de alto valor (`approvalsTarget: 2`) el ataque queda frenado on-chain porque falta la firma de Cavos (y `ADMIN`, `SUPPLIER` y `AUDITOR` viven fuera de `apps/api`). Cerrar también hitos normales on-chain con `CodeWitnessGate` en Soroban es el entregable principal del *Scope of Work*.

---

## Levantarlo en local

1. **Requisitos:** Node 22+, `pnpm` y PostgreSQL en `localhost:5432`.
2. **Dependencias:** `pnpm install`
3. **Variables por proceso:** copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env`, y `apps/web/.env.example` a `apps/web/.env.local` (no existe `.env` en la raíz).
4. **Base de datos:** pon la clave local de `postgres` en `packages/db/.env` y corre `pnpm db:migrate`.
5. **Cuentas de testnet:** `pnpm seed:testnet` (genera llaves y cuentas con Friendbot sin sobrescribir existentes) y verifica todo con `pnpm check:env`.
6. **Verificación completa:**
   ```bash
   pnpm typecheck
   pnpm --filter @code-witness/api typecheck
   pnpm lint
   pnpm test
   pnpm --filter @code-witness/web build
   ```
7. **Evaluación adversarial (B18, ≥ 10 corridas por caso):**
   ```bash
   pnpm exec tsx scripts/eval-b18.ts --runs 10 --out docs/evaluacion-b18.md
   ```
