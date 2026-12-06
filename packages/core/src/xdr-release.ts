// Validación del XDR de approve-and-release-milestones antes de que lo firme AGENT en G5 (compuerta, §7).
// Forma fijada con los XDR reales del ensayo del 2 dic: approve_and_release_milestones(signer, cuenta de
// comisión de TW, [índice]), sin memo, una autorización con la credencial del origen y sin sub-invocaciones.
import { checkSourceAuth, ensure, guard, parseCall, sameXdr, scAddress, scU32, scVec, type ContractCall } from './xdr-call.ts';
import { checkHeader } from './xdr-header.ts';
import type { XdrCheck } from './xdr-types.ts';

const FUNCTION = 'approve_and_release_milestones';

export interface ReleaseExpected { contractId: string; signer: string; feeAccount: string; milestoneIndex: number }

function checkReleaseArgs(call: ContractCall, expected: ReleaseExpected): void {
  const wanted = [scAddress(expected.signer), scAddress(expected.feeAccount), scVec([scU32(expected.milestoneIndex)])];
  ensure(call.args.length === wanted.length, 'V5', 'número de argumentos distinto');
  const labels = ['firmante', 'cuenta de comisión', 'hito'];
  wanted.forEach((value, i) => {
    const found = call.args[i];
    ensure(found !== undefined && sameXdr(found, value), 'V5', `${labels[i] ?? 'argumento'} distinto`);
  });
}

export function checkReleaseXdr(envelope: string, expected: ReleaseExpected, nowSeconds: number): XdrCheck {
  const summary = { action: 'release', contractId: expected.contractId, milestoneIndex: String(expected.milestoneIndex) };
  return guard('V1', summary, () => {
    const call = parseCall(envelope);
    checkHeader(call.tx, { source: expected.signer, nowSeconds });
    ensure(call.contractId === expected.contractId, 'V4', 'el contrato no es el fijado');
    ensure(call.functionName === FUNCTION, 'V4', `función no permitida: ${call.functionName}`);
    checkReleaseArgs(call, expected);
    checkSourceAuth(call);
  });
}
