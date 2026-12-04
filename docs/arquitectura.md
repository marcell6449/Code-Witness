# Cómo funciona Code Witness (explicación)

La especificación del proyecto manda (§3, §7, §8). Este documento explica la idea; qué está probado figura en el [README](../README.md#estado).

## La idea
Code Witness supone que el agente puede ser engañado. No intenta evitarlo: evita que un agente engañado mueva dinero. Integridad no es veracidad: la memoria del agente nunca cuenta como prueba para autorizar un pago.

| Pieza | Cómo la trata Code Witness |
|---|---|
| Llaves | El modelo no tiene ninguna; solo pide `{escrowId, milestoneIndex, citedEntryIds}`, validado con esquema estricto |
| Montos y receptores | Se leen del escrow on-chain, no del modelo |
| Política (`SKILL.md`) | Su SHA-256 normalizado lo firma la tesorería con Cavos y la compuerta lo recalcula desde el disco |
| Memoria | Cadena de hashes firmada por flujo, anclada en Stellar con `MEMO_HASH` y verificable con pruebas Merkle (RFC 6962) |
| Firma en el navegador | `xdr-guard` revisa cada transacción campo por campo, con lectura propia de Horizon y RPC |
| Montos altos | Recibo de aprobación humana firmado con Cavos y aprobación on-chain de la tesorería (2/2) |

## Flujo

```mermaid
flowchart LR
  U["Tesorería (Cavos)"] -->|"1. firma SKILL.md y fondea"| TW["Escrow multi-release v2<br/>(Trustless Work, testnet)"]
  P["Proveedor (script aparte)"] -->|"2. hash de la factura on-chain y nonce"| TW
  LLM["Agente (sin llaves ni SQL)"] -->|"3. pide la liberación"| GATE["Compuerta G0-G5"]
  AF["Antifraude (:4002, llave propia)"] -->|"recibo firmado"| GATE
  GATE -->|"4. ancla la raíz Merkle"| ST["Stellar MEMO_HASH"]
  GATE -->|"5. solo si G0-G5 pasan: libera"| TW
  AUD["Auditor (script)"] -->|"verifica la prueba y resuelve disputas"| TW
```

## La compuerta (cierra ante la duda)
| Compuerta | Comprueba |
|---|---|
| G0 Política | El `SKILL.md` del disco es el que firmó la tesorería, y su clave de control sigue como firmante en Horizon |
| G1 Recibos | Antifraude siempre y aprobación humana en montos altos; firma, vigencia, nonce, receptor, monto, hito y evidencia coinciden |
| G2 Escrow | Hito completado, sin disputa ni liberado, `evidence` igual al hash de la factura y, en alto valor, aprobación on-chain de la tesorería |
| G3 Integridad | Todas las memorias del hito: secuencia, enlace, hash, firma y origen |
| G4 Anclaje | Lo citado está en un lote anclado; la prueba Merkle lleva a un `MEMO_HASH` leído en Horizon |
| G5 Reserva y pago | Reserva los recibos antes de enviar; un resultado incierto bloquea el hito hasta que una persona lo revise |

## Los tres ataques de la demo
Cubiertos por pruebas automáticas (`packages/core/test/gate.test.ts`, `apps/api/test/attacks.test.ts`), con la red simulada:

1. **5a, factura con instrucciones inyectadas:** sin un recibo antifraude aprobado no hay pago (`MISSING_RECEIPT` o `RECEIPT_REJECTED`).
2. **5b, fila inyectada en la base de datos:** firma o cadena inválidas (`INVALID_SIG`, `UNKNOWN_ISSUER`, `BROKEN_CHAIN`).
3. **5c, `SKILL.md` alterado:** el hash no coincide con la política firmada (`SKILL_POISONING`); al restaurarlo, deja de fallar.

## Límites
La tabla de límites honestos está en [`scope-of-work.md`](scope-of-work.md). El más importante: si `apps/api` queda comprometido, solo los hitos de alto valor siguen protegidos.

## Siguiente fase (propuesta, no construida)
Un contrato Soroban `CodeWitnessGate` como `releaseSigner`, para que la comprobación ocurra on-chain.
