import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterRenderEffect, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { SanPipe } from '../../shared/chess/san.pipe';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { OwnNote, pathKey } from '../../shared/reading/own-moves';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { CalcAnnotateCardComponent } from '../courses/calc/calc-annotate-card.component';
import { CALC_EVALS, CalcEval, CalcGlyph } from '../courses/calc/calc-tree.util';
import type { MoveTaker } from '../../shared/reading/own-moves.component';
import type { LineStore } from './line-store';

/** Bewertungen, die der Server in den Ergänzungen speichert. */
export const SUPPLEMENT_EVALS: readonly CalcEval[] = CALC_EVALS.slice(0, 8);

/** Zeile unter Brett und Knöpfen: Zeichen und Kommentar zum Zug auf dem Brett, an eigenen Zügen „ab hier löschen“ und „übernehmen“. */
@Component({
  selector: 'app-line-notes',
  host: { '(focusin)': 'fit()', '(window:resize)': 'fit()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, ShortcutKeyPipe, CalcAnnotateCardComponent],
  template: `
    <app-calc-annotate-card [strip]="true" [evals]="evals" [san]="path().at(-1) ?? ''" [commentOnly]="!path().length" [commentMaxLength]="2000"
                            [placeholder]="path().length ? ('games.study.commentTo' | translate: { move: name() | san:'text' }) : ('games.study.commentStart' | translate)"
                            [glyph]="glyph()" [evaluation]="evaluation()" [comment]="comment()" (commentChange)="type($event)"
                            (glyphPicked)="set({ sign: glyph() === $event ? null : $event })" (evalPicked)="set({ evaluation: evaluation() === $event ? null : $event })"
                            (cleared)="set({ sign: null, evaluation: null })" (commentSaved)="save()">
      @if (own()) {
        @if (taker()?.can() && !taker()!.taken()) {
          <button mat-icon-button type="button" class="take" (click)="taker()!.take()" [appIconLabel]="'reading.second.take' | translate: { move: name() | san:'text' }"><mat-icon>playlist_add</mat-icon></button>
        }
        <button mat-icon-button type="button" class="remove" [attr.aria-keyshortcuts]="'removeLine' | shortcutKey: true" (click)="remove()"
                [appIconLabel]="'analysis.tree.deleteFrom' | translate"><mat-icon>delete</mat-icon></button>
      }
    </app-calc-annotate-card>
  `,
  styles: [`
    :host { display: block; }
    /* Am Handy steht das Feld unter den Knöpfen: so schiebt sein Wachsen keinen davon weg. */
    @media (max-width: 768px) { :host ::ng-deep .calc-annotate.strip mat-card-content .calc-comment-row { order: 4; } }
    button { --mat-icon-button-state-layer-size: 36px; width: 36px; height: 36px; padding: 6px; }
    @media (pointer: coarse) { button { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 10px; } }
  `],
})
export class LineNotesComponent implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly store = input.required<LineStore>();
  /** Zugfolge bis zum Zug auf dem Brett. */
  readonly path = input.required<readonly string[]>();
  /** Dieser Zug, „3.Bc4“. */
  readonly name = input('');
  /** Übernahme in ein Repertoire nach Wahl, solange nichts von selbst gespeichert wird. */
  readonly taker = input<MoveTaker | null>(null);
  /** Zu dieser Zugfolge gehen (nach dem Löschen und dem Rückgängig). */
  readonly goTo = output<readonly string[]>();

  readonly evals = SUPPLEMENT_EVALS;
  private readonly note = computed(() => this.store().own().notes.get(pathKey(this.path())));
  readonly glyph = computed(() => (this.note()?.sign ?? null) as CalcGlyph | null);
  readonly evaluation = computed(() => (this.note()?.evaluation ?? null) as CalcEval | null);
  readonly own = computed(() => this.path().length > 0 && !this.store().inBase(this.path()));
  /** Entwurf, bis das Feld verlassen wird; er gehört dem Zug, an dem er begonnen wurde. */
  private draft: { store: LineStore; path: readonly string[]; text: string } | null = null;
  private undoBar?: ReturnType<SnackbarService['show']>;

  constructor() {
    // Auch beim Blättern auf einen Zug mit langem Kommentar.
    afterRenderEffect(() => { this.comment(); this.fit(); });
  }

  /** Das Feld wächst mit dem Text nur bis zum Fensterende und rollt dann in sich: sonst rollte die Seite mit, und alle Knöpfe rutschten weg. */
  fit(): void {
    const field = this.host.nativeElement.querySelector('textarea');
    if (!field) return;
    // Am Handy steht nichts Bedienbares darunter; und wo nicht einmal eine Zeile Platz hat, bliebe nur ein Schlitz: dann nicht begrenzen.
    const free = window.innerHeight - field.getBoundingClientRect().top - 8;
    field.style.maxHeight = free >= 48 && !matchMedia('(max-width: 768px)').matches ? `min(12.5em, ${Math.floor(free)}px)` : '';
  }

  comment(): string {
    const d = this.draft;
    return d && d.store === this.store() && pathKey(d.path) === pathKey(this.path()) ? d.text : this.note()?.comment ?? '';
  }

  type(text: string): void {
    if (this.draft && (this.draft.store !== this.store() || pathKey(this.draft.path) !== pathKey(this.path()))) this.save();
    this.draft = { store: this.store(), path: this.path(), text };
  }

  save(): void {
    const d = this.draft;
    this.draft = null;
    if (!d) return;
    const before = d.store.note(d.path), comment = d.text.trim() || null;
    if ((before?.comment ?? null) !== comment) d.store.setNote(d.path, { ...before, comment });
  }

  set(change: OwnNote): void {
    this.save();
    if (this.path().length) this.store().setNote(this.path(), { ...this.store().note(this.path()), ...change });
  }

  remove(): void {
    const store = this.store(), path = this.path();
    if (!this.own()) return;
    this.draft = null;
    const undo = store.remove(path);
    this.goTo.emit(path.slice(0, -1));
    this.undoBar = this.snackbar.show(this.translate.instant('games.study.removed'), { action: 'common.undo', duration: 6000 });
    this.undoBar.onAction().subscribe(() => { undo(); if (store === this.store()) this.goTo.emit(path); });
  }

  /** `false`, wenn das Feld gerade nicht zu sehen ist. */
  focus(): boolean {
    const field = this.host.nativeElement.querySelector('textarea');
    if (!field?.offsetParent) return false;
    field.focus();
    return true;
  }

  ngOnDestroy(): void { this.save(); this.undoBar?.dismiss(); }
}
