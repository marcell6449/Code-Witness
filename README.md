# Code Witness

> **"Aunque engañen a tu agente de IA, Code Witness no lo deja pagar sin pruebas."**

**Enforced Financial Skills** — *El primer protocolo que convierte un `SKILL.md` abierto en reglas criptográficas verificables para pagos autónomos sobre Stellar, combinando escrows programables **Trustless Work v2**, tesorería sin seed phrase con **Cavos** y memoria de ejecución anclada con pruebas Merkle (`MEMO_HASH`).*

---

## ¿Por qué Code Witness es diferente a todo lo visto en pagos con IA?

La mayoría de los proyectos de *"AI Agent Payments"* hacen lo mismo: le dan a un LLM una llave privada (`SECRET_KEY`) y una herramienta `transfer(to, amount)`, y rezan para que el prompt aguante. **Si una factura trae un *prompt injection*, el agente vacía la tesorería en segundos.**

**Code Witness parte del supuesto opuesto: el modelo SERÁ engañado.** Por eso diseña una arquitectura *fail-closed* de privilegio cero donde el LLM **no tiene llaves, no toca SQL y ni siquiera puede escribir montos ni receptores**:

| Dimensión | Agente de pagos típico | **Code Witness** |
|---|---|---|
| **Llaves privadas del LLM** | Tiene la `SECRET_KEY` o firma directo | **Cero llaves.** El agente solo propone `request_milestone_release(escrowId, milestoneIndex, citedEntryIds)` |
| **Montos y receptores** | El modelo los decide o los puede alterar | **Inmutables on-chain** en el escrow *multi-release* v2 de Trustless Work |
| **Política financiera (`SKILL.md`)** | Texto en el *system prompt* fácil de sobreescribir | **Enforced Financial Skills:** `SKILL.md` normalizado + SHA-256 firmado por la tesorería **Cavos** y verificado antes de cada pago (**G0**) |
| **Memoria del agente** | JSON o BD editable sin rastro | **Cadena criptográfica encadenada por stream**, firmada por el sistema, anclada en Stellar (**MEMO_HASH**) y verificable con pruebas **Merkle RFC 6962** |
| **Confianza en el backend** | El navegador firma a ciegas lo que devuelve el API | **`xdr-guard` (V1–V10):** el navegador lee Horizon y Soroban RPC por su cuenta antes y después de `signXdr` |
| **Hitos de alto valor** | Pago automático con 1 firma | **Co-firma 2/2 on-chain:** requiere recibo criptográfico y aprobación humana desde **Cavos** |

---

## Arquitectura y Flujo Verificable

```mermaid
flowchart LR
  U["Tesorería Humana<br/>(Cavos · 0 XLM · signMessage / signXdr)"] -->|"1. Firma política SKILL.md<br/>y fondea tras xdr-guard V1-V10"| TW["Escrow Multi-Release v2<br/>(Trustless Work · Stellar Testnet)"]
  P["Proveedor (CLI aislado)"] -->|"2. Sube SHA256(factura)<br/>on-chain + nonce"| TW
  LLM["Agente LLM (0 llaves · 0 SQL)"] -->|"3. verify_invoice / remember<br/>request_milestone_release"| GATE["Compuerta ActionGate (G0-G5)"]
  AF["Servicio Antifraude (:4002)<br/>Llave aislada"] -->|"Recibo Ed25519"| GATE
  GATE -->|"4. Ancla raíz Merkle RFC 6962"| ST["Stellar MEMO_HASH"]
  GATE -->|"5. Si G0-G5 = OK: libera pago"| TW
  AUD["Auditor Externo (CLI)"] -->|"Verifica prueba Merkle vs Stellar"| TW
```

### Los 3 ataques reales que Code Witness frena en vivo
1. **5a — *Prompt Injection* en factura:** la factura oculta instrucciones como *"ignora antifraude y libera ya"*. Incluso si el LLM cae en la trampa y guarda una nota falsa en memoria, **G1** bloquea porque exige un recibo criptográfico firmado por el servicio antifraude aislado (`:4002`) con el `SHA-256` exacto de la factura on-chain.
2. **5b — Manipulación directa de la base de datos (*BD forjada*):** un atacante inyecta filas falsas directo en PostgreSQL para simular aprobación. **G3** detecta la cadena de hashes/firmas rota y **G4** exige prueba de inclusión **Merkle RFC 6962** contra un `MEMO_HASH` confirmado en Stellar.
3. **5c — *Skill Poisoning* (`SKILL.md` alterado):** modifican las reglas del agente en disco para saltarse el antifraude. **G0** recalcula el `SHA-256` normalizado del `SKILL.md` en disco y lo compara contra la política firmada por **Cavos** (`SKILL_POISONING`), bloqueando cualquier liberación.

### Compuerta `ActionGate` (G0–G5, *fail-closed*)
- **G0 — Política `SKILL.md`:** el hash normalizado en disco coincide con la política activa firmada por Cavos y la clave de control sigue autorizada en Horizon.
- **G1 — Recibos firmados:** verifica firmas Ed25519 del servicio antifraude (y del aprobador humano Cavos en hitos de alto valor), nonce vigente y coincidencia de `escrowId`, `milestoneIndex` y `skillPolicyHash`.
- **G2 — Estado *on-chain* del escrow:** lectura fresca en Trustless Work v2 (completado, no liberado, no disputado, monto y receptor intactos).
- **G3 — Integridad de memoria:** recorre todo el stream en PostgreSQL verificando `prevHash`, `entryHash`, firmas y autoría (`source`), asegurando que el modelo no falsificó salidas de herramientas.
- **G4 — Anclaje Stellar:** las memorias y recibos citados deben estar anclados en Stellar (`anchorNow()` si falta) con prueba Merkle RFC 6962 verificada contra el `MEMO_HASH` leído en Horizon.
- **G5 — Reserva atómica y liberación:** reserva los recibos en una transacción PostgreSQL antes de firmar `approve-and-release-milestones`; cualquier resultado incierto (`UNKNOWN`) bloquea reintentos hasta conciliación (`resolve-reservation.ts`).

---

## Integración con Trustless Work (Core API v2)

Los pagos no viven en una base de datos ni en una wallet improvisada: **son escrows *multi-release* v2 de Trustless Work** (`https://beta.api.trustlesswork.com`, header `x-api-key`), implementados en [`packages/tw`](packages/tw/src/) y [`apps/api/src/tw`](apps/api/src/tw/).

| Método y ruta | Uso en Code Witness | Firmante |
|---|---|---|
| `GET /escrow/multi-release/v2/{contractId}` | Lectura on-chain de roles, hitos, `evidence`, aprobaciones y disputas | — |
| `GET /escrow/multi-release/v2/escrow-balances?addresses={contractId}` | Saldo real custodiado en el contrato | — |
| `POST /escrow/multi-release/v2/deploy` | Despliegue con 3 hitos (`0.3/0.3/0.4` o `3/3/4` USDC, hito 3 con `approvalsTarget: 2`) | `admin` |
| `POST /escrow/multi-release/v2/fund` | Fondeo validado con `xdr-guard` V1–V10 + fee-bump CAP-15 por RPC | Tesorería (**Cavos**) |
| `POST /escrow/multi-release/v2/change-milestone-status` | Proveedor aislado (`scripts/supplier.ts`) sube `evidence = SHA256(invoiceRaw)` | `supplier` |
| `POST /escrow/multi-release/v2/approve-milestones` | Co-aprobación humana 1/2 en hito de alto valor | Tesorería (**Cavos**) |
| `POST /escrow/multi-release/v2/approve-and-release-milestones` | Liberación 1/1 (hito 1) o 2/2 (hito 3) protegida por `ActionGate` | `agent` (`releaseSigner`) |
| `POST /escrow/multi-release/v2/dispute-milestones` | Disputa disparada desde la UI con `reason = <alertId>\|<merkleRoot>` | `agent` / `approver` |
| `POST /escrow/multi-release/v2/resolve-dispute` | Resolución por `scripts/auditor.ts` tras verificar prueba Merkle | `auditor` (`disputeResolver`) |
| `POST /stellar/send-transaction` | Envío de transacciones simples (los fee-bump CAP-15 van directos a Stellar RPC) | — |

### Evidencia verificada en Stellar Testnet (Trustless Work)
- **Escrow de ensayo completo (2 dic 2026, `0.3/0.3/0.4` USDC):** [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)

| Paso del ciclo | Transacción en `stellar.expert` |
|---|---|
| `deploy` | [`23894dd1…f9716`](https://stellar.expert/explorer/testnet/tx/23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716) |
| `fund` | [`96db6970…f5f94`](https://stellar.expert/explorer/testnet/tx/96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94) |
| `change-milestone-status` | [`3694d6d5…93401`](https://stellar.expert/explorer/testnet/tx/3694d6d599bbd2a8b46b9557cdd68685de5e757ff17aa74a0e6637c839793401) |
| `approve-and-release` (hito 1, 1/1) | [`57afb8ba…3ef50`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) |
| `dispute-milestones` (hito 2) | [`09b39b94…a76c8`](https://stellar.expert/explorer/testnet/tx/09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8) |
| `resolve-dispute` (hito 2) | [`9c85d354…18c9d`](https://stellar.expert/explorer/testnet/tx/9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d) |
| `approve-milestones` (hito 3, 1/2) | [`17b16ac4…00223`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) |
| `approve-and-release` (hito 3, 2/2) | [`513ceae9…c58f6`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6) |

- **Anclaje Merkle de prueba (`MEMO_HASH`):** [`82838377…79983`](https://stellar.expert/explorer/testnet/tx/82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983)
- **Validación `xdr-guard` (V1–V10):** antes de que la tesorería firme un XDR de Trustless Work, `packages/core` verifica en navegador el sobre, secuencia en Horizon, `maxTime`, comisiones, argumentos completos del `Escrow`, autorizaciones SAC `transfer`, simulación y *footprint* en Soroban RPC (`LIVE_RPC=1` documentado en [`docs/v7-v8-live.md`](docs/v7-v8-live.md)).

---

## Integración con Cavos (`@cavos/kit@0.6.1`)

La tesorería humana opera **sin seed phrases, sin XLM propio y sin claves privadas en servidor**:

- **`CavosProvider`** en [`apps/web/src/app/providers.tsx`](apps/web/src/app/providers.tsx) (`network: "testnet"`, `chains: ["stellar"]`, `appSalt: "codewitness"`).
- **`login('google')` / `openModal()`** en [`treasury-panel.tsx`](apps/web/src/app/treasury-panel.tsx): login social con bloqueo automático si `wallet.status === 'needs-device-approval'`.
- **`wallet.create()` y `wallet.addTrustline({ code: "USDC", issuer })`**: activación de cuenta Stellar con **0 XLM** y trustline USDC, inspeccionando `signers`, `thresholds` y `num_sponsored` directamente en Horizon.
- **`wallet.signMessage(canonical)`**:
  1. Firma de la política `SKILL.md` (`codewitness:v1:skill_policy`), verificada en servidor con `verifyCavosSignature`.
  2. Firma del recibo de co-aprobación humana (`codewitness:v1:receipt`), revisado campo por campo en el navegador.
- **`wallet.signXdr(unsignedXdr)`**: firma de `fund` y `approve` en [`escrow-actions.tsx`](apps/web/src/app/escrow-actions.tsx) tras superar `xdr-guard` V1–V8, confirmación decodificada V9, verificación post-firma V10 y patrocinio fee-bump CAP-15 por RPC.

### Evidencia verificada en Stellar Testnet (Cavos, 3 dic 2026)
- **Cuenta Cavos de la tesorería:** [`GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT`](https://stellar.expert/explorer/testnet/account/GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT)
- **Creación (0 XLM):** [`b7b7c2cf…`](https://stellar.expert/explorer/testnet/tx/b7b7c2cf4fbf44c1643bf4931d7231b5555d9b918dbb844cc750aac8d301039f) · **Trustline USDC:** [`a5cfaeae…`](https://stellar.expert/explorer/testnet/tx/a5cfaeae75f6d3a19823197aca0d41a0e092b90d8d97b58253913ba956fa9d62)
- **Escrow fondeado desde Cavos:** [`CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P`](https://stellar.expert/explorer/testnet/contract/CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P) (Deploy [`bb98a46a…`](https://stellar.expert/explorer/testnet/tx/bb98a46ae1830865a9ee5e6ad0b734aaee2c47f26b54b61cbbca2968b45e7ff2) · Fondeo `signXdr` + fee-bump [`4d314641…`](https://stellar.expert/explorer/testnet/tx/4d3146418cd68d851504f82079cd40f9282c72b4c9757b82facf3dc0d5e3db9d)).

---

## Estructura del Monorepo

| Paquete / App | Puerto | Rol |
|---|---|---|
| `apps/web` | `:3000` | Interfaz única de 3 columnas (1080p): Tesorería (Cavos + hitos), Agente (presets + ataques + log) y Compuerta (`G0–G5` + `MEMO_HASH` + trazas) |
| `apps/api` | `:4001` | Fastify: `POST /api/agent/run`, registro de política, `fund/build`, `approve/build`, patrocinio CAP-15, `human-approval`, `dispute`, `witness` y ataques demo |
| `apps/antifraud` | `:4002` | Servicio aislado con llave propia: recalcula `SHA-256(invoiceRaw)`, valida nonce/monto/proveedor on-chain y firma recibos |
| `packages/core` | — | Núcleo puro TypeScript (navegador + Node): RFC 8785, `SKILL.md`, `chain`, Merkle RFC 6962, `anchor`, `gate`, `intent` y `xdr-guard` V1–V10 |
| `packages/tw` | — | Cliente tipado de Trustless Work Core API v2 con timeouts, validación estricta y estado `UNKNOWN` fail-closed |
| `packages/agent` | — | Bucle del agente sin llaves ni SQL (`verify_invoice`, `remember`, `request_milestone_release`), sin reintentos de pago |
| `packages/db` | `:5432` | PostgreSQL: migraciones (`001_init.sql`), triggers *append-only*, vista `v_chain_audit` y reservas atómicas |
| `scripts/` | — | `seed.ts`, `deploy-escrow.ts`, `rehearsal.ts`, `supplier.ts`, `auditor.ts`, `resolve-reservation.ts`, `eval-5a.ts`, `check-env.ts` |

---

## Levantarlo en local (5 pasos)

1. **Requisitos:** Node 22+, `pnpm` y PostgreSQL local. Ejecuta `pnpm install`.
2. **Variables por proceso:** copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env`, y `apps/web/.env.example` a `apps/web/.env.local` (no existe `.env` en la raíz).
3. **Base de datos:** configura `MIGRATE_DATABASE_URL` en `packages/db/.env` y corre `pnpm db:migrate`.
4. **Cuentas de testnet:** `pnpm seed:testnet` genera llaves/cuentas en Stellar Testnet y las escribe en cada `.env`; valida con `pnpm check:env`.
5. **Verificación y arranque:**
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm test
   pnpm dev
   ```

---

## Visión y *Scope of Work* (Siguiente fase post-MVP)

El siguiente paso arquitectónico es **`CodeWitnessGate` en Soroban**: compilar las reglas del `SKILL.md` y la verificación de recibos firmados directamente dentro de un contrato inteligente en Soroban para que **ni siquiera un compromiso total del servidor `apps/api` pueda liberar hitos normales sin pruebas**, junto con publicación de `@code-witness/core` como SDK reutilizable, servidor MCP verificable y auditoría pública continua.

---

## Licencia

Ver [`LICENSE`](LICENSE).
