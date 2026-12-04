// Firma de G5: lo que devuelve Trustless Work es entrada externa. AGENT solo firma si el XDR es exactamente
// el approve-and-release del hito que pasó la compuerta; si no, se lanza y la compuerta no paga.
import { checkReleaseXdr, type MilestoneRef } from '@code-witness/core';
import { TW_PROTOCOL_FEE_ACCOUNT } from '@code-witness/tw';
import { Networks, Transaction, type Keypair } from '@stellar/stellar-sdk';

export function signRelease(unsignedXdr: string, ref: MilestoneRef, agent: Keypair, nowSeconds: number): { signedXdr: string; txHash: string } {
  const expected = { contractId: ref.escrowId, signer: agent.publicKey(), feeAccount: TW_PROTOCOL_FEE_ACCOUNT, milestoneIndex: ref.milestoneIndex };
  const check = checkReleaseXdr(unsignedXdr, expected, nowSeconds);
  if (!check.ok) throw new Error(`XDR de approve-and-release rechazado (${check.layer}): ${check.detail}`);
  const tx = new Transaction(unsignedXdr, Networks.TESTNET);
  tx.sign(agent);
  return { signedXdr: tx.toXDR(), txHash: tx.hash().toString('hex') };
}
