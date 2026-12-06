/** @jsxRuntime automatic */
// Pragma: con jsx "preserve" Next compila el JSX; tsx (pruebas en Node) necesita el runtime automático explícito.
import { escrowExplorerUrl, TOOL_LINKS } from '../lib/tool-links.ts';

export interface ToolsBarProps { contractId?: string | undefined }

/** Barra superior: red, Cavos, Trustless Work y, si está configurado, el escrow en stellar.expert. */
export function ToolsBar({ contractId }: ToolsBarProps) {
  const explorer = escrowExplorerUrl(contractId);
  return (
    <header className="bar">
      <strong>Code Witness</strong>
      <span>Red: Stellar testnet</span>
      <a href={TOOL_LINKS.cavos} target="_blank" rel="noreferrer">Wallet por Cavos</a>
      <a href={TOOL_LINKS.trustlessWork} target="_blank" rel="noreferrer">Escrow por Trustless Work</a>
      {explorer && <span>Contrato: <a href={explorer} target="_blank" rel="noreferrer"><code>{contractId?.trim()}</code></a></span>}
    </header>
  );
}
