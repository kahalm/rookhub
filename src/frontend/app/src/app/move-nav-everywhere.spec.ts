/**
 * Unter jedem Brett dieselbe Zugleiste (`app-move-nav`, DESIGN 5.12). Eine Datei mit eigener Leiste, erkannt am Symbol für
 * „Anfang“ (Material-Symbol oder ⏮), steht in OWN: mit dem fachlichen Grund. Eine neue Leiste ohne Eintrag macht den Test
 * rot, ein Eintrag, der nicht mehr gebraucht wird, ebenfalls.
 *
 * Gelesen werden die Quelltexte wie in board-flip-everywhere.spec.ts.
 */
type Served = { __karma__?: { files?: Record<string, unknown> } };

const START_ICON = /<mat-icon[^>]*>\s*(first_page|skip_previous)\s*<\/mat-icon>|⏮/;

const OWN: Readonly<Record<string, string>> = {
  'src/app/shared/move-nav/move-nav.component.ts': 'die gemeinsame Leiste selbst',

  // ── fachlicher Grund ──
  'src/app/features/ebooks/ebook-reader.component.html': 'blättert durch Diagramme, nicht durch Züge',
  'src/app/features/ebooks/ebook-tree-panel.component.ts': 'Zugbaum ohne „Ende“: es gibt mehrere Fortsetzungen',
  'src/app/features/guess/guess-history-panel.component.ts': 'ohne „Ende“: vor dem eigenen Zug wird nichts verraten',
  'src/app/features/guess/position-filter-dialog.component.ts': 'Zugbaum ohne „vor“ und „Ende“: es gibt mehrere Fortsetzungen',
  'src/app/features/training-videos/training-lesson.component.ts': 'springt im Video zum Sprecher, nicht zum Zug',
  'src/app/features/games/shared-game.component.html': 'acht Knöpfe: „zurück“ und „vor“ groß in der Mitte, Sprünge mit Abstand gegen Fehlgriffe',
  'src/app/features/games/summary/summary-game-board.component.ts': 'gleiche Reihenfolge wie auf der Partieseite',
  'src/app/features/ebooks/ebook-board.component.html': '„Ende“ führt auch aus einer eigenen Nebenlinie in die Partie zurück, „vor“ nicht',
  'src-turnier/app/features/tournaments/live/live-board-study.component.ts': 'folgt der laufenden Partie: „Ende“ ist die Live-Stellung, „vor“ geht auch in die eigene Variante',
  'src/app/features/games/sheet-workbench/sheet-workbench.component.html': 'auch in LeagueHub, dessen Gestaltung ohne Material-Knöpfe auskommt; blättert durch die gelesenen Züge des Formulars',
  'src/app/shared/player-card/game-replay.component.ts': 'auch in LeagueHub, dessen Gestaltung ohne Material-Knöpfe auskommt; Namen in der Sprache der Spielerkarte',
};

/** Hat dieser Quelltext eine eigene Leiste? Kommentare zählen nicht. */
export function hasOwnNav(source: string): boolean {
  return START_ICON.test(source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
}

/** Nur „zurück“ und „vor“ (ohne „Anfang“) neben einem Brett, mit dem Grund. */
const CHEVRONS: Readonly<Record<string, string>> = {
  'src/app/features/courses/calc/calculation.component.html': 'blättert durch Aufgaben, nicht durch Züge',
  'src/app/features/worksheets/worksheet-solve.component.html': 'blättert durch Aufgaben, nicht durch Züge',
  'src/app/features/games/summary/summary-inline-board.component.ts': 'kleines Brett im Text: die Linie hat nur wenige Züge',
  'src/app/features/repertoire/plans/plan-pin-tray.component.ts': 'kleine angepinnte Bretter: für vier Knöpfe ist die Karte zu schmal',
};

/** Ein Brett, neben dem nur Pfeile „zurück“/„vor“ stehen, ohne die gemeinsame Leiste (d16-rk-partieanalyse-eigene-zugleiste)? */
export function hasChevronNav(source: string): boolean {
  const code = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const icon = (name: string) => new RegExp('<mat-icon[^>]*>\\s*' + name + '\\s*</mat-icon>').test(code);
  return /<app-(chess|puzzle|analysis)-board\b/.test(code) && icon('chevron_left') && icon('chevron_right')
    && !/<app-(move|review)-nav\b/.test(code);
}

/** Eigene Leisten ohne Rückfrage am Anfang/Ende: ohne beide Knöpfe oder nicht für Züge. */
const NO_CONFIRM = [
  'src/app/features/ebooks/ebook-reader.component.html', 'src/app/features/ebooks/ebook-tree-panel.component.ts',
  'src/app/features/guess/guess-history-panel.component.ts', 'src/app/features/guess/position-filter-dialog.component.ts',
  'src/app/features/training-videos/training-lesson.component.ts',
];

/** Bretter mit Zugleiste ohne Tippzonen (`app-board-tap`), mit dem Grund. */
const NO_TAP: Readonly<Record<string, string>> = {
  'src/app/features/ebooks/ebook-board.component.html': 'auf dem Brett wird gezogen',
  'src/app/features/games/shared-game.component.html': 'das Brett meldet den Tipp selbst (board-tapnav), ein Zug darauf startet die eigene Variante',
  'src/app/features/games/sheet-workbench/sheet-workbench.component.html': 'auf dem Brett wird gezogen',
  'src/app/features/games/summary/summary-game-board.component.ts': 'auf dem Brett wird gezogen',
  'src/app/features/guess/position-filter-dialog.component.ts': 'auf dem Brett wird gezogen',
  'src/app/features/lines/line-view.component.html': 'das Brett meldet den Tipp selbst (board-tapnav), ein Zug darauf wird eine eigene Variante',
  'src/app/features/puzzles/book-puzzle.component.html': 'auf dem Brett wird gezogen',
  'src/app/features/reconstruct/part-editor.component.ts': 'auf dem Brett wird gezogen',
  'src/app/features/repertoire/deviations/deviation-trainer.component.html': 'auf dem Brett wird gezogen',
  'src/app/features/repertoire/repertoire-trainer.component.html': 'auf dem Brett wird gezogen',
  'src/app/shared/reading/variation-board.component.ts': 'auf dem Brett wird gezogen',
  'src/app/features/training-videos/training-lesson.component.ts': 'keine Zugleiste: das Symbol gehört zum Video',
};

/** Ein Brett mit Zugleiste (`app-review-nav` kapselt sie), aber ohne Tippzonen? */
export function lacksTap(source: string): boolean {
  const code = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return /<app-(chess|puzzle)-board\b/.test(code) && (/<app-(move|review)-nav\b/.test(code) || hasOwnNav(code)) && !/<app-board-tap\b/.test(code);
}

describe('Unter jedem Brett dieselbe Zugleiste (oder begründet eine eigene)', () => {
  it('erkennt eine eigene Leiste, Kommentare zählen nicht', () => {
    expect(hasOwnNav('<button><mat-icon>first_page</mat-icon></button>')).toBeTrue();
    expect(hasOwnNav('<mat-icon class="x">\n skip_previous\n</mat-icon>')).toBeTrue();
    expect(hasOwnNav('<!-- <mat-icon>first_page</mat-icon> --><app-move-nav />')).toBeFalse();
    expect(hasOwnNav('<mat-icon>chevron_left</mat-icon>')).toBeFalse();
    expect(hasOwnNav('<button type="button" class="btn-sec">⏮</button>')).toBeTrue();
    expect(hasOwnNav('/** ⏮: an den Anfang */ <!-- ⏮ --><app-move-nav />')).toBeFalse();
  });

  it('erkennt ein Brett, unter dem nur Pfeile „zurück“ und „vor“ stehen', () => {
    const arrows = '<mat-icon>chevron_left</mat-icon><mat-icon>chevron_right</mat-icon>';
    expect(hasChevronNav('<app-chess-board />' + arrows)).toBeTrue();
    expect(hasChevronNav('<app-chess-board /><app-move-nav />' + arrows)).toBeFalse();
    expect(hasChevronNav('<app-chess-board /><mat-icon>chevron_right</mat-icon>')).toBeFalse();
    expect(hasChevronNav(arrows)).toBeFalse();
  });

  it('erkennt ein Brett mit Zugleiste ohne Tippzonen', () => {
    expect(lacksTap('<app-chess-board /><app-move-nav />')).toBeTrue();
    expect(lacksTap('<app-puzzle-board /><mat-icon>first_page</mat-icon><!-- <app-board-tap /> -->')).toBeTrue();
    expect(lacksTap('<app-puzzle-board /><app-review-nav />')).toBeTrue();
    expect(lacksTap('<app-chess-board /><app-board-tap /><app-move-nav />')).toBeFalse();
    expect(lacksTap('<app-chess-board />')).toBeFalse();
  });

  it('keine eigene Leiste ohne Eintrag, kein überholter Eintrag', async () => {
    const files = (globalThis as Served).__karma__?.files ?? {};
    const urls = Object.keys(files).filter(u => /^\/base\/src[\w-]*\/.+\.(ts|html)$/.test(u) && !u.endsWith('.spec.ts')
      && !u.includes('/environments/changelog'));
    expect(urls.length).withContext('Quelltexte nicht ausgeliefert — files in karma.conf.js?').toBeGreaterThan(500);
    const own: string[] = [], noTap: string[] = [], noConfirm: string[] = [], chevrons: string[] = [];
    await Promise.all(urls.map(async url => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
      const source = await res.text(), file = url.slice('/base/'.length);
      if (hasOwnNav(source)) own.push(file);
      if (hasOwnNav(source) && !(source.includes('appConfirmJump="start"') && source.includes('appConfirmJump="end"'))) noConfirm.push(file);
      if (hasChevronNav(source) && !hasOwnNav(source)) chevrons.push(file);
      if (lacksTap(source)) noTap.push(file);
    }));
    expect(own.filter(f => !OWN[f])).withContext('app-move-nav benutzen oder mit Begründung in OWN eintragen').toEqual([]);
    expect(Object.keys(OWN).filter(f => !own.includes(f))).withContext('hat keine eigene Leiste mehr').toEqual([]);
    expect(chevrons.filter(f => !CHEVRONS[f])).withContext('app-move-nav benutzen oder mit Begründung in CHEVRONS eintragen').toEqual([]);
    expect(Object.keys(CHEVRONS).filter(f => !chevrons.includes(f))).withContext('hat keine eigenen Pfeile mehr').toEqual([]);
    expect(noConfirm.sort()).withContext('Anfang/Ende fragen nach: appConfirmJump (DESIGN 5.12)').toEqual([...NO_CONFIRM].sort());
    expect(noTap.filter(f => !NO_TAP[f])).withContext('app-board-tap über das Brett legen oder mit Begründung in NO_TAP eintragen').toEqual([]);
    expect(Object.keys(NO_TAP).filter(f => !noTap.includes(f))).withContext('hat Tippzonen oder keine Zugleiste mehr').toEqual([]);
  }, 60_000);
});
