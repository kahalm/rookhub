import { Chess } from 'chess.js';
import { of } from 'rxjs';
import { EbookBoardTree } from './ebook-board-tree';
import { EbookTreeWire } from './ebook-tree.util';

/** Alle Züge bis Tiefe 3 (9 322 Knoten) — groß genug, dass der Aufbau in mehreren Stücken läuft. */
function depth3(): EbookTreeWire {
  const wire: EbookTreeWire = [];
  let level = [{ node: 0, fen: new Chess().fen() }];
  for (let d = 0; d < 3; d++) {
    const next: typeof level = [];
    for (const { node, fen } of level) {
      for (const m of new Chess(fen).moves({ verbose: true })) { wire.push([node, m.san]); next.push({ node: wire.length, fen: m.after }); }
    }
    level = next;
  }
  return wire;
}

function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = (): void => {
      if (cond()) resolve();
      else if (Date.now() > end) reject(new Error('Zeit abgelaufen'));
      else setTimeout(tick, 5);
    };
    tick();
  });
}

describe('EbookBoardTree — großer Baum (1.059.1)', () => {
  const WIRE = depth3();
  beforeEach(() => { EbookBoardTree.cache = null; EbookBoardTree.pending = null; });

  it('bleibt „lädt“, während stückweise gebaut wird; zwei Bretter desselben Buchs teilen sich einen Abruf und Bau', async () => {
    const fetch = jasmine.createSpy('fetch').and.returnValue(of(WIRE));
    const changed = jasmine.createSpy('changed');
    const a = new EbookBoardTree({ fetch, changed });
    const b = new EbookBoardTree({ fetch, changed });
    const target = new Chess();
    target.move('d4'); target.move('d5'); target.move('c4');
    a.load(9, () => target.fen(), () => undefined);
    expect(a.state()).toBe('loading');
    b.load(9, () => target.fen(), () => undefined);
    expect(fetch).toHaveBeenCalledTimes(1);
    await until(() => a.state() === 'ready' && b.state() === 'ready');
    const t = a.tree()!;
    expect(b.tree()).toBe(t);
    expect(t.size).toBe(WIRE.length);
    expect(t.fen[a.cursor()]).toBe(target.fen());
    expect(a.notInTree()).toBeFalse();
    expect(EbookBoardTree.pending).toBeNull();
    expect(EbookBoardTree.cache?.tree).toBe(t);
  });

  it('ein anderes Buch bricht den laufenden Bau ab', async () => {
    const small: EbookTreeWire = [[0, 'e4'], [1, 'e5']];
    const fetch = jasmine.createSpy('fetch').and.callFake((id: number) => of(id === 1 ? WIRE : small));
    const a = new EbookBoardTree({ fetch, changed: () => undefined });
    a.load(1, () => null, () => undefined);
    expect(a.state()).toBe('loading');
    a.load(2, () => null, () => undefined);
    expect(a.state()).toBe('ready');
    expect(a.tree()!.size).toBe(2);
    await new Promise(r => setTimeout(r, 200));
    expect(EbookBoardTree.cache?.ebookId).toBe(2);
    expect(a.tree()!.size).toBe(2);
  });

  it('d12: nach dem Einstieg „nicht im Buchbaum“ setzt ein Schritt im Baum den Hinweis zurück', () => {
    const small: EbookTreeWire = [[0, 'e4'], [1, 'e5']];
    const a = new EbookBoardTree({ fetch: () => of(small), changed: () => undefined });
    const off = new Chess(); off.move('d4');
    a.load(3, () => off.fen(), () => undefined);
    expect(a.state()).toBe('ready');
    expect(a.notInTree()).toBeTrue();
    a.go(1);
    expect(a.notInTree()).toBeFalse();
  });
});
