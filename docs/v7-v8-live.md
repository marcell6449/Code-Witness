# V7–V8 con red real (E9)

Prueba: `packages/core/test/xdr-live-rpc.test.ts`. Es opt-in: sin `LIVE_RPC=1` se omite.

```
cd packages/core
LIVE_RPC=1 node --import tsx --test test/xdr-live-rpc.test.ts
```

Usa solo el RPC (`https://soroban-testnet.stellar.org`) y Horizon (`https://horizon-testnet.stellar.org`) públicos de testnet, sin API key de Trustless Work ni secretos. Solo lee y simula: no firma ni envía nada. Escrow: `CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W` (ensayo del 2 dic, ciclo ya terminado).

## Qué queda validado contra la red (corrida del 3 dic: 6/6)
| Prueba | Qué demuestra |
|---|---|
| V7: lectura del escrow | `get_escrow` simulado en el RPC público devuelve el escrow completo, y sus roles, receptores, montos y `approvalsTarget` coinciden con el `deploy.xdr` |
| V7: hito 3 ya liberado | Con el estado real, aprobar el hito 3 se rechaza (`el hito ya fue liberado on-chain`) |
| V8: `fund.xdr` grabado | La simulación real falla (`HostError: Error(Contract, #9)`: el escrow ya no es el del XDR) y V8 lo rechaza |
| V8: `approve-milestones-3.xdr` grabado | La simulación real falla (`HostError: Error(Contract, #3)`) y V8 lo rechaza |
| V1–V8 completo | `createXdrGuard().validateXdr` (secuencia de Horizon, estado por RPC, simulación, eventos, autorizaciones y footprint) acepta un `fund_escrow` **de 1 stroop construido en la prueba** desde la tesorería de ensayo con el escrow tal como está on-chain |
| V1–V8 con otro monto | El mismo XDR se rechaza en V5 si se espera otro monto |

Mutación: si se comenta la regla "la simulación falló" de V8, las 2 pruebas de los XDR grabados fallan.

## Qué no queda validado (BLOQUEADO hasta tener un XDR fresco de Trustless Work)
- El caso feliz V2 y V8 **con un XDR construido por Trustless Work**. Los grabados del 2 dic tienen la secuencia y el `maxTime` vencidos, y el escrow cambió de estado, así que su simulación ya no puede salir bien. El `fund` fresco de la prueba lo arma el SDK de Stellar, no TW: comprueba el guard y la red, no el XDR exacto que TW entregará.
- Footprint y eventos de un `approve_milestones` válido: en este escrow los tres hitos ya están cerrados.
- Para cerrarlo: B construye con TW un `fund` (o `approve`) nuevo con la tesorería como firmante (escrow nuevo o hito pendiente), lo pasa sin firmar por `createXdrGuard().validateXdr` en menos de 5 minutos y guarda el resultado.

La prueba depende de que la tesorería de ensayo tenga al menos 1 stroop de USDC (el 3 dic tenía 0.1994000) y de que el escrow siga existiendo en testnet.
