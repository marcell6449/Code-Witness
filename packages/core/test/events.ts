// Eventos de simulación como los de las tx reales del ensayo (2 dic): transfer del SAC y eventos tw_*.
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { SimulationView } from '../src/index.ts';
import { fundExpected } from './fixtures.ts';

export function contractEvent(contractId: string, topics: xdr.ScVal[], data: xdr.ScVal): xdr.DiagnosticEvent {
  const event = new xdr.ContractEvent({
    ext: new xdr.ExtensionPoint(0),
    contractId: new Address(contractId).toScAddress().contractId(),
    type: xdr.ContractEventType.contract(),
    body: new xdr.ContractEventBody(0, new xdr.ContractEventV0({ topics, data })),
  });
  return new xdr.DiagnosticEvent({ inSuccessfulContractCall: true, event });
}

export const sym = (name: string) => xdr.ScVal.scvSymbol(name);
export const addr = (value: string) => new Address(value).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
export const FUND_STROOPS = 10_000_000n;

export function transfer(from: string, to: string, amount: bigint): xdr.DiagnosticEvent {
  const expected = fundExpected();
  return contractEvent(expected.usdcSac, [sym('transfer'), addr(from), addr(to), xdr.ScVal.scvString('USDC:issuer')], i128(amount));
}

export const escrowEvent = (name: string, contractId = fundExpected().contractId) => contractEvent(contractId, [sym(name), xdr.ScVal.scvString('e')], xdr.ScVal.scvVoid());

export function fundSimulation(events?: xdr.DiagnosticEvent[]): SimulationView {
  const { treasury, contractId } = fundExpected();
  return { auth: [], events: events ?? [transfer(treasury, contractId, FUND_STROOPS), escrowEvent('tw_fund')] };
}

