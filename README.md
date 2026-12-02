# Code Witness

Compuerta de pagos verificable para agentes de IA en Stellar (testnet). Trustless Work custodia los pagos; Cavos firma la tesorería.

## Levantarlo en 5 pasos
1. Requisitos: Node 22+, pnpm y PostgreSQL local. `pnpm install`.
2. Copia cada `.env.example` a `.env` (en `apps/web`, a `.env.local`) y completa los valores.
3. Pon la clave de `postgres` en `packages/db/.env` y ejecuta `pnpm db:migrate`.
4. `pnpm gen:keys` crea cuentas de testnet; `pnpm check:env` verifica variables y exclusiones de git.
5. `pnpm typecheck`. Las aplicaciones aún son esqueletos: ver `PLAN_DE_EJECUCION.md`.

## Estado
Probado en testnet: ciclo de escrow multi-release de Trustless Work con disputa y resolución, y fee-bump enviado por RPC. Firma con Cavos: pendiente.
