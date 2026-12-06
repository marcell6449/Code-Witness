// CLAUDE.md §4 y §10: copia pura de `prefixedMessageBytes` de @cavos/kit 0.6.1 (dist/index.js, `src/signing.ts`,
// licencia MIT). `core` nunca importa @cavos/kit: esta copia es la única forma de verificar `signMessage` en servidor.
import { Keypair, StrKey } from '@stellar/stellar-sdk';

export const CAVOS_MESSAGE_PREFIX = 'Cavos Signed Message:\n';
const ED25519_SIGNATURE_BYTES = 64;
const utf8 = new TextEncoder();

/** `Cavos Signed Message:\n<len>\n<message>`, con `len` en bytes. Exige bytes: un `string` contaría unidades UTF-16. */
export function prefixedMessageBytes(message: Uint8Array): Uint8Array {
  if (!(message instanceof Uint8Array)) throw new TypeError('prefixedMessageBytes exige Uint8Array');
  const parts = [utf8.encode(CAVOS_MESSAGE_PREFIX), utf8.encode(String(message.length)), utf8.encode('\n'), message];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export interface CavosSignedMessage { controlPubkey: string; message: Uint8Array; signature: Uint8Array; }

/** `Keypair.fromPublicKey(control).verify(prefijo + mensaje, firma)` (§10). Entradas mal formadas → false. */
export function verifyCavosSignature({ controlPubkey, message, signature }: CavosSignedMessage): boolean {
  if (!StrKey.isValidEd25519PublicKey(controlPubkey) || signature.length !== ED25519_SIGNATURE_BYTES) return false;
  return Keypair.fromPublicKey(controlPubkey).verify(Buffer.from(prefixedMessageBytes(message)), Buffer.from(signature));
}
