import { firstValueFrom } from 'rxjs';
import { dropAccountView, prepareAccountView, showAccountView } from '../../core/account-view';
import { OfflineService } from '../../core/offline.service';
import { getOfflinePgn } from '../../core/offline-pgn-store';
import {
  readRepertoireOfflinePgn, tidyRepertoireOffline, refreshRepertoireOfflinePgn, saveRepertoireOffline, getRepertoireOffline, hasRepertoireOffline, removeRepertoireOffline,
  cachedRepertoires, refreshRepertoireOffline, updateRepertoireOfflineSettings, updateRepertoireOfflineStates, OfflineRepertoire,
} from './repertoire-offline.util';
import { REPERTOIRE_OFFLINE_PREFIX } from '../../core/offline.service';
import { LineStateDto } from './repertoire-training.service';

describe('repertoire-offline.util', () => {
  const st = (lineKey: string, level = 1): LineStateDto =>
    ({ lineKey, level, reps: 1, lapses: 0, dueAt: '2026-07-18T00:00:00Z', lastReviewedAt: null, inPool: true, paused: false });

  const entry = (id: number, name: string): OfflineRepertoire => ({
    meta: { id, name, description: null, kind: 0, fileCount: 1, isPublic: false, useForExtension: false, createdAt: '', updatedAt: '', chessableCourseId: null } as any,
    pgn: '1. e4 *',
    states: [st('a')],
    config: [{ value: 4, unit: 'h' }],
    savedAt: '2026-07-18T00:00:00Z',
  });

  const pgnOf = (id: number) => firstValueFrom(readRepertoireOfflinePgn(id));
  const raw = (id: number) => localStorage.getItem(REPERTOIRE_OFFLINE_PREFIX + id)!;

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('save / has / get / remove roundtrip', async () => {
    expect(hasRepertoireOffline(5)).toBeFalse();
    expect(await saveRepertoireOffline(entry(5, 'Najdorf'))).toBeTrue();
    expect(hasRepertoireOffline(5)).toBeTrue();
    const loaded = getRepertoireOffline(5)!;
    expect(loaded.meta.name).toBe('Najdorf');
    expect(await pgnOf(5)).toBe('1. e4 *');
    expect(loaded.states.length).toBe(1);
    removeRepertoireOffline(5);
    expect(getRepertoireOffline(5)).toBeNull();
  });

  it('cachedRepertoires lists all metas sorted by name, skipping corrupt entries', async () => {
    await saveRepertoireOffline(entry(1, 'Zulu'));
    await saveRepertoireOffline(entry(2, 'Alpha'));
    localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + '99', '{kaputt');
    expect(cachedRepertoires().map(m => m.name)).toEqual(['Alpha', 'Zulu']);
  });

  it('refreshRepertoireOffline replaces pgn + states but keeps meta/config; no-op without copy', async () => {
    await refreshRepertoireOffline(5, '1. d4 *', []);           // keine Kopie → nichts anlegen
    expect(getRepertoireOffline(5)).toBeNull();
    await saveRepertoireOffline(entry(5, 'Najdorf'));
    await refreshRepertoireOffline(5, '1. d4 *', [st('b', 3)]);
    const loaded = getRepertoireOffline(5)!;
    expect(await pgnOf(5)).toBe('1. d4 *');
    expect(loaded.states[0].lineKey).toBe('b');
    expect(loaded.meta.name).toBe('Najdorf');
    expect(loaded.config?.length).toBe(1);
  });

  it('refreshRepertoireOffline mit Einstellungen: Intervalle und Reihenfolge kommen im selben Schreibvorgang mit', async () => {
    await saveRepertoireOffline(entry(5, 'Najdorf'));
    await refreshRepertoireOffline(5, '1. d4 *', [st('b')], { config: [{ value: 2, unit: 'd' }, { value: 1, unit: 'w' }], lineOrder: 'mostTrained' });
    const loaded = getRepertoireOffline(5)!;
    expect(await pgnOf(5)).toBe('1. d4 *');
    expect(loaded.config).toEqual([{ value: 2, unit: 'd' }, { value: 1, unit: 'w' }]);
    expect(loaded.lineOrder).toBe('mostTrained');
    // nur ein Feld übergeben → das andere bleibt; „nichts gewählt“ (null) ist ein Wert und überschreibt
    await refreshRepertoireOffline(5, '1. c4 *', [], { lineOrder: null });
    expect(getRepertoireOffline(5)!.config?.length).toBe(2);
    expect(getRepertoireOffline(5)!.lineOrder).toBeNull();
  });

  it('eine Kopie von vor 0.996.0 hat keine Reihenfolge — lesbar, Feld fehlt', async () => {
    await saveRepertoireOffline(entry(5, 'Najdorf'));
    expect(getRepertoireOffline(5)!.lineOrder).toBeUndefined();
  });

  it('updateRepertoireOfflineSettings zieht nur die übergebenen Felder nach; ohne Kopie oder ohne Felder nichts', async () => {
    updateRepertoireOfflineSettings(5, { lineOrder: 'random' });   // keine Kopie → nichts anlegen
    expect(getRepertoireOffline(5)).toBeNull();
    await saveRepertoireOffline(entry(5, 'Najdorf'));
    const before = localStorage.getItem(REPERTOIRE_OFFLINE_PREFIX + '5');
    updateRepertoireOfflineSettings(5, {});
    expect(localStorage.getItem(REPERTOIRE_OFFLINE_PREFIX + '5')).toBe(before);
    updateRepertoireOfflineSettings(5, { lineOrder: 'random' });
    const loaded = getRepertoireOffline(5)!;
    expect(loaded.lineOrder).toBe('random');
    expect(loaded.config?.length).toBe(1);          // Intervalle unberührt
    expect(await pgnOf(5)).toBe('1. e4 *');
    expect(loaded.states.length).toBe(1);
    expect(loaded.savedAt).toBe('2026-07-18T00:00:00Z');
    updateRepertoireOfflineSettings(5, { config: [{ value: 9, unit: 'h' }] });
    expect(getRepertoireOffline(5)!.config).toEqual([{ value: 9, unit: 'h' }]);
    expect(getRepertoireOffline(5)!.lineOrder).toBe('random');
  });

  it('updateRepertoireOfflineStates only swaps the states', async () => {
    await saveRepertoireOffline(entry(5, 'Najdorf'));
    updateRepertoireOfflineStates(5, [st('x'), st('y')]);
    const loaded = getRepertoireOffline(5)!;
    expect(loaded.states.map(s => s.lineKey)).toEqual(['x', 'y']);
    expect(await pgnOf(5)).toBe('1. e4 *');
  });

  describe('PGN in IndexedDB (#76)', () => {
    const old = (id: number) => { const e = entry(id, 'Alt'); localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + id, JSON.stringify(e)); };

    it('der localStorage hält nur den kleinen Eintrag, zwei große Kurse passen nebeneinander', async () => {
      const big = '1. e4 { Kommentar } '.repeat(200_000);   // 4 Mio. Zeichen
      expect(await saveRepertoireOffline({ ...entry(5, 'A'), pgn: big })).toBeTrue();
      expect(await saveRepertoireOffline({ ...entry(6, 'B'), pgn: big + '*' })).toBeTrue();
      expect(raw(5).length).toBeLessThan(1000);
      expect((await pgnOf(5)) === big && (await pgnOf(6)) === big + '*').toBeTrue();
      expect(new OfflineService().cacheSizeBytes()).toBeGreaterThan(16_000_000);
      removeRepertoireOffline(5); removeRepertoireOffline(6);
    });

    it('eine Kopie von früher ist lesbar und zieht samt Trainingsstand um', async () => {
      old(5);
      expect(await pgnOf(5)).toBe('1. e4 *');
      await tidyRepertoireOffline();
      expect(JSON.parse(raw(5)).pgn).toBeUndefined();
      expect([await pgnOf(5), getRepertoireOffline(5)!.states.length, getRepertoireOffline(5)!.savedAt]).toEqual(['1. e4 *', 1, '2026-07-18T00:00:00Z']);
    });

    it('kommt während des Umzugs eine neuere Fassung, gewinnt sie', async () => {
      old(5);
      const running = tidyRepertoireOffline();
      const { pgn: _old, ...rest } = entry(5, 'Neuer');
      localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + 5, JSON.stringify({ ...rest, pgnKey: 'neuer', pgnChars: 9 }));
      await running;
      expect([getRepertoireOffline(5)!.pgnKey, getRepertoireOffline(5)!.pgnChars]).toEqual(['neuer', 9]);
    });

    it('nimmt IndexedDB nichts an, bleibt die Kopie, wie sie war, und Speichern nutzt den alten Ort', async () => {
      old(5);
      spyOn(IDBObjectStore.prototype, 'put').and.throwError(new DOMException('voll', 'QuotaExceededError'));
      await tidyRepertoireOffline();
      expect(await pgnOf(5)).toBe('1. e4 *');
      expect(await saveRepertoireOffline(entry(6, 'Neu'))).toBeTrue();
      expect(JSON.parse(raw(6)).pgn).toBe('1. e4 *');
      expect(await saveRepertoireOffline({ ...entry(6, 'Neu'), pgn: 'x'.repeat(6_000_000) })).withContext('passt nirgends').toBeFalse();
      expect(await pgnOf(6)).withContext('die frühere Kopie bleibt').toBe('1. e4 *');
    });

    it('eine Bewertung während des Auffrischens geht nicht verloren; der alte Text verschwindet', async () => {
      await saveRepertoireOffline(entry(5, 'A'));
      const before = getRepertoireOffline(5)!.pgnKey!;
      const running = refreshRepertoireOfflinePgn(5, '1. d4 *', { name: 'B', description: null });
      updateRepertoireOfflineStates(5, [st('x', 4)]);
      await running;
      const copy = getRepertoireOffline(5)!;
      expect([copy.meta.name, copy.states[0].level, await pgnOf(5)]).toEqual(['B', 4, '1. d4 *']);
      expect(await getOfflinePgn(before)).toBeNull();
    });

    it('während des Auffrischens entfernt: die Kopie kommt nicht zurück', async () => {
      await saveRepertoireOffline(entry(5, 'A'));
      const running = refreshRepertoireOffline(5, '1. d4 *', []);
      removeRepertoireOffline(5);
      await running;
      expect(hasRepertoireOffline(5)).toBeFalse();
    });

    it('vom Browser weggeräumter Text: null, und das nächste Auffrischen füllt die Kopie wieder', async () => {
      await saveRepertoireOffline(entry(5, 'A'));
      localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + '5', JSON.stringify({ ...getRepertoireOffline(5), pgnKey: 'weg' }));
      expect(await pgnOf(5)).toBeNull();
      await refreshRepertoireOffline(5, '1. c4 *', []);
      expect(await pgnOf(5)).toBe('1. c4 *');
    });

    for (const clear of ['clearAll', 'clearOnLogout'] as const) {
      it(`${clear} löscht auch den Text`, async () => {
        await saveRepertoireOffline(entry(5, 'A'));
        const key = getRepertoireOffline(5)!.pgnKey!;
        new OfflineService()[clear]();
        expect(hasRepertoireOffline(5)).toBeFalse();
        expect(await getOfflinePgn(key)).toBeNull();
      });
    }

    it('„Als Nutzer ansehen“: die PGN liegt nur im Bereich der Ansicht, die eigene Kopie bleibt unberührt', async () => {
      await saveRepertoireOffline(entry(5, 'Eigenes'));
      try {
        prepareAccountView('device');
        expect(showAccountView('device')).toBeTrue();
        expect(hasRepertoireOffline(5)).toBeFalse();
        await saveRepertoireOffline(entry(5, 'Fremdes'));
        expect(JSON.parse(raw(5)).pgn).toBe('1. e4 *');
        new OfflineService().clearAll();
        await tidyRepertoireOffline();
      } finally {
        showAccountView(null);
        dropAccountView('device');
      }
      expect([getRepertoireOffline(5)!.meta.name, await pgnOf(5)]).toEqual(['Eigenes', '1. e4 *']);
    });
  });
});
