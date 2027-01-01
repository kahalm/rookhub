import { CarriedState, MAX_PACKED, packState, toBase64Url, unpackState } from './kids-move';
import { KidsProgressDto } from './kids-progress.store';

describe('kids-move: Spielstand packen und pruefen', () => {
  const NOW = 1_800_000_000_000;
  const state = (over: Partial<KidsProgressDto> = {}, free: CarriedState['free'] = null): CarriedState => ({
    progress: { levels: [], courses: [], endless: { runs: [], best: 0 }, stars: { done: [], unlocked: [] }, ...over }, free,
  });
  /** Von Hand gebauter Inhalt, wie ihn ein Angreifer schickte. */
  const plain = (value: unknown) => 'p' + toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const empty = [[], [], [0, []], [[], []], 0] as const;

  it('hin und zurueck derselbe Stand — ohne „Von vorn", die Linien nach Id', async () => {
    const packed = await packState(state({
      levels: [{ level: 3, stars: 2, runIndex: 4, runMistakes: 1, runAt: NOW - 5 }],
      courses: [{ bookId: 9, resetAt: NOW - 90, solved: [{ id: 700, at: NOW - 1 }, { id: 42, at: 1 }] }, { bookId: 10, resetAt: 5, solved: [] }],
      endless: { runs: [{ at: NOW - 9, solved: 12, maxRating: 900, firstMistakeRating: null }], best: 30 },
      stars: { done: [1, 2], unlocked: [7] },
    }, { piece: 'N', count: 5 }));
    expect(packed).toMatch(/^d[A-Za-z0-9_-]+$/);
    expect(await unpackState(packed!, NOW)).toEqual(state({
      levels: [{ level: 3, stars: 2, runIndex: 4, runMistakes: 1, runAt: NOW - 5 }],
      courses: [{ bookId: 9, resetAt: 0, solved: [{ id: 42, at: 1 }, { id: 700, at: NOW - 1 }] }],
      endless: { runs: [{ at: NOW - 9, solved: 12, maxRating: 900, firstMistakeRating: null }], best: 30 },
      stars: { done: [1, 2], unlocked: [7] },
    }, { piece: 'N', count: 5 }));
  });

  function bigState(lines: number): CarriedState {
    let at = NOW - lines * 60_000;
    return state({
      levels: Array.from({ length: 40 }, (_, i) => ({ level: i + 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: NOW - i * 7919 })),
      courses: Array.from({ length: Math.ceil(lines / 1000) }, (_, b) => ({
        bookId: b + 1, resetAt: 0,
        solved: Array.from({ length: Math.min(1000, lines - b * 1000) }, (_, i) => ({ id: 500_000 + b * 1000 + i, at: at += 7_000 + Math.floor(Math.random() * 90_000) })),
      })),
    });
  }

  it('Groesse: 40 Stufen und 3 000 Kurs-Linien bleiben unter 25 000 Zeichen', async () => {
    const big = bigState(3000);
    const packed = (await packState(big))!;
    expect(packed.length).toBeLessThan(25_000);
    expect((await unpackState(packed, NOW))!.progress.courses).toEqual(big.progress.courses);
  });

  it('ohne CompressionStream ungepackt; passt es dann nicht, `null` statt eines halben Stands', async () => {
    const saved = window.CompressionStream;
    (window as { CompressionStream?: unknown }).CompressionStream = undefined;
    try {
      const small = (await packState(state({ stars: { done: [1], unlocked: [] } })))!;
      expect(small[0]).toBe('p');
      expect((await unpackState(small))!.progress.stars!.done).toEqual([1]);
      expect(await packState(bigState(60_000))).toBeNull();
    } finally { window.CompressionStream = saved; }
  });

  it('falsche Form oder ueber den Deckeln: gar nichts', async () => {
    const bad: unknown[] = [
      null, 1, {}, [], [2, ...empty], [1, {}, [], [0, []], [[], []], 0], [1, [], [], null, [[], []], 0],
      [1, [[1, 3, 0, 0, 0, 0]], [], [0, []], [[], []], 0],
      [1, Array(1001).fill([1, 3, 0, 0, 0]), [], [0, []], [[], []], 0],
      [1, [], Array(501).fill([1, [], []]), [0, []], [[], []], 0],
      [1, [], [[1, Array(10_001).fill(1), []]], [0, []], [[], []], 0],
      [1, [], [], [0, Array(101).fill([1, 1, 1, null])], [[], []], 0],
      [1, [], [], [0, []], [Array(501).fill(1), []], 0],
      [...[1, ...empty], 'mehr'],
    ];
    for (const value of bad) expect(await unpackState(plain(value))).withContext(JSON.stringify(value).slice(0, 60)).toBeNull();
    for (const text of ['', 'd', 'p', 'x123', 'dAAAA', 'p%00', 'p' + toBase64Url(new Uint8Array([0xff, 0xfe])), 'p' + 'A'.repeat(MAX_PACKED)])
      expect(await unpackState(text)).withContext(text.slice(0, 20)).toBeNull();
    expect(await unpackState(plain([1, ...empty]))).withContext('Gegenprobe').not.toBeNull();
  });

  it('eine kleine Eingabe, die sich riesig auspackt, wird abgebrochen', async () => {
    const bomb = new Blob([new Uint8Array(20_000_000).fill(32)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const text = 'd' + toBase64Url(new Uint8Array(await new Response(bomb).arrayBuffer()));
    expect(text.length).toBeLessThan(MAX_PACKED);
    expect(await unpackState(text)).toBeNull();
  });

  it('Werte ausserhalb der Bereiche fallen einzeln weg, Zeiten aus der Zukunft gelten als unbekannt', async () => {
    const far = NOW + 10 * 86_400_000;
    const got = (await unpackState(plain([1,
      [[1, 3, 2, 0, far], [2, 4, 0, 0, 0], [0, 3, 0, 0, 0], ['1', 3, 0, 0, 0], [5, 1, -1, 0, 9], [6, 2, 3, 1, 9]],
      [[7, [11, 1, -50, 88], [far, 5 - far, 0, 1]], [-1, [1], [1]]],
      [1e9, [[far, 5, 800, null], [9, 5, 800, 700], [10, -5, 800, null], [11, 5, 9999, null], [12, 5, 800, 'x']]],
      [[1, 21, 0, 1.5, '2', 20], [3]],
      ['K', 5],
    ]), NOW))!;
    expect(got.progress.levels).toEqual([
      { level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 0 },
      { level: 5, stars: 1, runIndex: 0, runMistakes: 0, runAt: 0 },
      { level: 6, stars: 2, runIndex: 3, runMistakes: 1, runAt: 9 },
    ]);
    expect(got.progress.courses).toEqual([{ bookId: 7, resetAt: 0, solved: [{ id: 11, at: 1 }, { id: 12, at: 5 }, { id: 50, at: 6 }] }]);
    expect(got.progress.endless).toEqual({ best: 0, runs: [{ at: 9, solved: 5, maxRating: 800, firstMistakeRating: 700 }] });
    expect(got.progress.stars).toEqual({ done: [1, 20], unlocked: [3] });
    expect(got.free).toBeNull();
  });

  it('Namen wie __proto__ im Inhalt richten nichts an', async () => {
    const text = 'p' + toBase64Url(new TextEncoder().encode('[1,[{"__proto__":{"x":1}}],[],[0,[]],[[],[]],0]'));
    expect(await unpackState(text)).toBeNull();
    expect(({} as { x?: number }).x).toBeUndefined();
  });
});
