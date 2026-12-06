// Herramientas que la demo nombra en pantalla (CLAUDE.md §2 y §13). Valores fijos del frontend, nunca de apps/api.
export const TOOL_LINKS = {
  cavos: 'https://docs.cavos.xyz/docs/stellar',
  trustlessWork: 'https://docs.trustlesswork.com',
} as const;

const SOROBAN_CONTRACT = /^C[A-Z2-7]{55}$/;
const EXPLORER_CONTRACT = 'https://stellar.expert/explorer/testnet/contract/';

/** Enlace al escrow en stellar.expert; null si falta o no es un contrato C… (no se enlaza nada dudoso). */
export function escrowExplorerUrl(contractId: string | undefined): string | null {
  const value = contractId?.trim() ?? '';
  return SOROBAN_CONTRACT.test(value) ? `${EXPLORER_CONTRACT}${value}` : null;
}
