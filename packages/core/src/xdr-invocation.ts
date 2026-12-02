// Capas V4, V5 y V6 de CLAUDE.md §8. V1 (firmas), V2, V7, V8 y V10 pertenecen al bloque 3 y 5:
// esto todavía NO es el guard completo y no basta para autorizar una firma.
import { Address, xdr } from '@stellar/stellar-sdk';
import { toStroops } from './canonical.ts';
import {
  difference, ensure, guard, parseCall, sameXdr, scAddress, scBool, scI128, scString, scStruct, scU32, scVec,
  type ContractCall,
} from './xdr-call.ts';
import type { EscrowMilestoneTerms, EscrowRoles, EscrowTerms, XdrCheck, XdrExpected } from './xdr-types.ts';

const FUNCTIONS = { fund: 'fund_escrow', approve: 'approve_milestones' } as const;

const addresses = (values: string[]): xdr.ScVal => scVec(values.map(scAddress));

const rolesValue = (roles: EscrowRoles): xdr.ScVal => scStruct({
  admin: scAddress(roles.admin),
  approvers: addresses(roles.approvers),
  dispute_resolvers: addresses(roles.disputeResolvers),
  observers: addresses(roles.observers),
  platform: scAddress(roles.platform),
  release_signers: addresses(roles.releaseSigners),
  service_providers: addresses(roles.serviceProviders),
});

const milestoneValue = (milestone: EscrowMilestoneTerms): xdr.ScVal => scStruct({
  amount: scI128(toStroops(milestone.amount)),
  approvals: scStruct({
    approval_count: scU32(milestone.approvals.approvalCount),
    approved_by: addresses(milestone.approvals.approvedBy),
    target: scU32(milestone.approvals.target),
  }),
  description: scString(milestone.description),
  dispute: scStruct({
    is_disputed: scBool(milestone.dispute.isDisputed),
    reason: scString(milestone.dispute.reason),
    resolved: scBool(milestone.dispute.resolved),
  }),
  evidence: scString(milestone.evidence),
  receiver: scAddress(milestone.receiver),
  released: scBool(milestone.released),
  status: scString(milestone.status),
});

const escrowValue = (escrow: EscrowTerms): xdr.ScVal => scStruct({
  description: scString(escrow.description),
  engagement_id: scString(escrow.engagementId),
  milestones: scVec(escrow.milestones.map(milestoneValue)),
  platform_fee: scU32(escrow.platformFee),
  receiver_memo: scU32(escrow.receiverMemo),
  roles: rolesValue(escrow.roles),
  title: scString(escrow.title),
  trustline: scStruct({ address: scAddress(escrow.trustlineContract) }),
});

interface NamedArg { name: string; value: xdr.ScVal }

function expectedArgs(expected: XdrExpected): NamedArg[] {
  if (expected.action === 'approve') {
    const inRange = Number.isInteger(expected.milestoneIndex) && expected.escrow.milestones[expected.milestoneIndex] !== undefined;
    ensure(inRange, 'V5', 'el hito pedido no existe en el escrow esperado');
    return [
      { name: 'milestoneIndexes', value: scVec([scU32(expected.milestoneIndex)]) },
      { name: 'approver', value: scAddress(expected.treasury) },
    ];
  }
  ensure(expected.escrow.trustlineContract === expected.usdcSac, 'V5', 'la trustline esperada no es el SAC de USDC fijado');
  ensure(toStroops(expected.amount) > 0n, 'V5', 'el monto a fondear debe ser positivo');
  return [
    { name: 'signer', value: scAddress(expected.treasury) },
    { name: 'escrow', value: escrowValue(expected.escrow) },
    { name: 'amount', value: scI128(toStroops(expected.amount)) },
  ];
}

function checkArgs(actual: xdr.ScVal[], wanted: NamedArg[]): void {
  ensure(actual.length === wanted.length, 'V5', `se esperaban ${wanted.length} argumentos y llegaron ${actual.length}`);
  for (const [index, { name, value }] of wanted.entries()) {
    const found = actual[index];
    ensure(found !== undefined, 'V5', `falta el argumento ${name}`);
    ensure(sameXdr(found, value), 'V5', `argumento distinto del esperado: ${difference(found, value, name)}`);
  }
}

function checkCredentials(credentials: xdr.SorobanCredentials, source: string, expected: XdrExpected): void {
  const kind = credentials.switch().name;
  if (kind === 'sorobanCredentialsSourceAccount') {
    ensure(source === expected.treasury, 'V6', 'la autorización usa el origen y el origen no es la tesorería');
    return;
  }
  ensure(kind === 'sorobanCredentialsAddress', 'V6', `tipo de credencial no admitido: ${kind}`);
  const signer = Address.fromScAddress(credentials.address().address()).toString();
  ensure(signer === expected.treasury, 'V6', 'la credencial no pertenece a la tesorería');
  const expiration = credentials.address().signatureExpirationLedger();
  ensure(expiration <= expected.maxAuthExpirationLedger, 'V6', 'la expiración de la firma supera el límite');
}

interface ExpectedInvocation { contractId: string; functionName: string; args: xdr.ScVal[] }

function checkNode(node: xdr.SorobanAuthorizedInvocation, wanted: ExpectedInvocation, label: string): void {
  const authorized = node.function();
  ensure(authorized.switch().name === 'sorobanAuthorizedFunctionTypeContractFn', 'V6', `${label}: no es una llamada a contrato`);
  const call = authorized.contractFn();
  ensure(Address.fromScAddress(call.contractAddress()).toString() === wanted.contractId, 'V6', `${label}: contrato distinto`);
  ensure(call.functionName().toString() === wanted.functionName, 'V6', `${label}: función distinta`);
  const args = call.args();
  const same = args.length === wanted.args.length && wanted.args.every((value, i) => args[i] !== undefined && sameXdr(args[i], value));
  ensure(same, 'V6', `${label}: argumentos distintos`);
}

function checkTransfers(root: xdr.SorobanAuthorizedInvocation, expected: XdrExpected): void {
  const [transfer, ...others] = root.subInvocations();
  if (expected.action === 'approve') {
    ensure(transfer === undefined, 'V6', 'approve no admite sub-invocaciones');
    return;
  }
  ensure(transfer !== undefined && others.length === 0, 'V6', 'fund exige exactamente una sub-invocación');
  const args = [scAddress(expected.treasury), scAddress(expected.contractId), scI128(toStroops(expected.amount))];
  checkNode(transfer, { contractId: expected.usdcSac, functionName: 'transfer', args }, 'transferencia');
  ensure(transfer.subInvocations().length === 0, 'V6', 'no se admiten niveles adicionales de invocación');
}

function checkAuth(call: ContractCall, expected: XdrExpected, args: xdr.ScVal[]): void {
  const [entry, ...others] = call.auth;
  ensure(entry !== undefined && others.length === 0, 'V6', 'se exige exactamente una autorización');
  checkCredentials(entry.credentials(), call.tx.source, expected);
  const root = entry.rootInvocation();
  checkNode(root, { contractId: expected.contractId, functionName: FUNCTIONS[expected.action], args }, 'invocación raíz');
  checkTransfers(root, expected);
}

function summarize(expected: XdrExpected): Record<string, string> {
  const base = { action: expected.action, contractId: expected.contractId, treasury: expected.treasury };
  if (expected.action === 'fund') return { ...base, amount: expected.amount };
  const milestone = expected.escrow.milestones[expected.milestoneIndex];
  return { ...base, milestoneIndex: String(expected.milestoneIndex), amount: milestone?.amount ?? '', receiver: milestone?.receiver ?? '' };
}

export function checkInvocation(envelope: string, expected: XdrExpected): XdrCheck {
  return guard('V5', summarize(expected), () => {
    const call = parseCall(envelope);
    ensure(call.contractId === expected.contractId, 'V4', 'el contrato no es el fijado');
    ensure(call.functionName === FUNCTIONS[expected.action], 'V4', `función no permitida: ${call.functionName}`);
    const wanted = expectedArgs(expected);
    checkArgs(call.args, wanted);
    checkAuth(call, expected, wanted.map(({ value }) => value));
  });
}
