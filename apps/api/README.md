# api (A+B)

- B: `src/tw/` (cliente Trustless Work) y `src/sponsor/` (fee-bump).
- A: `src/witness/` (skill, nonces, aprobación humana, trazas, ataques).

Servidor (`src/server.ts`): Fastify en `127.0.0.1:4001`, CORS solo `http://localhost:3000`, cuerpos validados con JSON Schema estricto (campo extra → `INVALID_BODY`) y errores `{ error: { code, message } }` (`src/errors.ts`, un solo mapa código → HTTP). Cada grupo de rutas es un plugin: se agrega a `routes` en `src/index.ts`.
