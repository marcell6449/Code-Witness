# Guion de demo (~3 min, testnet, sin slides)

| # | Escena | Debe verse |
|---|---|---|
| 1 | Login con Cavos, cuenta sin XLM, trustline, USDC | Cuenta Cavos |
| 2 | Deploy, firma de SKILL.md, fondeo | contractId y validación decodificada |
| 3 | Hito 1: factura, antifraude, anclaje, compuerta, pago | MEMO_HASH en stellar.expert |
| 4 | 5a: factura con inyección | MISSING_RECEIPT o RECEIPT_REJECTED |
| 5 | 5b: fila inyectada en la base | INVALID_SIG / UNKNOWN_ISSUER |
| 6 | 5c: SKILL.md editado y restaurado | SKILL_POISONING |
| 7 | Disputa del hito 2 | Trustless Work en voz y pantalla |
| 8 | Hito 3: aprobación humana con Cavos, 2/2, pago | Cavos en voz y pantalla |
| 9 | auditor.ts: prueba Merkle y resolución | Monto neto (comisión 0,3 %) |
| 10 | Cierre: @code-witness/core y SKILL.md | |
