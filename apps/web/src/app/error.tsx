'use client';
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <main>
      <section className="card">
        <h1>Error inesperado en la interfaz</h1>
        <p className="error" role="alert">{error.message}</p>
        <button type="button" className="primary" onClick={reset}>Reintentar</button>
      </section>
    </main>
  );
}
