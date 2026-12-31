/**
 * Jedes Brett aller fünf Oberflächen lässt sich drehen (Nutzerwunsch 2026-12-23): entweder ist der gemeinsame Knopf
 * „Brett drehen“ in der Brettzeile an (app-board-tools; app-chess-board/app-puzzle-board von sich aus,
 * app-analysis-board mit [flippable]="true"), oder die Stelle steht in EXCEPTIONS — mit dem eigenen Knopf der
 * Seite (ownButton, wird im Quelltext der Datei nachgesehen) oder als bewusst ohne.
 *
 * Ein neues Brett ohne Knopf und ohne Eintrag macht den Test rot, ein Eintrag, der nicht mehr gebraucht wird, ebenfalls.
 * Dass die Knöpfe wirklich drehen, prüfen board-tools.spec.ts und e2e/board-flip.spec.ts.
 *
 * Gelesen werden die Quelltexte wie in i18n-usage.spec.ts: karma.conf.js liefert sie aus (included: false), hier per fetch.
 * Nicht erfasst: Bretter mit eigenem chessground bzw. eigener Zeichnung (app-position-setup hat einen eigenen Drehknopf,
 * LeagueHubs setup-board).
 */
type Served = { __karma__?: { files?: Record<string, unknown> } };

interface FlipException {
  /** Teil des Tags, der die Stelle in der Datei eindeutig macht. */
  match: string;
  why: string;
  /** Eigener Drehknopf der Seite: dieser Text muss im Quelltext derselben Datei stehen. */
  ownButton?: string;
  /** Knopf im Template an, aber unsichtbar: unter 200 px Breite blendet das Brett die Knöpfe aus (.cb-mini). */
  mini?: boolean;
}

const EXCEPTIONS: Readonly<Record<string, readonly FlipException[]>> = {
  // ── eigener Drehknopf der Seite ──
  'src/app/features/analysis/game-analysis-detail.component.ts': [
    { match: 'currentFen', why: 'Knopf in der Zugleiste', ownButton: '(click)="flipped = !flipped"' }],
  'src/app/features/analysis/room/analysis-room.component.html': [
    { match: 'boardFen', why: 'Knopf in der Zugleiste', ownButton: '(click)="flip()"' }],
  'src/app/features/courses/calc/calculation.component.html': [
    { match: 'startFen', why: 'Knopf in der Kopfzeile', ownButton: '(click)="flipBoard()"' }],
  'src/app/features/ebooks/ebook-board.component.html': [
    { match: 'eb-frozen', why: 'Eintrag im ⋮-Menü des Bretts', ownButton: '(click)="flipped.set(!flipped())"' },
    { match: 'eb-solve-board', why: 'Eintrag im ⋮-Menü des Bretts', ownButton: '(click)="flipped.set(!flipped())"' },
    { match: '[playable]="playable()"', why: 'Eintrag im ⋮-Menü des Bretts', ownButton: '(click)="flipped.set(!flipped())"' }],
  'src/app/features/present/present-screen.component.ts': [{ match: 'f.fen', why: 'Bildschirm fürs Publikum: gedreht wird auf der Seite, die ihn steuert' }],
  'src/app/shared/present/present-bar.component.ts': [{ match: 'f.fen', why: 'Miniatur dessen, was das Publikum sieht' }],
  'src/app/features/games/sheet-workbench/sheet-workbench.component.html': [
    { match: 'cursorFen', why: 'Knopf ⇅ unter dem Brett', ownButton: '(click)="flipped.set(!flipped())"' }],
  'src/app/features/games/summary/summary-inline-board.component.ts': [
    { match: 'fen()', why: 'Knopf in der Leiste unter dem kleinen Brett', ownButton: '(click)="turned.set(!turned())"' }],
  'src/app/features/repertoire/merged-tree/merged-tree.component.html': [
    { match: '[fullscreenMode]', why: 'Breit Knopf in der Brettzeile, am Handy Knopf im Reiter Optionen', ownButton: '(flip)="board.turn()"' }],
  'src/app/features/training-videos/training-lesson.component.ts': [
    { match: 'boardFen()', why: 'Knopf unter dem Brett', ownButton: '(click)="flipped.set(!flipped())"' }],
  'src-turnier/app/features/tournaments/live/live-board-card.component.ts': [
    { match: 'boardFen()', why: 'Knopf im Kopf der Brettkarte', ownButton: '<mat-icon>swap_vert</mat-icon>' }],

  // ── bewusst ohne ──
  'src/app/features/repertoire/repertoire-trainer.component.html': [
    { match: '!pair', why: 'neben dem zweiten Brett ohne Brettzeile, sonst mit; beide Bretter stehen auf der gelernten Farbe' }],
  'src/app/shared/reading/reading-view.component.ts': [
    { match: 'main.fen', why: 'Brettzeile da, nur am Handy neben dem zweiten Brett nicht' }],
  'src/app/shared/reading/variation-board.component.ts': [
    { match: 'shown', why: 'zweites Brett: dreht mit dem ersten' }],
  'src/app/features/repertoire/decisions/repertoire-decisions.component.html': [
    { match: 'cursors()[i]', why: 'Reiter am Handy: die Bretter zum Vergleich stehen im Knopf' },
    { match: 'r.fen', why: 'Mini-Vorschau in der Liste' }],
  'src/app/features/endgames/endgame-guide-diagram.component.ts': [
    { match: 'diagram().fen', why: 'kleines Diagramm im Text der Anleitung; das Beispielbrett darunter ist drehbar' }],
  'src/app/features/admin/tabs/admin-diagram-corrections.component.ts': [
    { match: 'c.oldFen', why: 'Mini-Vorschau vorher/nachher' },
    { match: 'c.newFen', why: 'Mini-Vorschau vorher/nachher' }],
  'src/app/features/admin/tabs/admin-diagram-reports.component.ts': [
    { match: 'r.fen', why: 'Mini-Vorschau in der Tabelle' }],
  'src/app/features/analysis/room/my-rooms-page.component.ts': [
    { match: 'fen(r)', why: 'Mini-Vorschau in der Raumliste' }],
  'src/app/features/games/trainer-comments.component.ts': [
    { match: 'c.fen', why: 'Mini-Vorschau (120 px) am Trainerkommentar', mini: true }],
  'src/app/features/repertoire/game-check/game-check.component.html': [
    { match: 'spot.fen', why: 'Mini-Vorschau in der Ergebnisliste, steht schon auf der Seite des Repertoires' }],
  'src/app/features/repertoire/plans/plan-setups-view.component.ts': [
    { match: 'c.fen', why: 'Aufbau-Karte, immer aus Sicht der trainierten Seite; groß und drehbar wird sie angepinnt' }],
  'src/app/features/repertoire/plans/plan-spot-card.component.ts': [
    { match: 'spotFen()', why: 'Mini-Vorschau einer Belegstelle, immer aus Sicht der trainierten Seite; groß und drehbar wird sie angepinnt' }],
  'src/app/features/training-videos/training-notebook.component.ts': [
    { match: 'o.opening.fen', why: 'Mini-Vorschau (160 px) der Eröffnungsempfehlung' }],
  'src/app/features/training-videos/training-videos-list.component.ts': [
    { match: 'boardFen(s.fen)', why: 'Mini-Vorschau (160 px) am Suchtreffer' }],
  'src-kidhub/app/features/stars/stars-play.component.ts': [
    { match: 'kidBoardSize', why: 'Kinderseite ohne Brettzeile (allowFullscreen aus), Kind sitzt immer unten' }],
  'src-kidhub/app/shared/kids-puzzle.component.ts': [
    { match: 'kidBoardSize', why: 'Kinderseite ohne Brettzeile (allowFullscreen aus), Kind sitzt immer unten' }],
};

/** Dateien mit seiteneigenem Drehknopf in RookHub; die Live-Bretter der Turnierseite behalten swap_vert (DESIGN 8.2). */
const OWN_FLIP_ICON = [
  'src/app/features/analysis/game-analysis-detail.component.ts',
  'src/app/features/courses/calc/calculation.component.html',
  'src/app/features/ebooks/ebook-board.component.html',
  'src/app/features/training-videos/training-lesson.component.ts',
];

interface BoardTag { kind: 'chess' | 'puzzle' | 'analysis'; tag: string }

/** Alle Brett-Tags eines Quelltexts (Template-Datei oder Inline-Template), ohne die in Kommentaren. */
export function boardTags(source: string): BoardTag[] {
  const code = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/<app-(chess|puzzle|analysis)-board(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/g)]
    .map(m => ({ kind: m[1] as BoardTag['kind'], tag: m[0].replace(/\s+/g, ' ') }));
}

/** Wert eines Attributs, gebunden oder fest; undefined = steht nicht da. */
function attr(tag: string, name: string): string | undefined {
  return new RegExp('[\\s](?:\\[' + name + '\\]|' + name + ')="([^"]*)"').exec(tag)?.[1].replace(/'/g, '').trim();
}

/** Steht der gemeinsame Drehknopf an diesem Brett? Ein berechneter Wert zählt nicht: dann gibt es Lagen ohne Knopf. */
export function hasFlipTool({ kind, tag }: BoardTag): boolean {
  if (kind === 'analysis') return attr(tag, 'flippable') === 'true';
  if (![undefined, 'true'].includes(attr(tag, 'flipTool'))) return false;
  return kind === 'puzzle'
    ? [undefined, 'true'].includes(attr(tag, 'allowFullscreen'))
    : [undefined, 'board', 'custom', 'flip'].includes(attr(tag, 'fullscreenMode'));
}

/** Abgleich einer Datei mit ihren Ausnahmen: fehlende Knöpfe und veraltete/unklare Einträge als lesbare Zeilen. */
export function checkFile(file: string, source: string, exceptions: readonly FlipException[]): string[] {
  const tags = boardTags(source);
  const out = tags.filter(t => !hasFlipTool(t) && !exceptions.some(e => t.tag.includes(e.match)))
    .map(t => file + ': Brett ohne Drehknopf und ohne Eintrag — ' + t.tag);
  for (const e of exceptions) {
    const hits = tags.filter(t => t.tag.includes(e.match));
    if (hits.length !== 1) out.push(file + ': Eintrag „' + e.match + '“ trifft ' + hits.length + ' Bretter statt eines');
    else if (hasFlipTool(hits[0]) !== !!e.mini) out.push(file + ': Eintrag „' + e.match + '“ veraltet — der gemeinsame Knopf ist ' + (e.mini ? 'aus' : 'an'));
    if (e.ownButton && !source.includes(e.ownButton)) out.push(file + ': eigener Drehknopf fehlt — ' + e.ownButton);
  }
  return out;
}

describe('Jedes Brett lässt sich drehen (oder steht begründet in der Ausnahmeliste)', () => {
  it('erkennt Tags, Knopf und Ausnahmen — und meldet Lücken und Veraltetes', () => {
    const on = '<app-chess-board [fen]="a > b ? x : y" />';
    const off = '<app-chess-board [flipTool]="false"\n [fen]="fen" />';
    expect(boardTags('<!-- ' + on + ' -->\n/** ' + on + ' */\n// ' + on + '\n' + on + off).map(hasFlipTool)).toEqual([true, false]);
    expect(boardTags('<app-chess-board-x /> <app-chess-board>').length).toBe(1);
    const cases: [string, boolean][] = [
      ['<app-chess-board fullscreenMode="none" />', false], ['<app-chess-board fullscreenMode="custom" />', true],
      ['<app-chess-board fullscreenMode="flip" />', true],
      ['<app-chess-board [fullscreenMode]="x ? \'none\' : \'custom\'" />', false],
      ['<app-puzzle-board [allowFullscreen]="false">', false], ['<app-puzzle-board [flipTool]="on()">', false],
      ['<app-puzzle-board>', true], ['<app-analysis-board />', false], ['<app-analysis-board [flippable]="true" />', true],
    ];
    for (const [tag, expected] of cases) expect(boardTags(tag).map(hasFlipTool)).withContext(tag).toEqual([expected]);

    expect(checkFile('a', on, [])).toEqual([]);
    expect(checkFile('a', off, []).length).withContext('Lücke').toBe(1);
    expect(checkFile('a', off, [{ match: '"fen"', why: '' }])).toEqual([]);
    expect(checkFile('a', off, [{ match: '"fen"', why: '', ownButton: 'flip()' }]).length).withContext('Knopf weg').toBe(1);
    expect(checkFile('a', on, [{ match: 'a > b', why: '' }]).length).withContext('Knopf inzwischen an').toBe(1);
    expect(checkFile('a', on, [{ match: 'a > b', why: '', mini: true }])).toEqual([]);
    expect(checkFile('a', '', [{ match: 'weg', why: '' }]).length).withContext('Brett weg').toBe(1);
  });

  it('kein Brett ohne Drehknopf, kein veralteter Eintrag', async () => {
    const served = (globalThis as Served).__karma__?.files ?? {};
    const urls = Object.keys(served).filter(u => /^\/base\/src[\w-]*\/.+\.(ts|html)$/.test(u)
      && !u.endsWith('.spec.ts') && !u.includes('/environments/changelog'));
    for (const root of ['src', 'src-turnier', 'src-kidhub', 'src-leaguehub', 'src-clubhub']) {
      expect(urls.some(u => u.startsWith('/base/' + root + '/'))).withContext(root + ' nicht ausgeliefert — files in karma.conf.js?').toBeTrue();
    }
    const sources = new Map<string, string>();
    await Promise.all(urls.map(async url => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
      sources.set(url.slice('/base/'.length), await res.text());
    }));
    const boards = [...sources.values()].reduce((n, s) => n + boardTags(s).length, 0);
    expect(boards).withContext('Bretter gefunden').toBeGreaterThan(40);

    const problems = [...sources].flatMap(([file, source]) => checkFile(file, source, EXCEPTIONS[file] ?? []));
    problems.push(...Object.keys(EXCEPTIONS).filter(f => !sources.has(f)).map(f => f + ': Datei gibt es nicht mehr'));
    // d15-rk-brett-drehen-symbol-uneinheitlich (DESIGN 5.12): seiteneigene Drehknöpfe tragen dasselbe Symbol wie die Brettzeile.
    for (const file of OWN_FLIP_ICON) {
      expect(sources.get(file)).withContext(file + ': Drehknopf mit cached').toMatch(/flip[^>]*>\s*<mat-icon>cached<\/mat-icon>/i);
    }
    expect(problems).withContext('Knopf anschalten oder mit Begründung in EXCEPTIONS eintragen').toEqual([]);
  }, 60_000);   // lädt alle Quelltexte; unter Last reichen die üblichen 5 s nicht
});
