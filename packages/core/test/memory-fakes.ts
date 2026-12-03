// Almacén en memoria con el mismo contrato que el de PostgreSQL: la cabeza de cada stream se bloquea
// hasta que termina la transacción (como SELECT … FOR UPDATE) y un fallo no deja nada escrito.
import { Keypair } from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import { ZERO_HASH, createMemoryWriter, type MemoryEntry, type MemoryStore, type MemoryWriter, type StreamHead } from '../src/index.ts';

export class FakeMemoryStore implements MemoryStore {
  readonly rows: MemoryEntry[] = [];
  readonly heads = new Map<string, StreamHead>();
  private readonly locks = new Map<string, Promise<void>>();
  private nextId = 1;

  async transaction<T>(work: Parameters<MemoryStore['transaction']>[0]): Promise<T> {
    const staged: MemoryEntry[] = [];
    const movedHeads = new Map<string, StreamHead>();
    const releases: (() => void)[] = [];
    try {
      const result = await work({
        lockHead: async (streamId) => {
          const previous = this.locks.get(streamId) ?? Promise.resolve();
          let release = (): void => undefined;
          this.locks.set(streamId, previous.then(() => new Promise<void>((resolve) => { release = resolve; })));
          await previous;
          releases.push(() => release());
          return this.heads.get(streamId) ?? { lastSeq: 0, lastHash: ZERO_HASH };
        },
        insert: async (row) => {
          const id = this.nextId++;
          staged.push({ ...row, id, globalSeq: id, batchId: null, leafIndex: null, createdAt: new Date(0) });
          return { id, globalSeq: id };
        },
        moveHead: async (streamId, head) => { movedHeads.set(streamId, head); },
      }) as T;
      this.rows.push(...staged);
      movedHeads.forEach((head, streamId) => this.heads.set(streamId, head));
      return result;
    } finally {
      releases.forEach((release) => release());
    }
  }

  stream(streamId: string): MemoryEntry[] {
    return this.rows.filter((row) => row.streamId === streamId).sort((a, b) => a.seq - b.seq);
  }
}

export function fakeWriter(signer = Keypair.random()): { store: FakeMemoryStore; writer: MemoryWriter; signer: Keypair } {
  const store = new FakeMemoryStore();
  return { store, signer, writer: createMemoryWriter({ store, signer, randomBytes: (size) => new Uint8Array(randomBytes(size)) }) };
}
