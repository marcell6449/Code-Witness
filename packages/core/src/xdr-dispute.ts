// Validación del XDR de dispute-milestones antes de que lo firme el approver (AGENT en apps/api, CLAUDE.md §7).
// Forma fijada con el XDR real del ensayo del 2 dic: dispute_milestones(signer, [índice], reason), sin memo,
// una autorización con la credencial del origen y sin sub-invocaciones.
import { checkSourceAuth, ensure, guard, parseCall, sameXdr, scAddress, scString, scU32, scVec, type ContractCall } from './xdr-call.ts';
import { checkHeader } from './xdr-header.ts';
import type { XdrCheck } from './xdr-types.ts';

const FUNCTION = 'dispute_milestones';
export const MAX_DISPUTE_REASON_LENGTH = 500;

export interface DisputeExpected { contractId: string; signer: string; milestoneIndex: number; reason: string }

function checkDisputeArgs(call: ContractCall, expected: DisputeExpected): void {
  const wanted = [scAddress(expected.signer), scVec([scU32(expected.milestoneIndex)]), scString(expected.reason)];
  ensure(call.args.length === wanted.length, 'V5', 'número de argumentos distinto');
  const labels = ['firmante', 'hito', 'motivo'];
  wanted.forEach((value, i) => {
    const found = call.args[i];
    ensure(found !== undefined && sameXdr(found, value), 'V5', `${labels[i] ?? 'argumento'} distinto`);
  });
}

export function checkDisputeXdr(envelope: string, expected: DisputeExpected, nowSeconds: number): XdrCheck {
  const summary = { action: 'dispute', contractId: expected.contractId, milestoneIndex: String(expected.milestoneIndex) };
  return guard('V1', summary, () => {
    ensure(expected.reason.length <= MAX_DISPUTE_REASON_LENGTH, 'V5', `motivo de más de ${MAX_DISPUTE_REASON_LENGTH} caracteres`);
    const call = parseCall(envelope);
    checkHeader(call.tx, { source: expected.signer, nowSeconds });
    ensure(call.contractId === expected.contractId, 'V4', 'el contrato no es el fijado');
    ensure(call.functionName === FUNCTION, 'V4', `función no permitida: ${call.functionName}`);
    checkDisputeArgs(call, expected);
    checkSourceAuth(call);
  });
}
