// Operaciones de Trustless Work que usan los scripts (deploy, fund, estado, aprobación) y el envío de
// un deploy, cuya respuesta exitosa no trae `code` (CLAUDE.md §5). Cuerpos según la doc v2 (2 dic).
import { formatUsdc } from '@code-witness/core';
import { Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { build, type Call, caller, NEVER_SENT, ROUTE, SEND_ROUTE, type TwConfig } from './client.ts';
import { record, text, TwError } from './response.ts';

const INDEXER_LAGGING = 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING';
const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

export interface DeployRoles {
  approvers: string[]; serviceProviders: string[]; releaseSigners: string[]; disputeResolvers: string[];
  platform: string; admin: string; observers: string[];
}
export interface DeployMilestone { description: string; amount: string; receiver: string; approvalsTarget: number }
export interface DeployRequest {
  signer: string; engagementId: string; title: string; description: string; platformFee: number;
  trustline: { symbol: string; address: string }; roles: DeployRoles; milestones: DeployMilestone[];
}
export interface StatusUpdate { index: number; newStatus: string; newEvidence: string }
export type Built = { unsignedXdr: string };
/** SUCCESS con contractId; UNKNOWN si la red no confirmó o el indexador no lo devolvió (consultar por hash). */
export type DeployOutcome = { hash: string; status: 'SUCCESS' | 'FAILED' | 'UNKNOWN'; contractId: string | null };

export interface TwOps {
  buildDeploy(request: DeployRequest): Promise<Built & { contractId: string }>;
  buildFund(contractId: string, signer: string, amount: string): Promise<Built>;
  buildChangeStatus(contractId: string, serviceProvider: string, updates: StatusUpdate[]): Promise<Built>;
  buildApprove(contractId: string, approver: string, milestoneIndexes: number[]): Promise<Built>;
  submitDeploy(signedXdr: string): Promise<DeployOutcome>;
}

const wireAmount = (amount: string): number => Number(formatUsdc(amount));
const txHash = (signedXdr: string): string => Buffer.from(TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET).hash()).toString('hex');

async function buildDeploy(call: Call, request: DeployRequest): Promise<Built & { contractId: string }> {
  const body = { ...request, milestones: request.milestones.map((m) => ({ ...m, amount: wireAmount(m.amount) })) };
  const response = record(await call(`${ROUTE}/deploy`, body), 'deploy');
  const contractId = text(response['contractId'], 'contractId');
  if (!CONTRACT_ID.test(contractId)) throw new TwError('TW_MALFORMED_RESPONSE', 'contractId inválido en deploy');
  return { unsignedXdr: text(response['unsignedXdr'], 'unsignedXdr'), contractId };
}

async function submitDeploy(call: Call, signedXdr: string): Promise<DeployOutcome> {
  const hash = txHash(signedXdr);
  try {
    const response = record(await call(SEND_ROUTE, { signedXdr }), 'send');
    if (response['txHash'] !== hash) return { hash, status: 'UNKNOWN', contractId: null };
    if (typeof response['contractId'] === 'string') {
      return CONTRACT_ID.test(response['contractId'])
        ? { hash, status: 'SUCCESS', contractId: response['contractId'] }
        : { hash, status: 'UNKNOWN', contractId: null };
    }
    return { hash, status: response['code'] === INDEXER_LAGGING ? 'SUCCESS' : 'UNKNOWN', contractId: null };
  } catch (error) {
    return { hash, status: error instanceof TwError && NEVER_SENT.has(error.code) ? 'FAILED' : 'UNKNOWN', contractId: null };
  }
}

export function createTwOps(config: TwConfig): TwOps {
  const call = caller(config);
  return {
    buildDeploy: (request) => buildDeploy(call, request),
    buildFund: (contractId, signer, amount) => build(call, 'fund', { contractId, signer, amount: wireAmount(amount) }),
    buildChangeStatus: (contractId, serviceProvider, updates) => build(call, 'change-milestone-status', { contractId, serviceProvider, updates }),
    buildApprove: (contractId, approver, milestoneIndexes) => build(call, 'approve-milestones', { contractId, approver, milestoneIndexes }),
    submitDeploy: (signedXdr) => submitDeploy(call, signedXdr),
  };
}
