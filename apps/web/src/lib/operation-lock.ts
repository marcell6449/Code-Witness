// Una sola operación a la vez en toda la página (corridas, ataques, firmas y disputa). Síncrono: un doble
// clic no llega a lanzar dos, aunque React aún no haya deshabilitado el botón.
export interface OperationLock { acquire(): (() => void) | null }

export function createOperationLock(): OperationLock {
  let holder: symbol | null = null;
  return {
    acquire: () => {
      if (holder !== null) return null;
      const mine = Symbol('operación');
      holder = mine;
      return () => { if (holder === mine) holder = null; };
    },
  };
}
