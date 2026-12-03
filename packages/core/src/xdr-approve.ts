// approve_milestones firmado por la tesorería para la aprobación humana (CLAUDE.md §9): una firma de sobre de
// la clave de control, una sola invocación al escrow fijado con [índice] y tesorería, y su única autorización.
import { Address, xdr } from '@stellar/stellar-sdk';
import { ensure, guard, parseCall, sameXdr, scAddress, scU32, scVec } from './xdr-call.ts';
import { checkControlSignature } from './xdr-signed.ts';
import type { XdrCheck } from './xdr-types.ts';

export interface ApproveSigned { contractId: string; treasury: string; controlPubkey: string; milestoneIndex: number }

const APPROVE_FUNCTION = 'approve_milestones';

const sameArgs = (found: readonly xdr.ScVal[], wanted: readonly xdr.ScVal[]): boolean =>
  found.length === wanted.length && wanted.every((value, i) => found[i] !== undefined && sameXdr(found[i], value));

export function checkSignedApprove(signedXdr: string, expected: ApproveSigned): XdrCheck {
  return guard('V1', { action: 'approve', contractId: expected.contractId, milestoneIndex: String(expected.milestoneIndex) }, () => {
    checkControlSignature(signedXdr, expected.controlPubkey, 'V1');
    const call = parseCall(signedXdr);
    ensure(call.tx.source === expected.treasury, 'V2', 'el origen no es la tesorería');
    ensure(call.contractId === expected.contractId && call.functionName === APPROVE_FUNCTION, 'V4', 'no es approve_milestones del escrow fijado');
    const args = [scVec([scU32(expected.milestoneIndex)]), scAddress(expected.treasury)];
    ensure(sameArgs(call.args, args), 'V5', 'argumentos distintos de [hito], tesorería');
    const [entry, ...others] = call.auth;
    ensure(entry !== undefined && others.length === 0, 'V6', 'se exige exactamente una autorización');
    const credentials = entry.credentials();
    const bySource = credentials.switch().name === 'sorobanCredentialsSourceAccount';
    ensure(bySource || Address.fromScAddress(credentials.address().address()).toString() === expected.treasury, 'V6', 'la autorización no es de la tesorería');
    const root = entry.rootInvocation();
    const fn = root.function().contractFn();
    ensure(Address.fromScAddress(fn.contractAddress()).toString() === expected.contractId && fn.functionName().toString() === APPROVE_FUNCTION
      && sameArgs(fn.args(), args), 'V6', 'invocación autorizada distinta');
    ensure(root.subInvocations().length === 0, 'V6', 'approve no admite sub-invocaciones');
  });
}
