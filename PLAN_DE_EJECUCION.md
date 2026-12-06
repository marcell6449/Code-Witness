# Plan de ejecución (2–8 dic 2026, hora de Costa Rica)

Entrega: **mar 8 antes del mediodía** (objetivo 11:00; límite 11:59 p. m.). Detalle técnico: `CLAUDE.md` (`§n`); si este plan lo contradice, gana `CLAUDE.md`.
**A:** base de datos, criptografía, gate, anclaje, antifraude. **B:** agente, web, Cavos, Trustless Work (TW). **HUMANO:** lo que exige una persona (login y firma con Cavos en el dispositivo, faucet, claves, videos, organizadores, entrega, orden de pasar a `main`).
Revisado: **jue 3 dic, 21:00**, sobre `integracion/1@212cb50`. Estado detallado por bloque: `.progreso/ESTADO-REAL.md` (local). Auditoría de faltantes: `partes_faltantes.md` (F1–F7) y `validacion_funcional.txt` (C01–C38, M01–M09), en la copia principal, sin versionar.

Estados: `[ ]` pendiente · `[~]` parcial · `[X]` hecho y verificado · `[?]` sin evidencia hallada · `[!]` requiere acción humana · `[-]` obsoleto. Prioridad: **P0** premios TW y Cavos o entrega mínima; **P1** solidez ante el jurado; **P2** recortable.

## (a) Resumen

| Estado | P0 | P1 | P2 | Total |
|---|---|---|---|---|
| `[X]` hecho | 8 | 2 | 0 | 10 |
| `[~]` parcial | 13 | 3 | 4 | 20 |
| `[ ]` pendiente | 21 | 3 | 2 | 26 |
| `[!]` humano | 8 | 2 | 1 | 11 |
| `[?]` sin evidencia | 0 | 1 | 0 | 1 |
| **Total** | 50 | 11 | 7 | 68 |

Conteo: `awk -F'|' '/^\| [^|]+ \| P[012] \| \[.\] \|/' PLAN_DE_EJECUCION.md` (una fila por casilla).

Lectura rápida: el ciclo TW (ensayo) y el fondeo con Cavos están **probados en testnet**. Todo el código vive en ramas: **nada está en `main`** (`origin/main@da9cdba` = base + README). `integracion/1` no contiene el agente, la interfaz, la medición de 5a, las correcciones D ni el README unificado. Faltan la co-aprobación con Cavos (hito 3), la integración 2 de punta a punta y todas las suites de PostgreSQL en verde.

Corrida de esta revisión (212cb50): `pnpm typecheck` exit 0 · `pnpm lint` exit 0 · `pnpm test` exit 0, 738/738. **No es verde completo:** se omitieron 5 suites PG de `packages/db` (sin `TEST_DATABASE_URL`) y V7–V8 con `LIVE_RPC=1` (ver F5).

## (b) Hecho, con evidencia

Las tx se comprobaron en Horizon testnet (`successful: true`, consulta del 3 dic 21:00); los enlaces están en `README.md`.

| ID | Prio | Estado | Bloque | Rama@SHA | Evidencia |
|---|---|---|---|---|---|
| B1 | P0 | [X] | R2: ciclo TW de ensayo con 1/2 → 2/2, disputa y resolución | b/bloque-01-ensayo-tw@08c3919 | 8 tx del escrow `CDQNKDVH…JB5W` (deploy `23894dd1` … release 2/2 `513ceae9`) |
| A2 | P0 | [X] | `canonical`, `skill` | a/bloque-02-canonical-skill@775d84f | `pnpm --filter @code-witness/core test` → 361/361 |
| B2 | P0 | [X] | Página Cavos: login, `create`, trustline | b/bloque-02-pagina-cavos@ff301d5 | cuenta `GBIADH2C…HFRT`: creación `b7b7c2cf`, trustline USDC `a5cfaeae` |
| A3 | P0 | [X] | `xdr-guard` V1–V6 con XDR reales | a/bloque-05-xdr-guard@a668693 | core 361/361 |
| B3 | P0 | [X] | R1: `fund` firmado con `signXdr` de Cavos | b/bloque-06-cavos-fund@5d43bed | escrow `CDXA7Z5L…3K3P`, deploy `bb98a46a`, fondeo `4d314641` |
| A4 | P0 | [X] | `cavos-prefix`, `register-skill` con firma real | a/bloque-07-register-skill@91e2ffe, fixture 2d8e2d6 | core 361/361 (`cavos-signature` sin omitidas) |
| B4 | P0 | [X] | R3: fee-bump propio sobre XDR firmado por Cavos, por RPC | b/bloque-12-patrocinio@1b46e07, c/pendiente-b@15ce62e | `4d314641` es la tx interna patrocinada por `SPONSOR`; ruta en `CLAUDE.md` §15 E7 |
| B6 | P1 | [X] | Interfaz `Tw` (`getEscrow` → vista única) | b/bloque-03-trustless-work@5cfa6a7 | `pnpm --filter @code-witness/tw test` → 19/19 |
| A7 | P1 | [X] | `merkle`, `anchor`, `antifraud`, nonces, `gate` (hito 1 con dobles) | a/bloque-09-anclaje@42ba134, a/bloque-10-antifraud@bde2b5d, a/bloque-11-gate@23b5704 | core 361, antifraud 12, api 133 en verde; anclaje real `82838377` |
| P-B | P0 | [X] | `appId` de Cavos y origen `localhost:3000` | — | sin él no existirían `b7b7c2cf` ni `4d314641` |

## (c) Lo que queda

### Parciales y ramas sin integrar

| ID | Prio | Estado | Qué falta | Dónde está | Resp. | Verificación |
|---|---|---|---|---|---|---|
| A1 | P0 | [~] | Migraciones y suites PG sobre una BD `_test` **recién creada** | a/bloque-01-base-datos@5788954 | A | F1, criterio 2 |
| A5 | P1 | [~] | V7–V8 de `approve` contra la red desde el navegador (E9) | a/bloque-12-xdr-guard-final@86e6e15 | B | `LIVE_RPC=1 pnpm --filter @code-witness/core test` |
| B5 | P0 | [~] | I1: falta la co-aprobación del hito 3 con Cavos (E5) | integracion/1@212cb50 | B + HUMANO | tx `approve-milestones` firmada por `GBIADH2C…` |
| A6 | P1 | [~] | `seq` contiguo con escrituras concurrentes (suite PG) | a/bloque-08-memoria@bd34870 | A | `memory.pg.test.ts` con `TEST_DATABASE_URL` |
| B7 | P0 | [~] | Agente y `/api/agent/run` fuera de `integracion/1` → bloque 19 | c/agente@a5f21f7 | B | — |
| A9 | P0 | [~] | 5a, 5b, 5c contra la compuerta real (suite PG `agent-witness.pg`, 18 casos) | a/bloque-15-aprobacion-ataques@a79d4bb + c/agente | A | `pnpm --filter @code-witness/api test` con BD |
| B9 | P0 | [~] | UI de 3 columnas fuera de `integracion/1` → bloque 20 | c/interfaz@3348485 | B | — |
| A10 | P2 | [~] | `auditor.ts` contra un anclaje real del escrow de demo | a/bloque-17-auditor@1887fd8 | A | `tsx scripts/auditor.ts --verify <global_seq>` |
| B10 | P0 | [~] | Disputa desde el botón en testnet (premio TW) | c/no-implementado@98a74e7 + c/interfaz | B + HUMANO | tx `dispute-milestones` con `reason = <alertId>\|<merkleRoot>` |
| 12a | P0 | [~] | Scope of Work: borrador listo; falta plantilla oficial y Raven | docs/scope-of-work.md | HUMANO + A | — |
| 12b | P0 | [~] | README unificado (integración TW y Cavos) sin integrar | c/entregables@563fe49 | B | conflicto con `origin/main@da9cdba` resuelto ahí |
| 19 | P0 | [~] | Agente F (bucle, adaptador LLM, `agent/run` con compuerta real): integrar | c/agente@a5f21f7 ⊂ c/revision-final@7daaa6b | B | `pnpm test` con BD |
| 20 | P0 | [~] | Interfaz F (semáforo G0–G5, hitos, disputa): integrar | c/interfaz@3348485 ⊂ c/revision-final | B | `pnpm --filter web test` |
| 21 | P2 | [~] | Medición de 5a (D12) y G5 solo firma el hito aprobado (7daaa6b) | c/eval-5a@ee97470, c/revision-final@7daaa6b | B | `pnpm eval:5a` (requiere modelo: D6) |
| 22 | P2 | [~] | Desviaciones V: §7 documenta `GATE_UNAVAILABLE`, `PAYMENT_FAILED`, `PAYMENT_UNCERTAIN` | c/desviaciones@6dc0ee0 (= c/revision-final + 1) | A | fusión sin conflictos |
| 23 | P0 | [~] | Correcciones D = **F1**: limpieza PG, reserva huérfana, disputa incierta, `check:env` de escala | c/correcciones-d@a32e7bd | A | criterios 1–4 de F1; 3 conflictos previstos |
| 24 | P0 | [~] | Entregables E: README (12b), Scope (12a), videos (15–16) | c/entregables@563fe49 | A + B + HUMANO | puertas (f) |
| 25 | P0 | [~] | Pruebas en testnet: hechas B1, B3, B4 y anclaje; faltan E5, E9, I2 y E2E final | — | B + HUMANO | hashes en README |
| 26 | P1 | [~] | Revisión integral: auditoría hecha; hallazgos P2-1…3 de `.progreso/REVISION-V01-V07.md` abiertos | partes_faltantes.md (sin versionar) | A | — |
| 28 | P2 | [~] | Organización: ramas descartadas registradas, sin borrar; `.gitkeep` sobrantes (M08) | `.progreso/RAMAS-DESCARTADAS.md` | A | `git ls-files '*.gitkeep'` |

### Pendientes de código (cierre F2–F7, rama `c/cierre` a crear)

| ID | Prio | Estado | Qué | Resp. | Archivos | Verificación |
|---|---|---|---|---|---|---|
| 27.F2 | P0 | [ ] | `v_chain_audit` marca la fila alterada (§14) | A | `packages/db/test/` | 5 casos + mutación de la vista |
| 27.F3 | P0 | [ ] | `policy_yaml` alterado no cambia el umbral (§14) | A | `apps/api/test/agent-witness.pg.test.ts` (llega con `c/agente`) | 3 casos + mutación del cargador |
| 27.F4 | P1 | [ ] | Condiciones de G0 dentro de la compuerta (8 casos) | A | `packages/core/test/gate*.ts` | `payment.reserve` nunca llamado |
| 27.F5 | P1 | [!] | `pnpm test` no da verde si omite PG: **decidir D4** (HUMANO), luego A | HUMANO → A | `packages/db/test/pg-env.ts` (llega con F1) | sin variables → exit ≠ 0 |
| 27.F6 | P2 | [ ] | Esquema estricto de respuestas de TW (rescate de `b/hardening-y-tests`) | B | `packages/tw/` | una prueba por regla |
| 27.F7 | P2 | [ ] | Lint de fronteras de importación de §4 | B | `eslint.config.js` | importación prohibida → lint falla |

### Por día (dependencias con ⇐; A y B no comparten archivos en la misma franja)

| ID | Prio | Estado | Cuándo | A | B | HUMANO | Verificación |
|---|---|---|---|---|---|---|---|
| D3n | P0 | [ ] | jue 3, 21:00–22:00 | Crear BD `code_witness_test_cierre` y `TEST_DATABASE_URL` local | — | Clave de `postgres` a A (no por chat) | `pnpm db:migrate` sobre BD nueva |
| D4m | P0 | [ ] | vie 4, 08:00–12:30 | `integracion/2` = `c/desviaciones@6dc0ee0` + fusión de `c/correcciones-d` (F1) | E9: `approve` V1–V8 en el navegador | E5: co-aprobar con Cavos; decidir D4 | F1 criterios 1–4; tx de approve |
| D4t | P0 | [ ] | vie 4, 13:30–18:00 | F2, F3 en `c/cierre` ⇐ F1 | F6 (`packages/tw`), F7 (`eslint.config.js`) | Pedir USDC al faucet (20 / 2 h) | `pnpm test` con BD |
| A8/B8 | P0 | [ ] | vie 4, 20:00 | **Integración 2** [COMPARTIDA]: agente → antifraude → memoria → anclaje → gate → pago del hito 1 del escrow de ensayo ⇐ 19, 23 | Igual | Modelo del LLM (D6) o modelo falso rotulado | tx `approve-and-release` + `MEMO_HASH` |
| D5m | P1 | [ ] | sáb 5, 08:00–12:30 | F4; F5 según D4 | UI contra la API real (bloque 20) | — | `pnpm test` exit 0 sin omitidas |
| 10 | P0 | [ ] | sáb 5, 15:00 | **Integración 3** [COMPARTIDA]: guion completo en la UI y grabación de ensayo; **congelar funciones** | Igual | Grabar ensayo | video de ensayo |
| 11 | P0 | [ ] | sáb 5, 19:00–22:00 | Fallos de I3 → `pnpm test` en verde | Fallos de I3 → V9 legible a 1080p | — | `pnpm test` |
| 12 | P0 | [ ] | dom 6, 08:00–12:30 | Scope en la plantilla oficial | README final (12b) | Conseguir la plantilla oficial | — |
| 13 | P0 | [ ] | dom 6, 13:30–18:00 | E2E `DEMO_SCALE=final`, **dos corridas seguidas** sin tocar código [COMPARTIDA] | Igual | Cavos: login, fondeo 10 USDC, co-aprobación | hashes de ambas corridas |
| 14 | P0 | [ ] | dom 6, 19:00–22:00 | Revisión del Scope con Raven | Voz del pitch, ~3 min | — | observaciones resueltas |
| 15 | P0 | [ ] | lun 7, 08:00–12:30 | Demo (~3 min, < 5, testnet, sin slides) [COMPARTIDA] | Igual | Grabar | archivo exportado |
| 16 | P0 | [ ] | lun 7, 13:30–18:00 | Pitch y Scope final [COMPARTIDA] | Feedback a TW y Cavos | Grabar; enviar feedback | exportados |
| 17 | P1 | [ ] | lun 7, 19:00–22:00 | **Reserva de grabación**: solo regrabar y corregir | Igual | — | — |
| E-11 | P0 | [!] | mar 8, 07:00–09:00 | Fusión a `main` **solo con orden explícita**; ensayo en curso (068a0fe1) | Igual | Dar la orden | `pnpm typecheck` y `pnpm test` en verde en `main` |
| 18 | P0 | [ ] | mar 8, 09:00–11:00 | **Reserva final, sin tareas nuevas**: enlaces en ventana privada, envío, confirmación guardada | Igual | Entregar | captura de la confirmación |

## (d) Tareas solo humanas, en orden

| ID | Prio | Estado | Tarea | Cuándo |
|---|---|---|---|---|
| H1 | P0 | [!] | Rotar `TW_API_KEY` y borrar `AGENT_SECRET_KEY` de `scripts/.env` (pendiente desde el 3) | jue 3 |
| H2 | P1 | [?] | Clave de `postgres` en `packages/db/.env` (no verificable sin leer `.env`) | jue 3 |
| H3 | P0 | [!] | Decidir D4 (suites PG omitidas) y D2, D6, D8, D10, D11, D12 de `docs/decisiones.md` | vie 4, mañana |
| H4 | P0 | [!] | Co-aprobar el hito 3 con Cavos (E5) en el dispositivo | vie 4, mañana |
| H5 | P1 | [!] | Preguntas al organizador (`CLAUDE.md` §15): premios extra, track, testnet, plantilla del Scope, repo público, idioma | vie 4 |
| H6 | P0 | [!] | USDC del faucet para `DEMO_SCALE=final` (3/3/4 + comisiones; 20 USDC cada 2 h) | vie 4 – sáb 5 |
| H7 | P2 | [!] | Decidir §19 (orden de rutas de comisiones): la ruta usada es `signXdr` + fee-bump | vie 4 |
| H8 | P0 | [!] | Grabar demo y pitch; enviar feedback a TW y Cavos | lun 7 |
| H9 | P0 | [!] | Orden explícita de pasar a `main` (E-11) | mar 8, temprano |
| H10 | P0 | [!] | Entregar y guardar la confirmación | mar 8, antes de las 11:00 |

## (e) Línea de corte y riesgos

**Recortar en este orden:** F7 lint → F6 esquema TW → medición de 5a (21; mostrar 5a en modo demostración, D11) → ataque 5b → `auditor.ts` con Merkle (mostrar solo la resolución) → pulido visual → F4.
**Mínimo no negociable:** ciclo TW completo con disputa y resolución en el escrow de demo; login, trustline, fondeo **y co-aprobación** con Cavos; `SKILL.md` verificado; recibos atados a parámetros y evidencia on-chain; ataque 5a; F1 (PG en verde) y F2–F3 (§14); Scope of Work; README con integraciones; video de demo < 5 min.

| Riesgo | Efecto | Mitigación |
|---|---|---|
| Co-aprobación Cavos con credencial de dirección (§6, prueba pendiente) | Sin hito 3 2/2: golpe al premio Cavos | Probar el vie 4 temprano; si falla, firmar la autorización aparte (§6) |
| D6 sin decidir (modelo del LLM) | I2 sin agente real | Modelo falso rotulado (`d3defc0`) para I2; decidir antes del sáb |
| Suites PG nunca vistas en verde sobre BD nueva | C04 falla ante el jurado | F1 el vie 4 en la mañana |
| Faucet: 20 USDC cada 2 h por dirección | E2E final sin fondos | Pedir el vie 4 y el sáb 5 |
| Fusión a `main`: conflicto en `README.md` (ensayo 068a0fe1) | Retraso el mar 8 | Integrar `c/entregables` en `integracion/2` antes |
| TW beta cambia respuestas | Compuerta cierra (fail-closed) | F6; repetir I2 el dom 6 |

## (f) Puertas de entrega (checklist final)

| ID | Prio | Estado | Puerta | Comando o prueba |
|---|---|---|---|---|
| G-1 | P0 | [ ] | `v_chain_audit` sin anomalías en la BD de demo | `SELECT count(*) FROM v_chain_audit WHERE NOT (hash_ok AND link_ok AND context_ok AND head_ok)` → 0 |
| G-2 | P0 | [ ] | `pnpm test` completo en verde en BD aislada, sin suites omitidas | `pnpm test` con `TEST_DATABASE_URL` |
| G-3 | P0 | [ ] | Escala de demo coherente (`DEMO_SCALE`, umbral del SKILL.md, hash de la web) | `pnpm check:env` (tras F1) |
| G-4 | P0 | [ ] | Ninguna URL de mainnet | `git grep -nE "horizon\.stellar\.org\|/public/\|mainnet"` sin resultados en código |
| G-5 | P0 | [ ] | README, Scope y guiones sin afirmaciones sin probar | cada afirmación con hash o prueba |
| G-6 | P0 | [ ] | Secretos e historial limpios | `git grep -iE "S[A-Z2-7]{55}\|api[_-]?key\|bearer"` y `git log --format=%B \| grep -iE "co-authored"` vacíos |
| G-7 | P0 | [ ] | Ramas integradas en el orden recomendado | ver abajo |

**Orden recomendado de integración:** `integracion/2` desde `c/desviaciones@6dc0ee0` (contiene `integracion/1`, `c/agente`, `c/interfaz`, `c/eval-5a` y `c/revision-final`) → `c/correcciones-d` (F1) → `c/cierre` (F2–F7) → `c/entregables` (README) → `c/plan` → `main` solo con orden (E-11). No se integran en bloque: `b/hardening-y-tests` (solo F6), `integracion/1-parcial` y `a/extra-skill-desarrollador` (descartadas, sin borrar).

## Trabajo en git
- Una rama por bloque y persona: `a/bloque-NN-tema`, `b/bloque-NN-tema`, `c/tema`. Los puntos fijos se prueban en `integracion/N`.
- **Nada llega a `main`** salvo orden explícita; reglas completas en `.claude/skills/flujo-de-ramas/SKILL.md`.
- Cada persona edita sus carpetas. `packages/contracts`, `docs/` y la raíz: cambio pequeño en commit propio, avisando antes.
- Conflicto en carpeta compartida: se resuelve en llamada, decide quien implementa ese contrato y ambos repiten las pruebas.

## (g) Registro de cambios

| Fecha | Revisión | Cambio |
|---|---|---|
| 2 dic | dbf0522 | Plan inicial: bloques 1–18 y tres puntos de integración |
| 2 dic | 596854f | `seed:testnet` en el bloque 1; decisiones de estructura cerradas |
| 3 dic, 21:00 | integracion/1@212cb50 | Plan rehecho con el estado real: evidencia por bloque, bloques 19–28 (agente, interfaz, 5a, desviaciones, correcciones D, entregables, testnet, revisión, cierre F2–F7, organización), calendario hasta el 8, reparto, línea de corte y puertas. Pruebas de riesgo R1–R3 hechas: tabla retirada (ver B3, B4) |
