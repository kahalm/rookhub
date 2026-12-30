import { boardTags } from './board-flip-everywhere.spec';

/**
 * Seiten, die nacheinander mehrere Aufgaben oder Linien im SELBEN Brett zeigen, binden `[taskKey]`: nur daran merkt das
 * Brett bei gleicher Farbe, dass eine neue Aufgabe beginnt, und steht wieder ungedreht. Was der Wechsel am Brett
 * bewirkt, prüft features/puzzles/board-tools.spec.ts.
 *
 * Nicht dabei: die Punktepartie (`guess-board`) — eine Sitzung ist EINE Partie aus derselben Sicht, das Brett bleibt
 * bis zum Schluss so, wie der Spieler es gedreht hat.
 */
/** Pfade ab src/app, die der übrigen Oberflächen ab ihrem Quellordner (`src-…/`). */
const PAGES: Readonly<Record<string, string>> = {
  'features/courses/course-browse.component.ts': 'selected.id',
  'features/endgames/endgame-duel.component.html': 'start()',
  'features/endgames/endgame-play.component.html': 'start()',
  'features/games/mistakes-collection.component.ts': 't.current()',
  'features/games/shared-game.component.html': 't.current()',
  'features/puzzles/book-puzzle.component.html': 'boardTaskKey',
  'features/puzzles/endless-puzzle.component.html': 'boardTaskKey',
  'features/puzzles/puzzle.component.html': 'boardTaskKey',
  'features/repertoire/deviations/deviation-trainer.component.html': 's.current',
  'features/repertoire/merged-tree/merged-train.component.html': 'session.task',
  'features/repertoire/repertoire-trainer.component.html': 'currentLine',
  'features/training-videos/training-drill.component.ts': 'it',
  'features/worksheets/worksheet-solve.component.html': 't',
  'src-leaguehub/app/shared/marked-positions-dialog.component.ts': 'index()',
};

describe('Nächste Aufgabe beginnt mit ungedrehtem Brett', () => {
  for (const [file, key] of Object.entries(PAGES)) {
    it(file, async () => {
      const res = await fetch('/base/' + (file.startsWith('src-') ? '' : 'src/app/') + file);
      expect(res.ok).withContext('Quelltext ausgeliefert').toBeTrue();
      const bound = boardTags(await res.text()).filter(t => t.tag.includes('[taskKey]="' + key + '"'));
      expect(bound.length).toBe(1);
    }, 60_000);   // wie board-flip-everywhere.spec.ts: unter Last reichen die üblichen 5 s nicht
  }
});
