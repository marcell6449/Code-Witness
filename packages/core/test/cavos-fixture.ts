// Forma del fixture real de signMessage (cavos-sign-message.json) que descarga apps/web. Fail-closed: cualquier
// campo ausente o con otro tipo detiene la prueba en lugar de verificar algo a medias.
import { StrKey } from '@stellar/stellar-sdk';

export class CavosFixtureError extends Error {}

export interface CavosFixture {
  message: string; messageUtf8Base64: string; prefixedMessageBase64: string; account: string; publicKey: string;
  signatureBase64: string; curve: 'ed25519'; horizon: { signers: { key: string; weight: number }[] }; createdAt: string;
}

const ED25519_SIGNATURE_BYTES = 64;
const TEXT_FIELDS = ['message', 'messageUtf8Base64', 'prefixedMessageBase64', 'account', 'publicKey', 'signatureBase64', 'createdAt'] as const;

function fail(why: string): never {
  throw new CavosFixtureError(`cavos-sign-message.json: ${why}`);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function signers(horizon: unknown): CavosFixture['horizon']['signers'] {
  const list = isRecord(horizon) ? horizon['signers'] : undefined;
  if (!Array.isArray(list)) fail('horizon.signers no es una lista');
  return list.map((item: unknown) => {
    if (!isRecord(item) || typeof item['key'] !== 'string' || typeof item['weight'] !== 'number') fail('horizon.signers mal formados');
    return { key: item['key'], weight: item['weight'] };
  });
}

export function parseCavosFixture(value: unknown): CavosFixture {
  if (!isRecord(value)) fail('debe ser un objeto JSON');
  const text = Object.fromEntries(TEXT_FIELDS.map((name) => {
    const field = value[name];
    if (typeof field !== 'string' || field === '') fail(`falta ${name}`);
    return [name, field];
  })) as Record<(typeof TEXT_FIELDS)[number], string>;
  if (value['curve'] !== 'ed25519') fail('curve debe ser ed25519');
  if (!StrKey.isValidEd25519PublicKey(text.publicKey)) fail('publicKey no es una cuenta G… válida');
  if (Buffer.from(text.signatureBase64, 'base64').length !== ED25519_SIGNATURE_BYTES) fail('la firma no mide 64 bytes');
  return { ...text, curve: 'ed25519', horizon: { signers: signers(value['horizon']) } };
}
