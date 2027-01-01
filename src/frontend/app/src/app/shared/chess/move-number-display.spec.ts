import { SUPPORTED_LANGS } from '../../core/locale.service';

/**
 * Wache zu DESIGN 5.14: Zugnummern stehen in der Anzeige ohne Leerzeichen („1.e4“, „1…e5“) und kommen aus
 * `move-number.ts`. Gemeldet wird eine Quelltextzeile, die Nummer und Zug von Hand mit Leerzeichen oder drei Punkten
 * verbindet — als Template-Literal, mit `+` oder in einer Vorlage — und deren Zug-Teil nach einem Zug heißt (san, move, mv);
 * Aufzählungen wie „1. Titel“ bleiben frei. Wer PGN schreibt, steht mit Grund in `PGN`.
 *
 * Die Quelltexte liefert karma.conf.js aus (wie in `i18n-usage.spec.ts`).
 */
type Served = { __karma__?: { files?: Record<string, unknown> } };

/** Hier gilt der PGN-Standard „1. e4“ / „1... e5“. */
const PGN: readonly string[] = [
  'src/app/features/analysis/analysis-game-pgn.ts',             // PGN der Partie
  'src/app/features/ebooks/ebook-board.util.ts',                // ebookGamePgn
  'src/app/features/ebooks/ebook-tree.util.ts',                 // movetext für das Repertoire
  'src/app/features/ebooks/ebook-tree-panel.component.ts',      // Name des gespeicherten Repertoires (PGN-Kopf Black)
  'src/app/features/repertoire/repertoire-line-pgn.util.ts',    // PGN der Linie
  'src-leaguehub/app/core/club-format.ts',                      // sheetPgn
];

const MOVE = String.raw`[^{}]*(?:\b(?:san|mv|move)\b|San\b|Move\b)`;
const BAD: readonly RegExp[] = [
  new RegExp(String.raw`\$\{[^{}]*\}(?:\. |\.\.\. ?|… )\$\{` + MOVE),          // Literal: Nummer, „. “ oder „...“, Zug
  new RegExp(String.raw`\?\s*'\.'\s*:\s*'(?:…|\.\.\.)'\}\s+\$\{` + MOVE),        // Literal: Punkt oder „…“ nach Farbe, Leerzeichen, Zug
  /'\. '\s*:\s*'(?:… |\.\.\. ?)'|'(?:… |\.\.\. ?)'\s*:\s*'\. '/,              // w ? '. ' : '… '
  /\?\s*'\.'\s*:\s*'\.\.\.'|\?\s*'\.\.\.'\s*:\s*'\.'/,                     // w ? '.' : '...'
  new RegExp(String.raw`\+\s*'(?:\. |… |\.\.\. ?)'\s*\+\s*\(?` + MOVE),          // no + '. ' + san
  new RegExp(String.raw`\}\}(?:\.(?:\.\.)?|…)(?:&nbsp;|\s)\s*\{\{` + MOVE),         // {{ no }}. {{ san }}
];

/** Kommentare weg (Zeilenumbrüche bleiben, damit die Zeilennummer stimmt). */
function code(source: string): string {
  const blank = (c: string) => c.replace(/[^\n]/g, ' ');
  return source.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank).replace(/(^|\s)\/\/.*$/gm, blank);
}

function findings(source: string): string[] {
  return code(source).split('\n').flatMap((line, i) => BAD.some(re => re.test(line)) ? [`${i + 1}: ${line.trim()}`] : []);
}

/** Zug mit „1. “/„1... “ davor — nur in Texten ohne PGN-Kopf. */
const OLD_IN_TEXT = /\b\d+(?:\. |… |\.\.\. ?)(?:[A-ZÁÉÍÓÖÚ]?[a-h]?[1-8]?x?[a-h][1-8]|O-O|0-0)/;

describe('Zugnummern in der Anzeige (Wache, DESIGN 5.14)', () => {
  it('erkennt die alten Schreibweisen und lässt Aufzählungen und Kommentare in Ruhe', () => {
    for (const bad of [
      'out.push(`${n}. ${san}`);', 'out.push(`${n}... ${m.san}`);', 'return `${n}...${g.nextSan}`;', 'x = `${n}… ${san}`;',
      "`${no}${white ? '.' : '…'} ${localizeSan(p.san)}`", "no + (white ? '. ' : '… ')", "n + (white ? '.' : '...')",
      "out.push(moveNo + '. ' + mv.san);", '<span>{{ m.no }}.&nbsp;{{ m.white | san }}</span>', '{{ c.no }}… {{ c.san }}',
    ]) expect(findings(bad).length).withContext(bad).toBe(1);
    for (const ok of [
      '`${g.chapterNo}. ${g.chapterTitle}`', '`${n}.${san}`', '`${n}…${san}`', '{{ $index + 1 }}. {{ h }}', '// `${n}. ${san}`',
      '/** no + ". " + san, `${n}. ${san}` */', "label + '. ' + ('shortcuts.change' | translate)", '{{ r.no }}.{{ r.white | san }}',
      "`${no}${white ? '.' : '…'} ${shortClock(s)}`",
    ]) expect(findings(ok)).withContext(ok).toEqual([]);
  });

  it('Beispielzüge in den Sprachdateien stehen ohne Leerzeichen; Beispiele mit PGN-Kopf bleiben PGN', async () => {
    const found: string[] = [];
    for (const lang of SUPPORTED_LANGS) {
      const res = await fetch(`/i18n/${lang}.json`);
      expect(res.ok).withContext(lang).toBeTrue();
      for (const line of (await res.text()).split('\n')) if (OLD_IN_TEXT.test(line) && !line.includes('[Event')) found.push(`${lang}: ${line.trim()}`);
    }
    expect(found).toEqual([]);
  });

  it('keine Anzeige-Stelle aller fünf Oberflächen baut „1. e4“ oder „1... e5“', async () => {
    const urls = Object.keys((globalThis as Served).__karma__?.files ?? {})
      .filter(u => /^\/base\/src[\w-]*\/.+\.(ts|html)$/.test(u) && !/\.(spec|fixture)\.ts$/.test(u) && !u.includes('/environments/changelog'));
    expect(urls.length).withContext('Quelltexte aus karma.conf.js').toBeGreaterThan(500);
    const found = (await Promise.all(urls.map(async url => {
      const path = url.replace('/base/', '');
      if (PGN.includes(path)) return [];
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return findings(await res.text()).map(f => `${path}:${f}`);
    }))).flat();
    expect(found).withContext('numberedMove/numberedLine aus shared/chess/move-number.ts benutzen (PGN: Liste oben)').toEqual([]);
  }, 60_000);
});
