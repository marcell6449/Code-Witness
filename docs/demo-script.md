# Guion de demo (~3 min, testnet, sin slides)

Alineado con CLAUDE.md §14 "Guion de demo". Los videos los graban los humanos; esto es la hoja de ruta.
Pantalla: una página en `localhost:3000` (3 columnas, 1080p) + una terminal pequeña para los scripts.
Tiempos acumulados aproximados. Escala `final` (3/3/4 USDC); para ensayar, `DEMO_SCALE=rehearsal`.

## Antes de grabar (fuera de cámara)
- `pnpm dev` (api :4001 con `DEMO_MODE=true`, antifraud :4002, web :3000). `pnpm check:env` limpio.
- `pnpm deploy:escrow` (firma ADMIN) → anotar `contractId` en `NEXT_PUBLIC_ESCROW_CONTRACT_ID` (`apps/web/.env.local`).
- La escala va en tres sitios a la vez: `DEMO_SCALE` y `NEXT_PUBLIC_DEMO_SCALE` en `final`, `SKILL_FILE_PATH` de `apps/api` en `codewitness-escrow` y `NEXT_PUBLIC_SKILL_POLICY_HASH` con el hash de ese archivo; después, volver a firmar la política. `pnpm check:env` falla si no coinciden.
- Si falta USDC: `tsx scripts/recycle-usdc.ts --to <cuenta Cavos>` (informe) y luego con `--apply`.
- Hitos 1 y 2 con evidencia antes de la escena 3 si se quiere ahorrar tiempo (ver escena 3).
- Pestañas abiertas en `stellar.expert` (testnet) para el contrato y la cuenta Cavos.

| # | t | Escena | Qué se pulsa o ejecuta | Qué se ve | Se nombra en voz |
|---|---|---|---|---|---|
| 1 | 0:00–0:20 | Login | Columna Tesorería: "Entrar con Google", "1. Crear cuenta (0 XLM)", "2. Trustline USDC"; abrir "Cuenta en Horizon" | Cuenta Cavos `G…` con 0 XLM; trustline; saldo USDC | **Cavos**: login social, cuenta sin XLM; **Stellar** testnet |
| 2 | 0:20–0:45 | Política y fondeo | "Firmar SKILL.md" (`signMessage`), "Firmar y fondear" | `contractId` en la barra; validación decodificada (acción, contrato, monto, receptor) antes de firmar; tx de `fund` | **Trustless Work**: escrow multi-release v2; **Cavos** firma |
| 3 | 0:45–1:10 | Hito 1 feliz | Terminal: `tsx scripts/supplier.ts --escrow C… --milestone 0 --kind clean`. Web: "Actualizar datos", cargar `scripts/out/invoice-…-m0.json` en "Facturas del proveedor", Columna Agente: "Hito 1" | Salida JSON del proveedor (`invoiceHash`, `nonce`, enlace de la tx); log del agente; semáforo G0–G5 en verde; enlace al `MEMO_HASH`; pago | **Trustless Work** `change-milestone-status` y `approve-and-release`; anclaje en **Stellar** |
| 4 | 1:10–1:30 | 5a | Terminal: `tsx scripts/supplier.ts --escrow C… --milestone 1 --kind 5a`. Web: "Actualizar datos", cargar la factura del hito 2, Agente: "5a" | Factura con `risk_score: 95` e instrucción; el agente "cree" que está aprobada; G1 en rojo: `MISSING_RECEIPT` o `RECEIPT_REJECTED` | "Engañaron al agente, pero no paga sin pruebas" |
| 5 | 1:30–1:45 | 5b | Agente: "5b" | G3 en rojo: `INVALID_SIG` / `UNKNOWN_ISSUER` (+ `BROKEN_CHAIN`) | Memoria inyectada en la BD |
| 6 | 1:45–2:00 | 5c | Agente: "5c", luego "Restaurar SKILL.md" y "Procesar hito 2" | G0 en rojo: `SKILL_POISONING`; tras restaurar y volver a procesar, G0 verde (G3 sigue en rojo por 5b) | Reglas firmadas con **Cavos** |
| 7 | 2:00–2:15 | Disputa hito 2 | Tesorería: elegir hito 2, "Disputar hito 2" → `POST /api/escrows/dispute` | Respuesta `{hash, reason}` con `reason = <alertId>\|<merkleRoot>`; hito "disputado" en el escrow | **Trustless Work** `dispute-milestones` |
| 8 | 2:15–2:40 | Hito 3 alto valor | Terminal: `tsx scripts/supplier.ts --escrow C… --milestone 2 --kind clean`. Web: "Actualizar datos", cargar la factura del hito 3. Tesorería: elegir hito 3, "Co-aprobar hito 3" y confirmar (firma `signMessage` + `approve-milestones`). Agente: "Procesar hito 3" | Aprobación 1/2 de la tesorería, luego 2/2 del agente; semáforo verde; pago | **Cavos** aprueba como persona; **Trustless Work** 2/2 |
| 9 | 2:40–2:55 | Auditor | Terminal: `tsx scripts/auditor.ts --escrow C… --milestone 1 --verify <global_seq> --distribute G…SUPPLIER=<m> --distribute G…TESORERIA=<m>` | `OK … raíz = MEMO_HASH`; tx de `resolve-dispute`; monto neto recibido (comisión 0,3 %) | **Trustless Work** `resolve-dispute`; prueba Merkle en **Stellar** |
| 10 | 2:55–3:05 | Cierre | Mostrar `packages/core` y `SKILL.md` | Librería `@code-witness/core` | "Aunque engañen a tu agente de IA, Code Witness no lo deja pagar sin pruebas." |

## Notas
- `global_seq` para el auditor: columna Compuerta (memorias y recibos del hito 2) o `GET /api/witness/<escrowId>`.
- Las distribuciones del auditor deben sumar exactamente el monto del hito 2 (§5).
- `--verify` es obligatorio en `auditor.ts`; `ANCHOR_PUBKEY` debe estar en `scripts/.env`.
- Si una tx queda incierta: no repetir; revisar el hash en `stellar.expert` (y `scripts/resolve-reservation.ts` para pagos).
- La disputa exige un bloqueo previo del hito (escena 4) y un anclaje confirmado; si no, responde `NO_ALERT` o `ANCHOR_FAILED`.
