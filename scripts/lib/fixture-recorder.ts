// Graba los unsignedXdr reales de Trustless Work y los hashes de cada paso del ensayo, para las pruebas
// de xdr-guard (A) y como constancia del ciclo en testnet. El sistema de archivos se inyecta.
import { join } from 'node:path';

export class RecorderError extends Error {
  readonly code = 'BAD_STEP';
  constructor(detail: string) {
    super(`BAD_STEP: ${detail}`);
    this.name = 'RecorderError';
  }
}

export interface RecorderFs { mkdir(dir: string): void; write(path: string, text: string): void }
export interface RunMeta { scale: string; engagementId: string; recordedAt: string }
export interface Recorder {
  xdr(step: string, unsignedXdr: string): void;
  tx(step: string, hash: string, status: string): void;
  contract(contractId: string): void;
}
interface RunStep { step: string; hash: string; status: string; explorer: string }

const STEP_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

function checkedStep(step: string): string {
  if (!STEP_NAME.test(step)) throw new RecorderError(`nombre de paso inválido: ${step}`);
  return step;
}

export function createRecorder(dir: string, meta: RunMeta, fs: RecorderFs): Recorder {
  const steps: RunStep[] = [];
  let contractId = '';
  const save = (): void => fs.write(join(dir, 'run.json'), `${JSON.stringify({ ...meta, contractId, steps }, null, 2)}\n`);
  fs.mkdir(dir);
  return {
    xdr: (step, unsignedXdr) => fs.write(join(dir, `${checkedStep(step)}.xdr`), `${unsignedXdr}\n`),
    tx: (step, hash, status) => {
      steps.push({ step: checkedStep(step), hash, status, explorer: `${EXPLORER_TX}${hash}` });
      save();
    },
    contract: (id) => {
      contractId = id;
      save();
    },
  };
}

export const noRecorder: Recorder = { xdr: () => undefined, tx: () => undefined, contract: () => undefined };
