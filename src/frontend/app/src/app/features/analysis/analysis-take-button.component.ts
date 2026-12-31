import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import type { TakeMovesResult } from '../repertoire/take/take-moves-dialog.component';
import { TakeMovesService } from '../repertoire/take/take-moves.service';
import { draftFromNode } from '../courses/line-editor/take-to-course.util';
import { TakeToCourseService } from '../courses/line-editor/take-to-course.service';
import { isStandardStart } from './analysis-game-pgn';
import { AnalysisNode, numberedSan, pathTo } from './analysis-tree';

/** „Bis … ins Repertoire“: die Züge ab der Grundstellung bis zur gezeigten Stellung übernehmen. „In einen Kurs“: die ganze Linie durch
 *  die gezeigte Stellung, aus jeder Ausgangsstellung. */
@Component({
  selector: 'app-analysis-take-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe],
  template: `
    @if (moves(); as path) {
      @if (saved(); as name) { <p role="status"><mat-icon aria-hidden="true">check</mat-icon>{{ 'reading.second.taken' | translate: { name } }}</p> }
      @else { <button mat-stroked-button type="button" (click)="take(path)"><mat-icon>playlist_add</mat-icon>{{ 'repertoire.take.button' | translate: { move: (last() | san:'text') } }}</button> }
    }
    @if (hasLine()) { <button mat-button type="button" class="to-course" (click)="toCourse()"><mat-icon>library_add</mat-icon>{{ 'courses.take.action' | translate }}</button> }
  `,
  styles: [`:host:empty { display: none; } :host { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 8px; } p { display: flex; align-items: center; gap: 4px; min-height: 40px; margin: 0; font-size: 0.875rem; }`],
})
export class AnalysisTakeButtonComponent {
  private readonly service = inject(TakeMovesService);
  readonly node = input.required<AnalysisNode>();
  /** Zählt Änderungen am Baum, der Knoten bleibt derselbe. */
  readonly version = input(0);
  readonly side = input<'white' | 'black'>('white');
  /** Repertoire, aus dem man kommt. */
  readonly home = input<number | null>(null);

  private readonly courseTarget = inject(TakeToCourseService);
  readonly hasLine = computed(() => { this.version(); const n = this.node(); return !!n.parent || n.children.length > 0; });
  toCourse(): void { void this.courseTarget.open(draftFromNode(this.node())); }

  private readonly path = computed(() => { this.version(); return pathTo(this.node()); });
  readonly moves = computed(() => {
    const path = this.path();
    return path.length && isStandardStart(path[0].parent!) ? path.map(n => n.san) : null;
  });
  readonly last = computed(() => numberedSan(this.node()).replace('...', '…'));
  private readonly done = signal<TakeMovesResult | null>(null);
  readonly saved = computed(() => {
    const done = this.done(), path = this.moves();
    return done && path && path.length <= done.moves.length && path.every((m, i) => m === done.moves[i]) ? done.name : null;
  });

  take(moves: readonly string[]): void {
    this.service.open({ moves, color: null, side: this.side() === 'black' ? 'b' : 'w', home: this.home() })
      .subscribe(result => { if (result) this.done.set(result); });
  }
}
