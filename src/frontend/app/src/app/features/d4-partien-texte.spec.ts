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

  // d16-t-chess-results-schreibweise
  it('chess-results immer klein, in allen Sprachen', async () => {
    for (const lang of SUPPORTED_LANGS) {
      const bad = Object.entries(await load(lang)).filter(([, v]) => /Chess-Results/.test(v)).map(([k]) => k);
      expect(bad).withContext(lang).toEqual([]);
    }
  });

  // d16-k-start-page-home-page: derselbe Ort hieß „start page“ und „home page“.
  it('englisch „home page“, nie „start page“', () => {
    const bad = Object.entries(en).filter(([, v]) => /\bstart(ing)?[ -]?page\b/i.test(v)).map(([k, v]) => `${k} = ${v}`);
    expect(bad).toEqual([]);
    expect(en['app.notFound.home']).toBe('Go to the home page');
    expect(en['book.course.toStart']).toBe('To the home page');
  });

  // d16: Filterwerte und der Lichess-Link standen klein, einzeln neben groß beginnenden Beschriftungen.
  it('Filterwerte „Alle“/„Egal“ und „Auf Lichess öffnen“ beginnen groß (gepflegte Sprachen)', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      for (const key of ['positionGames.any', 'guess.library.anyLanguage', 'guess.library.anyDensity', 'games.masterGame.onLichess']) {
        expect(all[key]).withContext(`${lang} ${key}`).toMatch(/^\p{Lu}/u);
      }
    }
  });

  it('Startseite ohne Emoji in allen Sprachen (DESIGN 3.5)', async () => {
    const bad: string[] = [];
    for (const lang of SUPPORTED_LANGS) {
      for (const [k, v] of Object.entries(await load(lang))) {
        if (k.startsWith('dashboard.') && /\p{Extended_Pictographic}/u.test(v)) bad.push(`${lang} ${k}`);
      }
    }
    expect(bad).toEqual([]);
  });

  // d16-rk-raum-anmerkungskarte-notes-englisch: d15 hatte nur das Analysebrett angeglichen (DESIGN 5.12).
  it('die Anmerkungskarte heißt im Analyseraum wie am Analysebrett', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      expect(all['analysisRoom.notes.title']).withContext(lang).toBe(all['calc.annotate']);
    }
  });

  it('Favoriten: Seitentitel wie der Menüeintrag, englisch nie „loved“', async () => {
    for (const lang of [...FORMAT_LOCALES, 'fr', 'it']) {
      const all = lang === 'en' ? en : await load(lang);
      expect(all['favorites.title']).withContext(lang).toBe(all['nav.favorites']);
    }
    expect(Object.entries(en).filter(([, v]) => /\bloved\b/i.test(v)).map(([k]) => k)).toEqual([]);
  });

  it('Engine-Linien heißen in Partie-Analysen und Aufträgen wie am Analysebrett „Linien“', async () => {
    for (const [lang, variation] of [['de', /variant/i], ['hr', /varijant/i], ['hu', /változat/i]] as const) {
      const all = await load(lang);
      for (const key of ['gameAnalysis.depthLines', 'gameAnalysis.depthLinesOne', 'gameAnalysis.nodesLines', 'gameAnalysis.nodesLinesOne',
        'gameAnalysis.nodes.lines', 'analysisJobs.lines', 'analysisJobs.linesOne', 'analysisJobs.dialog.lines', 'analysisJobs.moreLinesHint',
        'analysisJobs.dialog.costHint', 'analysisJobs.introMore', 'analysisJobs.houseEngineHint', 'analysisJobs.view.done',
        'analysis.slowMultiPvHint', 'games.review.lines', 'admin.engines.lines', 'analysisRoom.engine.levelHint',
        'analysisRoom.engine.shareHint', 'analysisRoom.engine.sharedElsewhere']) {
        expect(all[key]).withContext(`${lang} ${key}`).not.toMatch(variation);
      }
      expect(all['gameAnalysis.nodes.lines']).withContext(lang).toBe(all['analysis.lines']);
    }
  });

  it('Admin: Nachrichten ohne „Thread“, Uploads versprechen nicht nur Ungelesenes', async () => {
    const de = await load('de');
    expect(de['admin.messages.intro']).toBe('Schreibe einem Nutzer; er kann hier antworten.');
    expect(en['admin.messages.intro']).not.toMatch(/thread/i);
    expect(de['admin.uploads.intro']).not.toContain('nicht gelesene');
    expect(en['admin.uploads.intro']).not.toContain('not been read');
  });

  // d16: einzeln stehende Werte und Köpfe neben groß beginnenden Nachbarn.
  it('Auswahlwert, Spaltenköpfe und Legendeneintrag beginnen groß (gepflegte Sprachen)', async () => {
    for (const lang of FORMAT_LOCALES) {
      const all = lang === 'en' ? en : await load(lang);
      for (const key of ['games.edit.sideNone', 'playerCard.thMove', 'playerCard.thGames', 'playerCard.thScore', 'playerCard.thLast', 'trainingGoals.manual.marker']) {
        expect(all[key]).withContext(`${lang} ${key}`).toMatch(/^\p{Lu}/u);
      }
    }
  });

  it('geschütztes Leerzeichen vor der Wertung im Duell und vor dem Gedankenstrich (DESIGN 5.13), alle Sprachen', async () => {
    const nbsp = String.fromCharCode(160);
    for (const lang of SUPPORTED_LANGS) {
      const all = await load(lang);
      for (const key of ['friends.challenges.fromLine', 'friends.challenges.toLine', 'friends.revengeNotifications.solved', 'friends.revengeNotifications.failed']) {
        expect(all[key]).withContext(`${lang} ${key}`).toContain(`${nbsp}{{rating}}`);
      }
      for (const key of ['reconstruct.continuesHint', 'reconstruct.movesHint']) {
        expect(all[key] ?? '').withContext(`${lang} ${key}`).not.toMatch(/ [—–]/);
      }
    }
  });

  it('Schnellstart: je Sprache nur eine Strichform in den Beschreibungen', async () => {
    for (const lang of FORMAT_LOCALES) {
      const text = Object.entries(lang === 'en' ? en : await load(lang)).filter(([k]) => /^app\.qs\.\w+Desc$/.test(k)).map(([, v]) => v).join('');
      expect(new Set(text.match(/[—–]/g) ?? []).size).withContext(lang).toBe(1);
    }
  });

  it('Profil-Ladefehler ohne Ortsangabe: die Geräte-Einstellungen stehen darüber und darunter', async () => {
    expect((await load('de'))['profile.loadFailed']).not.toMatch(/unten|oben/);
    expect(en['profile.loadFailed']).not.toMatch(/below|above/);
  });

  it('Endlos: ein Durchgang heißt „Lauf“ / „run“, nie „Kette“ / „gauntlet“', async () => {
    for (const [lang, word] of [['de', /\bKette/], ['en', /gauntlet|\bchain\b/i], ['hr', /lan(ac|c)/i], ['hu', /gauntlet|lánc/i]] as const) {
      const bad = Object.entries(await load(lang)).filter(([k, v]) => k.startsWith('endless.') && word.test(v)).map(([k]) => k);
      expect(bad).withContext(lang).toEqual([]);
    }
  });

  // Teilübersetzungen: das Wort, das „Diesen Lauf archivieren“ dort schon benutzt; „Kette“/„Herausforderung“ steht
  // nicht mehr für den Lauf (die NÄCHSTE Herausforderung im wonText bleibt).
  it('Endlos: Sieg-Dialog, Verlauf und Leben nennen den Lauf in den Teilübersetzungen beim selben Wort', async () => {
    const words: Record<string, [run: RegExp, old: RegExp]> = {
      ar: [/جولة/, /سلسلة|مسابقة/], cs: [/běh/i, /séri|gauntlet/i], el: [/εκτέλεση/i, /αλυσίδα|αγώνα/i],
      es: [/partida/i, /cadena|desafío/i], fa: [/بازی/, /زنجیر|چالش‌ها/], fr: [/partie/i, /chaîne|gauntlet/i],
      hi: [/रन/, /श्रृंखला|गॉन्टलेट/], id: [/sesi/i, /rantai|gauntlet/i], it: [/sessione/i, /catena|gauntlet/i],
      ja: [/ラン/, /チェーン|ガントレット/], ko: [/기록/, /챌린지|가로막기/], nl: [/sessie/i, /keten|gauntlet/i],
      pl: [/gra|grę/i, /łańcuch|gauntlet/i], pt: [/partida/i, /cadeia|todo o desafio|do desafio/i], ro: [/run/i, /lanț|gauntlet/i],
      ru: [/запуск/i, /цепочк|испытани/i], sv: [/omgång/i, /kedja|gauntlet/i], tr: [/tur/i, /zincir|gauntlet/i],
      uk: [/сесі/i, /ланцюг|гаунтлет/i], vi: [/lần chơi/i, /chuỗi|toàn bộ thử thách|của thử thách/i], zh: [/局/, /挑战赛|挑战已/],
    };
    expect(Object.keys(words).sort()).toEqual(SUPPORTED_LANGS.filter(l => !(FORMAT_LOCALES as readonly string[]).includes(l)).sort());
    for (const [lang, [run, old]] of Object.entries(words)) {
      const all = await load(lang);
      for (const key of ['endless.gameOver.archiveRun', 'endless.gameOver.wonSubtitle']) expect(all[key]).withContext(`${lang} ${key}`).toMatch(run);
      // Erst der Teil vor dem Gedankenstrich sagt, WAS geschafft ist; danach folgt „starte einen neuen Lauf“.
      expect(all['endless.gameOver.wonText'].split(/[—–]/)[0]).withContext(`${lang} wonText`).toMatch(run);
      for (const key of ['endless.gameOver.wonText', 'endless.gameOver.wonSubtitle', 'endless.config.curveHint', 'endless.config.livesHint']) {
        expect(all[key] ?? '').withContext(`${lang} ${key}`).not.toMatch(old);
      }
    }
  });

  it('eine Form je Begriff: Themen, Bedenkzeit, RookHub-Server, „In Kurs umwandeln“', async () => {
    const de = await load('de');
    const hu = await load('hu');
    expect([de['endless.game.showTags'], de['endless.game.hideTags']]).toEqual(['Themen anzeigen', 'Themen ausblenden']);
    expect([en['endless.game.showTags'], en['endless.game.hideTags']]).toEqual(['Show themes', 'Hide themes']);
    for (const [all, word] of [[de, /\bTemp[oi]\b/], [en, /\bspeeds?\b/i], [hu, /tempó|időkontroll/i]] as const) {
      const bad = Object.entries(all).filter(([k, v]) => /^(repertoire\.holes\.|analysis\.explorer\.filters$|positionGames\.hint\.lichess$)/.test(k) && word.test(v)).map(([k]) => k);
      expect(bad).toEqual([]);
    }
    // Blitz/Schnellschach/Klassisch heißt überall „Bedenkzeit“, auch in der Filterleiste der Spielerkarte.
    expect(de['playerCard.speedGroup']).toBe('Bedenkzeit der Online-Partien');
    expect(Object.entries(de).filter(([, v]) => /Zeitformat/i.test(v)).map(([k]) => k)).toEqual([]);
    for (const all of [de, en]) {
      expect(all['repertoire.holes.introLocal']).toContain(all['repertoire.holes.sourceLocal']);
      expect(all['repertoire.holes.help'] + all['repertoire.holes.localHint']).not.toMatch(/\b(lokale\w*|local)\b/i);
    }
    expect(de['repertoire.list.convertToCourse']).toBe('In Kurs umwandeln');
    expect(en['repertoire.list.convertToCourse']).toBe('Convert to course');
  });

  it('Teilen-Seite spricht durchgehend vom Bild, nicht vom Foto', async () => {
    for (const [lang, word] of [['de', /Foto/], ['en', /photo/i], ['hr', /fotograf/i], ['hu', /fotó/i]] as const) {
      expect((await load(lang))['shareImage.noFile']).withContext(lang).not.toMatch(word);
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
