'use client';
// Acciones de tesorería con Cavos (CLAUDE.md §6, §8 y §9). REVISIÓN HUMANA: firmas y pagos.
// Cada firma pasa por xdr-guard con valores de NEXT_PUBLIC_* y del RPC del navegador, se muestra decodificada (V9)
// y solo se firma tras "Confirmar"; después V10 y envío inmediato (la firma caduca en ~180 s).
import { createXdrGuard } from '@code-witness/core/xdr-guard';
import { useMemo, useState } from 'react';
import { callApi, createApiClient } from '../lib/api-client.ts';
import { createChainReader } from '../lib/chain-reader.ts';
import type { WebConfig } from '../lib/config.ts';
import { HIGH_VALUE_INDEX, type EscrowConfig } from '../lib/escrow-config.ts';
import { buildExpected, type Action } from '../lib/expected.ts';
import { prepareHuman, sendHuman, type HumanDeps, type HumanReview, type HumanSigner } from '../lib/human-flow.ts';
import { skillPolicyMessage } from '../lib/message-review.ts';
import { prepare, send, type Review } from '../lib/sign-flow.ts';

interface CavosStellar extends HumanSigner { address: string; controlAddress: string | undefined }
type Pending = { kind: 'tx'; review: Review } | { kind: 'human'; review: HumanReview };

const DISPUTED_INDEX = 1;
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function useDeps(cfg: EscrowConfig): HumanDeps {
  return useMemo(() => {
    const apiDeps = { apiUrl: cfg.apiUrl, fetch: window.fetch.bind(window) };
    return { apiDeps, api: createApiClient(apiDeps), guard: createXdrGuard() };
  }, [cfg.apiUrl]);
}

function treasuryOf(wallet: CavosStellar) {
  if (wallet.controlAddress === undefined) throw new Error('Cavos no expone la clave de control: desbloquea la wallet');
  return { account: wallet.address, controlPubkey: wallet.controlAddress };
}

async function expectedFor(action: Action, wallet: CavosStellar, cfg: EscrowConfig, web: WebConfig) {
  const reader = createChainReader(cfg.rpcUrl);
  const [escrow, latestLedger] = await Promise.all([reader.readEscrow(cfg.escrowId, wallet.address), reader.latestLedger()]);
  return { escrow, expected: buildExpected(action, { escrow, cfg, treasury: treasuryOf(wallet), latestLedger, horizonUrl: web.horizonUrl }) };
}

function Decoded({ fields }: { fields: Record<string, string> }) {
  return <dl>{Object.entries(fields).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>;
}

function ConfirmPanel({ pending, onConfirm, onCancel }: { pending: Pending; onConfirm: () => void; onCancel: () => void }) {
  const fields = pending.kind === 'tx' ? pending.review.shown : { ...pending.review.approve.shown, recibo: 'human_approval (signMessage)' };
  return (
    <div className="confirm" role="dialog" aria-label="Revisar antes de firmar">
      <h3>Revisar antes de firmar (V1-V8 superadas)</h3>
      <Decoded fields={fields} />
      <div className="row"><button onClick={onConfirm}>Confirmar y firmar con Cavos</button><button onClick={onCancel}>Cancelar</button></div>
    </div>
  );
}

function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (label: string, task: () => Promise<string>) => {
    setBusy(label);
    setMessage(null);
    try { setMessage({ ok: true, text: `${label}: ${await task()}` }); } catch (e) { setMessage({ ok: false, text: `${label}: ${errorText(e)}` }); } finally { setBusy(null); }
  };
  return { busy, message, run };
}

interface Ctx { wallet: CavosStellar; web: WebConfig; cfg: EscrowConfig; deps: HumanDeps; setPending: (p: Pending | null) => void }

async function registerSkill({ wallet, cfg, deps }: Ctx): Promise<string> {
  const signedPayload = skillPolicyMessage(cfg.escrowId, cfg.skillPolicyHash, new Date());
  const sig = await wallet.signMessage(signedPayload);
  const body = { escrowId: cfg.escrowId, treasuryAccount: wallet.address, controlPubkey: sig.publicKey, signedPayload, signature: base64(sig.signature) };
  await callApi(deps.apiDeps, 'POST', '/api/escrows/register-skill', body);
  return 'política activa registrada';
}

async function reviewTx(action: Action, c: Ctx): Promise<string> {
  const { expected } = await expectedFor(action, c.wallet, c.cfg, c.web);
  c.setPending({ kind: 'tx', review: await prepare(expected, c.deps) });
  return 'V1-V8 OK; revisa y confirma';
}

async function reviewHuman(c: Ctx): Promise<string> {
  const { escrow, expected } = await expectedFor({ action: 'approve', milestoneIndex: HIGH_VALUE_INDEX }, c.wallet, c.cfg, c.web);
  if (expected.action !== 'approve') throw new Error('se esperaba approve');
  const ctx = { escrowId: c.cfg.escrowId, milestoneIndex: HIGH_VALUE_INDEX, skillPolicyHash: c.cfg.skillPolicyHash, escrow, now: new Date() };
  c.setPending({ kind: 'human', review: await prepareHuman(expected, ctx, c.deps) });
  return 'recibo y XDR revisados; confirma';
}

async function confirmPending(current: Pending, c: Ctx): Promise<string> {
  c.setPending(null);
  const result = current.kind === 'tx'
    ? await send(current.review, true, (xdr) => c.wallet.signXdr(xdr), c.deps)
    : await sendHuman(current.review, true, c.wallet, c.deps);
  return `${result.status} ${result.hash}`;
}

async function dispute({ cfg, deps }: Ctx): Promise<string> {
  const body = await callApi(deps.apiDeps, 'POST', '/api/escrows/dispute', { escrowId: cfg.escrowId, milestoneIndex: DISPUTED_INDEX });
  return `tx ${String(body['hash'])}`;
}

export function EscrowActions({ wallet, web, cfg }: { wallet: CavosStellar; web: WebConfig; cfg: EscrowConfig }) {
  const deps = useDeps(cfg);
  const [pending, setPending] = useState<Pending | null>(null);
  const { busy, message, run } = useRunner();
  const c: Ctx = { wallet, web, cfg, deps, setPending };
  const idle = busy === null && pending === null;
  return (
    <section className="card">
      <h3>Escrow <span className="mono">{cfg.escrowId}</span></h3>
      <div className="row">
        <button onClick={() => run('Firmar SKILL.md', () => registerSkill(c))} disabled={!idle}>4. Firmar SKILL.md</button>
        <button onClick={() => run('Validar fondeo', () => reviewTx({ action: 'fund' }, c))} disabled={!idle}>5. Firmar y fondear</button>
        <button onClick={() => run('Validar aprobación humana', () => reviewHuman(c))} disabled={!idle}>Co-aprobar hito 3</button>
        <button onClick={() => run('Disputar hito 2', () => dispute(c))} disabled={!idle}>Disputar hito 2</button>
      </div>
      {pending && <ConfirmPanel pending={pending} onConfirm={() => run('Firmar y enviar', () => confirmPending(pending, c))} onCancel={() => setPending(null)} />}
      {busy && <p>{busy}…</p>}
      {message && <p className={message.ok ? 'ok' : 'error'} role={message.ok ? undefined : 'alert'}>{message.text}</p>}
    </section>
  );
}
