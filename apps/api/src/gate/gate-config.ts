// Llaves y URLs de la compuerta en apps/api (CLAUDE.md §3: AGENT, MEMORY_SIGNING, SPONSOR y ANCHOR viven aquí).
import { Keypair, StrKey } from '@stellar/stellar-sdk';

export interface GateConfig { rpcUrl: string; antifraudUrl: string; agent: Keypair; memorySigner: Keypair; anchor: Keypair; anchorSink: string }

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Variable ${name}: falta o está vacía (ver apps/api/.env.example)`);
  return value;
}

function pair(env: Env, secretName: string, publicName: string): Keypair {
  const keypair = Keypair.fromSecret(required(env, secretName));
  if (keypair.publicKey() !== required(env, publicName)) throw new Error(`${secretName} no corresponde a ${publicName}`);
  return keypair;
}

export function loadGateConfig(env: Env): GateConfig {
  const anchorSink = required(env, 'ANCHOR_SINK_PUBKEY');
  if (!StrKey.isValidEd25519PublicKey(anchorSink)) throw new Error('Variable ANCHOR_SINK_PUBKEY: no es una clave G… válida');
  return {
    rpcUrl: required(env, 'STELLAR_RPC_URL'), antifraudUrl: required(env, 'ANTIFRAUD_URL'),
    agent: Keypair.fromSecret(required(env, 'AGENT_SECRET_KEY')),
    memorySigner: pair(env, 'MEMORY_SIGNING_SECRET_KEY', 'MEMORY_SIGNING_PUBKEY'),
    anchor: pair(env, 'ANCHOR_SECRET_KEY', 'ANCHOR_PUBKEY'), anchorSink,
  };
}
