# `@code-witness/mcp` (Extra opcional)

Servidor ligero **Model Context Protocol (MCP)** sobre `stdio` (JSON-RPC 2.0, cero dependencias externas, negociación `2024-11-05` / `2025-03-26` / `2025-06-18`) para conectar agentes externos (Claude Desktop, Cursor, OpenCode, LangGraph, Antigravity) a la compuerta verificable de `apps/api` sin entregarles jamás llaves privadas ni acceso directo a fondos.

## Herramientas expuestas

| Herramienta | Qué hace |
|---|---|
| `inspect_escrow_witness` | Lee estado del escrow, política `SKILL.md` activa (`matchesPolicy`), memoria encadenada, recibos, auditorías y anclas (`GET /api/witness/:escrowId`). |
| `run_protected_payment` | Ejecuta `POST /api/agent/run` pasando obligatoriamente por `ActionGate G0–G5`. |
| `verify_merkle_proof` | Descarga la prueba RFC 6962 (`/proof/:globalSeq`), consulta **directamente a Stellar Horizon** y verifica `merkleRoot === MEMO_HASH` con `@code-witness/core`. |
| `export_evidence_bundle` | Exporta un `codewitness.evidence_bundle.v1` portable (mandatos firmados + cadena de memoria + auditorías + anclas Merkle) para auditoría offline. |
| `get_security_posture` | Resume integridad de `SKILL.md` en disco, umbral de alto valor, anclas confirmadas y decisiones G0–G5. |

## Configuración en clientes MCP

Con `apps/api` (`:4001`) y `apps/antifraud` (`:4002`) corriendo en local, usa `--silent` y `--dir` con la ruta absoluta del repo para que `stdout` permanezca 100 % limpio de banners desde cualquier directorio de trabajo:

```json
{
  "mcpServers": {
    "code-witness": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/ruta/absoluta/a/Code-Witness", "--filter", "@code-witness/mcp", "start"],
      "env": {
        "CODE_WITNESS_API_URL": "http://127.0.0.1:4001",
        "STELLAR_HORIZON_URL": "https://horizon-testnet.stellar.org"
      }
    }
  }
}
```

*(Variable opcional: `ANCHOR_PUBKEY` para exigir que la transacción `MEMO_HASH` en Horizon provenga exactamente de esa cuenta ancla).*

## Pruebas

```bash
pnpm --filter @code-witness/mcp test
```
