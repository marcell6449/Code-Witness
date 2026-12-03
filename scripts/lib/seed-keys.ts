// Qué llaves crea seed.ts y en qué .env vive cada parte (CLAUDE.md §5 y §13).
// Lógica pura: no toca red ni disco. Reutiliza las llaves ya escritas salvo con --force.
import { Keypair } from '@stellar/stellar-sdk';

export type EnvTarget = 'apps/api/.env' | 'apps/antifraud/.env' | 'scripts/.env' | 'apps/web/.env.local';
export const ENV_TARGETS: readonly EnvTarget[] = ['apps/api/.env', 'apps/antifraud/.env', 'scripts/.env', 'apps/web/.env.local'];

/** `read` = se usa para reconocer una llave existente, pero seed.ts no la escribe. */
interface Slot { file: EnvTarget; variable: string; part: 'secret' | 'public'; read?: true }
type AccountMode = 'funder' | 'created' | 'none';
export interface KeySpec { name: string; account: AccountMode; usdcTrustline: boolean; slots: Slot[] }

const API = 'apps/api/.env';
const AF = 'apps/antifraud/.env';
const SCRIPTS = 'scripts/.env';
const WEB = 'apps/web/.env.local';
const secret = (file: EnvTarget, variable: string): Slot => ({ file, variable, part: 'secret' });
const pub = (file: EnvTarget, variable: string): Slot => ({ file, variable, part: 'public' });
const spec = (name: string, account: AccountMode, usdcTrustline: boolean, ...slots: Slot[]): KeySpec => ({ name, account, usdcTrustline, slots });

export const KEY_SPECS: readonly KeySpec[] = [
  spec('SPONSOR', 'funder', false, secret(API, 'SPONSOR_SECRET_KEY')),
  // AGENT_SECRET_KEY de scripts/.env es temporal (rehearsal.ts, §5): se reconoce, nunca se escribe.
  spec('AGENT', 'created', false, secret(API, 'AGENT_SECRET_KEY'), { ...secret(SCRIPTS, 'AGENT_SECRET_KEY'), read: true },
    pub(SCRIPTS, 'AGENT_PUBKEY'), pub(WEB, 'NEXT_PUBLIC_AGENT_PUBKEY')),
  spec('ADMIN', 'created', false, secret(SCRIPTS, 'ADMIN_SECRET_KEY'), pub(WEB, 'NEXT_PUBLIC_ADMIN_PUBKEY')),
  spec('PLATFORM', 'created', true, secret(SCRIPTS, 'PLATFORM_SECRET_KEY'), pub(SCRIPTS, 'PLATFORM_PUBKEY'), pub(WEB, 'NEXT_PUBLIC_PLATFORM_PUBKEY')),
  spec('SUPPLIER', 'created', true, secret(SCRIPTS, 'SUPPLIER_SECRET_KEY'), pub(SCRIPTS, 'SUPPLIER_PUBKEY'), pub(WEB, 'NEXT_PUBLIC_SUPPLIER_PUBKEY')),
  spec('AUDITOR', 'created', false, secret(SCRIPTS, 'AUDITOR_SECRET_KEY'), pub(SCRIPTS, 'AUDITOR_PUBKEY'), pub(WEB, 'NEXT_PUBLIC_AUDITOR_PUBKEY')),
  spec('ANCHOR', 'created', false, secret(API, 'ANCHOR_SECRET_KEY'), pub(API, 'ANCHOR_PUBKEY'), pub(SCRIPTS, 'ANCHOR_PUBKEY')),
  // Solo recibe pagos de 1 stroop: su secreto no se guarda.
  spec('ANCHOR_SINK', 'created', false, pub(API, 'ANCHOR_SINK_PUBKEY')),
  spec('TEST_TREASURY', 'created', true, secret(SCRIPTS, 'TEST_TREASURY_SECRET_KEY'), pub(SCRIPTS, 'TEST_TREASURY_PUBKEY')),
  spec('MEMORY_SIGNING', 'none', false, secret(API, 'MEMORY_SIGNING_SECRET_KEY'), pub(API, 'MEMORY_SIGNING_PUBKEY')),
  spec('ANTIFRAUD', 'none', false, secret(AF, 'ANTIFRAUD_SECRET_KEY'), pub(AF, 'ANTIFRAUD_PUBKEY'), pub(API, 'ANTIFRAUD_PUBKEY')),
];

export type SeedErrorCode = 'KEY_CONFLICT' | 'KEY_INVALID' | 'KEY_SECRET_MISSING';
export class SeedError extends Error {
  constructor(readonly code: SeedErrorCode, message: string) { super(message); }
}

export interface ResolvedKey { spec: KeySpec; publicKey: string; secret: string | null; generated: boolean }
export type EnvContents = ReadonlyMap<EnvTarget, ReadonlyMap<string, string>>;

function existing(spec: KeySpec, envs: EnvContents, part: Slot['part']): string[] {
  const values = spec.slots.filter((slot) => slot.part === part).map((slot) => envs.get(slot.file)?.get(slot.variable) ?? '');
  return [...new Set(values.filter((value) => value !== ''))];
}

function fromSecret(spec: KeySpec, value: string): Keypair {
  try {
    return Keypair.fromSecret(value);
  } catch {
    throw new SeedError('KEY_INVALID', `${spec.name}: el secreto guardado no es una llave Stellar válida`);
  }
}

function reuse(spec: KeySpec, secrets: string[], publics: string[]): ResolvedKey | null {
  if (secrets.length > 1) throw new SeedError('KEY_CONFLICT', `${spec.name}: hay secretos distintos en los .env`);
  const [storedSecret] = secrets;
  if (storedSecret !== undefined) {
    const pair = fromSecret(spec, storedSecret);
    if (publics.some((value) => value !== pair.publicKey())) throw new SeedError('KEY_CONFLICT', `${spec.name}: una pubkey no corresponde a su secreto`);
    return { spec, publicKey: pair.publicKey(), secret: storedSecret, generated: false };
  }
  if (publics.length > 1) throw new SeedError('KEY_CONFLICT', `${spec.name}: hay pubkeys distintas en los .env`);
  const [storedPublic] = publics;
  if (storedPublic === undefined) return null;
  if (spec.slots.some((slot) => slot.part === 'secret')) throw new SeedError('KEY_SECRET_MISSING', `${spec.name}: hay pubkey pero falta su secreto (usa --force)`);
  return { spec, publicKey: storedPublic, secret: null, generated: false };
}

/** Llave de cada rol: la guardada si existe y es coherente; si no (o con force), una nueva. */
export function resolveKeys(envs: EnvContents, random: () => Keypair, force: boolean): ResolvedKey[] {
  return KEY_SPECS.map((spec) => {
    const kept = force ? null : reuse(spec, existing(spec, envs, 'secret'), existing(spec, envs, 'public'));
    if (kept) return kept;
    const pair = random();
    return { spec, publicKey: pair.publicKey(), secret: pair.secret(), generated: true };
  });
}

/** Valores a escribir en cada .env (las ranuras `read` se omiten). */
export function envValues(keys: readonly ResolvedKey[]): Map<EnvTarget, Map<string, string>> {
  const result = new Map<EnvTarget, Map<string, string>>(ENV_TARGETS.map((target) => [target, new Map()]));
  for (const key of keys) {
    for (const slot of key.spec.slots) {
      const value = slot.part === 'secret' ? key.secret : key.publicKey;
      if (!slot.read && value !== null) result.get(slot.file)?.set(slot.variable, value);
    }
  }
  return result;
}
