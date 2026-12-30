import { Injectable, signal } from '@angular/core';
import { readTreeArrowsOn, writeTreeArrowsOn } from '../repertoire-tree-arrows.util';
import {
  TreeSort, readCommentsOn, readDatabaseMovesOn, readEngineOn, readEvaluationOn, readResultsOn, readTreeSort, readTrendOn,
  writeCommentsOn, writeDatabaseMovesOn, writeEngineOn, writeEvaluationOn, writeResultsOn, writeTreeSort, writeTrendOn,
} from './merged-tree.util';

/** Was der Gesamtbaum zeigt: Reihenfolge und Schalter, gemerkt wie in `merged-tree.util`. Breit und am Handy dieselben. */
@Injectable()
export class TreeDisplayService {
  readonly arrowsOn = signal(readTreeArrowsOn());
  /** Auch Züge aus der Zugstatistik zeigen, die in keinem gewählten Repertoire stehen. */
  readonly databaseMovesOn = signal(readDatabaseMovesOn());
  readonly resultsOn = signal(readResultsOn());
  readonly trendOn = signal(readTrendOn());
  readonly evaluationOn = signal(readEvaluationOn());
  readonly engineOn = signal(readEngineOn());
  /** Kasten „Kommentare“ neben dem Brett (nur breit). */
  readonly commentsOn = signal(readCommentsOn());
  readonly sort = signal<TreeSort>(readTreeSort());

  toggleArrows(): void { this.arrowsOn.update(on => !on); writeTreeArrowsOn(this.arrowsOn()); }
  toggleDatabaseMoves(): void { this.databaseMovesOn.update(on => !on); writeDatabaseMovesOn(this.databaseMovesOn()); }
  toggleResults(): void { this.resultsOn.update(on => !on); writeResultsOn(this.resultsOn()); }
  toggleTrend(): void { this.trendOn.update(on => !on); writeTrendOn(this.trendOn()); }
  /** Ohne Bewertungen gibt es keine Reihenfolge danach: dann gilt wieder „Linien“. */
  toggleEvaluation(): void {
    this.evaluationOn.update(on => !on); writeEvaluationOn(this.evaluationOn());
    if (!this.evaluationOn() && this.sort() === 'evaluation') this.setSort('lines');
  }
  toggleEngine(): void { this.engineOn.update(on => !on); writeEngineOn(this.engineOn()); }
  toggleComments(): void { this.commentsOn.update(on => !on); writeCommentsOn(this.commentsOn()); }
  /** „Bewertung“ schaltet die Bewertungen mit ein. */
  setSort(sort: TreeSort): void {
    this.sort.set(sort); writeTreeSort(sort);
    if (sort === 'evaluation' && !this.evaluationOn()) this.toggleEvaluation();
  }
}
