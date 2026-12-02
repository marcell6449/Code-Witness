# Code Witness

Compuerta de pagos verificable para agentes de IA en Stellar (testnet). Trustless Work custodia los pagos; Cavos firma la tesorería.

## Levantarlo en 5 pasos
1. Requisitos: Node 22+, pnpm y PostgreSQL local. `pnpm install`.
2. Un `.env` por proceso: copia cada `.env.example` de `apps/api`, `apps/antifraud`, `scripts` y `packages/db` a `.env` (en `apps/web`, a `.env.local`). No hay `.env` en la raíz.
3. Pon la clave de `postgres` en `packages/db/.env` y ejecuta `pnpm db:migrate`.
4. `pnpm seed:testnet` crea llaves y cuentas de testnet y las escribe en el `.env` de cada proceso (sin `--force` no reemplaza ninguna); `pnpm check:env` verifica variables, exclusiones de git y que cada llave viva solo donde corresponde.
5. `pnpm typecheck`, `pnpm lint` y `pnpm test`. Las aplicaciones aún son esqueletos: ver `PLAN_DE_EJECUCION.md`.

## Estado
Probado en testnet: ciclo de escrow multi-release de Trustless Work con disputa y resolución, y fee-bump enviado por RPC. Firma con Cavos: pendiente.
