// Valores esperados del ensayo del 2 dic (escrow CDQNKDVH…JB5W, fixtures/rehearsal). Los términos del escrow se
// derivan del deploy.xdr (otra transacción, firmada por admin), nunca del XDR que se valida.
import { scValToNative, type xdr } from '@stellar/stellar-sdk';
import { fromStroops, type ApproveExpected, type ChainState, type EscrowMilestoneTerms, type EscrowTerms, type FundExpected } from '../src/index.ts';
import { at, plainTransaction, readFixture } from './fixtures.ts';

export const REHEARSAL_CONTRACT = 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W';
export const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const readRehearsal = (name: string): string => readFixture(`rehearsal/${name}`);

type Native = Record<string, unknown>;
const record = (value: unknown): Native => {
  if (typeof value !== 'object' || value === null) throw new Error('se esperaba una estructura');
  return value as Native;
};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

function milestone(raw: unknown): EscrowMilestoneTerms {
  const m = record(raw);
  const approvals = record(m['approvals']);
  const dispute = record(m['dispute']);
  return {
    amount: fromStroops(BigInt(String(m['amount']))), receiver: String(m['receiver']), description: String(m['description']),
    status: String(m['status']), evidence: String(m['evidence']), released: m['released'] === true,
    approvals: { target: Number(approvals['target']), approvalCount: Number(approvals['approval_count']), approvedBy: strings(approvals['approved_by']) },
    dispute: { isDisputed: dispute['is_disputed'] === true, reason: String(dispute['reason']), resolved: dispute['resolved'] === true },
  };
}

/** Estructura nativa del escrow (snake_case de Soroban) → EscrowTerms. */
export function termsFromNative(value: unknown): EscrowTerms {
  const raw = record(value);
  const roles = record(raw['roles']);
  return {
    engagementId: String(raw['engagement_id']), title: String(raw['title']), description: String(raw['description']),
    platformFee: Number(raw['platform_fee']), receiverMemo: Number(raw['receiver_memo']),
    trustlineContract: String(record(raw['trustline'])['address']),
    roles: {
      admin: String(roles['admin']), platform: String(roles['platform']), approvers: strings(roles['approvers']),
      serviceProviders: strings(roles['service_providers']), releaseSigners: strings(roles['release_signers']),
      disputeResolvers: strings(roles['dispute_resolvers']), observers: strings(roles['observers']),
    },
    milestones: (Array.isArray(raw['milestones']) ? raw['milestones'] : []).map(milestone),
  };
}

/** initialize_escrow del deploy: [deployer, wasm, salt, función, [escrow], …]. */
export function deployedTerms(): EscrowTerms {
  const call = plainTransaction(readRehearsal('deploy.xdr')).operations[0];
  if (call?.type !== 'invokeHostFunction') throw new Error('deploy.xdr no es invokeHostFunction');
  const args: xdr.ScVal[] = call.func.invokeContract().args();
  const init = scValToNative(at(args, 4)) as unknown;
  return termsFromNative(Array.isArray(init) ? init[0] : init);
}

/** Tesorería de ensayo: el approver que no es release signer (el agente). */
export function rehearsalTreasury(escrow: EscrowTerms): string {
  const treasury = escrow.roles.approvers.filter((a) => !escrow.roles.releaseSigners.includes(a));
  if (treasury.length !== 1) throw new Error('no se pudo identificar la tesorería');
  return at(treasury, 0);
}

function context(controlPubkey: string) {
  const escrow = deployedTerms();
  return {
    contractId: REHEARSAL_CONTRACT, treasury: rehearsalTreasury(escrow), controlPubkey, usdcSac: USDC_SAC, escrow,
    rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org', maxAuthExpirationLedger: 1000,
  };
}

export const rehearsalFund = (controlPubkey: string): FundExpected => ({ ...context(controlPubkey), action: 'fund', amount: '1.0000000' });
export const rehearsalApprove = (controlPubkey: string): ApproveExpected => ({ ...context(controlPubkey), action: 'approve', milestoneIndex: 2 });

/** Secuencia de Horizon = la del XDR − 1 y reloj 60 s antes de su maxTime (dentro de la vigencia grabada). */
export function rehearsalChain(name: string): ChainState {
  const tx = plainTransaction(readRehearsal(name));
  return { accountSequence: BigInt(tx.sequence) - 1n, nowSeconds: Number(tx.timeBounds?.maxTime) - 60 };
}
