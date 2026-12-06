// Lecturas on-chain con el RPC propio del navegador (CLAUDE.md §8 V7), sin pasar por apps/api ni por TW.
import { decodeEscrowTerms } from '@code-witness/core/xdr-escrow-terms';
import type { EscrowTerms } from '@code-witness/core/xdr-types';
import { Account, Contract, Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';

const READ_FUNCTION = 'get_escrow';
const READ_FEE = '100';
const READ_TIMEOUT_SECONDS = 30;

export interface ChainReader {
  readEscrow(contractId: string, source: string): Promise<EscrowTerms>;
  latestLedger(): Promise<number>;
}

export class ChainReadError extends Error {
  constructor(why: string) {
    super(`RPC del navegador: ${why}`);
    this.name = 'ChainReadError';
  }
}

export function createChainReader(rpcUrl: string): ChainReader {
  const server = new rpc.Server(rpcUrl);
  return {
    readEscrow: async (contractId, source) => {
      const tx = new TransactionBuilder(new Account(source, '0'), { fee: READ_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(new Contract(contractId).call(READ_FUNCTION)).setTimeout(READ_TIMEOUT_SECONDS).build();
      const result = await server.simulateTransaction(tx);
      if (!rpc.Api.isSimulationSuccess(result) || result.result === undefined) {
        throw new ChainReadError(`get_escrow falló: ${rpc.Api.isSimulationError(result) ? result.error : 'sin resultado'}`);
      }
      return decodeEscrowTerms(result.result.retval);
    },
    latestLedger: async () => (await server.getLatestLedger()).sequence,
  };
}
