import { HttpErrorResponse } from '@angular/common/http';
import { importSummary, mineCopyText, isTransientError, loadErrorText, normalizeResult, reasonText, scanAvailability, scanTitle, sheetPgn, sheetPgnFileName, shortDateTime, uploadErrorText, yearOf, presetYear, waitClock } from './club-format';
import { ScoresheetStatus } from './club.models';

describe('club-format', () => {
  it('scanTitle: vor dem Einlesen „Formular vom …“, fehlender Name „unbekannt“, nie „? – ?“ (d12-l-formular-fragezeichen-platzhalter)', () => {
    expect(scanTitle({ white: 'Ackermann', black: 'Brunner' })).toBe('Ackermann – Brunner');
    expect(scanTitle({ white: 'Ackermann', black: null })).toBe('Ackermann – unbekannt');
    expect(scanTitle({ white: null, black: null, createdAt: '2026-11-30T14:05:00' })).toMatch(/^Formular vom 30\.11\., \d\d:05$/);
    expect(scanTitle({ white: null, black: null })).toBe('Formular (noch nicht gelesen)');
  });

  it('Zusammenfassung des Imports: übernommen, mit dem Vereinsnamen, schon da, abgelehnt, abgeschnitten', () => {
    expect(importSummary({ added: 3, anonymized: 2, duplicates: 1, truncated: false, ids: [], failed: [{ index: 4, white: null, black: null, reason: 'illegal' }] }, 'Testdorf'))
      .toBe('3 Partien übernommen (2 mit „Testdorf“), 1 schon da, 1 nicht übernommen.');
    expect(importSummary({ added: 1, anonymized: 0, duplicates: 0, truncated: true, ids: [1], failed: [] }))
      .toContain('1 Partie übernommen. Es wurden nur die ersten 500');
  });

  it('Zusammenfassung nennt die Kopie in „Meine Partien“ — ein Fehlschlag ist ein Hinweis, kein Fehler des Imports (0.970.0)', () => {
    const base = { added: 1, anonymized: 0, duplicates: 0, truncated: false, ids: [1], failed: [] };
    expect(importSummary(base)).toBe('1 Partie übernommen.');
    expect(importSummary({ ...base, mine: { added: 1, present: 0, missing: 0 } })).toBe('1 Partie übernommen. Auch in deinen Partien gespeichert.');
    expect(importSummary({ ...base, mine: { added: 0, present: 1, missing: 0 } })).toContain('Sie war schon in deinen Partien.');
    expect(importSummary({ ...base, mine: { added: 0, present: 0, missing: 1 } }))
      .toContain('In deine Partien ließ sie sich nicht legen — in der Vereins-Datenbank ist alles gespeichert.');
    expect(mineCopyText({ added: 2, present: 1, missing: 0 })).toBe('2 auch in deinen Partien gespeichert, 1 waren schon dort.');
    expect(mineCopyText({ added: 1, present: 0, missing: 2 })).toContain('2 von 3 ließen sich nicht in deine Partien legen');
  });

  it('jeder Grund des Servers hat einen Satz', () => {
    for (const r of ['noLeaguePlayer', 'onlyOwnClub', 'notFound', 'fromPosition', 'illegal', 'noMoves', 'tooLong', 'duplicate', 'empty', 'tooLarge', 'shareLimit']) {
      expect(reasonText(r)).not.toBe('Nicht übernommen.');
    }
    expect(reasonText('onlyOwnClub')).toContain('eigenen Vereins');
    // 1.033.1: die schon vorhandene Partie mit Nummer
    expect(reasonText('duplicate', 268)).toBe('Schon vorhanden als Partie 268.');
    expect(reasonText('duplicate', null)).toBe('Diese Partie ist schon in der Vereins-Datenbank.');
    expect(importSummary({ added: 0, duplicates: 1, anonymized: 0, truncated: false, ids: [], failed: [], duplicateOf: [{ index: 1, id: 268 }] }))
      .toBe('0 Partien übernommen, 1 schon vorhanden (als Partie 268).');
    expect(importSummary({ added: 0, duplicates: 2, anonymized: 0, truncated: false, ids: [], failed: [],
      duplicateOf: [{ index: 1, id: 268 }, { index: 2, id: 270 }] })).toContain('2 schon vorhanden (als Partien 268, 270)');   // kein fester Vereinsname mehr (0.698.0)
    expect(importSummary({ added: 2, duplicates: 0, anonymized: 2, truncated: false, ids: [], failed: [], remembered: 1 }))
      .toContain('1 Namens-Zuordnung gemerkt');
  });

  it('Einlesen gesperrt: nennt, ab wann es wieder geht', () => {
    const s: ScoresheetStatus = { available: true, dailyLimit: 1, usedToday: 1, nextAllowedAt: '2026-09-29T08:00:00Z', languages: [] };
    const r = scanAvailability(s, new Date('2026-09-28T10:00:00Z'));
    expect(r.ok).toBeFalse();
    expect(r.text).toContain('das nächste ab');
    expect(r.text).toContain('Eines je 24 Stunden');
    expect(scanAvailability({ ...s, dailyLimit: 10, usedToday: 3 }).text).toContain('10 je 24 Stunden (heute: 3 von 10)');
    expect(scanAvailability({ ...s, usedToday: 0, blocked: 'anonDailyLimit' }).ok).toBeFalse();
    const failed = scanAvailability({ ...s, usedToday: 0, blocked: 'failedLimit' }, new Date('2026-09-28T10:00:00Z'));
    expect(failed.ok).toBeFalse();
    expect(failed.text).toMatch(/fünf Fotos nicht lesen.*wieder ab /);
    expect(scanAvailability({ ...s, usedToday: 0 }).ok).toBeTrue();
    expect(scanAvailability({ ...s, unlimited: true }).ok).toBeTrue();
    expect(scanAvailability({ ...s, available: false }).text).toContain('nicht eingerichtet');
  });

  it('Absagen beim Hochladen', () => {
    expect(uploadErrorText(new HttpErrorResponse({ status: 400, error: { reason: 'dailyLimit' } }))).toContain('Tageslimit');
    expect(uploadErrorText(new HttpErrorResponse({ status: 400, error: { reason: 'anonDailyLimit' } }))).toContain('morgen');
    expect(uploadErrorText(new HttpErrorResponse({ status: 400, error: { reason: 'failedLimit' } }))).toContain('fünf Fotos nicht lesen');
    expect(uploadErrorText(new HttpErrorResponse({ status: 403 }))).toContain('Berechtigung');
    // A6-020: die 413 des Frontend-nginx (HTML, ohne reason) ist „zu groß", nicht „hat nicht geklappt (HTTP 413)".
    expect(uploadErrorText(new HttpErrorResponse({ status: 413, error: '<html>413 Request Entity Too Large</html>' }))).toBe('Das Foto ist zu groß.');
  });

  it('Jahr aus gelesenen Datumsangaben, Ergebnis in PGN-Form', () => {
    const now = new Date('2026-09-28');
    expect(yearOf('2026-06-05', now)).toBe(2026);
    expect(yearOf('5.6.26', now)).toBe(2026);
    expect(yearOf('Juni 2019', now)).toBe(2019);
    expect(yearOf('2099', now)).toBeNull();
    expect(yearOf(null, now)).toBeNull();
    // Vorbelegung mit starkem Hang zu heuer (0.655.0): heuer/Vorjahr bleiben, älter oder fehlt → heuer + was gelesen wurde
    expect(presetYear('2026-06-05', now)).toEqual({ year: 2026, read: null });
    expect(presetYear('12.12.2025', now)).toEqual({ year: 2025, read: null });
    expect(presetYear('2016', now)).toEqual({ year: 2026, read: 2016 });
    expect(presetYear(null, now)).toEqual({ year: 2026, read: null });
    expect(normalizeResult('½-½')).toBe('1/2-1/2');
    expect(normalizeResult('1 - 0')).toBe('1-0');
    expect(normalizeResult('?')).toBe('*');
  });

  it('PGN einer geprüften Partie: Kopf, nummerierte Züge, Zeilen bis 80 Zeichen, Dateiname', () => {
    const g = { moves: ['e4', 'c5', 'Nf3', 'd6'], white: 'Oberschmid, Patrik', black: 'Hengl "Phil"', result: '1/2-1/2', event: null, year: 2025 };
    expect(sheetPgn(g)).toBe('[Event "?"]\n[Site "?"]\n[Date "2025.??.??"]\n[Round "?"]\n[White "Oberschmid, Patrik"]\n'
      + '[Black "Hengl \\"Phil\\""]\n[Result "1/2-1/2"]\n\n1. e4 c5 2. Nf3 d6 1/2-1/2\n');
    const long = sheetPgn({ ...g, moves: Array.from({ length: 60 }, (_, i) => i % 2 ? 'Nf6' : 'Nf3'), result: 'x', year: null });
    expect(long).toContain('[Date "????.??.??"]');
    expect(long.trimEnd().endsWith(' *')).toBeTrue();
    expect(long.split('\n').every(l => l.length <= 80)).toBeTrue();
    expect(sheetPgnFileName(g)).toBe('Oberschmid_HenglPhil_2025.pgn');
    expect(sheetPgnFileName({ ...g, white: null, year: null })).toBe('Partie_HenglPhil.pgn');
  });

  it('Datum und Uhrzeit aus der API (ohne Zone = UTC) in Ortszeit', () => {
    const d = new Date(Date.UTC(2026, 8, 28, 8, 52));
    const two = (n: number) => String(n).padStart(2, '0');
    expect(shortDateTime('2026-09-28T08:52:00')).toBe(`${two(d.getDate())}.${two(d.getMonth() + 1)}., ${two(d.getHours())}:${two(d.getMinutes())}`);
    expect(shortDateTime(null)).toBe('');
  });

  // UX-034: Klartext statt „Fehler 500." — und nur 0/502/503/504 gelten als vorübergehend.
  it('Ladefehler: Klartext je Art, vorübergehend nur bei 0/502/503/504', () => {
    for (const st of [0, 502, 503, 504]) {
      expect(isTransientError(new HttpErrorResponse({ status: st }))).withContext(String(st)).toBeTrue();
      expect(loadErrorText(new HttpErrorResponse({ status: st }))).toBe('Der Server ist gerade nicht erreichbar.');
    }
    for (const st of [400, 403, 404, 429, 500]) expect(isTransientError(new HttpErrorResponse({ status: st }))).withContext(String(st)).toBeFalse();
    expect(isTransientError(new Error('x'))).toBeFalse();
    expect(loadErrorText(new HttpErrorResponse({ status: 500 }))).toBe('Der Server hatte ein Problem (500). Bitte gleich noch einmal versuchen.');
    expect(loadErrorText(new HttpErrorResponse({ status: 429 }))).toContain('in einer Minute');
    // Nacharbeit UX-034: 403 ist kein „Problem des Servers" — Status-Abruf und Formular-Korrektur sagten das sonst.
    expect(loadErrorText(new HttpErrorResponse({ status: 403 }))).toBe('Dafür fehlt dir die Berechtigung (Vereinsmitglieder).');
    expect(loadErrorText(new Error('kaputt'))).toBe('Beim Laden ist etwas schiefgegangen.');
  });
});

describe('club-format: waitClock (a1-l-formular-wartezeit)', () => {
  it('Minuten:Sekunden, ab einer Stunde mit Stunden, ab einem Tag in Worten', () => {
    expect(waitClock(7)).toBe('0:07');
    expect(waitClock(62 * 60 + 5)).toBe('1:02:05');
    expect(waitClock(23 * 3600 + 59 * 60 + 59)).toBe('23:59:59');
    // b1-l-formular-wartezeit-umbruch: geschützte Leerzeichen zwischen Zahl und Einheit, nur vor der Stundenangabe ein Umbruch
    expect(waitClock(42 * 3600 + 18 * 60)).toBe('seit\u00A01\u00A0Tag 18\u00A0Std.');
    expect(waitClock(48 * 3600)).toBe('seit\u00A02\u00A0Tagen');
    expect(waitClock(-3)).toBe('0:00');
  });
});
