import { deleteOfflinePgns, getOfflinePgn, putOfflinePgn, sweepOfflinePgns } from './offline-pgn-store';

describe('offline-pgn-store', () => {
  const none = () => new Set<string>();
  const LATER = () => Date.now() + 60 * 60_000;
  afterEach(() => sweepOfflinePgns(none, LATER()));

  it('fasst mehr, als der localStorage überhaupt hätte; gelöscht ist weg', async () => {
    const big = '1. e4 {ö} '.repeat(800_000);   // 8 Mio. Zeichen
    const key = (await putOfflinePgn(big))!;
    expect((await getOfflinePgn(key)) === big).toBeTrue();
    await deleteOfflinePgns([key]);
    expect(await getOfflinePgn(key)).toBeNull();
  });

  it('sweep löscht nur alte Texte ohne Eintrag', async () => {
    const [used, orphan] = [(await putOfflinePgn('a'))!, (await putOfflinePgn('b'))!];
    await sweepOfflinePgns(none);
    expect(await getOfflinePgn(orphan)).withContext('frisch: gehört vielleicht zu einem laufenden Speichern').toBe('b');
    await sweepOfflinePgns(() => new Set([used]), LATER());
    expect([await getOfflinePgn(used), await getOfflinePgn(orphan)]).toEqual(['a', null]);
  });

  it('kein Platz: null statt Fehler', async () => {
    spyOn(IDBObjectStore.prototype, 'put').and.throwError(new DOMException('voll', 'QuotaExceededError'));
    expect(await putOfflinePgn('x')).toBeNull();
  });
});
