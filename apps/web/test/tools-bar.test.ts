// Barra de herramientas (CLAUDE.md §2 y §13): nombra Cavos y Trustless Work y enlaza el escrow en stellar.expert.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolsBar } from '../src/app/tools-bar.tsx';
import { escrowExplorerUrl, TOOL_LINKS } from '../src/lib/tool-links.ts';

const CONTRACT = 'CDQNKDVHEEL5PWHYEUJTT7JNNDPDMWVTXPANNAKBZHNE7OC7ZLR3JB5W';
const render = (contractId?: string): string => renderToStaticMarkup(createElement(ToolsBar, { contractId }));

describe('escrowExplorerUrl', () => {
  it('enlaza el contrato en stellar.expert (testnet)', () => {
    assert.equal(escrowExplorerUrl(CONTRACT), `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`, 'URL del explorador');
  });

  it('acepta espacios alrededor del valor del .env', () => {
    assert.equal(escrowExplorerUrl(` ${CONTRACT} `), `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`, 'recorta');
  });

  it('no enlaza si falta el contractId', () => {
    assert.equal(escrowExplorerUrl(undefined), null, 'sin valor no hay enlace');
    assert.equal(escrowExplorerUrl('  '), null, 'vacío no hay enlace');
  });

  it('no enlaza algo que no es un contrato C…', () => {
    assert.equal(escrowExplorerUrl('GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'), null, 'una cuenta G no es el escrow');
    assert.equal(escrowExplorerUrl(`${CONTRACT}/../x`), null, 'sin rutas inyectadas');
  });
});

describe('ToolsBar', () => {
  it('nombra Wallet por Cavos y Escrow por Trustless Work con sus enlaces', () => {
    const html = render();
    assert.match(html, new RegExp(`href="${TOOL_LINKS.cavos}"[^>]*>Wallet por Cavos<`), 'enlace de Cavos');
    assert.match(html, new RegExp(`href="${TOOL_LINKS.trustlessWork}"[^>]*>Escrow por Trustless Work<`), 'enlace de Trustless Work');
  });

  it('muestra el contractId enlazado a stellar.expert si está configurado', () => {
    assert.match(render(CONTRACT), new RegExp(`href="https://stellar.expert/explorer/testnet/contract/${CONTRACT}"[^>]*><code>${CONTRACT}</code></a>`), 'contrato visible');
  });

  it('sin contractId no muestra enlace al contrato', () => {
    assert.doesNotMatch(render(), /stellar\.expert/, 'sin enlace');
  });
});
