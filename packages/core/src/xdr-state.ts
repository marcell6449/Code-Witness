// Capa V7 de CLAUDE.md §8: el escrow leído con el RPC propio del navegador (get_escrow) coincide
// con lo esperado. fund exige el escrow idéntico (es el argumento que se firma); approve compara
// roles, receptor, montos y approvalsTarget, y exige el hito ni disputado ni liberado.
import { xdr } from '@stellar/stellar-sdk';
import { toStroops } from './canonical.ts';
import { difference, ensure, sameXdr, scAddress, scBool, scI128, scU32 } from './xdr-call.ts';
import { escrowValue, rolesValue } from './xdr-invocation.ts';
import type { ApproveExpected, EscrowMilestoneTerms, XdrExpected } from './xdr-types.ts';

/** Campo de una estructura Soroban (mapa con claves símbolo); rechaza si falta. */
export function field(value: xdr.ScVal, name: string): xdr.ScVal {
  ensure(value.switch().name === 'scvMap', 'V7', `se esperaba una estructura al leer ${name}`);
  const entry = (value.map() ?? []).find((item) => item.key().switch().name === 'scvSymbol' && item.key().sym().toString() === name);
  ensure(entry !== undefined, 'V7', `el escrow on-chain no trae ${name}`);
  return entry.val();
}

function items(value: xdr.ScVal, name: string): xdr.ScVal[] {
  ensure(value.switch().name === 'scvVec', 'V7', `se esperaba una lista en ${name}`);
  return value.vec() ?? [];
}

function sameField(actual: xdr.ScVal, wanted: xdr.ScVal, label: string): void {
  ensure(sameXdr(actual, wanted), 'V7', `${label} on-chain distinto del esperado`);
}

function checkTerms(onchain: xdr.ScVal, wanted: EscrowMilestoneTerms, label: string): void {
  sameField(field(onchain, 'amount'), scI128(toStroops(wanted.amount)), `${label}.amount`);
  sameField(field(onchain, 'receiver'), scAddress(wanted.receiver), `${label}.receiver`);
  sameField(field(field(onchain, 'approvals'), 'target'), scU32(wanted.approvals.target), `${label}.approvals.target`);
}

function checkApprovable(onchain: xdr.ScVal, expected: ApproveExpected): void {
  const milestone = items(field(onchain, 'milestones'), 'milestones')[expected.milestoneIndex];
  ensure(milestone !== undefined, 'V7', 'el hito pedido no existe on-chain');
  ensure(sameXdr(field(field(milestone, 'dispute'), 'is_disputed'), scBool(false)), 'V7', 'el hito está disputado on-chain');
  ensure(sameXdr(field(milestone, 'released'), scBool(false)), 'V7', 'el hito ya fue liberado on-chain');
}

function checkApproveState(onchain: xdr.ScVal, expected: ApproveExpected): void {
  sameField(field(onchain, 'roles'), rolesValue(expected.escrow.roles), 'roles');
  const milestones = items(field(onchain, 'milestones'), 'milestones');
  ensure(milestones.length === expected.escrow.milestones.length, 'V7', 'número de hitos on-chain distinto del esperado');
  expected.escrow.milestones.forEach((wanted, index) => {
    const found = milestones[index];
    ensure(found !== undefined, 'V7', `falta el hito ${index} on-chain`);
    checkTerms(found, wanted, `milestones[${index}]`);
  });
  checkApprovable(onchain, expected);
}

export function checkEscrowState(onchain: xdr.ScVal, expected: XdrExpected): void {
  if (expected.action === 'approve') {
    checkApproveState(onchain, expected);
    return;
  }
  const wanted = escrowValue(expected.escrow);
  ensure(sameXdr(onchain, wanted), 'V7', `escrow on-chain distinto del esperado: ${difference(onchain, wanted, 'escrow')}`);
}
