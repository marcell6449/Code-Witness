# Code Witness

> **"Aunque engañen a tu agente de IA, Code Witness no lo deja pagar sin pruebas."**

Compuerta de pagos verificable para agentes de IA en Stellar (**testnet**). **Trustless Work** custodia el dinero en escrows multi-release v2, **Cavos** da login social y firma la tesorería, y **Code Witness** comprueba, antes de liberar cada hito, que las reglas firmadas (`SKILL.md`) no cambiaron, que la memoria del agente está íntegra y que hay recibos que coinciden con los datos on-chain. `@code-witness/core` es la librería reutilizable; la tesorería es el ejemplo.

Proyecto de la Pura Vida Hackathon. Por diseño, el modelo solo puede entregar `{escrowId, milestoneIndex, citedEntryIds}`: no tiene llaves ni SQL, y no aporta montos, receptores ni política. Cómo funciona y por qué: [`docs/arquitectura.md`](docs/arquitectura.md).

## Estado

Cada afirmación de esta sección tiene su comprobación en [`docs/verificacion-afirmaciones.md`](docs/verificacion-afirmaciones.md).

**Probado en testnet**
- Ciclo completo de un escrow multi-release v2 de Trustless Work: deploy, fondeo, hito completado, liberación 1/1, disputa y resolución, aprobación 1/2 y liberación 2/2 (por script, con una tesorería de prueba).
- Un anclaje Merkle de prueba con `MEMO_HASH`, desde una cuenta desechable.
- Con la cuenta Cavos: login con Google, cuenta creada con 0 XLM, trustline USDC, `signMessage` verificado en el servidor y fondeo de un escrow con `signXdr`, patrocinado con un fee-bump propio enviado por RPC.

**Implementado y cubierto con pruebas automáticas, sin corrida real de punta a punta**
- Compuerta G0–G5, memoria encadenada, anclaje, servicio antifraude, aprobación humana, disputa y los ataques de la demo (con Trustless Work, Horizon y RPC simulados).

**Pendiente de probar en testnet**
- Un pago liberado a través de la compuerta.
- Co-aprobación del hito 3 y aprobación humana con la cuenta Cavos.
- Disputa desde la aplicación.
- Decisión de la ruta de comisiones.

**Aún sin integrar en esta línea del código:** el agente con modelo de lenguaje, `POST /api/agent/run` y la interfaz de tres columnas están en ramas de trabajo separadas. Aquí `packages/agent` solo contiene los `SKILL.md` y la web muestra el panel de tesorería.

## Levantarlo en local

1. Requisitos: Node 22+, pnpm y PostgreSQL local. `pnpm install`.
2. Un `.env` por proceso: copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env`, y `apps/web/.env.example` a `apps/web/.env.local`. No hay `.env` en la raíz.
3. Pon `MIGRATE_DATABASE_URL` en `packages/db/.env` y ejecuta `pnpm db:migrate`.
4. `pnpm seed:testnet` crea llaves y cuentas de testnet y las escribe en el `.env` de cada proceso (sin `--force` no reemplaza ninguna). `pnpm check:env` verifica variables, exclusiones de git y que cada llave viva solo donde corresponde.
5. `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm dev` (web :3000, api :4001, antifraud :4002). Las pruebas de PostgreSQL se omiten sin `TEST_DATABASE_URL`.

## Integración con Trustless Work

Core API **v2** (beta, testnet): `https://beta.api.trustlesswork.com`, header `x-api-key`. Cliente en [`packages/tw`](packages/tw/src/), con tiempo límite por petición y estado `UNKNOWN` cuando el resultado de un envío es incierto. Cada `POST` de construcción devuelve un `unsignedXdr` que se firma localmente.

| Método y ruta | Uso | Firma | Ejecutado en testnet |
|---|---|---|---|
| `GET /escrow/multi-release/v2/{contractId}` | Leer roles, hitos, `evidence`, aprobaciones y disputas | — | ensayo |
| `GET /escrow/multi-release/v2/escrow-balances?addresses={contractId}` | Saldo real del escrow | — | ensayo |
| `POST /escrow/multi-release/v2/deploy` | Crear el escrow (roles, 3 hitos, trustline USDC, `platformFee: 0`) | admin | ensayo |
| `POST /escrow/multi-release/v2/fund` | Fondear | tesorería | ensayo y Cavos |
| `POST /escrow/multi-release/v2/change-milestone-status` | Marcar un hito `completed` con `evidence` = hash de la factura | proveedor | ensayo |
| `POST /escrow/multi-release/v2/approve-milestones` | Aprobación de la tesorería (hito de alto valor, 1/2) | tesorería (approver) | ensayo; con Cavos, pendiente |
| `POST /escrow/multi-release/v2/approve-and-release-milestones` | Aprobar y liberar (1/1, o 2/2 tras la tesorería) | agente (approver y releaseSigner) | ensayo; a través de la compuerta, pendiente |
| `POST /escrow/multi-release/v2/dispute-milestones` | Abrir disputa, `reason = <alertId>\|<merkleRoot>` desde la app | approver (la app firma con el agente) | ensayo; desde la app, pendiente |
| `POST /escrow/multi-release/v2/resolve-dispute` | Repartir el hito disputado (suma exacta) | auditor (disputeResolver) | ensayo; con `scripts/auditor.ts`, pendiente |
| `POST /stellar/send-transaction` | Enviar el XDR firmado. Los fee-bump no pasan por aquí: van por Stellar RPC | — | ensayo |

"Ensayo" es `scripts/rehearsal.ts` (2 dic 2026, montos 0.3/0.3/0.4 USDC, tesorería de prueba). Trustless Work cobra 0,3 % en liberaciones y resoluciones aunque `platformFee` sea 0.

**Escrow del ensayo:** [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)

| Paso | Transacción |
|---|---|
| deploy | [`23894dd1…f9716`](https://stellar.expert/explorer/testnet/tx/23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716) |
| fund | [`96db6970…f5f94`](https://stellar.expert/explorer/testnet/tx/96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94) |
| change-milestone-status | [`3694d6d5…93401`](https://stellar.expert/explorer/testnet/tx/3694d6d599bbd2a8b46b9557cdd68685de5e757ff17aa74a0e6637c839793401) |
| approve-and-release (hito 1, 1/1) | [`57afb8ba…3ef50`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) |
| dispute-milestones (hito 2) | [`09b39b94…a76c8`](https://stellar.expert/explorer/testnet/tx/09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8) |
| resolve-dispute (hito 2) | [`9c85d354…18c9d`](https://stellar.expert/explorer/testnet/tx/9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d) |
| approve-milestones (hito 3, 1/2) | [`17b16ac4…00223`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) |
| approve-and-release (hito 3, 2/2) | [`513ceae9…c58f6`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6) |

Fuente: `packages/core/test/fixtures/rehearsal/run.json` (los XDR sin firmar están en la misma carpeta). Anclaje Merkle de prueba (`MEMO_HASH`): [`82838377…79983`](https://stellar.expert/explorer/testnet/tx/82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983).

### Validación antes de firmar (`xdr-guard`)
`packages/core` revisa cada `unsignedXdr` antes de firmarlo: sobre, cabecera, operación, contrato y función, argumentos completos del escrow, autorizaciones, estado on-chain, simulación y cuerpo firmado (V1–V10, §8 de la especificación). Las pruebas usan los XDR reales del ensayo; `LIVE_RPC=1` añade lectura y simulación contra el RPC público ([`docs/v7-v8-live.md`](docs/v7-v8-live.md)). En el navegador, V1–V8 pasaron con un XDR de `fund`; con uno de `approve`, pendiente.

## Integración con Cavos

`@cavos/kit@0.6.1` (versión exacta), solo en `apps/web`. `CavosProvider` con `network: "testnet"`, `chains: ["stellar"]` y `appSalt: "codewitness"` ([`providers.tsx`](apps/web/src/app/providers.tsx)).

| Método del kit | Dónde | Para qué | Probado en testnet |
|---|---|---|---|
| `login('google')`, `openModal()`, `logout()` | `treasury-panel.tsx` | Login de la tesorería | Google |
| `wallet.create()` | `treasury-panel.tsx` | Crear la cuenta con 0 XLM | sí |
| `wallet.addTrustline({ code: "USDC", issuer })` | `treasury-panel.tsx` | Trustline de USDC | sí |
| `wallet.signMessage(mensaje)` | `escrow-actions.tsx`, `sign-message-card.tsx`, `lib/human-flow.ts` | Firma de la política (`SKILL.md`) y de la aprobación humana | política: sí; aprobación humana: pendiente |
| `wallet.signXdr(xdr)` | `escrow-actions.tsx`, `lib/sign-flow.ts` | Fondeo y co-aprobación, tras `xdr-guard` y confirmación en pantalla | fondeo: sí; co-aprobación: pendiente |

La web bloquea solo con `needs-device-approval` y muestra firmantes, thresholds y reservas patrocinadas leídos de Horizon.

- **Cuenta Cavos de la tesorería:** [`GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT`](https://stellar.expert/explorer/testnet/account/GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT). Creación [`b7b7c2cf…`](https://stellar.expert/explorer/testnet/tx/b7b7c2cf4fbf44c1643bf4931d7231b5555d9b918dbb844cc750aac8d301039f) · trustline USDC [`a5cfaeae…`](https://stellar.expert/explorer/testnet/tx/a5cfaeae75f6d3a19823197aca0d41a0e092b90d8d97b58253913ba956fa9d62).
- **Escrow fondeado desde Cavos (3 dic):** [`CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P`](https://stellar.expert/explorer/testnet/contract/CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P). Deploy [`bb98a46a…`](https://stellar.expert/explorer/testnet/tx/bb98a46ae1830865a9ee5e6ad0b734aaee2c47f26b54b61cbbca2968b45e7ff2) · fondeo de 1 USDC con `signXdr` y fee-bump [`4d314641…`](https://stellar.expert/explorer/testnet/tx/4d3146418cd68d851504f82079cd40f9282c72b4c9757b82facf3dc0d5e3db9d) (hash de la transacción interna).

## Estructura

| Carpeta | Puerto | Contenido |
|---|---|---|
| `apps/web` | 3000 | Next.js: tesorería con Cavos y validación antes de firmar |
| `apps/api` | 4001 | Fastify: política, `fund/build` y `approve/build`, patrocinio, nonces, aprobación humana, disputa, trazas y ataques (solo `DEMO_MODE=true`) |
| `apps/antifraud` | 4002 | Proceso aparte con su llave: recalcula el hash de la factura, aplica reglas y firma recibos |
| `packages/core` | — | RFC 8785, `SKILL.md`, memoria encadenada, Merkle RFC 6962, anclaje, compuerta, `xdr-guard` |
| `packages/tw` | — | Cliente de Trustless Work v2 |
| `packages/db` | — | Migraciones de PostgreSQL, tablas de solo inserción y vistas de auditoría |
| `packages/agent` | — | `SKILL.md` del agente |
| `scripts` | — | `seed`, `deploy-escrow`, `rehearsal`, `supplier`, `auditor`, `resolve-reservation`, `recycle-usdc`, `eval-5a`, `check-env` |

## Documentación

| Si quieres… | Ve a |
|---|---|
| Entender el diseño | [`docs/arquitectura.md`](docs/arquitectura.md) |
| Grabar la demo | [`docs/demo-script.md`](docs/demo-script.md) |
| Ver el alcance propuesto | [`docs/scope-of-work.md`](docs/scope-of-work.md) |
| Revisar la evidencia de lo afirmado | [`docs/verificacion-afirmaciones.md`](docs/verificacion-afirmaciones.md) |
| Ver decisiones de implementación | [`docs/decisiones.md`](docs/decisiones.md) |
| Ver el plan y el reparto | [`PLAN_DE_EJECUCION.md`](PLAN_DE_EJECUCION.md) |

## Licencia

Ver [`LICENSE`](LICENSE).
