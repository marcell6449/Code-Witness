// Capa V8 de CLAUDE.md §8: la simulación con el RPC propio no falla, sus autorizaciones coinciden
// con las del XDR (V6), el único movimiento de USDC es el esperado y el footprint de escritura no
// toca contratos ajenos. Eventos y footprint fijados con las tx reales del ensayo (2 dic, E8):
// fund escribe la trustline de la tesorería, Balance[escrow] del SAC y datos del escrow, y emite
// transfer + tw_fund; approve solo escribe datos del escrow y emite tw_ms_approve.
import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { toStroops } from './canonical.ts';
import { ensure, sameXdr, scAddress, scI128, scVec, type ContractCall } from './xdr-call.ts';
import type { XdrExpected } from './xdr-types.ts';

/** Lo que interesa de simulateTransaction, ya decodificado. */
export interface SimulationView {
  error?: string;
  auth: xdr.SorobanAuthorizationEntry[];
  events: xdr.DiagnosticEvent[];
}

const ESCROW_EVENTS = { fund: 'tw_fund', approve: 'tw_ms_approve' } as const;
const TRANSFER_TOPICS = 4;

interface ContractEventView { contractId: string; topics: xdr.ScVal[]; data: xdr.ScVal }

function contractEvents(events: xdr.DiagnosticEvent[]): ContractEventView[] {
  return events
    .filter((item) => item.inSuccessfulContractCall() && item.event().type().name === 'contract')
    .map((item) => {
      const event = item.event();
      const id = event.contractId();
      ensure(id !== null, 'V8', 'evento de contrato sin contrato emisor');
      const body = event.body().v0();
      return { contractId: Address.fromScAddress(xdr.ScAddress.scAddressTypeContract(id)).toString(), topics: body.topics(), data: body.data() };
    });
}

const symbolOf = (value: xdr.ScVal | undefined): string =>
  (value?.switch().name === 'scvSymbol' ? value.sym().toString() : '');

function checkTransfer(event: ContractEventView, expected: XdrExpected): void {
  ensure(expected.action === 'fund', 'V8', 'approve no puede mover USDC');
  const [name, from, to] = event.topics;
  ensure(symbolOf(name) === 'transfer' && event.topics.length === TRANSFER_TOPICS, 'V8', 'evento de USDC que no es transfer');
  const sameParties = from !== undefined && to !== undefined
    && sameXdr(from, scAddress(expected.treasury)) && sameXdr(to, scAddress(expected.contractId));
  ensure(sameParties, 'V8', 'la transferencia de USDC no va de la tesorería al escrow');
  ensure(sameXdr(event.data, scI128(toStroops(expected.amount))), 'V8', 'la transferencia de USDC no es del monto esperado');
}

function checkEvents(events: ContractEventView[], expected: XdrExpected): void {
  const fromSac = events.filter((event) => event.contractId === expected.usdcSac);
  const fromEscrow = events.filter((event) => event.contractId === expected.contractId);
  ensure(fromSac.length + fromEscrow.length === events.length, 'V8', 'la simulación emite eventos de contratos ajenos');
  ensure(fromSac.length === (expected.action === 'fund' ? 1 : 0), 'V8', `movimientos de USDC inesperados: ${fromSac.length}`);
  fromSac.forEach((event) => checkTransfer(event, expected));
  const names = fromEscrow.map((event) => symbolOf(event.topics[0]));
  ensure(names.length === 1 && names[0] === ESCROW_EVENTS[expected.action], 'V8', `eventos del escrow inesperados: ${names.join(',')}`);
}

function checkSimulatedAuth(call: ContractCall, auth: xdr.SorobanAuthorizationEntry[]): void {
  if (auth.length === 0) return; // modo enforcing: la simulación ya aplicó las autorizaciones del XDR
  ensure(auth.length === call.auth.length, 'V8', 'la simulación pide otras autorizaciones');
  auth.forEach((entry, index) => {
    const own = call.auth[index];
    const same = own !== undefined && entry.rootInvocation().toXDR('base64') === own.rootInvocation().toXDR('base64');
    ensure(same, 'V8', 'la simulación pide una invocación autorizada distinta');
  });
}

export function checkSimulation(call: ContractCall, simulation: SimulationView, expected: XdrExpected): void {
  ensure(simulation.error === undefined, 'V8', `la simulación falló: ${simulation.error ?? ''}`);
  checkSimulatedAuth(call, simulation.auth);
  checkEvents(contractEvents(simulation.events), expected);
}

const contractOf = (key: xdr.LedgerKey): string => Address.fromScAddress(key.contractData().contract()).toString();

function isEscrowBalance(key: xdr.LedgerKey, expected: XdrExpected): boolean {
  const balanceKey = scVec([xdr.ScVal.scvSymbol('Balance'), scAddress(expected.contractId)]);
  return contractOf(key) === expected.usdcSac && sameXdr(key.contractData().key(), balanceKey);
}

function isTreasuryTrustline(key: xdr.LedgerKey, expected: XdrExpected): boolean {
  return StrKey.encodeEd25519PublicKey(key.trustLine().accountId().ed25519()) === expected.treasury;
}

function writable(key: xdr.LedgerKey, expected: XdrExpected): boolean {
  const kind = key.switch().name;
  if (kind === 'contractData' && contractOf(key) === expected.contractId) return true;
  if (expected.action !== 'fund') return false;
  if (kind === 'contractData') return isEscrowBalance(key, expected);
  return kind === 'trustline' && isTreasuryTrustline(key, expected);
}

export function checkFootprint(call: ContractCall, expected: XdrExpected): void {
  const body = call.tx.toEnvelope().v1().tx();
  ensure(body.ext().switch() === 1, 'V8', 'falta sorobanData');
  const keys = body.ext().sorobanData().resources().footprint().readWrite();
  keys.forEach((key) => ensure(writable(key, expected), 'V8', `el footprint escribe una entrada ajena: ${key.switch().name}`));
}
