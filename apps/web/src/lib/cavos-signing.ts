// Formateo de firmas off-chain de Cavos (signMessage) para entregar fixture real a A (CLAUDE.md §14).
const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const SIGNATURE_BYTES = 64;

export const DEFAULT_TEST_MESSAGE = 'aprobación ñ';

export interface MessageFixture {
  message: string;
  signatureBase64: string;
  publicKey: string;
  curve: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function formatMessageFixture(
  message: string,
  result: { signature: Uint8Array; publicKey: string; curve?: string },
): MessageFixture {
  if (message.length === 0) throw new Error('el mensaje no puede estar vacío');
  if (result.signature.length !== SIGNATURE_BYTES) throw new Error('la firma debe medir 64 bytes');
  if (!STELLAR_ACCOUNT.test(result.publicKey)) throw new Error('publicKey inválida');
  return {
    message,
    signatureBase64: bytesToBase64(result.signature),
    publicKey: result.publicKey,
    curve: result.curve ?? 'ed25519',
  };
}
