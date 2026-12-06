/** @jsxRuntime automatic */
// Log de la última corrida del agente (formato RunEvent de packages/contracts).
import type { LastRun } from '../lib/last-run.ts';
import type { RunOutcome } from '../lib/run-result.ts';

const TIME_START = 11;
const TIME_END = 19;

function Events({ label, outcome }: { label: string; outcome: RunOutcome }) {
  return (
    <>
      <p><strong>{label}</strong>: {outcome.events.length} eventos</p>
      <ol className="list log">
        {outcome.events.map((e, i) => (
          <li key={`${e.at}-${i}`}><time>{e.at.slice(TIME_START, TIME_END)}</time> <code>{e.type}</code> <span>{e.text}</span></li>
        ))}
      </ol>
      {outcome.stop && <p className="error" role="alert">Corrida detenida: {outcome.stop.code} — {outcome.stop.message}</p>}
    </>
  );
}

function Body({ run }: { run: LastRun | null }) {
  if (run === null) return <p>Sin corrida en esta sesión.</p>;
  if (run.status === 'running') return <p className="info" role="status">⏳ Ejecutando «{run.label}»… puede tardar varios minutos.</p>;
  if (run.status === 'failed') return <p className="error" role="alert">✗ {run.error}</p>;
  return <Events label={run.label} outcome={run.outcome} />;
}

export function RunLog({ run }: { run: LastRun | null }) {
  return (
    <section className="card" aria-label="Log del agente">
      <h3>Log del agente</h3>
      <Body run={run} />
    </section>
  );
}
