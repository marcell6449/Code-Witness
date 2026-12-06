import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AmountError, CanonicalError, canonicalBytes, canonicalJson, formatUsdc, fromStroops, toStroops } from '../src/index.ts';

describe('montos USDC', () => {
  it('completa siete decimales', () => {
    assert.equal(formatUsdc(0.3), '0.3000000', 'número de la API');
    assert.equal(formatUsdc('007.5'), '7.5000000', 'ceros a la izquierda');
  });

  it('convierte a stroops sin flotantes', () => {
    assert.equal(toStroops('922337203685.4775807'), 9223372036854775807n, 'valor mayor que 2^53');
  });

  for (const invalid of [-1, '-1', Number.NaN, Number.POSITIVE_INFINITY, 1e-8, '1.00000001', '1e3', 1e21, '', ' 1', '1,5']) {
    it(`rechaza ${JSON.stringify(String(invalid))}`, () => {
      assert.throws(() => formatUsdc(invalid), AmountError, 'monto inválido');
    });
  }

  it('rechaza un número entero mayor que 2^53-1', () => {
    assert.throws(() => formatUsdc(2 ** 53), AmountError, 'el número ya perdió precisión');
  });
});

describe('fromStroops', () => {
  it('convierte stroops a monto con 7 decimales', () => {
    assert.equal(fromStroops(3_000_000n), '0.3000000', '3 000 000 stroops son 0.3');
  });

  it('es el inverso de toStroops', () => {
    assert.equal(fromStroops(toStroops('12.0000001')), '12.0000001', 'ida y vuelta');
  });

  it('rechaza stroops negativos', () => {
    assert.throws(() => fromStroops(-1n), AmountError, 'no hay montos negativos');
  });
});

describe('canonicalJson: vectores de RFC 8785', () => {
  it('serializa literales y escapes de cadena (§3.2.2)', () => {
    const input = { string: '\u20ac$\u000F\nA\'B"' + '\\\\"/', literals: [null, true, false] };
    assert.equal(canonicalJson(input), '{"literals":[null,true,false],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}', 'salida del RFC');
  });

  it('ordena claves por unidades UTF-16 (§3.2.3)', () => {
    const input = { '€': 'Euro Sign', '\r': 'Carriage Return', 'דּ': 'Hebrew Letter Dalet With Dagesh', '1': 'One', '😀': 'Emoji: Grinning Face', '\u0080': 'Control', 'ö': 'Latin Small Letter O With Diaeresis' };
    const expected = '{"\\r":"Carriage Return","1":"One","\u0080":"Control","ö":"Latin Small Letter O With Diaeresis",'
      + '"€":"Euro Sign","😀":"Emoji: Grinning Face","דּ":"Hebrew Letter Dalet With Dagesh"}';
    assert.equal(canonicalJson(input), expected, 'salida del RFC');
  });

  // 333333333.33333329 es la entrada literal del RFC: su pérdida de precisión es lo que se prueba.
  // eslint-disable-next-line no-loss-of-precision
  for (const [value, expected] of [[333333333.33333329, '333333333.3333333'], [4.50, '4.5'], [2e-3, '0.002'], [1e-27, '1e-27'], [-0, '0'], [5e-324, '5e-324'], [9007199254740991, '9007199254740991']] as const) {
    it(`serializa el número ${expected} como ECMAScript (§3.2.2.3)`, () => {
      assert.equal(canonicalJson([value]), `[${expected}]`, 'formato numérico del RFC');
    });
  }

  it('no depende del orden de inserción de las claves', () => {
    const a = canonicalJson({ b: 1, a: { d: [1, 2], c: 'x' } });
    const b = canonicalJson({ a: { c: 'x', d: [1, 2] }, b: 1 });
    assert.equal(a, b, 'mismo objeto, otro orden');
  });

  it('entrega los bytes UTF-8 del texto canónico', () => {
    assert.deepEqual(canonicalBytes({ s: 'ñ' }), new TextEncoder().encode('{"s":"ñ"}'), 'UTF-8 sin BOM');
  });
});

describe('canonicalJson: no normaliza Unicode', () => {
  it('NFC y NFD dan bytes distintos', () => {
    const nfc = canonicalBytes({ s: 'aprobaci\u00f3n' });
    const nfd = canonicalBytes({ s: 'aprobacio\u0301n' });
    assert.notDeepEqual(nfc, nfd, 'la forma Unicode se conserva tal cual');
  });
});

describe('canonicalJson: rechazos', () => {
  const invalid: [string, unknown][] = [
    ['NaN', { n: Number.NaN }], ['Infinity', [Number.POSITIVE_INFINITY]], ['-Infinity', [Number.NEGATIVE_INFINITY]],
    ['entero mayor que 2^53-1', { n: 2 ** 53 }], ['entero menor que -(2^53-1)', [-(2 ** 53)]], ['1e30', [1e30]],
    ['surrogate suelto en valor', { s: '\ud800' }], ['surrogate suelto en clave', { '\udc00': 1 }],
    ['undefined', { u: undefined }], ['bigint', { n: 1n }], ['función', [() => 1]], ['Date', { d: new Date(0) }],
    ['arreglo disperso', new Array<number>(2)], ['raíz primitiva', 'texto'],
  ];
  for (const [name, value] of invalid) {
    it(`rechaza ${name}`, () => {
      assert.throws(() => canonicalJson(value), CanonicalError, `${name} no es JSON canónico`);
    });
  }

  it('rechaza referencias circulares', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    assert.throws(() => canonicalJson(loop), CanonicalError, 'ciclo');
  });
});
