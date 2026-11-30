import { DirectoryViewHost, applyStoredView, snapshotView } from './directory-view-state';
import { DirectoryRangePreset, EMPTY_FILTER, TournamentSpeed, rangeFor } from './tournament-directory.model';

/** Eine Leiste wie die der Komponente — nur die Felder, die der gemerkte Zustand traegt. */
function host(): DirectoryViewHost {
  const h: DirectoryViewHost = {
    tab: 'list', rangePreset: 'quarter', filter: { ...EMPTY_FILTER, kinds: [], ageGroups: [], genders: [] },
    placeLabel: '', calendarYear: 2026, calendarMonth: 10, mapColourBy: 'speed', mapView: null,
    speeds: ['Standard', 'Rapid', 'Blitz'] as TournamentSpeed[],
    applyRangePreset(preset: DirectoryRangePreset) {
      h.rangePreset = preset;
      if (preset !== 'custom') Object.assign(h.filter, rangeFor(preset));
    },
  };
  return h;
}

describe('directory-view-state (Golden: zurückgelesen = gemerkt)', () => {
  it('liest einen voll gesetzten Zustand unverändert zurück', () => {
    const a = host();
    a.tab = 'map';
    a.applyRangePreset('custom');
    Object.assign(a.filter, {
      from: '2026-11-01', to: '2026-12-31', federation: 'AUT', speed: 'Rapid', text: 'Open',
      weekendOnly: true, minPlayers: 20, profileId: 3, lat: 47.27, lon: 11.39, radiusKm: 50,
      kinds: ['Team'], ageGroups: ['U12'], genders: ['Female'], adultsOnly: false, hideLeagues: true,
      includeIgnored: true, includeImplausible: true,
    });
    a.placeLabel = '6020 Innsbruck (AT)';
    a.calendarYear = 2026;
    a.calendarMonth = 12;
    a.mapColourBy = 'gender';
    a.mapView = { lat: 47.3, lon: 11.4, zoom: 9, centre: '47.27|11.39|50' };
    const stored = JSON.parse(JSON.stringify(snapshotView(a)));

    const b = host();
    const applied = applyStoredView(b, stored);

    // Bis auf das Suchprofil: das legt erst `applyQueryParams` an, wenn die Liste es noch kennt —
    // hier kommt es als `storedProfileId` zurueck.
    expect(snapshotView(b)).toEqual({ ...stored, profileId: null });
    expect(applied).toEqual({ placeRestored: true, storedProfileId: 3, hasStoredProfile: true });
  });

  it('liest die Vorgabe-Leiste unverändert zurück', () => {
    const a = host();
    a.applyRangePreset('quarter');
    const stored = JSON.parse(JSON.stringify(snapshotView(a)));

    const b = host();
    applyStoredView(b, stored);

    expect(snapshotView(b)).toEqual(stored);
  });

  it('verwirft Werte, die es nicht (mehr) gibt, statt sie als Filter weiterlaufen zu lassen', () => {
    const b = host();
    applyStoredView(b, {
      tab: 'grid', rangePreset: 'decade', speed: 'Bullet', kinds: ['Team', 'Simul'], mapColourBy: 'rainbow',
      mapView: { lat: 95, lon: 0, zoom: 3 }, calendarMonth: 13, calendarYear: 2027, minPlayers: '20',
    });

    const s = snapshotView(b);
    expect([s['tab'], s['rangePreset'], s['speed'], s['kinds'], s['mapColourBy'], s['mapView'], s['minPlayers']])
      .toEqual(['list', 'quarter', null, ['Team'], 'speed', null, null]);
    expect([s['calendarYear'], s['calendarMonth']]).toEqual([2026, 10]);
    expect(applyStoredView(b, null)).toBeNull();
  });

  it('ein gespeichertes „kein Ort“/„alle Tempi“ hebt den bisherigen Stand auf (G3-009)', () => {
    const b = host();
    Object.assign(b.filter, { lat: 47, lon: 11, radiusKm: 50, speed: 'Blitz' });
    b.placeLabel = 'Innsbruck';
    applyStoredView(b, { lat: null, lon: null, radiusKm: null, placeLabel: null, speed: null });

    expect([b.filter.lat, b.filter.lon, b.filter.radiusKm, b.filter.speed, b.placeLabel])
      .toEqual([null, null, null, null, '']);
  });

  it('ein gespeichertes Suchprofil ohne Mittelpunkt behält seine Ortsbeschriftung (Gegenlesung GF-R1)', () => {
    const b = host();
    Object.assign(b.filter, { lat: 47, lon: 11 });
    b.placeLabel = 'Innsbruck';
    applyStoredView(b, { lat: null, lon: null, placeLabel: 'Profil Tirol' });

    expect([b.filter.lat, b.filter.lon, b.placeLabel]).toEqual([null, null, 'Profil Tirol']);
  });

  it('ein alter Zustand ohne diese Schlüssel lässt Ort und Tempo stehen', () => {
    const b = host();
    Object.assign(b.filter, { lat: 47, lon: 11, radiusKm: 50, speed: 'Blitz' });
    applyStoredView(b, { tab: 'list' });

    expect([b.filter.lat, b.filter.lon, b.filter.radiusKm, b.filter.speed]).toEqual([47, 11, 50, 'Blitz']);
  });

  // d12-t-kalender-gemerkter-vormonat: ein gemerkter Monat vor dem Zeitraum (oder dahinter) gilt nicht — der Kalender startet
  // im laufenden Monat statt im alten Oktober.
  describe('gemerkter Kalendermonat', () => {
    beforeEach(() => { jasmine.clock().install(); jasmine.clock().mockDate(new Date(2026, 10, 30, 12)); });
    afterEach(() => jasmine.clock().uninstall());

    it('Vormonat → bleibt beim laufenden Monat; derselbe oder ein späterer Monat im Zeitraum wird übernommen', () => {
      const b = host();
      b.applyRangePreset('quarter');
      b.calendarYear = 2026; b.calendarMonth = 11;
      applyStoredView(b, { rangePreset: 'quarter', calendarYear: 2026, calendarMonth: 10 });
      expect([b.calendarYear, b.calendarMonth]).toEqual([2026, 11]);

      applyStoredView(b, { rangePreset: 'quarter', calendarYear: 2027, calendarMonth: 1 });
      expect([b.calendarYear, b.calendarMonth]).toEqual([2027, 1]);
    });

    it('hinter „bis“ → nicht übernommen; ein eigener Zeitraum in der Vergangenheit behält seinen Monat', () => {
      const b = host();
      b.calendarYear = 2026; b.calendarMonth = 11;
      applyStoredView(b, { rangePreset: 'custom', from: '2026-11-01', to: '2026-12-31', calendarYear: 2027, calendarMonth: 3 });
      expect([b.calendarYear, b.calendarMonth]).toEqual([2026, 11]);

      applyStoredView(b, { rangePreset: 'custom', from: '2026-03-01', to: '2026-05-31', calendarYear: 2026, calendarMonth: 4 });
      expect([b.calendarYear, b.calendarMonth]).toEqual([2026, 4]);
    });
  });
});
