# Plan de ejecución (2–8 dic 2026, hora de Costa Rica)

Entrega: **mar 8, antes de las 11:00** (límite 11:59 p. m.). Detalle técnico: `CLAUDE.md` (`§n`).
**A:** base de datos, criptografía, gate, anclaje, antifraude. **B:** agente, web, Cavos, Trustless Work (TW).
Reequilibrio: cliente TW, patrocinio y sus scripts pasan a B, que necesita pronto el XDR real; A ya carga criptografía y gate.

**Contratos:** `packages/contracts/src/index.ts` (tipos y endpoints); dobles en `mocks.ts`.
**Ya probado en testnet:** ciclo TW con disputa y resolución, 2/2, fee-bump por RPC, XDR con auth de cuenta origen. **Falta:** todo lo de Cavos.

## Pruebas de riesgo (bloques 1–5) y ajuste si fallan
| Prueba | Si falla |
|---|---|
| R1: XDR `fund` de TW firmado con `signXdr` (B3) | Firmar aparte la autorización; si no, `invokeContract` (máx. 3 h) |
| R2: escrow de ensayo con la API key (B1) | Comparar con el ciclo ya probado y avisar a TW. Es premio: no se sustituye |
| R3: fee-bump sobre XDR firmado por Cavos (B4) | `invokeContract` patrocinado; último recurso, Friendbot a la cuenta Cavos y preguntar a Cavos |

## Bloques
Horario: mañana 08:00–12:30, tarde 13:30–18:00, noche 19:00–22:00. ⇐ indica dependencia.

| Bloque | A: tarea → terminado cuando | B: tarea → terminado cuando |
|---|---|---|
| **1** mié 2, 13:30–18:00 | Base local → `pnpm db:migrate` dice "al día" en ambas máquinas; `pnpm gen:keys` y `check:env` pasan | R2 → `scripts/rehearsal.ts` repite el ciclo con disputa; XDR en `packages/core/test/fixtures/` |
| **2** mié 2, 19:00–22:00 | `canonical`, `skill` → test `canonical` en verde | Página mínima Cavos → login, `create`, trustline; cuenta G visible en `stellar.expert` |
| **3** jue 3, 08:00–12:30 | `xdr-guard` V1–V6 → XDR real aceptado, una mutación rechazada por capa ⇐ fixtures de B1 | R1 → `fund` firmado con Cavos confirmado ⇐ A envía USDC testnet a la cuenta Cavos |
| **4** jue 3, 13:30–18:00 | `cavos-prefix`, `register-skill` → test `cavos-signature` con firma real ⇐ fixture `signMessage` de B (15:00) | R3 → fee-bump con firma Cavos confirmado por RPC; ruta anotada en §14 |
| **5** jue 3, 19:00–22:00 | `xdr-guard` V7–V10 → suite completa en verde | **Integración 1 (20:00)** [COMPARTIDA] |
| **6** vie 4, 08:00–12:30 | `chain`, `memory-writer` → test concurrente con `seq` contiguo | Interfaz `Tw` → `getEscrow` devuelve `EscrowView` del escrow de ensayo |
| **7** vie 4, 13:30–18:00 | `merkle`, `anchor`, `antifraud`, nonces, `gate` → hito 1 aprobado en test con `mockEscrow` | Agente con `mockAgentDeps` → emite solo `AgentReleaseIntent`; rutas `build`, `sponsor-and-submit`, `supplier.ts` |
| **8** vie 4, 19:00–22:00 | **Integración 2 (20:00)** [COMPARTIDA]; pedir USDC al faucet | Igual |
| **9** sáb 5, 08:00–12:30 | Aprobación humana, `witness`, ataques → 5a, 5b, 5c devuelven sus códigos | UI de 3 columnas → guion clicable ⇐ rutas de A (10:00; antes, JSON fijo) |
| **10** sáb 5, 13:30–18:00 | `auditor.ts` → verifica Merkle y resuelve la disputa. **Integración 3 (15:00)**; luego, funciones congeladas | **Integración 3 (15:00)** [COMPARTIDA]; disputa desde el botón |
| **11** sáb 5, 19:00–22:00 | Fallos de I3 → `pnpm test` en verde | Fallos de I3 → V9 y errores legibles a 1080p |
| **12** dom 6, 08:00–12:30 | [COMPARTIDA] Scope of Work → plantilla oficial completa en `docs/scope-of-work.md` | README → integración TW y Cavos con enlaces `stellar.expert` |
| **13** dom 6, 13:30–18:00 | [COMPARTIDA] E2E `DEMO_SCALE=final` → dos corridas seguidas sin tocar código | Igual |
| **14** dom 6, 19:00–22:00 | Revisión con Raven → observaciones resueltas | Voz del pitch → cronometrada en ~3 min |
| **15** lun 7, 08:00–12:30 | [COMPARTIDA] Demo (~3 min, < 5, sin slides) → archivo exportado | Igual |
| **16** lun 7, 13:30–18:00 | [COMPARTIDA] Pitch (~3 min) y Scope of Work final → exportados | Igual; feedback enviado a TW y Cavos |
| **17** lun 7, 19:00–22:00 | **Reserva de grabación**: solo regrabar y corregir | Igual |
| **18** mar 8, 07:00–11:00 | **Reserva final, sin tareas nuevas** → enlaces abiertos en ventana privada, envío y confirmación guardada | Igual |

## Puntos de integración (fijos)
1. **Jue 3, 20:00:** XDR real de TW → `xdr-guard` → firma Cavos → testnet; `signMessage` verificado en servidor.
2. **Vie 4, 20:00:** agente → antifraude → memoria → anclaje → gate → pago del hito 1 del escrow de ensayo.
3. **Sáb 5, 15:00:** guion completo en la UI y grabación de ensayo.

## Si falta tiempo
**Recortar en este orden:** ataque 5b → `auditor.ts` con Merkle (mostrar solo la resolución) → pulido visual.
**Nunca:** ciclo completo de TW; login, trustline y firma con Cavos; aprobación humana con Cavos; `SKILL.md` verificado; recibos atados a parámetros y evidencia on-chain; ataque 5a; Scope of Work.

## Trabajo en git
- Una rama por bloque y persona: `a/bloque-NN-tema`, `b/bloque-NN-tema`. Los puntos fijos se prueban en `integracion/N`.
- **Nada llega a `main`** salvo orden explícita; reglas completas en `.claude/skills/flujo-de-ramas/SKILL.md`.
- Cada persona edita sus carpetas. `packages/contracts`, `docs/` y la raíz: cambio pequeño en commit propio, avisando antes.
- Conflicto en carpeta compartida: se resuelve en llamada, decide quien implementa ese contrato y ambos repiten las pruebas.

## Decisiones pendientes
- Ubicación definitiva: `services/*`, `db/`, `skills/` y `apps/agent` frente a `apps/antifraud`, `packages/db` y `packages/agent` (§4).
- `.env` raíz único frente a secretos separados por proceso (§17), y nombres de variables de cada uno.

## Pendientes inmediatos
- [ ] A: clave de `postgres` en `packages/db/.env`.
- [ ] B: `appId` en `apps/web/.env.local`; confirmar origen `http://localhost:3000` y Approvals.
- [ ] Ambos: rotar `TW_API_KEY`; preguntar al organizador (§15). Desde el 3: borrar `AGENT_SECRET_KEY` de `scripts/.env`.
