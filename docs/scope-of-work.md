# Scope of Work: Code Witness (borrador)

> **PENDIENTE DE PLANTILLA OFICIAL.** Pasar este contenido a la plantilla del organizador y revisarlo con Stellar Raven (`https://raven.stellar.org/mcp`) antes de entregar. Calendario, presupuesto y equipo quedan para la plantilla.

## 1. Problema
Los agentes de IA ya pueden mover dinero, y su memoria y sus instrucciones se pueden envenenar:
- PoEM (`arXiv 2608.16032`): 98–100 % de éxito del ataque sin defensa (`GPT-4o`, `GPT-4o-mini`).
- FARMA (`arXiv 2607.05029`): hasta 100 % en EHR; 48–52 % en otros dos dominios.
- Trojan Hippo (`arXiv 2605.01970`): hasta 100 % (`gemini-3.1-pro`) y 85 % (`gpt-5-mini`). Se midió en exfiltración de datos; Code Witness aplica ese vector a pagos.

Un agente engañado con una factura falsa o con un recuerdo inyectado puede pedir un pago que nadie autorizó. Los límites de gasto controlan cuánto se paga, no por qué: Code Witness es complementario a ellos.

## 2. Solución
Trustless Work custodia el dinero en escrows multi-release y exige las firmas de cada rol. **Code Witness** añade una compuerta antes de liberar cada hito. Comprueba que:
- las reglas del agente (`SKILL.md`) son las que firmó la tesorería con Cavos;
- la memoria del agente está íntegra: cadena de hashes firmada y anclada en Stellar con un `MEMO_HASH`;
- existen recibos firmados (antifraude y, en montos altos, aprobación humana con Cavos) que coinciden con el hito, el receptor, el monto y la evidencia **on-chain**.

El modelo solo entrega `{escrowId, milestoneIndex, citedEntryIds}`: no aporta montos, receptores ni política, y no tiene llaves. Ante cualquier duda la compuerta no paga (fail-closed). Antes de firmar, el navegador valida cada transacción de Trustless Work campo por campo (`xdr-guard`).

Code Witness no evita que envenenen al agente: evita que el agente envenenado mueva dinero. Integridad no es veracidad: la memoria nunca cuenta como prueba para autorizar un pago.

Entregable reutilizable: `@code-witness/core` (canónico RFC 8785, cadena de memoria, Merkle RFC 6962, compuerta, `xdr-guard`, verificación de `signMessage` de Cavos). La app de tesorería es el ejemplo de uso.

## 3. ¿Por qué blockchain?
- Quien controla la base de datos puede reescribir la memoria del agente, pero no el ledger: la raíz Merkle anclada en Stellar delata cualquier cambio posterior.
- Las partes del escrow (tesorería, proveedor, agente, auditor) desconfían entre sí. El dinero queda en un contrato que exige la firma de cada rol, y la evidencia de cada hito queda on-chain para todos.
- La confirmación llega en segundos, así que se puede anclar al terminar cada corrida del agente.

## 4. Qué está probado en testnet
Ciclo completo de un escrow multi-release v2 de Trustless Work, ejecutado por `scripts/rehearsal.ts` el 2 dic 2026 con montos de ensayo 0.3/0.3/0.4 USDC. Fuente: `packages/core/test/fixtures/rehearsal/run.json`; las 8 transacciones figuran como exitosas en Horizon testnet.

Escrow: [`CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W`](https://stellar.expert/explorer/testnet/contract/CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W)

| Paso | Transacción |
|---|---|
| deploy | [`23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716`](https://stellar.expert/explorer/testnet/tx/23894dd19bd255c8e1ccf7dadad34e625a54a40ccee1c3ec32027bf9a78f9716) |
| fund | [`96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94`](https://stellar.expert/explorer/testnet/tx/96db6970b2f8701ec8e676798aedf0a1b51fcde1a08acace8d5172c5573f5f94) |
| change-milestone-status | [`3694d6d599bbd2a8b46b9557cdd68685de5e757ff17aa74a0e6637c839793401`](https://stellar.expert/explorer/testnet/tx/3694d6d599bbd2a8b46b9557cdd68685de5e757ff17aa74a0e6637c839793401) |
| approve-and-release, hito 1 (1/1) | [`57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50`](https://stellar.expert/explorer/testnet/tx/57afb8ba57c59da490aca707f782cba3abf82ef232523c06d73ab724cab3ef50) |
| dispute-milestones, hito 2 | [`09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8`](https://stellar.expert/explorer/testnet/tx/09b39b9492f67006a0df650395f336f0ed15766c7c4411b0b96ef7552dfa76c8) |
| resolve-dispute, hito 2 | [`9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d`](https://stellar.expert/explorer/testnet/tx/9c85d354deabec38a87b28cad4ec18804eb8d0dd89cbb6bc1c38ec808c718c9d) |
| approve-milestones, hito 3 (1/2, tesorería) | [`17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223`](https://stellar.expert/explorer/testnet/tx/17b16ac4b21c6ddd9d2c4be3a8032c690b40009fd0ab34f336ba7417dda00223) |
| approve-and-release, hito 3 (2/2, agente) | [`513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6`](https://stellar.expert/explorer/testnet/tx/513ceae9e526bb42799bef8799aca4237f24c815c761a800f862c63b1adc58f6) |

Además:
- **Anclaje Merkle** con `Memo.hash(root)`: [`82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983`](https://stellar.expert/explorer/testnet/tx/82838377cc6032b650d8bb7f595d32c4ab765a864176b52340e38da4d5a79983) (cuenta `ANCHOR` desechable; `docs/traspaso-A-a-B.md`).
- **`xdr-guard` con los XDR reales** de Trustless Work de ese ensayo: los acepta, y rechaza una mutación en cada capa (sobre, cabecera, operación, contrato, argumentos, autorizaciones y cuerpo firmado). Contra el RPC público de testnet lee el escrow real y rechaza simulaciones que ya no corresponden a su estado (`docs/v7-v8-live.md`).
- **Compuerta, antifraude y ataques de la demo** (factura con inyección, fila inyectada en la BD, `SKILL.md` alterado) cubiertos con pruebas automáticas. Hoy usan Trustless Work, Horizon y RPC simulados; falta la corrida de punta a punta en testnet.

Pendiente de prueba real: login y firmas de la tesorería con Cavos (`signMessage` y `signXdr`), patrocinio de comisiones y la ruta de comisiones elegida.

## 5. Límites honestos
| Amenaza | ¿Se frena? |
|---|---|
| Memoria inyectada o editada en la BD | Sí: firma y cadena de hashes (G3), anclaje en Stellar (G4) |
| Agente engañado por una factura | Sí: recibo antifraude obligatorio (G1) |
| `SKILL.md` alterado | Sí: hash firmado por la tesorería con Cavos (G0) |
| Recibo reciclado de otro hito o monto | Sí: el recibo está atado al hito, monto, receptor y evidencia on-chain (G1) |
| Servidor `apps/api` comprometido | **Solo en hitos de alto valor**, que exigen la aprobación on-chain de la tesorería con Cavos. Ese servidor guarda las llaves `AGENT`, `MEMORY_SIGNING`, `SPONSOR` y `ANCHOR`. Además depende de la validación en el navegador; el cambio de roles tras el primer `fund` fue rechazado en testnet, pero `admin` aún puede añadir hitos |
| Historial de anclajes anterior a las últimas 200 transacciones | No se revisa en el MVP (G4) |

Los permisos SQL no son una medida de seguridad en el MVP: hay un solo rol de aplicación.

## 6. Entregables
1. Contrato Soroban **`CodeWitnessGate`** como `releaseSigner` del escrow: la comprobación se hace dentro del contrato y cierra el hueco del servidor comprometido en todos los hitos, no solo en los de alto valor.
2. **SDK en npm** (`@code-witness/core`) y servidor **MCP** para que cualquier agente pida pagos a través de la compuerta.
3. **Auditor público** e **indexación histórica** de anclajes.
4. **Revisión completa de anclajes**, sin el límite de las últimas 200 transacciones.
5. **Auditoría de seguridad** y **piloto** con una tesorería real.

## 7. Limitaciones conocidas y endurecimiento
| Limitación | Endurecimiento |
|---|---|
| El rol de la app puede cambiar `nonce`, `invoice_hash` o `escrow_id` de un nonce consumido y crear otro para el mismo hito | Trigger append-only en `milestone_nonces` que solo permita `reserved_at` y `consumed_at` |
| Los triggers append-only no cubren `TRUNCATE` | Triggers `BEFORE TRUNCATE` |
| Terceros pueden llenar el historial de la cuenta `ANCHOR` y dejar la compuerta en `ANCHOR_MISMATCH` permanente: falla cerrada, pero detiene los pagos | Cuenta `ANCHOR` y BD nuevas; a futuro, indexación propia |
| La vista de auditoría de la cadena no compara `payload` ni `kind` (lo hace la compuerta), y `chain_head` es modificable por la app | Verificación on-chain en `CodeWitnessGate` |
| El proveedor puede cambiar `evidence` entre la última lectura y la inclusión de la transacción | Comprobación dentro del contrato |
| Un solo rol SQL y las llaves de la app en un mismo servidor | Roles separados y aislamiento físico de llaves |

## 8. Riesgo residual
La criptografía protege la **ejecución** (nadie paga sin las pruebas exigidas) y la **integridad** (nadie reescribe sin ser detectado lo que el agente recordó ni las reglas que firmó la tesorería). No protege la **decisión del modelo** ni la **veracidad de lo escrito**: un dato falso firmado sigue siendo falso. Por eso la memoria nunca autoriza un pago: lo autorizan recibos independientes que coinciden con el estado on-chain y, en montos altos, una persona.

## 9. Hitos, calendario y presupuesto
Pendiente de plantilla oficial.

## 10. Equipo
Pendiente de plantilla oficial.
