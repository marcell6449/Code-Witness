// Genera cuentas de testnet con Friendbot. Escribe keys/testnet.json y completa los vacíos de .env.
// No imprime secretos ni sobrescribe sin --force.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';

const force = process.argv.includes('--force');
const root = new URL('../', import.meta.url);
const keysFile = new URL('keys/testnet.json', root);
const envFile = new URL('.env', root);
if (existsSync(keysFile) && !force) throw new Error('keys/testnet.json ya existe (usa --force)');

const funded = ['agent', 'sponsor', 'anchor', 'anchorSink', 'admin', 'dispute'] as const;
const keys: Record<string, { public: string; secret: string }> = {};
for (const name of [...funded, 'antifraud'] as const) {
  const pair = Keypair.random();
  keys[name] = { public: pair.publicKey(), secret: pair.secret() };
}
for (const name of funded) {
  const response = await fetch(`https://friendbot.stellar.org?addr=${keys[name]!.public}`);
  if (!response.ok) throw new Error(`Friendbot falló para ${name}: ${response.status}`);
  console.log('fondeada', name, keys[name]!.public);
}
mkdirSync(new URL('keys/', root), { recursive: true });
writeFileSync(keysFile, JSON.stringify(keys, null, 2));

const values: Record<string, string> = {
  SPONSOR_SECRET: keys.sponsor!.secret,
  ANCHOR_SECRET: keys.anchor!.secret,
  ANCHOR_SINK_PUBLIC: keys.anchorSink!.public,
  ANTIFRAUD_SECRET: keys.antifraud!.secret,
  AGENT_SECRET: keys.agent!.secret,
  TW_ROLE_ADMIN_PUBLIC: keys.admin!.public,
  TW_ROLE_RELEASE_PUBLIC: keys.agent!.public,
  TW_ROLE_DISPUTE_PUBLIC: keys.dispute!.public,
};
const source = existsSync(envFile) ? envFile : new URL('.env.example', root);
const lines = readFileSync(source, 'utf8').split(/\r?\n/).map((line) => {
  const match = /^([A-Z_]+)=(.*)$/.exec(line);
  if (!match) return line;
  const [, name = '', current = ''] = match;
  return values[name] && (force || !current) ? `${name}=${values[name]}` : line;
});
writeFileSync(envFile, lines.join('\n'));
console.log('keys/testnet.json y .env actualizados');
