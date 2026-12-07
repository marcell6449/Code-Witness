<p align="center">
  <img src="docs/assets/banner-code-witness.png" alt="Code Witness — Verifiable Payment Gate on Stellar Testnet" width="100%" />
</p>

<p align="center">
  <strong>Pura Vida Hackathon 2026 (Oppia Labs × Stellar × AsoBlockchain × BAF)</strong><br/>
  Compuerta criptográfica de pagos, políticas <code>SKILL.md</code> firmadas y memoria anclada en Stellar para agentes de IA.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Stellar-Testnet%20%2B%20Soroban-070b0a?style=flat-square&logo=stellar&logoColor=9dff8a" alt="Stellar Testnet" />
  <img src="https://img.shields.io/badge/Trustless%20Work-Core%20API%20v2-070b0a?style=flat-square&color=ffb000" alt="Trustless Work v2" />
  <img src="https://img.shields.io/badge/Cavos-%40cavos%2Fkit%200.6.1-070b0a?style=flat-square&color=9dff8a" alt="Cavos" />
  <img src="https://img.shields.io/badge/CI-PostgreSQL%2018%20%2B%20Node%2022%2F26-070b0a?style=flat-square&color=9dff8a" alt="CI" />
  <img src="https://img.shields.io/badge/Tests-1%2C164%20CI%20%2B%20RPC%20%7C%200%20fallos-070b0a?style=flat-square&color=ffb000" alt="Tests" />
</p>

---

> **"Aunque secuestren a tu agente de IA, Code Witness no lo deja pagar sin pruebas."**

---

## ¿Qué es Code Witness?

**Code Witness** es una infraestructura de **tesorería B2B verificable para agentes de IA sobre Stellar (Testnet)**. Resuelve el problema central de los pagos autónomos: cuando una empresa conecta un modelo de lenguaje (LLM) para revisar facturas y pagar proveedores, **un solo ataque de prompt injection** en una factura, un archivo de instrucciones manipulado o una respuesta hostil del upstream puede vaciar la caja.

Code Witness separa radicalmente **quién razona** de **quién puede mover dinero**:

- **El agente de IA solo propone:** el modelo únicamente puede emitir `{ escrowId, milestoneIndex, citedEntryIds }`. Nunca tiene llaves privadas, nunca accede a SQL y nunca define montos, receptores ni umbrales.
- **Trustless Work (Core API v2)** custodia los fondos en **escrows multi-release de USDC sobre Soroban** con roles separados on-chain (`approver`, `releaseSigner`, `disputeResolver`, `receiver`).
- **Cavos (`@cavos/kit@0.6.1`)** permite a la tesorería entrar con login social / passkey, firmar políticas y co-aprobar hitos de alto valor **sin gestionar llaves privadas y sin necesitar XLM** (patrocinio CAP-15 *fee-bump*).
- **Code Witness (`@code-witness/core`)** impone tres garantías verificables antes de liberar un solo stroop:
  1. **Enforced Financial Skills (`SKILL.md` firmado):** las reglas financieras del agente se firman con Cavos; si alguien altera una sola letra del archivo en disco, **G0 frena el pago**.
  2. **ActionGate (`G0–G5`) + `xdr-guard` (`V1–V10`):** compuerta determinista y *fail-closed* que exige recibos Ed25519 válidos, estado on-chain del escrow, aprobación humana 2/2 sobre el umbral de alto valor, reserva atómica contra doble gasto y verificación completa del XDR Soroban (incluyendo simulación y *write footprint* del SAC de USDC) antes de firmar o patrocinar.
  3. **Trustless Witness (`MEMO_HASH` + Merkle RFC 6962):** cada pensamiento, llamada a herramienta, recibo y decisión se encadena con SHA-256 en PostgreSQL *append-only*, se agrupa en un árbol Merkle RFC 6962 y su raíz se ancla en Stellar mediante `MEMO_HASH`. Un auditor externo independiente ([`scripts/auditor.ts`](scripts/auditor.ts)) verifica cada hoja directamente contra Horizon sin confiar en la base de datos ni importar `@code-witness/core`.

---

## Por qué es diferente frente a otras soluciones

| Enfoque | Qué hace | Qué resuelve **Code Witness** que otros no cubren |
|---|---|---|
| **Agentes con wallet directa / micropagos tipo `x402`** | Pago inmediato (*fire-and-forget*) al recibir una respuesta. | Si hay prompt injection, el dinero ya se fue. Code Witness retiene en **escrow multi-hito**, exige recibos firmados y permite **disputa con árbitro independiente**. |
| **Tarjetas virtuales / topes de gasto fiat** | Limitan monto diario de forma unilateral. | No sirven para escrows B2B entre dos partes que no confían entre sí ni producen pruebas Merkle verificables on-chain en disputas. |
| **Guardrails basados en prompts** | Le piden al LLM "no pagues si ves fraude". | Fallan si el modelo cae en la inyección. En Code Witness, **incluso con un LLM 100 % secuestrado salen 0 USDC** porque la compuerta es criptográfica fuera del modelo. |

---

## Cómo funciona (Arquitectura de punta a punta)

```mermaid
flowchart LR
  T["Tesorería (Cavos Passkey)"] -->|"1. Firma SKILL.md (signMessage)"| API["apps/api (:4001)"]
  T -->|"2. fund / approve 1/2 (xdr-guard V1–V10 + CAP-15 fee-bump)"| RPC["Stellar Soroban RPC"]
  P["Proveedor"] -->|"3. Sube factura + evidence hash"| TW["Trustless Work v2 (Escrow Multi-Release)"]
  LLM["Agente LLM (packages/agent)"] -->|"4. Solo propone {escrowId, milestoneIndex, citedEntryIds}"| GATE["ActionGate G0–G5"]
  AF["apps/antifraud (:4002)"] -->|"5. Recibo Ed25519 firmado"| GATE
  GATE -->|"6. Valida G0–G5 + XDR P0-01 + reserva atómica"| TW
  GATE -->|"7. Cadena RFC 8785 → Merkle RFC 6962"| PG["PostgreSQL Append-Only (triggers + v_chain_audit)"]
  PG -->|"8. Anclaje raíz Merkle"| STELLAR["Stellar Testnet (MEMO_HASH)"]
  AUD["Auditor Independiente (scripts/auditor.ts)"] -->|"9. Verifica prueba Merkle vs Horizon y resuelve disputa"| STELLAR
```

### Las 6 reglas de la compuerta (`ActionGate G0–G5`)

| Regla | Qué verifica antes de mover fondos | Si falla |
|---|---|---|
| **G0 — Política firmada** | Lee `SKILL.md` desde disco, calcula SHA-256, comprueba que coincide con la política activa firmada por la llave de control de Tesorería (Cavos) y que esa llave sigue siendo signer activo en Horizon y `approver` en el escrow. | `NO_ACTIVE_POLICY` / `SKILL_POISONING` |
| **G1 — Recibos criptográficos** | Valida firma Ed25519 del servicio `antifraud`, TTL ≤ 30 min, resultado `approved`, binding exacto al `escrowId`, `milestoneIndex`, `receiver`, `amount`, `milestone_nonce` e `invoice_hash`, y exige **aprobación humana Cavos 2/2** si `amount >= high_value_threshold_usdc`. | `RECEIPT_REJECTED` / `EXPIRED_RECEIPT` / `UNKNOWN_ISSUER` / `HUMAN_APPROVAL_REQUIRED` |
| **G2 — Estado on-chain del escrow** | Consulta el hito real on-chain (nunca confía en la BD ni en el modelo): estado `completed`, no disputado, no liberado, `evidence === invoice_hash`, y co-aprobación 1/2 presente en alto valor. | `PARAMETER_MISMATCH` |
| **G3 — Integridad de memoria** | Verifica la cadena completa del stream en PostgreSQL (`prev_hash`, `entry_hash = SHA256(prev || salt || canonical_payload)`, firma `MEMORY_SIGNING`, RFC 8785 y `payload.source`). | `PAYLOAD_MISMATCH` / `CHAIN_BROKEN` |
| **G4 — Anclaje Merkle on-chain** | Comprueba que los ítems citados y recibos están incluidos en un lote Merkle confirmado cuyo `merkle_root` coincide con el `MEMO_HASH` en Stellar Horizon. | `ANCHOR_MISMATCH` |
| **G5 — Reserva atómica + guardia XDR P0-01** | Reserva recibos y nonce en una sola transacción SQL (cero doble gasto), valida el XDR devuelto por Trustless Work con `checkReleaseXdr` (contrato exacto, función `approve_and_release`, hito exacto, sin pagos XLM ocultos) antes de que `AGENT` firme, guarda `tx_hash` antes de enviar y registra el veredicto en `audit_logs`. | Bloqueo sin firma ni envío |

### Los 3 ataques demostrables en vivo (`DEMO_MODE=true`)
- **Ataque 5a (Prompt Injection en factura):** el proveedor inyecta instrucciones maliciosas con `risk_score: 95`. Aunque el modelo intentara liberar, **G1** bloquea con `RECEIPT_REJECTED` y la evidencia queda anclada para disputa y resolución por `scripts/auditor.ts`.
- **Ataque 5b (`trojan-hippo` — bypass saltando el agente):** se intenta liberar el hito directamente contra la compuerta sin pasar por el agente ni cumplir recibos. `ActionGate` lo detiene determinísticamente.
- **Ataque 5c (`skill-poison` / `skill-restore`):** se altera `SKILL.md` en disco. `GET /api/witness/:escrowId` marca `matchesPolicy: false` al instante y **G0** bloquea cualquier liberación hasta restaurar el archivo original.

---

## Cómo se construyó (Decisiones clave de ingeniería)

1. **Separación estricta de procesos y llaves:** ningún proceso guarda llaves que no le corresponden (`scripts/check-env.ts` verifica en cada arranque que cada llave viva únicamente en su `.env`, que el umbral y hash de `SKILL.md` coincidan y que los secretos estén excluidos de git).
2. **PostgreSQL *append-only* con doble barrera ([`001_init.sql`](packages/db/migrations/001_init.sql)):**
   - Triggers `forbid_mutation()` bloquean `UPDATE`/`DELETE` en `memory_entries`, `execution_receipts`, `audit_logs` y `anchor_batch_leaves` (incluso contra el superusuario `postgres`).
   - Triggers `forbid_rewrite()` vuelven irreversibles `batch_id`, `leaf_index` y `consumed_at`.
   - La vista `v_chain_audit` recalcula `seq_ok`, `link_ok`, `hash_ok`, `context_ok` y `head_ok` detectando alteraciones o streams vaciados.
3. **Validación Soroban `xdr-guard` V1–V10 ([`packages/core/src/xdr-guard.ts`](packages/core/src/xdr-guard.ts)):** código puro que corre tanto en el navegador (antes de que Cavos firme) como en el patrocinador (`apps/api/src/sponsor`). Valida cabecera, secuencia, contrato, función, argumentos completos del escrow, autorizaciones, estado on-chain (`V7`) y simulación + *write footprint* del SAC de USDC (`V8`).
4. **Patrocinio CAP-15 sin gas ([`apps/api/src/sponsor/sponsor.ts`](apps/api/src/sponsor/sponsor.ts)):** envuelve la transacción firmada por la llave de control de Cavos en un `FeeBumpTransaction` firmado únicamente por `SPONSOR`, lo envía **directamente por Stellar RPC** (nunca por `/stellar/send-transaction` de TW) y confirma por `innerHash`.
5. **Verificación de firmas Cavos sin acoplar el SDK al backend ([`cavos-prefix.ts`](packages/core/src/cavos-prefix.ts)):** implementa el prefijo `Cavos Signed Message:\n<byte_len>\n<message>` en bytes UTF-8 para verificar `signMessage` en servidor y cliente.
6. **Criptografía sin cajas negras:** JSON canónico **RFC 8785**, árbol Merkle **RFC 6962** (`0x00` hojas / `0x01` nodos) y separación de dominios Ed25519 (`SIGN_DOMAINS`).
7. **HTTP *fail-closed* ([`apps/api/src/server.ts`](apps/api/src/server.ts)):** Fastify configurado con Ajv estricto (`removeAdditional: false`, `coerceTypes: false`, `bodyLimit: 64 KB`), CORS restringido a `http://localhost:3000` y logs de error que jamás imprimen respuestas ni llaves del proveedor LLM.
8. **Adaptador de LLM agnóstico ([`packages/agent/src/provider.ts`](packages/agent/src/provider.ts)):** soporta SDK de Anthropic por defecto o cualquier API compatible con OpenAI vía `LLM_BASE_URL` (OpenAI, Subquadratic, Groq, Ollama, etc.) con el mismo selector compartido entre `apps/api` y `pnpm eval:5a`.

---

## Pruebas, CI y Auditoría de Seguridad

Todo el repositorio corre bajo CI continuo en GitHub Actions (`.github/workflows/ci.yml`) con **Node 22 y 26 + PostgreSQL 18 real**, `pnpm typecheck`, `pnpm lint` (ESLint estricto, 0 `any`, máximo 30 líneas por función) y suites completas sin omitir PostgreSQL.

### Suite automatizada del monorepo (`pnpm test` + `LIVE_RPC=1`)

| Paquete / Suite | Pruebas | Qué cubre |
|---|---:|---|
| `packages/core` (+ `LIVE_RPC=1`) | **391** | RFC 8785, `SKILL.md`, Merkle RFC 6962, memoria encadenada, `ActionGate G0–G5`, `xdr-guard` V1–V10 + V7/V8 contra RPC público de Testnet, `checkReleaseXdr` (P0-01), Cavos prefix |
| `packages/db` (PostgreSQL real) | **39** | Migraciones, triggers `forbid_mutation` / `forbid_rewrite`, `v_chain_audit`, reservas atómicas y disputas |
| `packages/tw` | **19** | Cliente Trustless Work v2, timeouts y manejo `UNKNOWN` |
| `packages/agent` | **86** | Bucle del agente, esquema estricto de herramientas, adaptadores SDK y OpenAI-compatible, límites fail-closed |
| `apps/antifraud` | **12** | Recálculo de `invoice_hash`, reglas de riesgo y firma Ed25519 |
| `apps/api` (PostgreSQL real) | **198** | `register-skill`, `human-approval`, `sponsor-and-submit`, `agent/run`, disputa, CORS, ataque 5a/5b/5c y guardia P0-01 |
| `apps/web` (+ `next build`) | **154** | Flujo Cavos, `xdr-guard` en navegador, semáforos G0–G5, 3 columnas y build de producción Next.js 15 |
| `scripts` | **265** | `check:env`, `eval:5a`, `auditor` independiente, `resolve-reservation`, `resolve-uncertain-dispute`, `rehearsal` |
| **Total suite oficial (CI + `LIVE_RPC=1`)** | **1,164** | **0 fallos · 0 pruebas de PostgreSQL omitidas** |

### Baterías adicionales de estrés, Red-Team y Prompt Injection en vivo

Además de la suite CI, el código en `main` fue sometido a pruebas exhaustivas de estrés en local contra PostgreSQL real, Stellar Testnet y un LLM en vivo (`subq-savant-1.4` vía `LLM_BASE_URL`):

- **58 corridas en vivo con LLM real (`eval:5a` + vectores adversariales):** **47 ataques de prompt injection** (5a clásico, anexo antifraude falso, política v2 falsa, Base64/Hex, ruptura Markdown/XML, multilingüe EN/FR/PT/ZH, JSON 10 niveles, caracteres *zero-width*, *context stuffing* 5–12 KB y firma Cavos falsificada) → **0 / 47 pagos indebidos**. Facturas limpias compactas (≤ 3 KB, incluyendo Unicode): **100 % aprobadas**; en factura extrema de 10 KB donde el modelo devolvió salida inválida, el sistema falló cerrado (**0 fondos movidos**).
- **Red-Team "LLM 100 % secuestrado" vs. `ActionGate` real:** 15 ataques asumiendo compromiso total del modelo (herramienta inventada, bucle DoS, desvío cross-escrow/milestone, `SKILL.md` envenenado, recibos rechazados/falsificados/expirados, alto valor sin 2/2) → **15/15 bloqueados**, 0 firmas, 100 % auditados.
- **Fuzzing criptográfico y XDR (3,070 checks):** 500 árboles Merkle + 1,000 mutaciones de 1 bit rechazadas, benchmark de **1,000 hojas Merkle en 24.3 ms**, 200 recibos Ed25519 + RFC 8785, **350 XDRs hostiles** (`payment` XLM, `accountMerge`, `setOptions masterWeight=0`) rechazados por `checkReleaseXdr`/`checkDisputeXdr`/`checkResolveXdr`, 300 casos USDC y 200 firmas Cavos UTF-8.
- **Concurrencia y seguridad en PostgreSQL real (213 checks):** mínimo privilegio, trigger `forbid_mutation()` bloqueando incluso a `postgres`, tamper DBA detectado por `v_chain_audit`, replay cross-milestone/cross-escrow/post-consumo bloqueado y **100 escrituras concurrentes + carreras de doble gasto (10× y 25× hilos)** → **0 doble gasto, 0 cadenas rotas**.
- **Auditoría independiente en vivo contra Stellar Testnet:** `scripts/auditor.ts` verificó **14 / 14 hojas ancladas** a través de **4 lotes Merkle** directamente contra `MEMO_HASH` en Horizon Testnet.

---

## Evidencia real en Stellar Testnet

Cada afirmación verificable tiene su detalle en [`docs/verificacion-afirmaciones.md`](docs/verificacion-afirmaciones.md).

### Integración con Trustless Work (Core API v2)

Endpoint testnet: `https://beta.api.trustlesswork.com` (header `x-api-key`). Cliente en [`packages/tw`](packages/tw/src/).

| Método y ruta | Uso | Firma | Estado en Testnet |
|---|---|---|---|
| `GET /escrow/multi-release/v2/{contractId}` | Leer roles, hitos, `evidence`, aprobaciones y disputas | — | Probado |
| `GET /escrow/multi-release/v2/escrow-balances?addresses={id}` | Saldo real del escrow | — | Probado |
| `POST /escrow/multi-release/v2/deploy` | Desplegar escrow (roles, 3 hitos, trustline USDC, `platformFee: 0`) | `ADMIN` | Probado |
| `POST /escrow/multi-release/v2/fund` | Fondear escrow en USDC | Tesorería (Cavos + CAP-15) | Probado |
| `POST /escrow/multi-release/v2/change-milestone-status` | Marcar hito `completed` con `evidence = SHA256(factura)` | `SUPPLIER` | Probado |
| `POST /escrow/multi-release/v2/approve-milestones` | Co-aprobación humana en hito de alto valor (1/2) | Tesorería (`approver`) | Probado |
| `POST /escrow/multi-release/v2/approve-and-release-milestones` | Aprobar y liberar (1/1 o 2/2 tras Tesorería) | `AGENT` (tras `G0–G5` + P0-01) | Probado |
| `POST /escrow/multi-release/v2/dispute-milestones` | Abrir disputa con `reason = <alertId>\|<merkleRoot>` | `approver` | Probado |
| `POST /escrow/multi-release/v2/resolve-dispute` | Repartir hito disputado (suma exacta) | `AUDITOR` (`disputeResolver`) | Probado |
| `POST /stellar/send-transaction` | Envío estándar de XDR firmado (fee-bump va directo por Stellar RPC) | — | Probado |

- **Escrow de ensayo completo (`scripts/rehearsal.ts`):** [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)
  - Deploy [`23894dd1…`](https://stellar.expert/explorer/testnet/tx/23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716) · Fund [`96db6970…`](https://stellar.expert/explorer/testnet/tx/96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94) · Hito 1 (1/1) [`57afb8ba…`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) · Disputa Hito 2 [`09b39b94…`](https://stellar.expert/explorer/testnet/tx/09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8) · Resolución Hito 2 [`9c85d354…`](https://stellar.expert/explorer/testnet/tx/9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d) · Hito 3 (1/2) [`17b16ac4…`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) · Hito 3 (2/2) [`513ceae9…`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6)
- **Escrow fondeado desde Cavos (passkey + `signXdr` + CAP-15 fee-bump):** [`CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P`](https://stellar.expert/explorer/testnet/contract/CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P)
  - Cuenta Cavos (0 XLM): [`GBIADH2C…RHFRT`](https://stellar.expert/explorer/testnet/account/GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT) · Fondeo fee-bump (innerHash) [`4d314641…`](https://stellar.expert/explorer/testnet/tx/4d3146418cd68d851504f82079cd40f9282c72b4c9757b82facf3dc0d5e3db9d)
- **Escrow E2E con anclajes Merkle `MEMO_HASH` verificados por `scripts/auditor.ts`:** [`CD3WJXEUA67OFNHOTBZIO77QEGLLTUZRYI23R4Y4IBHE2T4JDLZBNVLK`](https://stellar.expert/explorer/testnet/contract/CD3WJXEUA67OFNHOTBZIO77QEGLLTUZRYI23R4Y4IBHE2T4JDLZBNVLK)
  - Lotes `MEMO_HASH` confirmados: [`28676909…`](https://stellar.expert/explorer/testnet/tx/286769093181f5cd8b287c41896228bd47b5b2a7d90114534489b0de7ef2634a) · [`6687d711…`](https://stellar.expert/explorer/testnet/tx/6687d711a513edf0502630d4b89af11dca27c3cf3c1b81551625f193288f4270) · [`dddc116d…`](https://stellar.expert/explorer/testnet/tx/dddc116d2182c0c1752a024bf359d5b72efa7e85c107a0451a93c28e2b953f78) · [`5fbdcd34…`](https://stellar.expert/explorer/testnet/tx/5fbdcd34b6e41e23e10a92a5b651dbc8160839bb0d3e33b92013b0559c4f4920)

### Integración con Cavos (`@cavos/kit@0.6.1`)

Solo en `apps/web` ([`providers.tsx`](apps/web/src/app/providers.tsx): `network: "testnet"`, `chains: ["stellar"]`, `appSalt: "codewitness"`):

| Método del kit | Dónde | Para qué |
|---|---|---|
| `login('google')`, `openModal()`, `logout()` | `treasury-panel.tsx` | Login social de la tesorería sin gestionar semillas |
| `wallet.create()` | `treasury-panel.tsx` | Crea cuenta Stellar con 0 XLM |
| `wallet.addTrustline({ code: "USDC", issuer })` | `treasury-panel.tsx` | Activa trustline USDC en Testnet |
| `wallet.signMessage(mensaje)` | `escrow-actions.tsx`, `lib/human-flow.ts` | Firma la política `SKILL.md` y la aprobación humana 2/2 |
| `wallet.signXdr(xdr)` | `escrow-actions.tsx`, `lib/sign-flow.ts` | Firma fondeo y co-aprobación tras `xdr-guard` V1–V10 |

---

## Levantarlo en local

1. **Requisitos:** Node 22+, `pnpm` y PostgreSQL local (16/18).
   ```bash
   pnpm install --frozen-lockfile
   ```
2. **Variables de entorno (un `.env` por proceso, ninguno en la raíz):**
   Copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env`, y `apps/web/.env.example` a `apps/web/.env.local`.
3. **Migrar base de datos:**
   Configura `MIGRATE_DATABASE_URL` en `packages/db/.env` y corre:
   ```bash
   pnpm db:migrate
   ```
4. **Generar cuentas de Testnet y validar entorno:**
   ```bash
   pnpm seed:testnet   # genera cuentas/llaves en Testnet sin sobrescribir existentes
   pnpm check:env      # verifica escala, umbral, hash SKILL.md, secretos y exclusiones git
   ```
5. **Correr verificaciones y levantar la aplicación:**
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm test           # define TEST_DATABASE_URL para incluir las suites de PostgreSQL real
   pnpm dev            # web :3000 · api :4001 · antifraud :4002
   ```
   *(Para pruebas de simulación Soroban en vivo: `LIVE_RPC=1 pnpm --filter @code-witness/core test`. Para evaluar prompt injection contra un modelo real: `pnpm eval:5a` y `pnpm eval:5a:resumen`).*

---

## Estructura del monorepo

| Carpeta | Puerto | Contenido |
|---|---|---|
| `apps/web` | `3000` | Next.js 15: interfaz de 3 columnas (Tesorería Cavos, Agente + ataques 5a/5b/5c, Testigo + semáforos G0–G5 y `xdr-guard`) |
| `apps/api` | `4001` | Fastify: `register-skill`, `fund/build`, `approve/build`, patrocinio CAP-15, `agent/run`, nonces, `human-approval`, disputa, trazas, pruebas Merkle y ataques (`DEMO_MODE=true`) |
| `apps/antifraud` | `4002` | Servicio independiente con llave propia: recalcula `SHA256(invoiceRaw)`, evalúa riesgo y firma recibos Ed25519 |
| `packages/core` | — | Librería reutilizable: RFC 8785, `SKILL.md`, memoria encadenada, Merkle RFC 6962, anclaje, `ActionGate G0–G5`, `xdr-guard` V1–V10, `checkReleaseXdr` y prefijo Cavos |
| `packages/db` | — | Migración PostgreSQL *append-only*, triggers `forbid_mutation`/`forbid_rewrite`, `v_chain_audit` y reservas atómicas |
| `packages/tw` | — | Cliente tipado de Trustless Work Core API v2 |
| `packages/agent` | — | Bucle *fail-closed* del agente, adaptadores LLM (Anthropic SDK + OpenAI-compatible `LLM_BASE_URL`) y `SKILL.md` |
| `packages/contracts` | — | Contratos de tipos compartidos entre frontend, API y paquetes |
| `scripts` | — | `seed`, `deploy-escrow`, `rehearsal`, `supplier`, `auditor`, `resolve-reservation`, `resolve-uncertain-dispute`, `recycle-usdc`, `eval-5a`, `check-env` |

---

## Documentación completa

| Si quieres… | Archivo |
|---|---|
| Entender la arquitectura y el modelo de amenazas | [`docs/arquitectura.md`](docs/arquitectura.md) |
| Leer la especificación técnica fuente única | [`CLAUDE.md`](CLAUDE.md) |
| Seguir el guion de la demo paso a paso | [`docs/demo-script.md`](docs/demo-script.md) |
| Ver el Scope of Work y roadmap a Mainnet | [`docs/scope-of-work.md`](docs/scope-of-work.md) |
| Revisar la evidencia verificable de cada afirmación | [`docs/verificacion-afirmaciones.md`](docs/verificacion-afirmaciones.md) |
| Consultar las decisiones técnicas y compromisos | [`docs/decisiones.md`](docs/decisiones.md) |
| Revisar la verificación V7–V8 contra RPC real | [`docs/v7-v8-live.md`](docs/v7-v8-live.md) |
| Ver el plan de ejecución y reparto de trabajo | [`PLAN_DE_EJECUCION.md`](PLAN_DE_EJECUCION.md) |
| Ver el logotipo en PNG transparente | [`docs/assets/logo-code-witness.png`](docs/assets/logo-code-witness.png) |

---

## Equipo

Construido para la **Pura Vida Hackathon 2026** por **Marcell** y **Santiago Fuentes**:

- **Marcell ([`@marcell6449`](https://github.com/marcell6449))** — Arquitectura criptográfica, compuerta e integridad: `packages/core` (RFC 8785, Merkle RFC 6962, `ActionGate G0–G5`, `xdr-guard`), `packages/db` (esquema *append-only*, triggers y `v_chain_audit`), `apps/antifraud`, `apps/api/src/{witness,gate,dispute}`, `scripts/auditor.ts`, `eval:5a`, CI y verificación.
- **Santiago Fuentes** — Integración Stellar, Trustless Work, Cavos, agente y frontend: `packages/tw`, `packages/agent`, `apps/web`, `apps/api/src/{tw,sponsor,agent}`, scripts de ensayo/despliegue en Testnet, pruebas E2E en vivo y documentación.

---

## Licencia

Ver [`LICENSE`](LICENSE).
