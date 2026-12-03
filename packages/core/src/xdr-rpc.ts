// Lecturas de V7 y V8 con el RPC propio de quien firma (navegador o api), sin API key de TW.
// Probado el 2 dic: get_escrow se simula en el RPC público de testnet y devuelve el escrow completo.
import { Account, Contract, Networks, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { Rejection } from './xdr-call.ts';
import type { SimulationView } from './xdr-simulation.ts';
import type { XdrExpected } from './xdr-types.ts';

export interface RpcReader {
  readEscrow(expected: XdrExpected): Promise<xdr.ScVal>;
  simulate(envelope: string, expected: XdrExpected): Promise<SimulationView>;
}

const READ_FUNCTION = 'get_escrow';
const READ_FEE = '100';
const READ_TIMEOUT_SECONDS = 30;
/** La simulación no exige la secuencia real de la cuenta origen. */
const SIMULATION_SEQUENCE = '0';

function readTransaction(expected: XdrExpected) {
  const source = new Account(expected.treasury, SIMULATION_SEQUENCE);
  return new TransactionBuilder(source, { fee: READ_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(expected.contractId).call(READ_FUNCTION))
    .setTimeout(READ_TIMEOUT_SECONDS)
    .build();
}

function toView(result: rpc.Api.SimulateTransactionResponse): SimulationView {
  if (rpc.Api.isSimulationError(result)) return { error: result.error, auth: [], events: result.events };
  if (rpc.Api.isSimulationRestore(result)) return { error: 'el estado requiere restauración', auth: [], events: result.events };
  return { auth: result.result?.auth ?? [], events: result.events };
}

export function createRpcReader(): RpcReader {
  const server = (expected: XdrExpected) => new rpc.Server(expected.rpcUrl);
  return {
    readEscrow: async (expected) => {
      const result = await server(expected).simulateTransaction(readTransaction(expected));
      if (!rpc.Api.isSimulationSuccess(result) || result.result === undefined) {
        throw new Rejection('V7', `no se pudo leer el escrow on-chain: ${rpc.Api.isSimulationError(result) ? result.error : 'sin resultado'}`);
      }
      return result.result.retval;
    },
    simulate: async (envelope, expected) =>
      toView(await server(expected).simulateTransaction(TransactionBuilder.fromXDR(envelope, Networks.TESTNET))),
  };
}
