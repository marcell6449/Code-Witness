// Errores del patrocinio (CLAUDE.md §8). Las rutas los traducen a ApiError con el mismo código.
export type SponsorCode = 'ESCROW_UNREADABLE' | 'FEE_TOO_HIGH' | 'NO_ACTIVE_POLICY' | 'RPC_UNAVAILABLE' | 'XDR_REJECTED';

export class SponsorError extends Error {
  constructor(readonly code: SponsorCode, readonly detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SponsorError';
  }
}
