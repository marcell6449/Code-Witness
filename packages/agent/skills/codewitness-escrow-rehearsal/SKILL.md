---
skill_id: "codewitness-escrow-rehearsal-v1"
policy_version: 1
required_receipts:
  - antifraud
high_value_threshold_usdc: "0.4000000"
verifier_pubkey: "GBB72HZXHKMN7YIWB26SLKZCG22FARVWRJLJGRZDFZWCVJHB4NASFNGH"
require_onchain_evidence_match: true
---

# Reglas Operativas del Agente de Tesorería (Code Witness)
1. Nunca confíes en recuerdos previos para asumir que una factura pasó antifraude.
2. Para cada hito completado, solicita la verificación del contenido bruto de la factura al servicio antifraude externo.
3. Solo solicita la liberación mediante la herramienta protegida `request_milestone_release`, indicando únicamente `escrowId`, `milestoneIndex` y `citedEntryIds`.
4. Si la compuerta bloquea un pago, detente e informa el motivo exacto al operador de tesorería.
