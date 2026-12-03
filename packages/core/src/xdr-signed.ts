// V10 de CLAUDE.md §8 (el cuerpo firmado es el revisado) y la variante de V1 para el patrocinio:
// la tx interna trae exactamente una firma de sobre, válida, de la clave de control de tesorería.
import { Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { ensure, parseCall } from './xdr-call.ts';
import { checkCall } from './xdr-invocation.ts';
import type { XdrExpected, XdrLayer } from './xdr-types.ts';

function parseEnvelope(envelope: string, layer: XdrLayer): xdr.TransactionEnvelope {
  const parsed = xdr.TransactionEnvelope.fromXDR(envelope, 'base64');
  ensure(parsed.switch().name === 'envelopeTypeTx', layer, `tipo de sobre no admitido: ${parsed.switch().name}`);
  return parsed;
}

/** Exactamente una firma de sobre, de la clave de control, válida sobre el hash de la tx. */
export function checkControlSignature(envelope: string, controlPubkey: string, layer: XdrLayer): void {
  parseEnvelope(envelope, layer);
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  ensure(tx instanceof Transaction, layer, 'el sobre firmado no es una transacción v1');
  const [signature, ...others] = tx.signatures;
  ensure(signature !== undefined && others.length === 0, layer, `se exige exactamente una firma de sobre y hay ${tx.signatures.length}`);
  const control = Keypair.fromPublicKey(controlPubkey);
  ensure(signature.hint().equals(control.signatureHint()), layer, 'la firma no es de la clave de control de tesorería');
  ensure(control.verify(tx.hash(), signature.signature()), layer, 'la firma de la clave de control no es válida');
}

/** El mismo sobre sin firmas de sobre, para revalidarlo con V1-V6. */
export function withoutSignatures(envelope: string): string {
  const parsed = parseEnvelope(envelope, 'V1');
  parsed.v1().signatures([]);
  return parsed.toXDR('base64');
}

function bodyWithoutAuth(envelope: xdr.TransactionEnvelope): string {
  const copy = xdr.TransactionEnvelope.fromXDR(envelope.toXDR('base64'), 'base64');
  const body = copy.v1().tx();
  body.operations().forEach((operation) => {
    if (operation.body().switch().name === 'invokeHostFunction') operation.body().invokeHostFunctionOp().auth([]);
  });
  return body.toXDR('base64');
}

const authOf = (envelope: string) => parseCall(envelope).auth;

function sameAuthorization(before: xdr.SorobanAuthorizationEntry, after: xdr.SorobanAuthorizationEntry): boolean {
  if (before.rootInvocation().toXDR('base64') !== after.rootInvocation().toXDR('base64')) return false;
  const [old, signed] = [before.credentials(), after.credentials()];
  if (old.switch().name !== signed.switch().name) return false;
  if (old.switch().name !== 'sorobanCredentialsAddress') return old.toXDR('base64') === signed.toXDR('base64');
  const [a, b] = [old.address(), signed.address()];
  return a.address().toXDR('base64') === b.address().toXDR('base64') && a.nonce().toString() === b.nonce().toString();
}

function checkAuthChanges(unsigned: string, signed: string, expected: XdrExpected): void {
  const [before, after] = [authOf(unsigned), authOf(signed)];
  ensure(before.length === after.length, 'V10', 'la firma cambió el número de autorizaciones');
  before.forEach((entry, index) => {
    const other = after[index];
    ensure(other !== undefined && sameAuthorization(entry, other), 'V10', 'la firma cambió una autorización más allá de su firma');
  });
  checkCall(parseCall(signed), expected);
}

/** V10: solo cambian las firmas o las autorizaciones esperadas, que se revalidan con V3-V6. */
export function checkSigned(unsigned: string, signed: string, expected: XdrExpected): void {
  checkControlSignature(signed, expected.controlPubkey, 'V10');
  const [before, after] = [parseEnvelope(unsigned, 'V10'), parseEnvelope(signed, 'V10')];
  ensure(bodyWithoutAuth(before) === bodyWithoutAuth(after), 'V10', 'el cuerpo firmado no es el revisado');
  checkAuthChanges(unsigned, withoutSignatures(signed), expected);
}
