import { CanMatchFn } from '@angular/router';

/** `/puzzles/:id` nur mit einer Puzzle-Nummer; alles andere fällt bis „Seite nicht gefunden“ durch. */
export const puzzleIdMatch: CanMatchFn = (_route, segments) => /^[1-9]\d*$/.test(segments[1]?.path ?? '');
