import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, catchError, concatMap, map, of } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import type { Repertoire } from '../../../core/models';
import { OwnLineNoteAt, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { writesColor } from '../merged-tree/merged-tree.util';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import { RepertoireTrainingService } from '../repertoire-training.service';
import { TakeContentLoader } from './take-content';
import { TakeAs, TakeContent, choiceFor, departure } from './take-moves';

export interface TakeMovesData {
  /** Züge ab der Grundstellung. */
  moves: readonly string[];
  /** Trainierte Farbe; `null` = im Fenster wählen, vorausgewählt `side`. */
  color: TrainColor | null;
  side?: TrainColor;
  /** Repertoire, aus dem man kommt: seine Ergänzung ist vorausgewählt. */
  home?: number | null;
  /** Dessen Inhalt, wenn er schon zerlegt vorliegt. */
  content?: TakeContent;
  /** Kommentare an diesen Zügen, die mitgehen. */
  notes?: readonly OwnLineNoteAt[];
}
export interface TakeMovesResult {
  repertoireId: number;
  name: string;
  color: TrainColor;
  moves: readonly string[];
  /** Geänderte Entscheidungen, `null` = keine. */
  choices: Record<string, string> | null;
}

/** „Züge übernehmen“: wohin, und was mit dem eigenen Zug wird, neben dem der neue steht. */
@Component({
  selector: 'app-take-moves-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatButtonToggleModule, MatDialogModule, MatFormFieldModule, MatRadioModule, MatSelectModule, TranslatePipe, SanPipe,
    LoadErrorComponent, LoadingSpinnerComponent],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.take.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <p class="moves">{{ movesText() | san:'text' }}</p>
      @if (data.notes) { <p class="hint">{{ 'repertoire.take.withComments' | translate }}</p> }
      @if (listError() !== null) { <app-load-error [error]="listError()" (retry)="loadList()" /> }
      @else if (!list()) { <app-loading-spinner /> }
      @else {
        @if (data.color === null) {
          <mat-button-toggle-group class="color" [value]="color()" (change)="color.set($event.value)" hideSingleSelectionIndicator="true" [attr.aria-label]="'repertoire.holes.color' | translate">
            <mat-button-toggle value="w">{{ 'repertoire.holes.white' | translate }}</mat-button-toggle>
            <mat-button-toggle value="b">{{ 'repertoire.holes.black' | translate }}</mat-button-toggle>
          </mat-button-toggle-group>
        }
        @if (homeHint(); as hint) { <p class="hint">{{ hint.key | translate: { name: hint.name } }}</p> }
        @if (candidates().length) {
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'repertoire.take.target' | translate }}</mat-label>
            <mat-select [value]="targetId()" (valueChange)="picked.set($event)">
              @for (r of candidates(); track r.id) { <mat-option [value]="r.id">{{ r.name }}</mat-option> }
            </mat-select>
            <mat-hint>{{ 'repertoire.take.targetHint' | translate }}</mat-hint>
          </mat-form-field>
          @if (contentError() !== null) { <app-load-error [error]="contentError()" (retry)="loadContent()" /> }
          @else if (targetId() !== null && !leaves()) { <app-loading-spinner /> }
          @else if (leaves(); as l) {
            @if (l.fork; as f) {
              <p class="question">{{ 'repertoire.take.beside' | translate: { move: (label(f.ply) | san:'text'), others: (othersText() | san:'text') } }}</p>
              <mat-radio-group class="choices" [value]="kind()" (change)="kind.set($event.value)" [attr.aria-label]="'repertoire.take.title' | translate">
                @for (o of options; track o) {
                  <mat-radio-button [value]="o">
                    <span class="name">{{ 'repertoire.take.' + o | translate: { move: (label(f.ply) | san:'text') } }}</span>
                    <span class="hint">{{ 'repertoire.take.' + o + 'Hint' | translate: { others: (keptText() | san:'text') } }}</span>
                  </mat-radio-button>
                }
              </mat-radio-group>
              @if (l.ply < data.moves.length - 1) { <p class="hint">{{ 'repertoire.take.wholeLine' | translate }}</p> }
            } @else {
              <p>{{ (l.ply === data.moves.length ? 'repertoire.take.known' : l.ply === 0 ? 'repertoire.take.newLine' : 'repertoire.take.extends')
                | translate: { move: ((l.ply ? label(l.ply - 1) : '') | san:'text') } }}</p>
            }
          }
        } @else {
          <p>{{ 'repertoire.take.none' | translate }} <a routerLink="/repertoires" mat-dialog-close>{{ 'repertoire.detail.backToList' | translate }}</a></p>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" type="button" class="save" [disabled]="!canSave()" (click)="save()">{{ 'common.save' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    p { margin: 0 0 12px; }
    .moves { font-weight: 500; overflow-wrap: anywhere; }
    .color { margin-bottom: 12px; }
    mat-form-field { width: 100%; margin-bottom: 16px; }
    .question { margin-bottom: 4px; }
    .choices { display: flex; flex-direction: column; }
    .choices mat-radio-button { padding: 4px 0; }
    .name { display: block; }
    .hint { display: block; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class TakeMovesDialogComponent {
  readonly data = inject<TakeMovesData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<TakeMovesDialogComponent, TakeMovesResult>>(MatDialogRef);
  private readonly api = inject(RepertoireService);
  private readonly training = inject(RepertoireTrainingService);
  private readonly contents = inject(TakeContentLoader);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly options: readonly TakeAs[] = ['alternative', 'both', 'play'];
  readonly color = signal<TrainColor>(this.data.color ?? this.data.side ?? 'w');
  readonly list = signal<readonly Repertoire[] | null>(null);
  readonly listError = signal<unknown>(null);
  readonly picked = signal<number | null>(null);
  readonly kind = signal<TakeAs>('alternative');
  readonly saving = signal(false);

  private readonly home = computed(() => this.list()?.find(r => r.id === this.data.home) ?? null);
  /** Eigene, die diese Farbe aufnehmen: zuerst das, aus dem man kommt, dann das Schreibziel. */
  readonly candidates = computed(() => {
    const color = this.color(), rank = (r: Repertoire) => r.id === this.data.home ? 0 : writesColor(r.writeTarget, color) ? 1 : 2;
    return (this.list() ?? [])
      .filter(r => !r.isShared && !(r.ownEditsLocked && !r.ownLinesAllowed) && (!r.color || r.color === color) && !r.name.startsWith('Prep: '))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  });
  /** Ohne Herkunft und ohne Schreibziel wählt man selbst. */
  readonly targetId = computed(() => {
    const all = this.candidates(), color = this.color();
    return all.find(r => r.id === this.picked())?.id ?? all.find(r => r.id === this.data.home)?.id ?? all.find(r => writesColor(r.writeTarget, color))?.id ?? (all.length === 1 ? all[0].id : null);
  });
  readonly homeHint = computed(() => {
    const home = this.home();
    if (!home || this.candidates().some(r => r.id === home.id)) return null;
    return home.isShared || home.ownEditsLocked ? { key: home.isShared ? 'repertoire.take.homeShared' : 'repertoire.take.homeLocked', name: home.name } : null;
  });

  private readonly content = signal<{ id: number; value: TakeContent } | null>(null);
  readonly contentError = signal<unknown>(null);
  readonly leaves = computed(() => {
    const content = this.content();
    return content?.id === this.targetId() ? departure(this.data.moves, this.color(), content!.value) : null;
  });
  readonly canSave = computed(() => { const l = this.leaves(); return !!l && l.ply < this.data.moves.length && !this.saving(); });

  /** Ab kurz vor dem ersten neuen Zug, sonst das Ende der Zugfolge. */
  readonly movesText = computed(() => {
    const { moves } = this.data, from = Math.max(0, Math.min(this.leaves()?.ply ?? moves.length, moves.length - 1) - 2);
    return (from ? '… ' : '') + moves.slice(from).map((m, i) => i && (from + i) % 2 ? m : prettyMoveLabel(START_FEN, m, from + i)).join(' ');
  });
  readonly othersText = computed(() => { const f = this.leaves()?.fork; return f ? f.others.map(o => prettyMoveLabel(START_FEN, o.san, f.ply)).join(', ') : ''; });
  /** Was weiter gelernt wird, wenn der neue Zug nur Alternative ist. */
  readonly keptText = computed(() => {
    const f = this.leaves()?.fork, kept = f ? choiceFor('alternative', f).split(' ') : [];
    return f ? f.others.filter(o => kept.includes(o.move)).map(o => prettyMoveLabel(START_FEN, o.san, f.ply)).join(', ') : '';
  });

  private loading?: Subscription;

  constructor() {
    this.loadList();
    effect(() => { this.targetId(); untracked(() => this.loadContent()); });
  }

  label(ply: number): string { return prettyMoveLabel(START_FEN, this.data.moves[ply], ply); }

  loadList(): void {
    this.listError.set(null);
    this.api.list().subscribe({ next: list => this.list.set(list), error: e => this.listError.set(e ?? true) });
  }

  loadContent(): void {
    const id = this.targetId();
    this.loading?.unsubscribe();
    this.contentError.set(null);
    if (id === null || this.content()?.id === id) return;
    if (id === this.data.home && this.data.content) { this.content.set({ id, value: this.data.content }); return; }
    this.loading = this.contents.load(id).subscribe({ next: value => this.content.set({ id, value }), error: e => this.contentError.set(e ?? true) });
  }

  save(): void {
    const target = this.candidates().find(r => r.id === this.targetId()), leaves = this.leaves();
    if (!target || !leaves || !this.canSave()) return;
    const color = this.color(), { moves } = this.data, fork = leaves.fork, as = this.kind();
    const choices = fork && { [fork.key]: choiceFor(as, fork) };
    this.saving.set(true);
    this.api.saveOwnLine(target.id, { moves, color, ...(this.data.notes && { notes: this.data.notes }), ...(!writesColor(target.writeTarget, color) && { supplement: true }) }).pipe(
      concatMap(() => choices ? this.training.patchDecisions(target.id, choices).pipe(map(() => true), catchError(() => of(false))) : of(true)),
    ).subscribe({
      next: decided => {
        const key = !decided ? 'repertoire.take.savedUndecided' : fork && as === 'alternative' ? 'repertoire.take.savedAlternative' : 'repertoire.mergedTree.saved';
        const text = this.translate.instant(key, { name: target.name, move: fork ? this.label(fork.ply) : '' });
        if (decided) this.snackbar.quick(text); else this.snackbar.warn(text);
        this.ref.close({ repertoireId: target.id, name: target.name, color, moves, choices: decided ? choices : null });
      },
      error: err => {
        this.saving.set(false);
        this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.saveFailed'));
      },
    });
  }
}
