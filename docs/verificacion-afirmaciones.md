# Verificación de afirmaciones

Toda afirmación de estado del README, del Scope of Work y de los guiones tiene aquí su comprobación. Verificado el 3 dic 2026 sobre la rama `c/entregables` (código de `integracion/1`, `212cb50`).

Estados: **probado** (comando o dato público repetible) · **pruebas** (solo pruebas automáticas, red simulada) · **declarado** (registro en `CLAUDE.md` §15, sin evidencia repetible desde el repo) · **pendiente** · **eliminado** / **reescrito** (afirmación retirada de un documento).

## Comprobaciones usadas
- **K1** `pnpm typecheck`, `pnpm lint`, `pnpm test`: salida 0; 738 pruebas, 0 fallos. Omitidas: 5 suites PostgreSQL (sin `TEST_DATABASE_URL` en este worktree) y la de RPC en vivo (`LIVE_RPC=1`).
- **K2** `GET https://horizon-testnet.stellar.org/transactions/<hash>` para cada hash enlazado (13): todos `successful: true`.
- **K3** `GET https://horizon-testnet.stellar.org/accounts/GBIADH2C…`: XLM 0.0000000, USDC 0.0928000, `num_sponsored` 4, un firmante de peso 1, thresholds 0.

## README y arquitectura
| ID | Afirmación | Dónde | Evidencia | Estado |
|---|---|---|---|---|
| A01 | Ciclo multi-release: deploy, fondeo, hito completado, 1/1, disputa, resolución, 1/2 y 2/2 | README, Scope | K2 (8 tx) y `packages/core/test/fixtures/rehearsal/run.json` | probado |
| A02 | Anclaje con `MEMO_HASH` (`82838377…`) | README, Scope, guiones | K2: pago con `memo_type: hash` | probado |
| A03 | La cuenta `ANCHOR` de ese anclaje era desechable | README, Scope | `docs/traspaso-A-a-B.md` | declarado |
| A04 | Cuenta Cavos creada con 0 XLM, con reservas patrocinadas | README, Scope, guiones | K2 (`b7b7c2cf…`: `create_account` patrocinada) y K3 | probado |
| A05 | Trustline USDC de la cuenta Cavos | README, Scope, guiones | K2 (`a5cfaeae…`: `change_trust`) y K3 | probado |
| A06 | Login con Google | README, Scope | `CLAUDE.md` §15 y `treasury-panel.tsx` (`login('google')`) | declarado |
| A07 | `signMessage` de Cavos verificado en el servidor | README, Scope | `packages/core/test/cavos-signature.test.ts` con fixture real (`2d8e2d6`); K1 | probado |
| A08 | Fondeo con la cuenta Cavos y fee-bump propio | README, Scope, guiones | K2 `4d314641…`: origen `GBIADH2C…`, paga la comisión otra cuenta (`GDCY3QE3…`), fee-bump | probado |
| A09 | Ese XDR se firmó con `signXdr` y se envió por RPC | README, Scope | `CLAUDE.md` §15 E7 y `apps/web/src/lib/sign-flow.ts` | declarado |
| A10 | `xdr-guard` V1–V10 acepta XDR reales y rechaza mutaciones | README, Scope | `packages/core/test/xdr-*.test.ts`; K1 | pruebas |
| A11 | V1–V8 pasaron en el navegador con un XDR de `fund` | README, Scope | `CLAUDE.md` §15 E9 | declarado |
| A12 | Compuerta G0–G5, memoria, anclaje, antifraude, aprobación humana, disputa | README, arquitectura, Scope | `gate.test.ts`, `chain.test.ts`, `anchor.test.ts`, `apps/api/test/`, `apps/antifraud`; K1 | pruebas |
| A13 | Ataques 5a, 5b y 5c y sus códigos | arquitectura, Scope, guiones | `packages/core/test/gate.test.ts:42-69`, `apps/api/test/attacks.test.ts:61-81`; K1 | pruebas |
| A14 | Métodos y rutas de Trustless Work | README | `packages/tw/src/`, `scripts/rehearsal.ts`, K2 | probado (ensayo) |
| A15 | El cliente de TW tiene tiempo límite y estado `UNKNOWN` | README | `packages/tw/src/client.ts:31,51-54`; K1 | pruebas |
| A16 | Comisión de TW 0,3 % con `platformFee: 0` | README, Scope | `CLAUDE.md` §5 y §15 E4 (0,3 → 0,2991) | declarado |
| A17 | La web bloquea con `needs-device-approval` y muestra firmantes, thresholds y reservas | README | `treasury-panel.tsx:56,128`, `lib/horizon.ts:64` | probado (código) |
| A18 | Agente, `/api/agent/run` y UI de tres columnas no están en esta línea | README | `git ls-tree -r HEAD packages/agent apps/web/src apps/api/src`; existen en `c/eval-5a` (`ee97470`) | probado |
| A19 | Pago liberado a través de la compuerta; co-aprobación y aprobación humana con Cavos; disputa desde la app; ruta de comisiones | README, Scope | sin `docs/evidencia/` ni hashes | pendiente |

## Afirmaciones del README de `origin/main` (`da9cdba`) al resolver la fusión
| ID | Afirmación | Decisión y motivo |
|---|---|---|
| M01 | «El primer protocolo que…» | eliminado: no comprobable |
| M02 | «Diferente a todo lo visto»; comparación con «la mayoría» de proyectos | eliminado: no comprobable; la tabla describe solo Code Witness |
| M03 | «Montos y receptores inmutables on-chain» | reescrito: «se leen del escrow on-chain»; `admin` puede añadir hitos y E2 está probado en parte |
| M04 | «3 ataques reales que Code Witness frena en vivo» | reescrito: cubiertos por pruebas con la red simulada (A13) |
| M05 | G2 comprueba «monto y receptor intactos» | reescrito: eso es G1; G2 mira evidencia, estado y aprobación (`CLAUDE.md` §7) |
| M06 | G3 asegura que «el modelo no falsificó salidas de herramientas» | reescrito: G3 comprueba secuencia, hash, firma y origen |
| M07 | `apps/web` es una interfaz de 3 columnas; `apps/api` ofrece `POST /api/agent/run`; `packages/agent` tiene el bucle del agente | eliminado en esta línea (A18) |
| M08 | Disputa firmada por `agent` / `approver` desde la UI | reescrito: la app firma con el agente (`apps/api/src/dispute/wiring.ts:22`); sin probar contra testnet |
| M09 | `wallet.signXdr` firma `fund` y `approve` | reescrito: fondeo probado, co-aprobación pendiente |
| M10 | Cavos «sin XLM propio y sin claves privadas en servidor» | reescrito: «cuenta creada con 0 XLM» (A04); `apps/api` sí guarda llaves de otros roles |
| M11 | `CodeWitnessGate` en la siguiente fase | conservado como propuesta no construida |
| M12 | «Las aplicaciones aún son esqueletos» (lado de las ramas) | eliminado: `apps/api`, `apps/web` y `apps/antifraud` tienen código y pruebas (K1) |
