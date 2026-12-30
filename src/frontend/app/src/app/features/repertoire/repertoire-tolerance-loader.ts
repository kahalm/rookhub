import { RepertoireGraph, buildToleranceGraph } from './repertoire-tree.util';

/** Was der Aufruf von einem Worker braucht (im Test ersetzbar). */
export interface ToleranceWorkerLike {
  onmessage: ((e: MessageEvent<RepertoireGraph | null>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(pgn: string): void;
  terminate(): void;
}

function createDefaultWorker(): ToleranceWorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./repertoire-tolerance.worker', import.meta.url), { type: 'module' }) as unknown as ToleranceWorkerLike;
  } catch {
    return null;
  }
}

/**
 * {@link buildToleranceGraph} für große Repertoires in einem Web Worker: mit Tausenden [%alt]-Marken rechnet er rund 3 s, so
 * lange stand sonst die Seite. Ohne Marke startet kein Worker; ohne `Worker` oder wenn er scheitert, rechnet der Hauptthread.
 */
export async function loadToleranceGraph(pgn: string, createWorker: () => ToleranceWorkerLike | null = createDefaultWorker):
  Promise<RepertoireGraph | null> {
  if (!pgn.includes('[%alt')) return null;
  const worker = createWorker();
  if (!worker) return buildToleranceGraph(pgn);
  try {
    return await new Promise<RepertoireGraph | null>((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => { e.preventDefault?.(); reject(e); };
      worker.postMessage(pgn);
    });
  } catch {
    return buildToleranceGraph(pgn);
  } finally {
    worker.terminate();
  }
}
