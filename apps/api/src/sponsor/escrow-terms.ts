// Términos esperados del escrow para xdr-guard, leídos on-chain por el RPC de apps/api (nunca del cliente).
// La decodificación vive en @code-witness/core (también la usa el navegador); aquí su error pasa a SponsorError.
import { EscrowTermsError, decodeEscrowTerms as decodeCore, fundAmount as fundCore, type EscrowTerms } from '@code-witness/core';
import type { xdr } from '@stellar/stellar-sdk';
import { SponsorError } from './errors.ts';

function unreadable<T>(task: () => T): T {
  try {
    return task();
  } catch (error) {
    if (error instanceof EscrowTermsError) throw new SponsorError('ESCROW_UNREADABLE', error.message);
    throw error;
  }
}

export const decodeEscrowTerms = (value: xdr.ScVal): EscrowTerms => unreadable(() => decodeCore(value));

/** El fondeo cubre exactamente todos los hitos. */
export const fundAmount = (escrow: EscrowTerms): string => unreadable(() => fundCore(escrow));
