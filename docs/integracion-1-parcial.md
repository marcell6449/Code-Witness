# Integración 1 parcial (2 dic 2026, noche)

Rama `integracion/1-parcial`, hecha desde `integracion/1` con:
- `a/bloque-12-xdr-guard-final`, que incluye A05 y A07;
- `b/bloque-06-cavos-fund`, que incluye lo commiteado de B03 y B04.

Es parcial porque B todavía no tiene commiteado:
- el fund con Cavos y fee-bump (B06);
- la fixture real de `signMessage` (B04);
- los XDR del ensayo (B03).

## Fusión
- `.gitignore`: se conservan `.progreso/` (A) y `*.tsbuildinfo` (B).
- `pnpm-lock.yaml`: regenerado con `pnpm install`.
- `pnpm lint` y `pnpm test` en verde: core 244, db 4, web 29, tw 19, api 46, scripts 77.
- **`pnpm typecheck` falla en `apps/web`.** Es un error del commit `ddb177a` de B, no de la fusión: `sign-message-card.tsx` importa `horizonSnapshot`, que solo está sin commit en el worktree `b06-cavos-fund`. Lo resuelve B commiteando ese cambio.

## xdr-guard contra los XDR reales del ensayo de B03

Datos del ensayo:
- Contrato `CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`, tesorería de ensayo `GAMN6…`.
- Los XDR se leyeron del worktree `b03` sin commitearlos.
- Los valores esperados se armaron con `rehearsalDeploy` y las llaves públicas de `scripts/.env`, como lo haría el navegador.
- No se envió nada a la red.

| Prueba | Resultado |
|---|---|
| V1–V6 con el `fund` real | acepta |
| V1–V6 con `approve_milestones` real (hito 3) | acepta |
| Monto distinto | rechaza, V5 `amount` |
| Receptor distinto | rechaza, V5 `milestones[0].receiver` |
| Comisión inflada | rechaza, V2 |
| Memo agregado | rechaza, V2 |
| Aprobación de otro hito | rechaza, V5 `milestoneIndexes[0]` |
| Patrocinio: `fund` firmado (solo en local) por la tesorería | acepta (V1 variante + V2–V6) |
| Patrocinio: firma de más | rechaza, V1 |
| Patrocinio: firma de otra llave | rechaza, V1 |
| V7 `fund` contra el escrow real (get_escrow por RPC público, sin API key) | rechaza, con razón: el escrow ya avanzó (`approval_count`) |
| V7 `approve` del hito 3 | rechaza, con razón: ya liberado |
| V8: simulación real del `fund` viejo | rechaza: `Error(Contract, #9)` (escrow ya usado) |
| `validateXdr` completo hoy | rechaza, V2: secuencia vieja |

Dato confirmado: TW crea los hitos con `status: "pending"` (en minúsculas), `evidence: ""` y `approval_count: 0`. El navegador debe esperar exactamente esos valores al fondear.

La lectura de get_escrow por RPC sin API key funciona (E9, parte V7).

## Pendiente para la I1 completa
1. **V7 y V8 positivos.** Hacen falta un escrow recién desplegado y un `fund`/`approve` recién construido. Cierra E9.
2. **Firma `signMessage` real.** Verificarla en el servidor (`register-skill` y aprobación humana) con la fixture de B04.
3. **Ruta de punta a punta.** XDR real → xdr-guard en pantalla → firma Cavos (`signXdr`) → fee-bump → testnet (B06, E7). Incluye mostrar en pantalla una alteración rechazada.
4. **Revisión cruzada.**
