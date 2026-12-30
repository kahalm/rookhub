import { RepertoireGraph, buildToleranceGraph } from './repertoire-tree.util';
import { ToleranceWorkerLike, loadToleranceGraph } from './repertoire-tolerance-loader';

const PGN = '[Event "x"]\n\n1. e4 e5 {[%alt c5 e6]} 2. Nf3 Nc6 {[%alt d6]} *';

class FakeWorker implements ToleranceWorkerLike {
  onmessage: ((e: MessageEvent<RepertoireGraph | null>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  constructor(private readonly fail = false) {}
  postMessage(pgn: string): void {
    setTimeout(() => {
      if (this.fail) this.onerror?.({ preventDefault() {} } as ErrorEvent);
      else this.onmessage?.({ data: structuredClone(buildToleranceGraph(pgn)) } as MessageEvent<RepertoireGraph | null>);
    });
  }
  terminate(): void { this.terminated = true; }
}

describe('loadToleranceGraph', () => {
  const expected = buildToleranceGraph(PGN);

  it('returns the graph of the worker and ends the worker', async () => {
    const w = new FakeWorker();
    expect(await loadToleranceGraph(PGN, () => w)).toEqual(expected);
    expect(w.terminated).toBeTrue();
  });

  it('calculates itself when the worker fails or cannot start', async () => {
    const w = new FakeWorker(true);
    expect(await loadToleranceGraph(PGN, () => w)).toEqual(expected);
    expect(w.terminated).toBeTrue();
    expect(await loadToleranceGraph(PGN, () => null)).toEqual(expected);
  });

  it('starts no worker without an [%alt] mark', async () => {
    const create = jasmine.createSpy('create');
    expect(await loadToleranceGraph('[Event "x"]\n\n1. e4 e5 *', create)).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('works with the real worker', async () => {
    expect(await loadToleranceGraph(PGN)).toEqual(expected);
  });
});
