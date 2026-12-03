// Transacción de anclaje en Stellar (CLAUDE.md §9): pago de 1 stroop de ANCHOR a ANCHOR_SINK con
// Memo.hash(merkle_root), enviado y consultado por Stellar RPC.
import { Asset, Keypair, Memo, Networks, Operation, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import type { AnchorChain } from './anchor.ts';

export const ANCHOR_AMOUNT = '0.0000001';
const ANCHOR_FEE_STROOPS = '1000';
const ANCHOR_LIFETIME_SECONDS = 60;

export interface StellarAnchorConfig { rpcUrl: string; anchor: Keypair; sinkPubkey: string }

export function createStellarAnchorChain(config: StellarAnchorConfig): AnchorChain {
  const server = new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith('http://') });
  return {
    build: async (merkleRoot) => {
      const account = await server.getAccount(config.anchor.publicKey());
      const tx = new TransactionBuilder(account, { fee: ANCHOR_FEE_STROOPS, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.payment({ destination: config.sinkPubkey, asset: Asset.native(), amount: ANCHOR_AMOUNT }))
        .addMemo(Memo.hash(Buffer.from(merkleRoot)))
        .setTimeout(ANCHOR_LIFETIME_SECONDS)
        .build();
      tx.sign(config.anchor);
      return { txHash: tx.hash().toString('hex'), envelopeXdr: tx.toXDR() };
    },
    send: async (envelopeXdr) => {
      const sent = await server.sendTransaction(TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET));
      if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') throw new Error(`RPC rechazó el anclaje: ${sent.status}`);
    },
    status: async (txHash) => {
      const found = await server.getTransaction(txHash);
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return { status: 'SUCCESS', ledger: found.ledger };
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) return { status: 'FAILED' };
      return { status: 'NOT_FOUND' };
    },
  };
}
