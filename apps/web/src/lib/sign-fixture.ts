// Fixture de signMessage para el test cavos-signature de A (CLAUDE.md §10 y §14).
// La firma se verifica aquí antes de guardarse: un fixture inválido no sale del navegador.
import { prefixedMessageBytes, type MessageSignature } from '@cavos/kit';
import { Keypair } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { STELLAR_ACCOUNT } from './config.ts';
import type { AccountSummary, Signer, Thresholds } from './horizon.ts';

/** Mensaje fijo con tilde y eñe: obliga a contar la longitud del prefijo en bytes UTF-8. */
export const FIXTURE_MESSAGE = 'Code Witness: aprobación ñ';
const ED25519_SIGNATURE_BYTES = 64;

export type SignFixtureCode =
  | 'UNSUPPORTED_CURVE' | 'BAD_SIGNATURE_LENGTH' | 'BAD_PUBLIC_KEY' | 'INVALID_SIGNATURE' | 'ACCOUNT_NOT_FOUND' | 'CONTROL_NOT_SIGNER';

export class SignFixtureError extends Error {
  constructor(readonly code: SignFixtureCode, why: string) {
    super(`${code}: ${why}`);
    this.name = 'SignFixtureError';
  }
}

export interface HorizonSnapshot { signers: Signer[]; thresholds: Thresholds; }
export interface SignFixtureInput {
  message: string; account: string; signature: MessageSignature; horizon: HorizonSnapshot; now: Date;
}
export interface SignMessageFixture {
  message: string; messageUtf8Base64: string; prefixedMessageBase64: string; account: string;
  publicKey: string; signatureBase64: string; curve: 'ed25519'; horizon: HorizonSnapshot; createdAt: string;
}

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

function checkShape(signature: MessageSignature): void {
  if (signature.curve !== 'ed25519') throw new SignFixtureError('UNSUPPORTED_CURVE', `curva ${signature.curve}`);
  if (signature.signature.length !== ED25519_SIGNATURE_BYTES) {
    throw new SignFixtureError('BAD_SIGNATURE_LENGTH', `${signature.signature.length} bytes`);
  }
  if (!STELLAR_ACCOUNT.test(signature.publicKey)) throw new SignFixtureError('BAD_PUBLIC_KEY', 'no es una cuenta G…');
}

function verify(publicKey: string, prefixed: Uint8Array, signature: Uint8Array): boolean {
  try {
    return Keypair.fromPublicKey(publicKey).verify(Buffer.from(prefixed), Buffer.from(signature));
  } catch {
    return false;
  }
}

/** La cuenta tiene que existir: sin ella no hay signers que revisar. */
export function horizonSnapshot(summary: AccountSummary): HorizonSnapshot {
  if (!summary.exists) throw new SignFixtureError('ACCOUNT_NOT_FOUND', 'la cuenta aún no existe en Horizon; créala primero');
  return { signers: summary.signers, thresholds: summary.thresholds };
}

/** G0 (CLAUDE.md §7): la llave de control tiene que ser signer de la cuenta con peso > 0. */
function checkSigner(horizon: HorizonSnapshot, publicKey: string): void {
  const signer = horizon.signers.find((s) => s.key === publicKey);
  if (!signer || signer.weight <= 0) throw new SignFixtureError('CONTROL_NOT_SIGNER', `${publicKey} no es signer con peso > 0`);
}

export function buildSignFixture(input: SignFixtureInput): SignMessageFixture {
  checkShape(input.signature);
  const messageBytes = new TextEncoder().encode(input.message);
  const prefixed = prefixedMessageBytes(messageBytes);
  if (!verify(input.signature.publicKey, prefixed, input.signature.signature)) {
    throw new SignFixtureError('INVALID_SIGNATURE', 'la firma no verifica con publicKey sobre el mensaje con prefijo Cavos');
  }
  checkSigner(input.horizon, input.signature.publicKey);
  return {
    message: input.message, messageUtf8Base64: toBase64(messageBytes), prefixedMessageBase64: toBase64(prefixed),
    account: input.account, publicKey: input.signature.publicKey, signatureBase64: toBase64(input.signature.signature),
    curve: 'ed25519', horizon: input.horizon, createdAt: input.now.toISOString(),
  };
}
