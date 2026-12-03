// Argumentos de scripts/auditor.ts: nunca resolver una disputa sin verificar al menos una prueba Merkle.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAuditorArgs } from '../lib/auditor-args.ts';

const ESCROW = ['--escrow', 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W', '--milestone', '1'];
const SPLIT = ['--distribute', 'GAMN6I3BDDQH5ZHBZ72IYUMPUTVEBXYOQJQUWMK775DXNTYXTBC6EY55=0.1000000'];

describe('argumentos del auditor', () => {
  it('acepta solo verificación', () => {
    const args = parseAuditorArgs([...ESCROW, '--verify', '101', '--verify', '102']);
    assert.deepEqual(args.verify, [101, 102], 'global_seq a verificar');
    assert.deepEqual(args.request.distributions, [], 'sin distribuciones no se resuelve');
  });

  it('acepta verificación y distribución', () => {
    const args = parseAuditorArgs([...ESCROW, '--verify', '101', ...SPLIT]);
    assert.equal(args.request.distributions.length, 1, 'una distribución');
    assert.equal(args.request.distributions[0]?.amount, '0.1000000', 'monto de la distribución');
  });

  it('rechaza --distribute sin ningún --verify', () => {
    assert.throws(() => parseAuditorArgs([...ESCROW, ...SPLIT]), /--verify/, 'resolver sin verificar está prohibido');
  });

  it('rechaza un global_seq no entero y una distribución mal formada', () => {
    assert.throws(() => parseAuditorArgs([...ESCROW, '--verify', 'x']), /uso/, 'global_seq inválido');
    assert.throws(() => parseAuditorArgs([...ESCROW, '--verify', '1', '--distribute', 'G=1=2']), /distribución inválida/, 'distribución inválida');
  });

  it('rechaza la falta de escrow o hito', () => {
    assert.throws(() => parseAuditorArgs(['--verify', '1']), /uso/, 'falta --escrow');
  });
});
