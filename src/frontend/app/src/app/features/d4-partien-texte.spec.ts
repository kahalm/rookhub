import { FORMAT_LOCALES, SUPPORTED_LANGS } from '../core/locale.service';

/**
 * Design-Runde d4 · Partien/Texte (DESIGN 6, 5.13): Prüfungen über Sprachdateien und Quelltexte, die keiner einzelnen
 * Komponente gehören. Sprachdateien liefert Karma unter /i18n/, Quelltexte über `__karma__.files` (wie
 * core/date-format-usage.spec.ts).
 */
type Flat = Record<string, string>;
type Served = { __karma__?: { files?: Record<string, unknown> } };

function flatten(obj: unknown, prefix = '', out: Flat = {}): Flat {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') flatten(v, key, out);
      else out[key] = String(v);
    }
  }
  return out;
}

async function load(lang: string): Promise<Flat> {
  for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
    const res = await fetch(url);
    if (res.ok) return flatten(await res.json());
  }
  throw new Error(`${lang}.json nicht ladbar`);
}

async function source(suffix: string): Promise<string> {
  const served = (globalThis as Served).__karma__?.files ?? {};
  const url = Object.keys(served).find(u => u.endsWith(suffix));
  expect(url).withContext(`${suffix} wird von Karma nicht ausgeliefert`).toBeDefined();
  return (await fetch(url!)).text();
}

/** Eigennamen und Abkürzungen, die im Englischen groß bleiben. */
const PROPER = new Set(['RookHub', 'Lichess', 'Lc0', 'Stockfish', 'Chessable', 'Discord', 'FIDE', 'PGN', 'FEN', 'Elo',
  'ChessBase', 'KidHub', 'LeagueHub', 'ClubHub', 'Maia', 'Woodpecker', 'Chess.com', 'API', 'PWA', 'APK', 'QR', 'EPUB',
  'PDF', 'I', 'ID', 'GitHub', 'Android', 'iOS', 'OK', 'Esc', 'E-Book', 'E-Books']);

/** Wörter nach dem ersten, die groß geschrieben sind und kein Eigenname — Title Case. */
function titleCaseWords(v: string): string[] {
  const words = v.match(/[A-Za-z][\w’'.-]*/g) ?? [];
  return words.slice(1).filter(w => /^[A-Z]/.test(w) && !PROPER.has(w));
}

describe('Design-Runde d4 · Partien/Texte', () => {
  let en: Flat;
  beforeAll(async () => { en = await load('en'); });

  // d4-rk-en-title-case-labels [d3 nicht behoben]: 0.807.0 hatte nur die Puzzle- und Endlos-Schlüssel umgestellt, kein
  // Test hielt die übrigen fest. Menüeinträge, Startseiten-Links und Knopf-/Link-Schlüssel stehen in Satzschreibung.
  it('englische Menüeinträge, Startseiten-Links und Knöpfe in Satzschreibung (DESIGN 6)', () => {
    expect(en['dashboard.puzzles.solve']).toBe('Solve puzzles');
    expect(en['nav.puzzleHistory']).toBe('Puzzle history');
    expect(en['nav.trainingGoals']).toBe('Training goals');
    expect(en['repertoire.dialog.chessableCourseId']).toBe('Chessable course ID');
    expect(en['legal.privacy.link']).toBe('Privacy policy');
    // Seitentitel darf Title Case behalten.
    expect(en['legal.privacy.title']).toBe('Privacy Policy');
    const isLabel = (k: string) => /^(nav|dashboard)\.|(^|\.)(actions|button|menu|label|link)(\.|$)/.test(k);
    const bad = Object.entries(en)
      .filter(([k, v]) => isLabel(k) && v.length <= 40 && !/[.?!]$/.test(v) && titleCaseWords(v).length > 0)
      .map(([k, v]) => `${k} = ${v}`);
    expect(bad).toEqual([]);
  });

  it('Umschalter des Stellungsfilters beginnen groß (gepflegte Sprachen)', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      for (const key of ['guess.tree.onlyPlayable', 'guess.tree.all']) expect(all[key]).withContext(`${lang} ${key}`).toMatch(/^[A-Z]/);
    }
  });

  // d4-rk-en-analyse-analyze-uneinheitlich: dieselbe Aktion hieß „Analyse game“ und „Analyze“. Britisch wie die Mehrheit.
  it('englisch durchgehend britisch „analyse/analysed“ (Platzhalter ausgenommen)', () => {
    const bad = Object.entries(en)
      .filter(([, v]) => /analyz/i.test(v.replace(/\{\{[^}]*\}\}/g, '')))
      .map(([k, v]) => `${k} = ${v}`);
    expect(bad).toEqual([]);
    expect(en['dashboard.analysis.subtitle']).toBe('Analyse a position');
    expect(en['solver.actions.analyze']).toBe('Analyse');
  });

  // d15-rk-en-amerikanische-schreibweise u. a. (DESIGN 6): „Customize“, „Favorites“, „Color“ standen neben „Analyse“ und „centre“.
  it('englisch britisch: favourite, colour, customise, visualisation, organiser, catalogue', () => {
    const bad = Object.entries(en)
      .filter(([, v]) => /favorit|\bcolor|customiz|visualiz|organiz|catalog(?!ue)/i.test(v.replace(/\{\{[^}]*\}\}|<[^>]*>/g, '')))
      .map(([k, v]) => `${k} = ${v}`);
    expect(bad).toEqual([]);
  });

  // d15-rk-en-sign-in-statt-log-in, d15-rk-en-logout-log-out u. a. (DESIGN 6, Glossar): eine Form für An- und Abmelden.
  it('englisch „Log in“ / „Log out“, nie „Sign in“ / „Logout“', () => {
    const bad = Object.entries(en)
      .filter(([, v]) => /\bsign(ed|ing|s)?[ -](in|out)\b|\blogout\b/i.test(v.replace(/\{\{[^}]*\}\}/g, '')))
      .map(([k, v]) => `${k} = ${v}`);
    expect(bad).toEqual([]);
    expect(en['nav.login']).toBe('Log in');
    expect(en['nav.logout']).toBe('Log out');
    expect(en['ebooks.anonymous.signIn']).toBe(en['nav.login']);
    expect(en['guess.library.requestNeedsLogin']).toBe('Log in to request');
  });

  // d15-rk-en-weekly-weekly-post, d15-t-en-follow-track, d15-t-en-entries-players: eine Form je Begriff.
  it('englisch eine Form je Begriff: „Weekly post“, „follow“, „players“', () => {
    for (const key of ['nav.weekly', 'weekly.title', 'dashboard.weekly.title', 'admin.menu.items.weekly']) {
      expect(en[key]).withContext(key).toBe('Weekly post');
    }
    const track = Object.entries(en).filter(([k, v]) => (k.startsWith('turnier.history.track.') || k === 'turnier.history.help') && /track/i.test(v)).map(([k]) => k);
    expect(track).toEqual([]);
    for (const key of ['tournamentDirectory.minPlayers', 'tournamentDirectory.profile.minPlayers']) {
      expect(en[key]).withContext(key).toMatch(/players$/);
    }
  });

  // d15: common.reset beschriftet auch „Filter zurücksetzen“ und das Analysebrett — nicht „neu anfangen“ / „nochmal“.
  it('„Zurücksetzen“ in den Teilübersetzungen neutral, nicht „neu beginnen“', async () => {
    const expected: Flat = { it: 'Azzera', nl: 'Resetten', id: 'Atur ulang', pt: 'Repor', es: 'Restablecer' };
    for (const [code, text] of Object.entries(expected)) expect((await load(code))['common.reset']).withContext(code).toBe(text);
  });

  it('Chessable-Zeit: der Leerhinweis nennt RepCheck in jeder Sprache', async () => {
    for (const code of SUPPORTED_LANGS) expect((await load(code))['trainingGoals.chessable.none']).withContext(code).toContain('RepCheck');
  });

  it('ungarisch heißt die Punktepartie überall „pontjátszma“', async () => {
    const bad = Object.entries(await load('hu')).filter(([, v]) => /pontjáték/i.test(v)).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  // d4-rk-beschriftung-uhr-symbol-hinweis: der Leerhinweis schickte zu einem Uhr-Symbol, das es am Brett nicht gibt —
  // die Aktion steht im ⋮ der Stellung.
  it('Analyse-Aufträge: Leerhinweis und Hilfe nennen das ⋮ der Stellung statt eines Uhr-Symbols (de/en/hr/hu)', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      for (const key of ['analysisJobs.emptyHint', 'help.s.analysis.p.1']) {
        expect(all[key]).withContext(`${lang} ${key}`).toContain('⋮');
        expect(all[key]).withContext(`${lang} ${key}`).not.toMatch(/clock|Uhr-Symbol|ikon\w* sata|óra ikon/i);
      }
      expect(all['analysisJobs.emptyHint']).withContext(lang).toContain(all['analysis.queueBackground']);
    }
  });

  // d4-rk-games-engine-hinweis-jargon u. a.: die Partienliste nutzte den Punktepartie-Text („eingeworfene Partien“).
  it('Partienliste ohne Engine: eigener Satz, nennt die Genauigkeit, kein Punktepartie-Fachwort (de/en/hr/hu)', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      const t = all['games.listNoEngine'];
      expect(t).withContext(lang).toBeTruthy();
      expect(t).withContext(lang).not.toBe(all['guess.upload.noEngine']);
      expect(t).withContext(lang).toContain(' —');
    }
    expect(en['games.listNoEngine']).toContain('Accuracy');
    expect(en['games.listNoEngine']).not.toContain('added games');
  });

  // d4-rk-dashboard-prozent-rundung: die Trefferquote stand im Puzzle-Löser ganzzahlig („79%“), auf Startseite,
  // Statistik und im Freundesvergleich mit einer Nachkommastelle („78.6%“).
  it('Puzzle-Löser: Trefferquote mit höchstens einer Nachkommastelle wie Startseite und Statistik', async () => {
    const html = await source('/features/puzzles/puzzle.component.html');
    expect(html).toContain('stats.accuracy | pct:1');
    expect(html).not.toMatch(/stats\.accuracy \| pct \}\}/);
  });
});
