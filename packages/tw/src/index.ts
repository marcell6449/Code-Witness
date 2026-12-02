export { createTw, type TwConfig } from './client.ts';
export { TwError } from './response.ts';

/** Cuenta de comisión de protocolo observada en XDR de approve-and-release y resolve-dispute (testnet, 2 dic). */
export const TW_PROTOCOL_FEE_ACCOUNT = 'GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF';
export { createTwOps, type DeployMilestone, type DeployOutcome, type DeployRequest, type DeployRoles, type StatusUpdate, type TwOps } from './escrow-ops.ts';
