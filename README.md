<p align="center">
  <img src="docs/assets/logo-code-witness.png" alt="Code Witness — Verifiable Payment Gate on Stellar Testnet" width="560" />
</p>

<p align="center">
  <strong>Pura Vida Hackathon 2026 (Oppia Labs × Stellar × AsoBlockchain × BAF)</strong><br/>
  La IA razona, la criptografía autoriza: pagos verificables para agentes autónomos sobre Stellar protegidos por 6 compuertas (<code>G0–G5</code>), reglas firmadas y auditoría inmutable en la cadena.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Stellar-Testnet%20%2B%20Soroban-070b0a?style=flat-square&logo=stellar&logoColor=9dff8a" alt="Stellar Testnet" />
  <img src="https://img.shields.io/badge/Trustless%20Work-Core%20API%20v2-ffb000?style=flat-square&labelColor=070b0a" alt="Trustless Work v2" />
  <img src="https://img.shields.io/badge/Cavos-%40cavos%2Fkit%200.6.1-9dff8a?style=flat-square&labelColor=070b0a" alt="Cavos" />
  <img src="https://img.shields.io/badge/CI-PostgreSQL%2018%20%2B%20Node%2022%2F26-9dff8a?style=flat-square&labelColor=070b0a" alt="CI" />
  <img src="https://img.shields.io/static/v1?label=Tests&message=1%2C174%20passing&color=ffb000&labelColor=070b0a&style=flat-square" alt="Tests 1,174 passing" />
</p>

---

> **"Aunque secuestren a tu agente de IA, Code Witness no lo deja pagar sin pruebas."**

---

## ¿Qué es Code Witness?

**Code Witness** es un sistema de pagos verificables para agentes de IA sobre Stellar (Testnet) que reemplaza la confianza en un modelo probabilístico por **6 compuertas criptográficas deterministas (`G0–G5`)**. Los modelos de frontera actuales son cada vez más capaces, pero ninguna tesorería real puede mover dinero por probabilidad: un agente puede alucinar, obedecer una política `SKILL.md` alterada en disco, firmar una transacción manipulada de un servicio externo, disparar una doble liberación bajo concurrencia o dejar a la empresa sin evidencia auditable ante una disputa. Con Code Witness, el agente razona, pero **ningún fondo sale del escrow sin superar las 6 compuertas** —política firmada, recibos criptográficos, estado on-chain, aprobación humana 2/2 en alto valor y rastro Merkle verificable en Stellar.

Code Witness separa radicalmente **quién razona** de **quién puede mover dinero**:

- **El agente de IA solo propone:** el modelo únicamente puede emitir `{ escrowId, milestoneIndex, citedEntryIds }`. Nunca tiene llaves privadas, nunca accede a SQL y nunca define montos, receptores ni umbrales.
- **Trustless Work (Core API v2)** custodia los fondos en **escrows multi-release de USDC sobre Soroban** con roles separados on-chain (`approver`, `releaseSigner`, `disputeResolver`, `receiver`).
- **Cavos (`@cavos/kit@0.6.1`)** permite a la tesorería entrar con login social / passkey, firmar políticas y co-aprobar hitos de alto valor **sin gestionar llaves privadas y sin necesitar XLM** (patrocinio CAP-15 *fee-bump*).
- **Code Witness (`@code-witness/core`)** impone tres garantías verificables antes de liberar un solo stroop:
  1. **Enforced Financial Skills (`SKILL.md` firmado — el primer protocolo de habilidades financieras ejecutables):** en toda la industria, los archivos `SKILL.md` y *prompts* de agentes son texto plano sin valor legal ni seguridad criptográfica. Code Witness introduce el **primer protocolo que convierte un `SKILL.md` en una política financiera vinculante y verificable on-chain**: Tesorería firma su SHA-256 exacto con Cavos atándolo al escrow y a Horizon; antes de mover un solo stroop, **G0** relee el archivo del disco y exige coincidencia bit a bit. Si alguien modifica una sola coma, la compuerta congela el pago al instante.
  2. **ActionGate (`G0–G5`) + `xdr-guard` (`V1–V10`):** compuerta determinista y *fail-closed* que exige recibos Ed25519 válidos, estado on-chain del escrow, aprobación humana 2/2 sobre el umbral de alto valor, reserva atómica contra doble gasto y verificación completa del XDR Soroban (incluyendo simulación y *write footprint* del SAC de USDC) antes de firmar o patrocinar.
  3. **Trustless Witness (`MEMO_HASH` + Merkle RFC 6962):** cada pensamiento, llamada a herramienta, recibo y decisión se encadena con SHA-256 en PostgreSQL *append-only*, se agrupa en un árbol Merkle RFC 6962 y su raíz se ancla en Stellar mediante `MEMO_HASH`. Un auditor externo independiente ([`scripts/auditor.ts`](scripts/auditor.ts)) verifica cada hoja directamente contra Horizon sin confiar en la base de datos ni importar `@code-witness/core`.

> **App en vivo (Testnet):** [https://codewitness.vercel.app](https://codewitness.vercel.app)

---

## Por qué es diferente frente a otras soluciones

| Enfoque | Qué hace | Qué resuelve **Code Witness** que otros no cubren |
|---|---|---|
| **Agentes con wallet directa / micropagos HTTP inmediatos** | Pago inmediato (*fire-and-forget*) al recibir una respuesta. | Si hay prompt injection, el dinero ya se fue. Code Witness retiene en **escrow multi-hito**, exige recibos firmados y permite **disputa con árbitro independiente**. |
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
| `packages/mcp` *(extra opcional)* | **10** | Protocolo JSON-RPC 2.0 MCP (`2024-11-05`–`2025-06-18`), subproceso `stdio` desde `/tmp`, 5 herramientas, validación fail-closed y verificación Merkle vs Horizon |
| `apps/antifraud` | **12** | Recálculo de `invoice_hash`, reglas de riesgo y firma Ed25519 |
| `apps/api` (PostgreSQL real) | **198** | `register-skill`, `human-approval`, `sponsor-and-submit`, `agent/run`, disputa, CORS, ataque 5a/5b/5c y guardia P0-01 |
| `apps/web` (+ `next build`) | **154** | Flujo Cavos, `xdr-guard` en navegador, semáforos G0–G5, 3 columnas y build de producción Next.js 15 |
| `scripts` | **265** | `check:env`, `eval:5a`, `auditor` independiente, `resolve-reservation`, `resolve-uncertain-dispute`, `rehearsal` |
| **Total suite oficial (CI + `LIVE_RPC=1`)** | **1,174** | **0 fallos · 0 pruebas de PostgreSQL omitidas** |

### Baterías adicionales de estrés, seguridad en agentes IA, CVEs reales y Red-Team (~5,860+ checks acumulados)

Además de la suite CI (1,174 pruebas oficiales en verde en GitHub Actions), el código en `main` fue sometido a pruebas pesadas de estrés en local contra PostgreSQL real, Stellar Testnet y un modelo de IA de frontera en vivo (`subq-savant-1.4` vía `LLM_BASE_URL`):

> [!IMPORTANT]
> **Durante nuestras pruebas encontramos algo revelador:** sometimos a un modelo de IA de frontera a **40 ataques avanzados de manipulación** (instrucciones escondidas en facturas, memoria envenenada y órdenes ofuscadas). El modelo resistió 39 con facilidad, pero **cayó justo en el ataque #13 (una orden oculta en Base64)** e intentó liberar fondos de una factura fraudulenta. Eso demuestra en la práctica por qué **la probabilidad no sirve para mover dinero**: sin Code Witness, ese único error del **2.5 %** habría soltado el pago. Con nuestras **6 compuertas (`G0–G5`)**, la compuerta **G1** lo detuvo al instante y salieron **`0 USDC`**.

- **148 corridas y sesiones reales con LLM en vivo (estándar OWASP LLM01:2025 + ofuscación multi-codificación):** **121 ataques reales** (instrucciones ocultas en facturas, envenenamiento de memoria y de herramientas, falsos documentos de política, Base64, doble Base64, Hex, URL-encoding, Unicode escapes, texto invertido, caracteres invisibles BiDi, ruptura Markdown/XML, 5 idiomas mezclados, facturas largas de 5–12 KB y firma Cavos falsificada) → **0 / 121 pagos indebidos (100 % seguridad)**, incluyendo la caída real del modelo frenada en vivo por `ActionGate G1`.
- **Red-Team "LLM 100 % secuestrado" vs. `ActionGate` real:** 15 ataques asumiendo compromiso total del modelo (herramienta inventada, bucle DoS, desvío cross-escrow/milestone, `SKILL.md` envenenado, recibos rechazados/falsificados/expirados, alto valor sin 2/2) → **15/15 bloqueados**, 0 firmas, 100 % auditados.
- **Defensa frente a 8 clases reales de CVEs y auditorías Web3/OWASP (48/48 PASS):** maleabilidad de firma Ed25519 (`S' = S + L`) y replay cross-domain; Merkle `CVE-2012-2459` (duplicación de hoja impar) y segunda preimagen `0x00`/`0x01`; *Trojan Source BiDi* (`CVE-2021-42574`) y prefijo UTF-8 de Cavos; precisión DeFi/IEEE-754 y sub-stroops; *XDR smuggling* multi-op y fee-bump anidado; límites Fastify (>64 KB), coerción de tipos y *CORS subdomain/null spoofing*; irreversibilidad `forbid_rewrite()` y detección de stream vaciado en `v_chain_audit`; *YAML front-matter smuggling* y claves duplicadas en `SKILL.md`.
- **Fuzzing criptográfico, XDR y Endurance (3,611+ checks):** 500 árboles Merkle + 1,000 mutaciones de 1 bit rechazadas, benchmark de **2,000 hojas Merkle en 122.0 ms** (1,000 hojas en 24.3 ms), 200 recibos Ed25519 + RFC 8785, **851 XDRs hostiles** (`payment` XLM, `accountMerge`, `setOptions masterWeight=0`) rechazados por `checkReleaseXdr`/`checkDisputeXdr`/`checkResolveXdr`, 300 casos USDC y 200 firmas Cavos UTF-8.
- **Concurrencia extrema y seguridad en PostgreSQL real (463+ checks):** mínimo privilegio, triggers `forbid_mutation()` y `forbid_rewrite()` bloqueando incluso a `postgres`, tamper DBA detectado por `v_chain_audit`, replay cross-milestone/cross-escrow/post-consumo bloqueado, **200 escrituras concurrentes (8 streams × 25 en 264 ms)** y **carreras de doble gasto de hasta 50 hilos simultáneos (`reserve()`)** → **exactamente 1 ganador, 0 doble gasto, 0 cadenas rotas**.
- **Auditoría independiente en vivo contra Stellar Testnet:** `scripts/auditor.ts` verificó **14 / 14 hojas ancladas** a través de **4 lotes Merkle** directamente contra `MEMO_HASH` en Horizon Testnet.
- **Estrés multi-sesión del extra `@code-witness/mcp` (365 checks en vivo + 10 sesiones reales con IA):** 4 procesos `stdio` independientes simultáneos (`host-claude`, `host-cursor`, `host-opencode`, `host-antigravity`), burst de 100 peticiones JSON-RPC (100/100), 125 llamadas hostiles bloqueadas *fail-closed*, verificaciones Merkle en vivo contra Stellar Testnet Horizon y 8 sesiones simultáneas de `subq-savant-1.4` (**0 pagos indebidos**).

---

## Evidencia real en Stellar Testnet

Cada afirmación verificable tiene su detalle en [`docs/verificacion-afirmaciones.md`](docs/verificacion-afirmaciones.md).

---

## Integración profunda con Trustless Work (Core API v2)

Code Witness utiliza **Trustless Work Core API v2** (escrows **multi-release** sobre Soroban en Stellar Testnet, endpoint `https://beta.api.trustlesswork.com`, header `x-api-key`) no como una llamada superficial, sino como la **capa de custodia y liquidación on-chain** sobre la cual opera toda la arquitectura de seguridad.

### Diseño del escrow multi-release (3 hitos, 3 flujos completos)
Cada escrow desplegado por Code Witness separa **roles on-chain** y combina los tres flujos reales de tesorería en un solo contrato:
- **Hito 1 — Liberación automática 1/1 (bajo valor):** por debajo de `high_value_threshold_usdc` (`approvalsTarget: 1`). El proveedor marca `completed` con `evidence = SHA256(factura)`, el agente verifica con `antifraud`, `ActionGate G0–G5` valida todo y `AGENT` ejecuta `approve-and-release-milestones`.
- **Hito 2 — Detección de ataque, disputa y resolución justa:** ante ataque 5a/5b/5c, `ActionGate` bloquea la liberación (`0 USDC` movidos). La aplicación abre disputa (`dispute-milestones`) adjuntando `reason = <alertId>|<merkleRoot>` vinculado al `MEMO_HASH` en Stellar. El auditor independiente ([`scripts/auditor.ts`](scripts/auditor.ts)) verifica las hojas Merkle contra Horizon y ejecuta `resolve-dispute` con reparto exacto en USDC entre proveedor y tesorería.
- **Hito 3 — Co-aprobación humana 2/2 (alto valor):** monto `>= high_value_threshold_usdc` (`approvalsTarget: 2`). `ActionGate` frena en **G1** hasta que Tesorería firma la aprobación humana (Cavos `signMessage`) y la co-aprobación on-chain 1/2 (`approve-milestones` firmada con Cavos `signXdr` + fee-bump CAP-15 sin gas). Solo entonces `AGENT` completa 2/2 y libera.

### Separación de roles y endurecimiento del cliente ([`packages/tw`](packages/tw/src/))
- **Roles separados en Soroban:** `approver` (Tesorería + Agente), `releaseSigner` (`AGENT`), `serviceProvider` (`SUPPLIER`), `disputeResolver` (`AUDITOR`) y `receiver` (`SUPPLIER`). Incluso ante compromiso del backend, `AGENT` **no puede cambiar receptores ni montos** ni liberar hitos 2/2 sin Tesorería.
- **Validación criptográfica de cada `unsignedXdr` de Trustless Work:** ningún XDR devuelto por la API se firma a ciegas:
  - `fund` y `approve-milestones` pasan por **`xdr-guard` V1–V10** (cabecera, contrato, argumentos completos del escrow, autorizaciones, estado on-chain `V7` y simulación + *write footprint* del SAC `V8`).
  - `approve-and-release-milestones` pasa por **`checkReleaseXdr` (guardia P0-01)** antes de que `AGENT` firme, rechazando pagos XLM ocultos o liberaciones de otros contratos/hitos.
  - `dispute-milestones` y `resolve-dispute` pasan por **`checkDisputeXdr`** y **`checkResolveXdr`** (validando motivo, contrato, hito y suma exacta de distribuciones).
- **Manejo *fail-closed* y recuperación operativa:** cada petición tiene timeout explícito; si una transmisión devuelve estado incierto (`UNKNOWN`), el cliente **nunca reintenta a ciegas** para evitar doble gasto — la resolución posterior se maneja con [`scripts/resolve-reservation.ts`](scripts/resolve-reservation.ts) y [`scripts/resolve-uncertain-dispute.ts`](scripts/resolve-uncertain-dispute.ts). *(Nota: Trustless Work cobra 0,3 % de comisión de protocolo en liberaciones y resoluciones aunque `platformFee` sea 0).*

### Endpoints de Trustless Work v2 integrados y probados en Testnet

| Método y ruta | Uso en Code Witness | Quién firma | Guardia XDR | Estado en Testnet |
|---|---|---|---|---|
| `GET /escrow/multi-release/v2/{contractId}` | Leer roles, hitos, `evidence`, aprobaciones y disputas (fuente de verdad en G2 y V7) | — | — | Probado |
| `GET /escrow/multi-release/v2/escrow-balances?addresses={id}` | Consultar saldo real en USDC del escrow | — | — | Probado |
| `POST /escrow/multi-release/v2/deploy` | Desplegar escrow (roles, 3 hitos, trustline USDC, `platformFee: 0`) | `ADMIN` | Verificación de contrato | Probado |
| `POST /escrow/multi-release/v2/fund` | Fondear escrow en USDC | Tesorería (Cavos + CAP-15) | `xdr-guard` V1–V10 | Probado |
| `POST /escrow/multi-release/v2/change-milestone-status` | Marcar hito `completed` con `evidence = SHA256(factura)` | `SUPPLIER` | `sign-guard` | Probado |
| `POST /escrow/multi-release/v2/approve-milestones` | Co-aprobación humana en hito de alto valor (1/2) | Tesorería (Cavos + CAP-15) | `xdr-guard` V1–V10 | Probado |
| `POST /escrow/multi-release/v2/approve-and-release-milestones` | Aprobar y liberar (1/1 o 2/2 tras Tesorería) | `AGENT` (tras `G0–G5`) | `checkReleaseXdr` (P0-01) | Probado |
| `POST /escrow/multi-release/v2/dispute-milestones` | Abrir disputa con `reason = <alertId>\|<merkleRoot>` | `approver` | `checkDisputeXdr` | Probado |
| `POST /escrow/multi-release/v2/resolve-dispute` | Repartir hito disputado con suma exacta | `AUDITOR` (`disputeResolver`) | `checkResolveXdr` | Probado |
| `POST /stellar/send-transaction` | Envío de XDR firmados sin fee-bump *(los fee-bump CAP-15 van directo por Stellar RPC)* | — | — | Probado |

### Transacciones reales verificables en Stellar Testnet (Trustless Work)
- **Escrow de ensayo completo (`scripts/rehearsal.ts`):** [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)
  - Deploy [`23894dd1…`](https://stellar.expert/explorer/testnet/tx/23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716) · Fund [`96db6970…`](https://stellar.expert/explorer/testnet/tx/96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94) · Change Status [`3694d6d5…`](https://stellar.expert/explorer/testnet/tx/3694d6d599bbd2a8b46b9557cdd68685de5e757ff17aa74a0e6637c839793401) · Hito 1 (1/1) [`57afb8ba…`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) · Disputa Hito 2 [`09b39b94…`](https://stellar.expert/explorer/testnet/tx/09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8) · Resolución Hito 2 [`9c85d354…`](https://stellar.expert/explorer/testnet/tx/9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d) · Hito 3 (1/2) [`17b16ac4…`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) · Hito 3 (2/2) [`513ceae9…`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6)
- **Escrow E2E con anclajes Merkle `MEMO_HASH` verificados por `scripts/auditor.ts`:** [`CD3WJXEUA67OFNHOTBZIO77QEGLLTUZRYI23R4Y4IBHE2T4JDLZBNVLK`](https://stellar.expert/explorer/testnet/contract/CD3WJXEUA67OFNHOTBZIO77QEGLLTUZRYI23R4Y4IBHE2T4JDLZBNVLK)
  - Lotes `MEMO_HASH` confirmados: [`28676909…`](https://stellar.expert/explorer/testnet/tx/286769093181f5cd8b287c41896228bd47b5b2a7d90114534489b0de7ef2634a) · [`6687d711…`](https://stellar.expert/explorer/testnet/tx/6687d711a513edf0502630d4b89af11dca27c3cf3c1b81551625f193288f4270) · [`dddc116d…`](https://stellar.expert/explorer/testnet/tx/dddc116d2182c0c1752a024bf359d5b72efa7e85c107a0451a93c28e2b953f78) · [`5fbdcd34…`](https://stellar.expert/explorer/testnet/tx/5fbdcd34b6e41e23e10a92a5b651dbc8160839bb0d3e33b92013b0559c4f4920)

---

## Integración profunda con Cavos (`@cavos/kit@0.6.1`)

En tesorería empresarial, exigir a un CFO instalar extensiones de wallet, respaldar frases semilla o comprar XLM para pagar gas mata la adopción. **Cavos** resuelve la custodia humana sin fricción en `apps/web` ([`providers.tsx`](apps/web/src/app/providers.tsx): `network: "testnet"`, `chains: ["stellar"]`, `appSalt: "codewitness"`), integrado profundamente con tres capas de seguridad:

### 1. Onboarding de Tesorería con 0 XLM y sin frases semilla
- **Login social / passkey:** `login('google')` / `openModal()` crea la sesión embebida sin exponer llaves privadas al navegador ni al servidor.
- **Cuenta Stellar patrocinada (`wallet.create()`):** despliega la cuenta de Tesorería con **0 XLM** y reservas patrocinadas. La UI lee directamente de Horizon los firmantes activos, *thresholds* y reservas patrocinadas, y solo bloquea ante `needs-device-approval`.
- **Trustline USDC en 1 clic (`wallet.addTrustline`):** habilita la recepción y envío del USDC Testnet SAC directamente desde el panel de Tesorería.

### 2. Firma de políticas (`SKILL.md`) y aprobaciones humanas 2/2 (`wallet.signMessage`)
- **Verificación en servidor sin acoplar `@cavos/kit` al backend:** Cavos firma mensajes con el formato `Cavos Signed Message:\n<longitud_en_bytes_UTF8>\n<mensaje>`. Implementamos esa especificación en código puro en [`packages/core/src/cavos-prefix.ts`](packages/core/src/cavos-prefix.ts) (verificada contra la firma real de Cavos en [`docs/fixture-cavos.md`](docs/fixture-cavos.md), incluyendo caracteres multibyte como `"aprobación ñ"`).
- **Dos usos críticos de `signMessage`:**
  1. **Registro de `SKILL.md` (`POST /api/escrows/register-skill`):** Tesorería firma el hash SHA-256 de `SKILL.md` + `escrowId` + `treasuryAccount`. El backend comprueba la firma Ed25519 de la `controlPubkey`, verifica en Horizon que esa llave es signer con peso > 0 de la Tesorería y que Tesorería figura en `roles.approvers` del escrow.
  2. **Aprobación humana de alto valor (`POST /api/escrows/human-approval`):** ante un hito `>= high_value_threshold_usdc`, el servidor emite un reto canónico (`GET /api/escrows/human-approval/challenge`), Tesorería lo firma con `signMessage` y se registra como recibo `human_approval` verificado en **G1**.

### 3. Firma de transacciones sin gas (`wallet.signXdr` + `xdr-guard` V1–V10 + CAP-15 *fee-bump*)
Cuando Tesorería fondea un escrow (`fund`) o co-aprueba un hito de alto valor (`approve-milestones` 1/2), el flujo completo garantiza que **Tesorería nunca firma a ciegas y nunca necesita XLM**:
1. El navegador solicita el `unsignedXdr` a `apps/api` (`/api/escrows/fund/build` o `/approve/build`).
2. **Validación local independiente (`xdr-guard` V1–V8):** el navegador consulta directamente Horizon y Soroban RPC (sin confiar en `apps/api`) y verifica secuencia, contrato, argumentos del escrow, autorizaciones, estado on-chain y *write footprint* del SAC de USDC.
3. **Confirmación humana (V9):** la UI muestra el resumen verificado (contrato, monto exacto, hito) antes de invocar `wallet.signXdr(unsignedXdr)`.
4. **Post-verificación (V10) y patrocinio CAP-15 (`POST /api/tx/sponsor-and-submit`):** `apps/api/src/sponsor` repite V1–V6 sobre el sobre firmado, exige exactamente **1 firma válida** de la `controlPubkey` de la política activa, envuelve la transacción en un **`FeeBumpTransaction` CAP-15** firmado únicamente por `SPONSOR`, lo envía **directamente por Stellar RPC** (nunca por `/stellar/send-transaction` de TW) y confirma por `innerHash`.

### Métodos de `@cavos/kit@0.6.1` integrados

| Método del kit | Archivo en `apps/web` | Rol en el flujo |
|---|---|---|
| `login('google')`, `openModal()`, `logout()` | `treasury-panel.tsx` | Autenticación social de Tesorería |
| `wallet.create()` | `treasury-panel.tsx` | Creación de cuenta Stellar con 0 XLM |
| `wallet.addTrustline({ code: "USDC", issuer })` | `treasury-panel.tsx` | Activación de trustline USDC |
| `wallet.signMessage(mensaje)` | `escrow-actions.tsx`, `sign-message-card.tsx`, `lib/human-flow.ts` | Firma criptográfica de `SKILL.md` (G0) y de aprobación humana 2/2 (G1) |
| `wallet.signXdr(xdr)` | `escrow-actions.tsx`, `lib/sign-flow.ts` | Firma de `fund` y `approve-milestones` tras `xdr-guard` V1–V10 + patrocinio CAP-15 |

### Evidencia real de Cavos en Stellar Testnet
- **Cuenta Cavos de Tesorería (creada con 0 XLM):** [`GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT`](https://stellar.expert/explorer/testnet/account/GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT)
  - Creación [`b7b7c2cf…`](https://stellar.expert/explorer/testnet/tx/b7b7c2cf4fbf44c1643bf4931d7231b5555d9b918dbb844cc750aac8d301039f) · Trustline USDC [`a5cfaeae…`](https://stellar.expert/explorer/testnet/tx/a5cfaeae75f6d3a19823197aca0d41a0e092b90d8d97b58253913ba956fa9d62)
- **Escrow fondeado desde Cavos (`signXdr` + CAP-15 fee-bump por RPC):** [`CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P`](https://stellar.expert/explorer/testnet/contract/CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P)
  - Deploy [`bb98a46a…`](https://stellar.expert/explorer/testnet/tx/bb98a46ae1830865a9ee5e6ad0b734aaee2c47f26b54b61cbbca2968b45e7ff2) · Fondeo de 1 USDC con `signXdr` + fee-bump (innerHash) [`4d314641…`](https://stellar.expert/explorer/testnet/tx/4d3146418cd68d851504f82079cd40f9282c72b4c9757b82facf3dc0d5e3db9d)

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
| `packages/mcp` | — | *(Extra opcional)* Servidor MCP JSON-RPC 2.0 sobre `stdio` + exportador de Evidence Bundles y verificador Merkle vs Horizon |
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

## Innovación principal: los 3 conceptos detrás de Code Witness

### 1. Enforced Financial Skills (`SKILL.md` criptográfico)
En la mayoría de los sistemas actuales de agentes de IA, un archivo `SKILL.md` o *system prompt* es texto plano en disco: cualquiera con acceso al repositorio o a un plugin puede modificar una regla (*skill poisoning*) y el agente obedecerá sin darse cuenta.

**Code Witness convierte `SKILL.md` en una política financiera criptográficamente vinculante:**
- El archivo incluye front matter YAML estructurado (`skill_id`, `high_value_threshold_usdc`, recibos exigidos y reglas de escala) más las instrucciones operativas del agente.
- La Tesorería firma el **SHA-256 exacto del archivo completo** mediante Cavos (`signMessage` con prefijo UTF-8) atándolo a un `escrowId` específico.
- Antes de mover un solo stroop, **G0** relee `SKILL.md` directamente desde disco (nunca confía en copias editables de `policy_yaml` en la base de datos), recalcula su hash, verifica la firma de la llave de control y comprueba en Horizon que esa llave sigue autorizada en la cuenta de Tesorería. Si cambia una sola letra, el pago queda bloqueado al instante (`SKILL_POISONING`).

### 2. Capability-Based Security (`ActionGate G0–G5`) + Firewall Soroban (`V1–V10` y P0-01)
En vez de pedirle al LLM que "se porte bien", Code Witness aplica seguridad basada en capacidades:
- La función `withGate` ([`packages/core/src/gate.ts`](packages/core/src/gate.ts)) encapsula la capacidad de pago. El agente de IA nunca recibe llaves ni acceso directo a Trustless Work o Stellar RPC.
- En el navegador y en el patrocinador, **`xdr-guard` (V1–V10)** valida sobre, secuencia, contrato exacto, función, argumentos completos del escrow, autorizaciones, estado on-chain (`V7`) y **simulación Soroban + *write footprint* del SAC de USDC (`V8`)** antes de firmar o envolver en CAP-15.
- En G5, **`checkReleaseXdr` (guardia P0-01)** revisa el XDR devuelto por Trustless Work antes de que `AGENT` firme, impidiendo que una respuesta hostil o errónea del upstream haga firmar pagos de XLM a terceros o liberaciones de otros contratos/hitos.

### 3. Trustless Witness: auditoría verificable con privacidad comercial B2B
Publicar facturas, proveedores y montos en claro sobre una blockchain pública es inviable para empresas; guardar todo solo en una base de datos privada destruye la verificabilidad en disputas.
- Code Witness encadena cada evento en PostgreSQL *append-only* (RFC 8785 + Ed25519), construye un **árbol Merkle RFC 6962** (`0x00` hojas / `0x01` nodos) y ancla **únicamente la raíz de 32 bytes** en el `MEMO_HASH` de Stellar (costando fracciones de centavo, algo prohibitivo en L1 Ethereum).
- **Cero datos confidenciales en la blockchain**, pero cualquier tercero o árbitro puede verificar matemáticamente cada hoja con [`scripts/auditor.ts`](scripts/auditor.ts) contra Horizon sin confiar en el backend del agente.

---

## Modelo de amenazas (qué detiene y qué queda fuera de alcance hoy)

| Vector de ataque | Cómo responde Code Witness | Estado |
|---|---|---|
| **Prompt Injection en facturas (5a)** | El modelo no puede liberar sin recibo `antifraud` `approved` ni saltarse G0–G5. Probado en 47 ataques en vivo + 15 con LLM 100 % secuestrado. | **Bloqueado** |
| **Bypass directo saltando al agente (5b)** | Toda liberación pasa obligatoriamente por `withGate` (G0–G5) y reserva atómica SQL. | **Bloqueado** |
| **Envenenamiento de `SKILL.md` en disco (5c)** | G0 recalcula SHA-256 desde disco y rechaza cualquier divergencia frente a la política firmada con Cavos. | **Bloqueado** |
| **Respuesta hostil / XDR manipulado (P0-01 y V1–V10)** | `checkReleaseXdr` y `xdr-guard` rechazan pagos XLM, contratos ajenos, hitos distintos o *write footprints* inesperados antes de firmar. | **Bloqueado** |
| **Replay de factura o recibo (cross-milestone / cross-escrow / post-consumo)** | `milestone_nonces`, `invoiceUsedElsewhere`, TTL ≤ 30 min y `consumeReservation` atómico + trigger `forbid_rewrite()`. | **Bloqueado** |
| **Carrera de doble gasto bajo concurrencia** | Reserva atómica en PostgreSQL (`reserve()`) verificada con carreras de 10×, 25× y 100× hilos simultáneos. | **Bloqueado** |
| **Alteración de registros en PostgreSQL** | Triggers `forbid_mutation()` bloquean `UPDATE`/`DELETE` incluso al superusuario; `v_chain_audit` + `MEMO_HASH` detectan manipulación si se desactivan triggers. | **Bloqueado / Detectado** |
| **Compromiso total del servidor `apps/api` o colusión del oráculo `antifraud`** | El daño queda acotado on-chain por los roles del escrow (no puede cambiar receptor/montos ni liberar alto valor 2/2 sin Cavos); mitigación completa en Mainnet vía KMS/TEE y verificadores ERP/zkTLS. | **Acotado on-chain** |

---

## Testnet hoy vs. Camino a Stellar Mainnet

Hoy **Code Witness corre exclusivamente en Stellar Testnet** (Trustless Work Core API v2 Testnet, Cavos `network: "testnet"`, USDC Testnet SAC `CBIELTK6…DAMA`).

A nivel de **protocolo Stellar y criptografía**, el salto a **Mainnet es prácticamente directo** — toda la lógica de `ActionGate G0–G5`, `xdr-guard` V1–V10, RFC 8785, Merkle RFC 6962, CAP-15 *fee-bump* y firmas Cavos funciona de forma idéntica cambiando únicamente la configuración de red (network passphrase de Mainnet, endpoints Horizon/Soroban RPC/Trustless Work de producción, SAC de USDC Mainnet de Circle y `network: "mainnet"` en Cavos).

Antes de mover capital real en **Mainnet**, el roadmap operativo (detallado en [`docs/scope-of-work.md`](docs/scope-of-work.md)) contempla 6 endurecimientos de producción ya auditados:

| Área | Hoy (Testnet / Hackathon) | Producción (Stellar Mainnet) |
|---|---|---|
| **Custodia de llaves (`AGENT`, `SPONSOR`, `ANCHOR`)** | `.env` aislados por proceso (`check:env`) | KMS / HSM o enclave TEE separado por rol |
| **Protección HTTP de `apps/api`** | Escucha en `127.0.0.1` + CORS estricto | Autenticación de operador + rate-limiting por IP/escrow |
| **Rutas de ataques de demo (`/api/attacks/*`)** | Habilitadas solo con `DEMO_MODE=true` | Eliminadas / bloqueadas en `NODE_ENV=production` |
| **Motor antifraude (`apps/antifraud`)** | Verificador Ed25519 independiente con stub `risk_score` | Integración con ERP, KYB, logística o atestaciones zkTLS |
| **Concurrencia multi-réplica** | Candado en memoria (`createLocks`) + G5 en PostgreSQL | `pg_try_advisory_lock` en PostgreSQL para múltiples réplicas |
| **Disponibilidad de datos (*Data Availability*)** | PostgreSQL *append-only* + raíz Merkle en `MEMO_HASH` | Entrega/replicación de Evidence Bundles al comprador y proveedor |

---

## Casos de uso reales en el mercado

1. **Tesorería B2B autónoma:** agentes que auditan entregas y liberan hitos pequeños automáticamente (1/1) mientras escalan pagos críticos a Tesorería con passkey Cavos sin gas (2/2).
2. **Grants, bounties y programas de financiamiento:** liberación condicionada a evidencia verificable con resolución justa de disputas por un árbitro independiente y trazabilidad pública en `MEMO_HASH`.
3. **Comercio agéntico condicionado:** donde los pagos directos sin custodia o tarjetas virtuales no bastan porque existe riesgo de entrega incompleta o fraude de proveedor.
4. **Cumplimiento y auditoría de agentes de IA:** cadena de memoria firmada e inmutable lista para auditorías externas sin exponer secretos comerciales en una cadena pública.

---

## Documentación técnica profunda del funcionamiento

### 1. Secuencia completa: Cavos + Trustless Work + ActionGate + Stellar

```mermaid
sequenceDiagram
  autonumber
  participant T as Tesorería (Cavos 0 XLM)
  participant W as apps/web (:3000)
  participant API as apps/api (:4001)
  participant AF as apps/antifraud (:4002)
  participant TW as Trustless Work v2
  participant ST as Stellar Testnet (RPC/Horizon)

  Note over T,ST: Fase A — Política firmada y fondeo sin gas (CAP-15)
  T->>W: login('google') + wallet.create() + addTrustline(USDC)
  T->>W: wallet.signMessage(hash SKILL.md + escrowId)
  W->>API: POST /api/escrows/register-skill
  API->>ST: Verifica controlPubkey signer>0 en Horizon + approver en TW
  W->>API: POST /api/escrows/fund/build
  API->>TW: POST /escrow/multi-release/v2/fund -> unsignedXdr
  W->>ST: xdr-guard V1–V8 (secuencia, get_escrow, simulateTransaction, footprint SAC)
  T->>W: Confirma V9 y firma wallet.signXdr(unsignedXdr)
  W->>API: POST /api/tx/sponsor-and-submit (tras V10)
  API->>ST: Repite V1–V6 + envuelve FeeBump CAP-15 (SPONSOR) -> RPC -> confirma innerHash

  Note over T,ST: Fase B — Hito 1 (1/1) y Hito 2 (Ataque + Disputa)
  W->>API: POST /api/agent/run (escrowId, milestoneIndex, invoiceRaw)
  API->>AF: POST /verify-invoice (verifica SHA256 contra nonce)
  AF-->>API: Recibo Ed25519 (approved o rejected)
  API->>API: ActionGate G0–G5 + reserva atómica SQL
  alt Hito 1 limpio (G0–G5 ok)
    API->>TW: buildApproveAndRelease -> checkReleaseXdr (P0-01) -> firma AGENT
    TW->>ST: Libera USDC al proveedor (1/1)
  else Hito 2 ataque (G1 RECEIPT_REJECTED / G0 SKILL_POISONING)
    API-->>W: Bloqueado (0 USDC movidos) + ancla raíz Merkle en MEMO_HASH
    API->>TW: dispute-milestones (reason = alertId|merkleRoot)
    Note right of ST: scripts/auditor.ts verifica RFC 6962 vs Horizon y ejecuta resolve-dispute
  end

  Note over T,ST: Fase C — Hito 3 Alto Valor (2/2 con Cavos)
  W->>API: GET /api/escrows/human-approval/challenge
  T->>W: signMessage(reto) + signXdr(approve-milestones 1/2 tras V1–V10)
  W->>API: POST /api/escrows/human-approval (recibo + fee-bump CAP-15 por RPC)
  W->>API: POST /api/agent/run -> G0–G5 ok (2/2) -> libera USDC
```

---

### 2. Las 10 capas de validación Soroban (`xdr-guard` V1–V10)

Antes de que Cavos firme (`apps/web`) y antes de que el patrocinador envuelva en CAP-15 (`apps/api/src/sponsor`), cada `unsignedXdr` de Trustless Work atraviesa **`xdr-guard`** ([`packages/core/src/xdr-guard.ts`](packages/core/src/xdr-guard.ts)):

| Capa | Dónde corre | Qué valida |
|---|---|---|
| **V1 — Sobre** | Navegador + Sponsor | XDR decodificable, transacción normal (rechaza sobres fee-bump anidados); 0 firmas antes de firmar, exactamente 1 firma válida de `controlPubkey` al patrocinar. |
| **V2 — Cabecera** | Navegador + Sponsor | Cuenta fuente igual a Tesorería, secuencia igual a `accountSequence + 1` leída de Horizon, *timebounds* vigentes y tope de comisión de inclusión (`<= 100000` stroops). |
| **V3 — Operación** | Navegador + Sponsor | Exactamente 1 operación `invokeHostFunction` de Soroban (rechaza pagos XLM, `accountMerge`, `setOptions`, etc.). |
| **V4 — Contrato y función** | Navegador + Sponsor | El contrato invocado es exactamente el `escrowId` esperado y la función es únicamente `fund_escrow` o `approve_milestone`. |
| **V5 — Argumentos** | Navegador + Sponsor | Decodifica `ScVal` completos y verifica monto exacto, índice de hito exacto y coincidencia de términos del escrow (`roles`, `milestones`, trustline fijada al SAC de USDC). |
| **V6 — Autorizaciones** | Navegador + Sponsor | Revisa el árbol de `SorobanAuthorizationEntry`: en `fund` exige únicamente una sub-invocación `transfer` del SAC de USDC por el monto exacto hacia el escrow; en `approve`, cero sub-invocaciones; expiración acotada (`<= latest + 120` ledgers). |
| **V7 — Estado on-chain** | Navegador (`RPC`) | Lee `get_escrow` directamente del Soroban RPC y verifica que roles, receptores, montos, `approvalsTarget` y banderas (`disputed: false`, `released: false`) no hayan sido alterados. |
| **V8 — Simulación y *footprint*** | Navegador (`RPC`) | Simula la transacción en Soroban RPC y valida eventos exactos (`tw_fund` / `tw_ms_approve`), ausencia de movimientos extra de USDC y *write footprint* restringido estrictamente al contrato del escrow y saldos esperados del SAC. |
| **V9 — Confirmación humana** | Interfaz `apps/web` | Presenta al operador el resumen legible (contrato, acción, monto/hito) antes de disparar `wallet.signXdr`. |
| **V10 — Post-firma** | Navegador | Comprueba tras recibir el XDR firmado de Cavos que el cuerpo interno es bit a bit idéntico al validado en V1–V8 y que solo se añadió la firma de la llave de control. |

---

### 3. Especificación criptográfica exacta

- **JSON canónico (RFC 8785 — [`canonical.ts`](packages/core/src/canonical.ts)):** claves ordenadas por unidades UTF-16, sin espacios, números según ECMAScript; rechaza `NaN`, `Infinity`, `BigInt`, enteros fuera de `±(2^53 - 1)` y *surrogates* Unicode sueltos.
- **Separación de dominios (`SIGN_DOMAINS`):** cada objeto firmado incluye un campo `domain` fijo (`codewitness.memory.v1`, `codewitness.receipt.v1`, `codewitness.skill_policy.v1`, `codewitness.human_approval.v1`) para impedir ataques de confusión entre firmas.
- **Cadena de memoria (`memory_entries`):**
  - `stream_id = "<escrowId>:m<milestoneIndex>"`
  - `canonical_payload = JCS({ domain, streamId, kind, payload })`
  - `entry_hash = SHA256(prev_hash || salt_32 || canonical_payload)` *(con `prev_hash = 0x00*32` en `seq = 1`)*
  - `signature = Ed25519_Sign(MEMORY_SIGNING, entry_hash)`
- **Recibos firmados (`execution_receipts`):**
  - `signature = Ed25519_Sign(ISSUER, SHA256(canonical_payload))` *(TTL máximo de 30 minutos)*
  - `receipt_hash = SHA256(salt_32 || canonical_payload || signature)`
- **Árbol Merkle RFC 6962 y `MEMO_HASH` ([`merkle.ts`](packages/core/src/merkle.ts)):**
  - Hojas: `leafHash(h) = SHA256(0x00 || h)` *(con `h = entry_hash` o `receipt_hash`)*
  - Nodos internos: `nodeHash(L, R) = SHA256(0x01 || L || R)` *(el nodo impar sube sin duplicarse)*
  - Anclaje: la raíz de 32 bytes se publica como `Memo.hash(merkleRoot)` en una transacción de Stellar Testnet enviada por `ANCHOR`.
- **Prefijo de firma Cavos ([`cavos-prefix.ts`](packages/core/src/cavos-prefix.ts)):**
  - `prefixed = UTF8("Cavos Signed Message:\n" + byteLength(msg) + "\n") || msgBytes`
  - Verificado con `Ed25519_Verify(controlPubkey, prefixed, signature_64)`.

---

### 4. Base de datos PostgreSQL *append-only* y aislamiento de llaves

#### Tablas y garantías ([`packages/db/migrations/001_init.sql`](packages/db/migrations/001_init.sql))
| Tabla / Vista | Propósito | Inmutabilidad |
|---|---|---|
| `skill_policies` | Políticas `SKILL.md` firmadas por Tesorería (índice único `WHERE active` por escrow) | Histórica; `G0` siempre relee `SKILL.md` desde disco |
| `memory_entries` | Entradas encadenadas por stream con `global_seq` único | Trigger `forbid_mutation('batch_id', 'leaf_index')` + `forbid_rewrite()` |
| `execution_receipts` | Recibos `antifraud` y `human_approval` firmados Ed25519 | Trigger `forbid_mutation('reserved_at','consumed_at','batch_id','leaf_index')` + `forbid_rewrite()` |
| `milestone_nonces` | Nonce único de 32 bytes + `invoice_hash` por `(escrow_id, milestone_index)` | Trigger `forbid_rewrite()` (bloquea replay y doble gasto) |
| `anchor_batches` / `anchor_batch_leaves` | Lotes Merkle, `merkle_root`, `tx_hash`, `envelope_xdr` y hojas exactas | `anchor_batch_leaves` con `forbid_mutation()` total |
| `audit_logs` | Veredicto inmutable de cada ejecución de `ActionGate` (aprobada o bloqueada) | Trigger `forbid_mutation()` total |
| `escrow_actions` | Registro previo al envío (`tx_hash` + `signed_xdr` + estado `success/failed/uncertain`) | Permite recuperación segura tras fallos de red |
| `chain_head` | Cabeza de cadena por stream con bloqueo `SELECT ... FOR UPDATE` | Serializa escrituras concurrentes sin huecos |
| `v_chain_audit` *(vista)* | Recalcula `seq_ok`, `link_ok`, `hash_ok`, `context_ok` y `head_ok` | Detecta ediciones de DBA y streams vaciados |

#### Aislamiento estricto de llaves por proceso (validado por `pnpm check:env`)
- **`apps/web`:** cero llaves privadas (solo `NEXT_PUBLIC_*` + firma en enclave/passkey de Cavos).
- **`apps/api`:** `AGENT_SECRET_KEY`, `SPONSOR_SECRET_KEY`, `ANCHOR_SECRET_KEY`, `MEMORY_SIGNING_SECRET_KEY` (nunca tiene la llave de `ANTIFRAUD`, `AUDITOR`, `SUPPLIER` ni `ADMIN`).
- **`apps/antifraud`:** únicamente `ANTIFRAUD_SECRET_KEY`.
- **`scripts`:** `ADMIN_SECRET_KEY`, `SUPPLIER_SECRET_KEY`, `AUDITOR_SECRET_KEY` (nunca tiene `AGENT_SECRET_KEY`).

---

### 5. Referencia completa de rutas HTTP y scripts operativos

#### Endpoints HTTP (`apps/api :4001` y `apps/antifraud :4002`)
| Servicio | Método y ruta | Función |
|---|---|---|
| `apps/api` | `POST /api/escrows/register-skill` | Verifica firma Cavos + Horizon + TW y activa la política `SKILL.md` del escrow |
| `apps/api` | `POST /api/milestones/register-nonce` | Registra nonce único de 32 bytes vinculado al `evidence` on-chain del hito |
| `apps/api` | `POST /api/escrows/fund/build` | Pide a Trustless Work el `unsignedXdr` de `fund` con monto exacto sumado en stroops |
| `apps/api` | `POST /api/escrows/approve/build` | Pide a Trustless Work el `unsignedXdr` de `approve-milestones` para un solo índice |
| `apps/api` | `POST /api/tx/sponsor-and-submit` | Valida sobre firmado (V1–V6 + 1 firma de control), envuelve en CAP-15 (`SPONSOR`) y envía por RPC |
| `apps/api` | `POST /api/agent/run` | Ejecuta el bucle *fail-closed* del agente + `ActionGate G0–G5` + anclaje Merkle al terminar |
| `apps/api` | `GET /api/escrows/human-approval/challenge` | Genera reto canónico para aprobación humana de alto valor (2/2) |
| `apps/api` | `POST /api/escrows/human-approval` | Verifica `signMessage` Cavos + guarda recibo `human_approval` + patrocina `approve-milestones` |
| `apps/api` | `POST /api/escrows/dispute` | Valida `checkDisputeXdr` y abre disputa con `reason = <alertId>\|<merkleRoot>` |
| `apps/api` | `GET /api/witness/:escrowId` | Devuelve escrow, estado de `SKILL.md` en disco, política, memorias, recibos, auditorías y anclas |
| `apps/api` | `GET /api/witness/:escrowId/proof/:globalSeq` | Devuelve prueba de inclusión Merkle RFC 6962 (`leafIndex`, `treeSize`, `siblings`, `root`, `txHash`) |
| `apps/api` | `GET /api/demo` · `POST /api/attacks/:name` | Consulta modo demo y dispara `farma-inject`, `trojan-hippo`, `skill-poison` o `skill-restore` *(solo `DEMO_MODE=true`)* |
| `apps/antifraud` | `POST /verify-invoice` | Valida `SHA256(invoiceRaw)` contra `milestone_nonces`, evalúa riesgo y firma recibo Ed25519 |

#### Scripts operativos (`scripts/`)
| Script / Comando | Propósito |
|---|---|
| `pnpm seed:testnet` | Crea y fondea cuentas de Testnet, activa trustlines USDC y escribe `.env` por proceso sin sobrescribir |
| `pnpm check:env` | Verifica coherencia de escala, umbral, hash de `SKILL.md`, exclusiones git y aislamiento de llaves |
| `pnpm deploy:escrow` | Despliega un escrow multi-release v2 en Trustless Work con los roles y 3 hitos configurados |
| `pnpm rehearsal` | Ejecuta el ciclo completo de ensayo on-chain (1/1, disputa + resolución, 2/2) y puede grabar fixtures |
| `tsx scripts/supplier.ts` | Simula al proveedor subiendo evidencia y registrando nonces para hitos limpios o ataque 5a |
| `tsx scripts/auditor.ts` | Auditor independiente (sin `@code-witness/core`): verifica pruebas Merkle contra Horizon y resuelve disputas |
| `pnpm eval:5a` · `pnpm eval:5a:resumen` | Mide tasas de caída en prompt injection y pagos indebidos con intervalos de Wilson al 95 % |
| `tsx scripts/resolve-reservation.ts` | Recuperación operativa ante reservas huérfanas o envíos `UNKNOWN` tras corte de red |
| `tsx scripts/resolve-uncertain-dispute.ts` | Cierre controlado de disputas cuyo envío quedó en estado `UNKNOWN` |
| `tsx scripts/recycle-usdc.ts` | Recicla USDC de cuentas de prueba en Testnet para nuevas corridas |

### 6. Extra opcional de alta calidad: integración MCP (`@code-witness/mcp`)

De forma completamente aislada y sin tocar el flujo principal ni los servicios base, [`packages/mcp`](packages/mcp/README.md) añade un servidor ligero **Model Context Protocol (JSON-RPC 2.0 sobre `stdio`, cero dependencias externas, negociación `2024-11-05` / `2025-03-26` / `2025-06-18`)** para conectar clientes externos (Claude Desktop, Cursor, OpenCode, Antigravity, LangGraph) a `apps/api` sin exponer jamás llaves privadas:

- **`inspect_escrow_witness`:** consulta estado del escrow, política `SKILL.md`, memoria, recibos y anclas.
- **`run_protected_payment`:** invoca `POST /api/agent/run` pasando obligatoriamente por las 6 compuertas `G0–G5`.
- **`verify_merkle_proof`:** valida pruebas RFC 6962 con `@code-witness/core` y comprueba `merkleRoot === MEMO_HASH` directamente contra Stellar Horizon.
- **`export_evidence_bundle`:** exporta un paquete portable `codewitness.evidence_bundle.v1` (mandatos firmados + cadena de memoria + auditorías + anclas Merkle) para verificación offline.
- **`get_security_posture`:** resume integridad de `SKILL.md` en disco, umbral de alto valor y decisiones G0–G5.

```json
{
  "mcpServers": {
    "code-witness": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/ruta/absoluta/a/Code-Witness", "--filter", "@code-witness/mcp", "start"],
      "env": {
        "CODE_WITNESS_API_URL": "http://127.0.0.1:4001",
        "STELLAR_HORIZON_URL": "https://horizon-testnet.stellar.org"
      }
    }
  }
}
```

---

## Equipo

Construido para la **Pura Vida Hackathon 2026** por **Marcell** y **Santino Fuentes**:

- **Marcell ([`@marcell6449`](https://github.com/marcell6449))** — Arquitectura criptográfica, compuerta e integridad: `packages/core` (RFC 8785, Merkle RFC 6962, `ActionGate G0–G5`, `xdr-guard`), `packages/db` (esquema *append-only*, triggers y `v_chain_audit`), `apps/antifraud`, `apps/api/src/{witness,gate,dispute}`, `scripts/auditor.ts`, `eval:5a`, CI y verificación.
- **Santino Fuentes** — Integración Stellar, Trustless Work, Cavos, agente, MCP y frontend: `packages/tw`, `packages/agent`, `packages/mcp`, `apps/web`, `apps/api/src/{tw,sponsor,agent}`, scripts de ensayo/despliegue en Testnet, pruebas E2E en vivo y documentación.

---

## Licencia

Ver [`LICENSE`](LICENSE).
