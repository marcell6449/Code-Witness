// USDC de testnet para el ensayo: si la cuenta no alcanza el monto, compra la diferencia en el DEX
// de testnet con XLM (pathPaymentStrictReceive a sí misma), con un tope de XLM a gastar.
import { fromStroops, toStroops } from '@code-witness/core';
import { Asset, BASE_FEE, type Horizon, type Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

const TX_TIMEOUT_SECONDS = 60;

export async function usdcBalance(horizon: Horizon.Server, account: string, usdc: Asset): Promise<string> {
  const loaded = await horizon.loadAccount(account);
  const line = loaded.balances.find((b) => 'asset_code' in b && b.asset_code === usdc.code && 'asset_issuer' in b && b.asset_issuer === usdc.issuer);
  if (!line) throw new Error(`${account} no tiene trustline de USDC`);
  return line.balance;
}

/** Deja al menos `needed` USDC en la cuenta. Devuelve el hash de la compra, o null si no hizo falta. */
export async function ensureUsdc(horizon: Horizon.Server, owner: Keypair, usdc: Asset, needed: string, maxXlm: string): Promise<string | null> {
  const deficit = toStroops(needed) - toStroops(await usdcBalance(horizon, owner.publicKey(), usdc));
  if (deficit <= 0n) return null;
  const account = await horizon.loadAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: maxXlm, destination: owner.publicKey(), destAsset: usdc, destAmount: fromStroops(deficit), path: [],
    }))
    .setTimeout(TX_TIMEOUT_SECONDS).build();
  tx.sign(owner);
  return (await horizon.submitTransaction(tx)).hash;
}
