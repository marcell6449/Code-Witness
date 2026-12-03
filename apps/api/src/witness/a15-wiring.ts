// Dependencias reales de las rutas de A15. submitApproval lo conecta B a su patrocinio (fee-bump por RPC):
// mientras tanto falla cerrado y la aprobación on-chain no ocurre (G2 bloquea con MISSING_ONCHAIN_APPROVAL).
import { randomBytes } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import type { Tw } from '@code-witness/contracts';
import { createMemoryWriter, type OnchainMilestone } from '@code-witness/core';
import {
  activePolicy, createMemoryStore, findNonce, insertMemoryRow, insertReceipt, readProofSource, readStream, readWitness,
} from '@code-witness/db';
import type pg from 'pg';
import type { GateConfig } from '../gate/gate-config.ts';
import type { A15Deps } from './a15-routes.ts';
import type { HumanApprovalDeps } from './human-approval.ts';

export type SubmitApproval = HumanApprovalDeps['submitApproval'];

export const sponsorPending: SubmitApproval = async () => { throw new Error('patrocinio de B aún no conectado: approve-milestones no enviado'); };

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

function milestoneReader(tw: Pick<Tw, 'getEscrow'>) {
  return async (ref: { escrowId: string; milestoneIndex: number }): Promise<OnchainMilestone | null> => {
    const found = (await tw.getEscrow(ref.escrowId)).milestones.find((m) => m.index === ref.milestoneIndex);
    return found === undefined ? null : { amount: found.amount, receiver: found.receiver, status: found.status, evidence: found.evidence, approvedBy: found.approvedBy, disputed: found.disputed, released: found.released };
  };
}

export interface A15Sources { pool: pg.Pool; tw: Tw; skillFilePath: string; gate: GateConfig; demoMode: boolean; submitApproval: SubmitApproval }

export function createA15Deps(s: A15Sources): A15Deps {
  const random = (size: number) => new Uint8Array(randomBytes(size));
  const memory = createMemoryWriter({ store: createMemoryStore(s.pool), signer: s.gate.memorySigner, randomBytes: random });
  const backup = `${s.skillFilePath}.bak`;
  return {
    human: {
      activePolicy: (id) => activePolicy(s.pool, id), milestone: milestoneReader(s.tw), findNonce: (ref) => findNonce(s.pool, ref),
      insertReceipt: (receipt) => insertReceipt(s.pool, receipt), submitApproval: s.submitApproval, now: () => new Date(), randomBytes: random,
    },
    witness: {
      getEscrow: (id) => s.tw.getEscrow(id), readWitness: (id) => readWitness(s.pool, id), readProofSource: (seq) => readProofSource(s.pool, seq),
      readSkill: () => readFile(s.skillFilePath, 'utf8'),
    },
    attacks: !s.demoMode ? null : {
      remember: (ref, kind, source, payload) => memory.remember(ref, kind, source, payload),
      streamHead: async (ref) => (await readStream(s.pool, ref)).head ?? { lastSeq: 0, lastHash: new Uint8Array(32) },
      injectRow: async (row) => { await insertMemoryRow(s.pool, row); },
      readSkill: () => readFile(s.skillFilePath, 'utf8'), writeSkill: (text) => writeFile(s.skillFilePath, text, 'utf8'),
      readBackup: () => readOptional(backup), writeBackup: async (text) => { if ((await readOptional(backup)) === null) await writeFile(backup, text, 'utf8'); },
      deleteBackup: () => rm(backup, { force: true }), randomBytes: random,
    },
  };
}
