import { existsSync } from 'node:fs';
import pg from 'pg';

pg.types.setTypeParser(20, Number);
pg.types.setTypeParser(1016 as number, (v: string) => (v === '{}' ? [] : v.slice(1, -1).split(',').map(Number)));

export function loadEnv(url: URL): void {
  if (existsSync(url)) process.loadEnvFile(url);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name} (ver .env.example)`);
  return value;
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString });
}

export { createMemoryStore, inTransaction, insertMemoryRow, readStream, toMemoryEntry } from './memory.ts';
export { createAnchorStore, memoryHash, readBatchLeaves, receiptHash } from './anchor.ts';
export { findNonce, insertNonce, insertReceipt, invoiceUsedElsewhere, type StoredNonce } from './receipts.ts';
export * from './gate-store.ts';
export * from './witness.ts';
export * from './reservation.ts';
export * from './dispute.ts';
