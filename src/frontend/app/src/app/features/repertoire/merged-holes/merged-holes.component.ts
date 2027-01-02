import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { RepertoireScope } from '../../../core/repertoire.service';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { MergedTreePrefsService } from '../merged-tree/merged-tree-prefs.service';
import { DEFAULT_SCOPE, movesParam, parseColor, parseOnly } from '../merged-tree/merged-tree.util';
import { HoleBoardView, RepertoireHolesComponent } from '../repertoire-holes.component';

/**
 * Lochfinder über mehrere Repertoires `/repertoires/holes` (Issue #6): ein Loch ist nur, was in KEINEM der im Gesamtbaum gewählten
 * Repertoires beantwortet wird. Farbe und eine engere Auswahl dürfen in der Adresse stehen (`?color=b&only=12`).
 */
@Component({
  selector: 'app-merged-holes',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslatePipe, HelpHintComponent, IconLabelDirective, LoadingSpinnerComponent, ChessBoardComponent,
    RepertoireHolesComponent],
  providers: [MergedTreePrefsService],
  template: `
    <div class="merged-holes">
      <div class="header">
        <a mat-icon-button class="back-link" [routerLink]="['/repertoires/tree']" [queryParams]="scopeQuery()" [appIconLabel]="'repertoire.mergedHoles.back' | translate">
          <mat-icon>arrow_back</mat-icon>
        </a>
        <h1>{{ 'repertoire.detail.modeHoles' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'repertoire.mergedHoles.help' | translate" /></span></h1>
      </div>
      <p class="muted against">{{ (scope()?.only ? 'repertoire.mergedHoles.againstOnly' : 'repertoire.mergedHoles.against') | translate }}
        <a [routerLink]="['/repertoires/tree']" [queryParams]="scope()?.only ? { color: scope()!.color } : scopeQuery()">{{ 'repertoire.gameCheck.changeSelection' | translate }}</a></p>
      @if (scope(); as s) {
        <div class="layout" [class.idle]="!hole()">
          <div class="board">
            <app-chess-board [fen]="hole()?.fen ?? start" [lastMove]="hole()?.lastMove" [flipped]="s.color === 'b'" />
            @if (treeQuery(); as query) {
              <a mat-stroked-button class="to-tree" [routerLink]="['/repertoires/tree']" [queryParams]="query">
                <mat-icon>account_tree</mat-icon>{{ 'repertoire.gameCheck.toTree' | translate }}
              </a>
            }
          </div>
          <app-repertoire-holes class="finder" [scope]="s" (scopeColor)="setColor($event)" (holeSelected)="hole.set($event)" />
        </div>
      } @else {
        <app-loading-spinner />
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .merged-holes { padding: 16px; max-width: min(var(--page-max-width), 96vw); margin: 0 auto; }
    .header { display: flex; align-items: center; gap: 4px; margin-bottom: 4px; }
    h1 { margin: 0; }
    .back-link { flex: none; margin-left: -8px; }
    .muted { margin: 0 0 16px; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .against a { color: var(--mat-sys-primary); }
    .layout { --size: clamp(320px, calc(100vh - 300px), 640px); display: flex; gap: 16px; align-items: flex-start; }
    .board { flex: none; width: var(--size); position: sticky; top: 8px; display: flex; flex-direction: column; gap: 8px; }
    .to-tree { align-self: flex-start; min-height: 44px; }
    .finder { flex: 1; min-width: 0; height: auto; border: 1px solid var(--mat-sys-outline-variant); border-radius: 8px; overflow: hidden; }
    @media (max-width: 899.98px) {
      .merged-holes { padding: 12px; }
      .layout { flex-direction: column; align-items: stretch; }
      .board { width: min(100%, 480px); margin: 0 auto; position: static; }
      .finder { flex: none; }
      /* Vor dem ersten Klick zeigt das Brett nur die Grundstellung: erst das Werkzeug, wie im einzelnen Repertoire. */
      .idle .board { order: 1; }
    }
  `],
})
export class MergedHolesComponent implements OnInit {
  private readonly prefs = inject(MergedTreePrefsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly start = START_FEN;
  readonly scope = signal<RepertoireScope | null>(null);
  readonly hole = signal<HoleBoardView | null>(null);

  readonly scopeQuery = computed(() => {
    const s = this.scope();
    return s && { color: s.color, only: s.only?.join(',') ?? null };
  });
  /** Der Baum VOR dem fehlenden Zug: dort lässt er sich spielen und beantworten. Der Baum beginnt immer in der Grundstellung. */
  readonly treeQuery = computed(() => {
    const path = this.hole()?.path;
    return path ? { ...this.scopeQuery(), moves: movesParam(path) || null } : null;
  });

  ngOnInit(): void {
    const query = this.route.snapshot.queryParamMap, color = parseColor(query.get('color')), only = parseOnly(query.get('only'));
    this.prefs.load().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(saved => this.scope.set({ ...(saved ?? DEFAULT_SCOPE), ...(color && { color }), ...(only && { only }) }));
  }

  /** Die Farbe gilt nur hier und steht in der Adresse; die gemerkte des Gesamtbaums bleibt. */
  setColor(color: TrainColor): void {
    this.scope.update(s => s && { ...s, color });
    void this.router.navigate([], { relativeTo: this.route, queryParams: { color }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
