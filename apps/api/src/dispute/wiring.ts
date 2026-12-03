// Dependencias reales de POST /api/escrows/dispute: GET y build de TW, AGENT de la compuerta, BD y el mismo
// anclador (con su mutex) que usa la compuerta: pasar `createWitness(...).anchorer`, nunca uno nuevo.
import type { Tw } from '@code-witness/contracts';
import type { Anchorer } from '@code-witness/core';
import {
  DISPUTE_ACTION, insertDisputeAudit, latestBlockedRelease, milestoneAnchoredRoot, openDisputeAction, recordAction, updateAction,
} from '@code-witness/db';
import type pg from 'pg';
import type { GateConfig } from '../gate/gate-config.ts';
import type { DisputeDeps } from './open-dispute.ts';

export interface DisputeSources { pool: pg.Pool; tw: Tw; gate: GateConfig; anchorer: Anchorer }

export function createDisputeDeps(s: DisputeSources): DisputeDeps {
  return {
    getEscrow: (id) => s.tw.getEscrow(id),
    openDispute: (ref) => openDisputeAction(s.pool, ref),
    latestAlert: (ref) => latestBlockedRelease(s.pool, ref),
    anchorNow: () => s.anchorer.anchorNow(),
    anchoredRoot: (ref) => milestoneAnchoredRoot(s.pool, ref),
    buildDispute: (id, i, signer, reason) => s.tw.buildDispute(id, i, signer, reason),
    signer: s.gate.agent,
    recordAction: (ref, txHash, signedXdr) => recordAction(s.pool, ref, DISPUTE_ACTION, txHash, signedXdr),
    updateAction: (id, status) => updateAction(s.pool, id, status),
    submit: (signedXdr) => s.tw.submit(signedXdr),
    audit: (record) => insertDisputeAudit(s.pool, record),
    nowSeconds: () => Math.floor(Date.now() / 1000),
  };
}
