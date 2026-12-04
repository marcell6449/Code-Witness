// XDR de approve-and-release con la forma que construye Trustless Work (XDR reales del 2 dic en
// packages/core/test/fixtures/rehearsal), para el TW simulado y las pruebas de la firma de G5.
import { randomInt } from 'node:crypto';
import { TW_PROTOCOL_FEE_ACCOUNT } from '@code-witness/tw';
import { Account, Address, Networks, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

const RESOURCE_FEE_STROOPS = 30_000;
const LIFETIME_SECONDS = 180;

export interface ReleaseShape { contractId: string; signer: string; milestoneIndexes: number[] }

export function releaseEnvelope({ contractId, signer, milestoneIndexes }: ReleaseShape): string {
  const invocation = new xdr.InvokeContractArgs({
    contractAddress: new Address(contractId).toScAddress(), functionName: 'approve_and_release_milestones',
    args: [new Address(signer).toScVal(), new Address(TW_PROTOCOL_FEE_ACCOUNT).toScVal(), xdr.ScVal.scvVec(milestoneIndexes.map((i) => xdr.ScVal.scvU32(i)))],
  });
  const authorization = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation), subInvocations: [],
    }),
  });
  const operation = Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(invocation), auth: [authorization] });
  // Secuencia al azar: dos envíos del mismo hito en las pruebas no comparten hash.
  return new TransactionBuilder(new Account(signer, String(randomInt(1, 2 ** 40))), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(operation).setSorobanData(new SorobanDataBuilder().setResourceFee(RESOURCE_FEE_STROOPS).build())
    .setTimeout(LIFETIME_SECONDS).build().toXDR();
}

/** Hitos que libera un XDR con esa forma; vacío si es otra cosa. */
export function releasedIndexes(envelope: string): number[] {
  const [operation] = new Transaction(envelope, Networks.TESTNET).operations;
  if (operation?.type !== 'invokeHostFunction') return [];
  return (operation.func.invokeContract().args()[2]?.vec() ?? []).map((value) => value.u32());
}
