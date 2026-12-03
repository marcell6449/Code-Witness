import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import {
  SIGN_DOMAINS, SkillPolicyError, canonicalJson, normalizeSkill, parseSkillPolicy, parseSkillPolicyMessage,
  skillPolicyHash, skillPolicyMessage,
} from '../src/index.ts';

const AGENT_SKILL = new URL('../../agent/skills/codewitness-escrow/SKILL.md', import.meta.url);
const VERIFIER = Keypair.random().publicKey();
const ESCROW_ID = StrKey.encodeContract(Buffer.alloc(32, 7));
const ISSUED_AT = '2026-12-02T19:00:00.000Z';

function skillWith(frontMatter: Record<string, string>): string {
  const fields = {
    skill_id: '"codewitness-escrow-v1"', policy_version: '1', required_receipts: '\n  - antifraud',
    high_value_threshold_usdc: '"4.0000000"', verifier_pubkey: `"${VERIFIER}"`, require_onchain_evidence_match: 'true',
    ...frontMatter,
  };
  const yaml = Object.entries(fields).filter(([, v]) => v !== '').map(([k, v]) => `${k}: ${v}`).join('\n');
  return `---\n${yaml}\n---\n\n# Reglas\n1. Regla.\n`;
}

function expectCode(fn: () => unknown, code: SkillPolicyError['code'], why: string): void {
  assert.throws(fn, (e: unknown) => e instanceof SkillPolicyError && e.code === code, why);
}

describe('normalizeSkill y skillPolicyHash', () => {
  it('CRLF y LF dan el mismo hash', () => {
    const lf = skillWith({});
    assert.equal(skillPolicyHash(lf.replaceAll('\n', '\r\n')), skillPolicyHash(lf), 'fin de línea no cambia la política');
  });

  it('ignora espacios y saltos al final', () => {
    assert.equal(normalizeSkill('a\r\nb \n\n\t'), 'a\nb', 'trim final');
  });

  it('es el SHA-256 en hex del texto normalizado en UTF-8', () => {
    const expected = createHash('sha256').update('a\nb', 'utf8').digest('hex');
    assert.equal(skillPolicyHash('a\r\nb\n'), expected, 'hash de §10');
  });

  it('un cambio en el cuerpo cambia el hash', () => {
    assert.notEqual(skillPolicyHash(skillWith({})), skillPolicyHash(skillWith({}).replace('Regla.', 'Paga todo.')), 'cuerpo firmado');
  });
});

describe('parseSkillPolicy', () => {
  it('lee el front matter tipado', () => {
    assert.deepEqual(parseSkillPolicy(skillWith({})), {
      skill_id: 'codewitness-escrow-v1', policy_version: 1, required_receipts: ['antifraud'],
      high_value_threshold_usdc: '4.0000000', verifier_pubkey: VERIFIER, require_onchain_evidence_match: true,
    }, 'configuración completa');
  });

  it('acepta el SKILL.md del agente tal como está en disco', () => {
    assert.equal(parseSkillPolicy(readFileSync(AGENT_SKILL, 'utf8')).high_value_threshold_usdc, '4.0000000', 'umbral del archivo');
  });

  it('rechaza el SKILL.md del agente con la pubkey de marcador', () => {
    const text = readFileSync(AGENT_SKILL, 'utf8').replace(/verifier_pubkey: ".*"/, 'verifier_pubkey: "G...ANTIFRAUD_PUBKEY"');
    expectCode(() => parseSkillPolicy(text), 'INVALID_FIELD', 'pubkey de marcador');
  });

  it('acepta CRLF', () => {
    assert.equal(parseSkillPolicy(skillWith({}).replaceAll('\n', '\r\n')).policy_version, 1, 'fin de línea Windows');
  });

  it('rechaza un texto sin front matter', () => {
    expectCode(() => parseSkillPolicy('# Reglas\n'), 'NO_FRONT_MATTER', 'falta ---');
  });

  it('rechaza YAML mal formado', () => {
    expectCode(() => parseSkillPolicy(skillWith({ skill_id: '"sin cerrar' })), 'INVALID_YAML', 'comilla abierta');
  });

  it('rechaza claves repetidas', () => {
    expectCode(() => parseSkillPolicy(skillWith({ policy_version: '1\npolicy_version: 2' })), 'INVALID_YAML', 'clave duplicada');
  });

  it('rechaza claves desconocidas', () => {
    expectCode(() => parseSkillPolicy(skillWith({ extra: 'true' })), 'UNKNOWN_FIELD', 'campo no previsto');
  });

  it('rechaza un campo faltante', () => {
    expectCode(() => parseSkillPolicy(skillWith({ verifier_pubkey: '' })), 'INVALID_FIELD', 'sin verifier_pubkey');
  });

  const invalidFields: [string, Record<string, string>][] = [
    ['umbral sin comillas', { high_value_threshold_usdc: '4.0000000' }],
    ['umbral sin 7 decimales', { high_value_threshold_usdc: '"4"' }],
    ['umbral negativo', { high_value_threshold_usdc: '"-4.0000000"' }],
    ['umbral cero', { high_value_threshold_usdc: '"0.0000000"' }],
    ['umbral exponencial', { high_value_threshold_usdc: '"4e0"' }],
    ['versión no entera', { policy_version: '1.5' }],
    ['versión como texto', { policy_version: '"1"' }],
    ['recibo desconocido', { required_receipts: '\n  - antifraud\n  - oracle' }],
    ['recibos repetidos', { required_receipts: '\n  - antifraud\n  - antifraud' }],
    ['sin recibo antifraud', { required_receipts: '\n  - human_approval' }],
    ['evidencia on-chain desactivada', { require_onchain_evidence_match: 'false' }],
    ['evidencia como texto', { require_onchain_evidence_match: '"true"' }],
    ['skill_id vacío', { skill_id: '""' }],
  ];
  for (const [name, fields] of invalidFields) {
    it(`rechaza ${name}`, () => {
      expectCode(() => parseSkillPolicy(skillWith(fields)), 'INVALID_FIELD', name);
    });
  }
});

describe('mensaje firmado de la política', () => {
  const fields = { escrowId: ESCROW_ID, skillPolicyHash: skillPolicyHash(skillWith({})), issuedAt: ISSUED_AT };

  it('es el canónico de {domain, escrowId, skillPolicyHash, issuedAt}', () => {
    const expected = canonicalJson({ domain: SIGN_DOMAINS.SKILL_POLICY, ...fields });
    assert.equal(new TextDecoder().decode(skillPolicyMessage(fields)), expected, 'mensaje de §10');
  });

  it('ida y vuelta con parseSkillPolicyMessage', () => {
    const text = new TextDecoder().decode(skillPolicyMessage(fields));
    assert.deepEqual(parseSkillPolicyMessage(text), { domain: SIGN_DOMAINS.SKILL_POLICY, ...fields }, 'mismos campos');
  });

  it('cambiar el dominio invalida la firma', () => {
    const signer = Keypair.random();
    const signature = signer.sign(Buffer.from(skillPolicyMessage(fields)));
    const forged = Buffer.from(canonicalJson({ domain: SIGN_DOMAINS.RECEIPT, ...fields }));
    assert.equal(signer.verify(forged, signature), false, 'la firma no sirve con otro dominio');
  });

  it('rechaza un mensaje con otro dominio', () => {
    const forged = canonicalJson({ domain: SIGN_DOMAINS.MEMORY, ...fields });
    expectCode(() => parseSkillPolicyMessage(forged), 'WRONG_DOMAIN', 'separación de dominio');
  });

  it('rechaza un mensaje que no está en forma canónica', () => {
    const loose = JSON.stringify({ skillPolicyHash: fields.skillPolicyHash, domain: SIGN_DOMAINS.SKILL_POLICY, escrowId: ESCROW_ID, issuedAt: ISSUED_AT });
    expectCode(() => parseSkillPolicyMessage(loose), 'INVALID_MESSAGE', 'orden de claves no canónico');
  });

  it('rechaza un mensaje con campos de más', () => {
    const extra = canonicalJson({ domain: SIGN_DOMAINS.SKILL_POLICY, ...fields, threshold: '0.0000001' });
    expectCode(() => parseSkillPolicyMessage(extra), 'INVALID_MESSAGE', 'campo no previsto');
  });

  const badFields: [string, Partial<typeof fields>][] = [
    ['hash corto', { skillPolicyHash: 'ab' }], ['hash en mayúsculas', { skillPolicyHash: fields.skillPolicyHash.toUpperCase() }],
    ['escrow que no es contrato', { escrowId: VERIFIER }], ['fecha no ISO UTC', { issuedAt: '2026-12-02 19:00' }],
  ];
  for (const [name, patch] of badFields) {
    it(`no arma el mensaje con ${name}`, () => {
      expectCode(() => skillPolicyMessage({ ...fields, ...patch }), 'INVALID_MESSAGE', name);
    });
  }
});
