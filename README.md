# Code Witness

Compuerta de pagos verificable para agentes de IA en Stellar (testnet). Trustless Work custodia los pagos; Cavos firma la tesorería.

## Levantarlo en 5 pasos
1. Requisitos: Node 22+, pnpm y PostgreSQL local. `pnpm install`.
2. Un `.env` por proceso: copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env` (en `apps/web`, a `.env.local`). No hay `.env` en la raíz.
3. Pon la clave de `postgres` en `packages/db/.env` y ejecuta `pnpm db:migrate`.
4. `pnpm seed:testnet` crea llaves y cuentas de testnet y las escribe en el `.env` de cada proceso (sin `--force` no reemplaza ninguna); `pnpm check:env` verifica variables, exclusiones de git y que cada llave viva solo donde corresponde.
5. `pnpm typecheck`, `pnpm lint` y `pnpm test`. Las aplicaciones aún son esqueletos: ver `PLAN_DE_EJECUCION.md`.

## Estado
Probado en testnet: ciclo completo de un escrow multi-release de Trustless Work (deploy, fondeo, hitos completados, liberación 1/1, disputa y resolución, aprobación 1/2 y liberación 2/2) y un anclaje Merkle con `MEMO_HASH`. Con la cuenta Cavos (3 dic): login con Google, creación con 0 XLM, trustline USDC, `signMessage` verificado en el servidor y fondeo de un escrow con `signXdr`, patrocinado con un fee-bump propio enviado por RPC. Pendiente: co-aprobación del hito 3 y aprobación humana con Cavos, disputa desde la app y la decisión de la ruta de comisiones de §6.

## Integración con Trustless Work
Core API **v2** (beta, testnet): `https://beta.api.trustlesswork.com`, header `x-api-key`. Cliente en `packages/tw` (`client.ts`, `escrow-ops.ts`); ciclo de ensayo en `scripts/rehearsal.ts`. Cada `POST` de construcción devuelve un `unsignedXdr` que se firma localmente y se envía con `send-transaction`.

| Método y ruta | Uso | Firma |
|---|---|---|
| `GET /escrow/multi-release/v2/{contractId}` | Leer roles, hitos, `evidence`, aprobaciones, disputa | — |
| `GET /escrow/multi-release/v2/escrow-balances?addresses={contractId}` | Saldo real del escrow | — |
| `POST /escrow/multi-release/v2/deploy` | Crear el escrow (roles, 3 hitos, trustline USDC, `platformFee: 0`) | admin |
| `POST /escrow/multi-release/v2/fund` | Fondear | tesorería |
| `POST /escrow/multi-release/v2/change-milestone-status` | Marcar hitos `completed` con `evidence` = hash de la factura | proveedor |
| `POST /escrow/multi-release/v2/approve-milestones` | Aprobación de la tesorería (hito de alto valor, 1/2) | tesorería (approver) |
| `POST /escrow/multi-release/v2/approve-and-release-milestones` | Aprobar y liberar (1/1, o 2/2 tras la tesorería) | agente (approver y releaseSigner) |
| `POST /escrow/multi-release/v2/dispute-milestones` | Abrir disputa (`reason` ≤ 500) | tesorería (approver) |
| `POST /escrow/multi-release/v2/resolve-dispute` | Repartir el hito disputado (suma exacta) | auditor (disputeResolver) |
| `POST /stellar/send-transaction` | Enviar el XDR firmado (`signedXdr`) | — |

En el ensayo la tesorería es una cuenta de prueba (`TEST_TREASURY`); en la demo la reemplaza la cuenta Cavos. Trustless Work cobra 0,3 % en liberaciones y resoluciones aunque `platformFee` sea 0.

### Escrow del ensayo (2 dic 2026, montos 0.3/0.3/0.4 USDC)
`contractId`: [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)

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

Fuente: `packages/core/test/fixtures/rehearsal/run.json` (los XDR sin firmar de cada paso están en la misma carpeta). Las 8 tx figuran como exitosas en Horizon testnet. Anclaje Merkle de prueba (`MEMO_HASH`): [`82838377…79983`](https://stellar.expert/explorer/testnet/tx/82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983).

### Validación antes de firmar (`xdr-guard`, §8 de `CLAUDE.md`)
`packages/core` revisa cada `unsignedXdr` de Trustless Work antes de firmarlo (sobre, cabecera, operación, contrato y función, argumentos completos del escrow, autorizaciones, estado on-chain y simulación). Las pruebas corren contra los XDR reales del ensayo; `LIVE_RPC=1` añade lectura y simulación contra el RPC público de testnet (`docs/v7-v8-live.md`).

## Integración con Cavos
`@cavos/kit@0.6.1` (exacto), solo en `apps/web`. `CavosProvider` con `network: "testnet"`, `chains: ["stellar"]` y `appSalt: "codewitness"` (`apps/web/src/app/providers.tsx`).

| Método del kit | Dónde | Para qué |
|---|---|---|
| `useCavos().login('google')`, `openModal()`, `logout()` | `treasury-panel.tsx` | Login social de la tesorería |
| `wallet.create()` | `treasury-panel.tsx` | Crear la cuenta G… con 0 XLM |
| `wallet.addTrustline({ code: "USDC", issuer })` | `treasury-panel.tsx` | Trustline de USDC |
| `wallet.signMessage(mensaje)` | `sign-message-card.tsx` | Firma de la política (`SKILL.md`), que `register-skill` verifica con `verifyCavosSignature` (probado el 3 dic); firma de prueba del fixture; aprobación humana (implementada, sin probar con Cavos) |
| `wallet.status`, `wallet.address` | `treasury-panel.tsx` | Bloquear solo con `needs-device-approval`; enlazar la cuenta en stellar.expert |

Tras `create()`, la web lee `signers` y `thresholds` en Horizon. `wallet.signXdr(xdr)` firma el fondeo y la co-aprobación en `apps/web/src/lib/sign-flow.ts`, tras validar con `xdr-guard` y confirmar en pantalla; probado en testnet para el fondeo, la co-aprobación sigue sin probar.

**Cuenta Cavos de la tesorería (testnet):** [`GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT`](https://stellar.expert/explorer/testnet/account/GBIADH2CW7JX4JKEVMDTBA76UMBWSPEIAACGJ2ITFDA3UPWDPHTRHFRT). Creación [`b7b7c2cf…`](https://stellar.expert/explorer/testnet/tx/b7b7c2cf4fbf44c1643bf4931d7231b5555d9b918dbb844cc750aac8d301039f), trustline USDC [`a5cfaeae…`](https://stellar.expert/explorer/testnet/tx/a5cfaeae75f6d3a19823197aca0d41a0e092b90d8d97b58253913ba956fa9d62).

**Escrow fondeado desde Cavos (3 dic, montos de ensayo):** [`CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P`](https://stellar.expert/explorer/testnet/contract/CDXA7Z5LEJRYASP3UQVF2UQMSDJOOFAR345R3PPDJ5KKQQQG4SNV3K3P). Deploy [`bb98a46a…`](https://stellar.expert/explorer/testnet/tx/bb98a46ae1830865a9ee5e6ad0b734aaee2c47f26b54b61cbbca2968b45e7ff2); fondeo de 1 USDC con `signXdr` y fee-bump de `SPONSOR` [`4d314641…`](https://stellar.expert/explorer/testnet/tx/4d3146418cd68d851504f82079cd40f9282c72b4c9757b82facf3dc0d5e3db9d) (hash de la transacción interna).

## Licencia
Ver `LICENSE`.
