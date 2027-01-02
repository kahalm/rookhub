import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import { Observable, of, switchMap } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { LeaveConfirm } from '../../../core/unsaved-changes.guard';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { MoveNavComponent } from '../../../shared/move-nav/move-nav.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { AnalysisBoardComponent } from '../../analysis/analysis-board.component';
import { CourseApi } from '../course-api';
import { CourseAuthoringApi } from '../course-authoring-api';
import { CourseLineContent, CourseLineEdit } from '../course.types';
import { BoardDrawLayerComponent } from './board-draw-layer.component';
import {
  destsOf, emptyDraft, forSaving, fromDrawShapes, isLegalStart, isSolverMove, moveNumber, needsSolution, playAt, positionsOf, sanOf, startAt,
  toDrawShapes, toggleAlt, toggleShape, truncate, uciFrom, withComment, withShapes,
} from './line-draft';
import { LineDraftService } from './line-draft.service';
import type { LinePositionDialogData } from './line-position-dialog.component';

export const DRAW_COLORS = ['green', 'red', 'blue', 'yellow'] as const;

/**
 * Linien-Editor (`/courses/:bookId/lines/new`, `/courses/:bookId/lines/:lineId/edit`): Züge am Brett spielen, den Beginn der Aufgabe
 * setzen, Kommentare, Pfeile und auch richtige Züge ergänzen. Die Regeln stehen in `line-draft.ts`, der Server prüft noch einmal.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-line-editor',
  imports: [
    NgTemplateOutlet, RouterLink, CdkTextareaAutosize, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule,
    MatSlideToggleModule, TranslatePipe, HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, MoveNavComponent, SanPipe,
    AnalysisBoardComponent, BoardDrawLayerComponent,
  ],
  templateUrl: './line-editor.component.html',
  styleUrl: './line-editor.component.scss',
  host: { '(window:keydown)': 'onKey($event)', '(window:beforeunload)': 'onUnload($event)' },
})
export class LineEditorComponent implements LeaveConfirm {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(CourseAuthoringApi);
  private readonly courses = inject(CourseApi);
  private readonly drafts = inject(LineDraftService);
  private readonly confirm = inject(ConfirmService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly bookId = Number(this.route.snapshot.paramMap.get('bookId'));
  readonly lineId = signal<number | null>(Number(this.route.snapshot.paramMap.get('lineId')) || null);
  readonly courseName = signal('');
  /** `false` = importierter Kurs, Kalkulationsbuch oder fremder Kurs: der Server nähme die Linie nicht an. */
  readonly editable = signal(true);
  private readonly chapters = signal<{ name: string; index: number | null }[]>([]);

  readonly draft = signal<CourseLineContent | null>(null);
  readonly loadError = signal<unknown>(null);
  /** Zahl der gespielten Halbzüge der gezeigten Stellung. */
  readonly ply = signal(0);
  readonly flipped = signal<boolean | null>(null);
  readonly saving = signal(false);
  readonly conflict = signal(false);
  readonly color = signal<string | null>(null);
  readonly colors = DRAW_COLORS;
  /** Ein Zug, der nicht der nächste der Linie ist: „auch richtig“ oder ab hier neu? */
  readonly choice = signal<{ uci: string; san: string } | null>(null);

  private version = '';
  /** Zuletzt gespeicherter Stand (leer = noch nie gespeichert, ein übernommener Entwurf ist also „geändert“). */
  private readonly saved = signal('');
  private solved = false;

  readonly dirty = computed(() => !!this.draft() && JSON.stringify(this.draft()) !== this.saved());
  /** Warum sich nicht speichern lässt. */
  readonly problem = computed(() => {
    const d = this.draft();
    if (!d) return null;
    if (!this.editable()) return 'apiErrors.course_not_editable';
    return needsSolution(d) ? 'courses.editor.needsSolution' : null;
  });
  readonly positions = computed(() => { const d = this.draft(); return d ? positionsOf(d) : []; });
  readonly position = computed(() => this.positions()[Math.min(this.ply(), this.positions().length - 1)] ?? { fen: '', san: '', uci: '' });
  readonly legal = computed(() => isLegalStart(this.draft()?.fen ?? ''));
  readonly solves = computed(() => { const d = this.draft(); return !!d && d.moves.length > 0 && !d.isInfoOnly; });
  readonly turn = computed(() => (this.position().fen.split(' ')[1] === 'b' ? 'black' : 'white'));
  readonly check = computed(() => { try { return new Chess(this.position().fen).isCheck(); } catch { return false; } });
  readonly dests = computed(() => this.legal() ? destsOf(this.position().fen) : new Map<Key, Key[]>());
  readonly lastMove = computed<[Key, Key] | undefined>(() => {
    const u = this.position().uci;
    return u ? [u.slice(0, 2) as Key, u.slice(2, 4) as Key] : undefined;
  });
  /** Ungedreht sitzt unten, wer die Aufgabe löst — wie im Löser. */
  readonly orientation = computed<'white' | 'black'>(() => {
    const d = this.draft();
    const start = this.positions()[Math.min((d?.startPly ?? -1) + 1, this.positions().length - 1)]?.fen ?? '';
    const black = start.split(' ')[1] === 'b';
    return black !== !!this.flipped() ? 'black' : 'white';
  });
  readonly shapes = computed(() => toDrawShapes(this.draft()?.shapes[this.ply() - 1]));
  readonly line = computed(() => {
    const d = this.draft(), pos = this.positions();
    return !d ? [] : pos.slice(1).map((p, i) => ({
      index: i, san: p.san, number: moveNumber(d.fen, i), solve: isSolverMove(d, i), noted: !!(d.comments[i] || d.shapes[i]),
      alts: isSolverMove(d, i) ? (d.altMoves[i] ?? []).map(uci => ({ uci, san: sanOf(pos[i].fen, uci) })) : [],
    }));
  });
  readonly currentMove = computed(() => { const i = this.ply() - 1; return i < 0 ? '' : `${moveNumber(this.draft()!.fen, i, true)} ${this.position().san}`; });
  /** Eine Alternative gehört an einen Zug, den der Löser macht. */
  readonly canAlt = computed(() => { const d = this.draft(); return !!d && isSolverMove(d, this.ply()); });
  readonly chapterMatches = computed(() => {
    const typed = (this.draft()?.chapter ?? '').toLowerCase(), names = this.chapters().map(c => c.name);
    return names.some(n => n.toLowerCase() === typed) ? names : names.filter(n => n.toLowerCase().includes(typed));
  });
  /** Zurück zur Kursseite, das Kapitel dieser Linie aufgeklappt. */
  readonly backParams = computed(() => {
    const index = this.chapters().find(c => c.name === (this.draft()?.chapter ?? ''))?.index;
    return index == null ? {} : { chapter: index };
  });

  constructor() {
    this.courses.getDetail(this.bookId).pipe(takeUntilDestroyed()).subscribe({
      next: d => {
        this.courseName.set(d.displayName ?? '');
        this.editable.set(d.canEditLines !== false);
        this.chapters.set(d.chapters.filter(c => c.name).map(c => ({ name: c.name!, index: c.solverIndex ?? null })));
      },
      error: () => { /* Name und Kapitelvorschläge fehlen dann; was sperrt, meldet das Speichern */ },
    });
    this.load();
  }

  load(): void {
    this.loadError.set(null);
    const id = this.lineId();
    if (!id) {
      const blank = emptyDraft(this.route.snapshot.queryParamMap.get('chapter') || null);
      const taken = this.drafts.take();
      this.saved.set(JSON.stringify(blank));
      this.draft.set(taken ? { ...taken, chapter: taken.chapter ?? blank.chapter } : blank);
      this.ply.set(taken ? taken.startPly + 1 : 0);
      return;
    }
    this.api.getLineEdit(this.bookId, id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: line => {
        const place = this.drafts.takePlace(id);
        this.accept(line);
        this.ply.set(Math.min(place?.ply ?? (line.isInfoOnly ? 0 : line.startPly + 1), line.moves.length));
        if (place) this.flipped.set(place.flipped);
      },
      error: e => this.loadError.set(e ?? true),
    });
  }

  private accept(line: CourseLineEdit): void {
    const { id, version, solved, title, chapter, fen, moves, startPly, isInfoOnly, comments, shapes, altMoves } = line;
    const content: CourseLineContent = { title, chapter, fen, moves, startPly, isInfoOnly, comments, shapes, altMoves };
    this.version = version;
    this.solved = solved;
    this.lineId.set(id);
    this.saved.set(JSON.stringify(content));
    this.draft.set(content);
    this.ply.update(p => Math.min(p, moves.length));
    this.conflict.set(false);
  }

  // ===== Brett ==============================================================

  go(ply: number): void {
    this.ply.set(Math.max(0, Math.min(ply, this.positions().length - 1)));
    this.choice.set(null);
  }

  flip(): void { this.flipped.update(f => !f); }

  onMove(m: { orig: Key; dest: Key; promotion?: string }): void {
    const d = this.draft()!, ply = this.ply(), fen = this.position().fen;
    const uci = uciFrom(fen, m.orig, m.dest, m.promotion);
    if (!uci) return;
    if (d.moves[ply] === uci) { this.go(ply + 1); return; }
    if (ply < d.moves.length) {
      // Der Zug steht schon auf dem Brett; ein neues Stellungs-Objekt nimmt ihn zurück, bis entschieden ist.
      this.draft.set({ ...d, moves: [...d.moves] });
      this.choice.set({ uci, san: sanOf(fen, uci) });
      return;
    }
    this.draft.set(playAt(d, ply, uci));
    this.go(ply + 1);
  }

  chooseAlt(): void {
    const c = this.choice(), d = this.draft()!;
    if (c && !d.altMoves[this.ply()]?.includes(c.uci)) this.draft.set(toggleAlt(d, this.ply(), c.uci));
    this.choice.set(null);
  }

  chooseMain(): void {
    const c = this.choice(), ply = this.ply();
    if (!c) return;
    this.draft.set(playAt(this.draft()!, ply, c.uci));
    this.go(ply + 1);
  }

  removeAlt(index: number, uci: string): void { this.draft.set(toggleAlt(this.draft()!, index, uci)); }

  cutHere(): void {
    this.confirm.ask('courses.editor.cutConfirm', {}, { confirm: this.translate.instant('courses.editor.cut') }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(ok => { if (ok) { this.draft.set(truncate(this.draft()!, this.ply())); this.choice.set(null); } });
  }

  async setPosition(): Promise<void> {
    const { LinePositionDialogComponent } = await import('./line-position-dialog.component');
    const d = this.draft()!;
    const data: LinePositionDialogData = { fen: d.fen, flipped: this.orientation() === 'black' };
    this.dialog.open<unknown, LinePositionDialogData, string>(LinePositionDialogComponent, { data, width: '520px', maxWidth: '94vw' }).afterClosed().pipe(
      switchMap(fen => !fen || fen === d.fen ? of(null)
        : (d.moves.length ? this.confirm.ask('courses.editor.position.confirm', {}, { confirm: this.translate.instant('analysis.setup.apply') }) : of(true))
          .pipe(switchMap(ok => of(ok ? fen : null)))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(fen => {
      if (!fen) return;
      this.draft.set({ ...truncate(this.draft()!, 0), fen });
      this.go(0);
    });
  }

  toggleDraw(): void { this.color.update(c => (c ? null : 'green')); }
  onShapes(list: DrawShape[]): void { this.draft.set(withShapes(this.draft()!, this.ply() - 1, fromDrawShapes(list))); }
  onDrawn(s: { orig: string; dest: string | null }): void {
    const d = this.draft()!, key = this.ply() - 1;
    this.draft.set(withShapes(d, key, toggleShape(d.shapes[key] ?? [], { o: s.orig, d: s.dest, b: this.color()! })));
  }

  // ===== Angaben ============================================================

  patch(part: Partial<CourseLineContent>): void { this.draft.set({ ...this.draft()!, ...part }); }
  solveHere(): void { this.draft.set(startAt(this.draft()!, this.ply())); }
  setComment(text: string): void { this.draft.set(withComment(this.draft()!, this.ply() - 1, text)); }

  // ===== Speichern ==========================================================

  save(): void {
    const d = this.draft();
    if (!d || this.saving() || this.problem()) return;
    const id = this.lineId(), before = this.saved(), wasSolved = this.solved, content = forSaving(d);
    this.saving.set(true);
    (id ? this.api.updateLine(this.bookId, id, content, this.version) : this.api.createLine(this.bookId, content))
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: line => {
          this.saving.set(false);
          this.accept(line);
          this.noteChapter(line.chapter);
          if (!id) {
            this.drafts.keepPlace(line.id, this.ply(), this.flipped());
            void this.router.navigate(['/courses', this.bookId, 'lines', line.id, 'edit'], { replaceUrl: true });
          }
          this.snackbar.success(this.translate.instant('courses.editor.saved'));
          if (wasSolved && taskOf(JSON.parse(before)) !== taskOf(line)) this.offerUnsolved(line.id);
        },
        error: e => {
          this.saving.set(false);
          if (e?.error?.code === 'course_line_changed') this.conflict.set(true);
          else this.snackbar.warn(apiErrorText(e, this.translate, 'courses.editor.saveFailed'));
        },
      });
  }

  private noteChapter(name: string | null): void {
    if (name && !this.chapters().some(c => c.name === name)) this.chapters.update(list => [...list, { name, index: null }]);
  }

  /** Eine gelöste Linie hat jetzt eine andere Aufgabe: der Haken bleibt, außer man will ihn weg haben. */
  private offerUnsolved(lineId: number): void {
    this.confirm.ask('courses.editor.solvedBefore', {}, {
      confirm: this.translate.instant('courses.solved.markUnsolved'), cancel: this.translate.instant('courses.editor.keepSolved'), harmless: true,
    }).pipe(switchMap(ok => ok ? this.api.setSolved(this.bookId, false, { lineIds: [lineId] }) : of(null)), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => { if (r) this.solved = false; },
      error: e => this.snackbar.warn(apiErrorText(e, this.translate, 'courses.solved.failed')),
    });
  }

  /** Fremde Änderung übernehmen, die eigene verwerfen. */
  reload(): void { this.draft.set(null); this.conflict.set(false); this.load(); }

  /** Eigene Fassung behalten: nur den neuen Stand holen und darüber speichern. */
  overwrite(): void {
    this.api.getLineEdit(this.bookId, this.lineId()!).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: line => { this.version = line.version; this.conflict.set(false); this.save(); },
      error: e => this.snackbar.warn(apiErrorText(e, this.translate, 'courses.editor.saveFailed')),
    });
  }

  /** Nächste Linie im selben Kapitel. */
  another(): void {
    const chapter = this.draft()?.chapter ?? null;
    void this.router.navigate(['/courses', this.bookId, 'lines', 'new'], { queryParams: chapter ? { chapter } : {} });
  }

  // ===== Verlassen, Tasten ==================================================

  canLeave(): boolean | Observable<boolean> { return !this.dirty() || this.confirm.ask('courses.editor.discard', undefined, { confirm: this.translate.instant('games.edit.discard') }); }

  protected onUnload(e: BeforeUnloadEvent): void {
    if (this.dirty()) e.preventDefault();
  }

  protected onKey(e: KeyboardEvent): void {
    if (!this.draft()) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (this.dirty()) this.save();
      return;
    }
    if (!isBoardHotkey(e)) return;
    const to = { ArrowLeft: this.ply() - 1, ArrowRight: this.ply() + 1, Home: 0, End: this.draft()!.moves.length }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    this.go(to);
  }
}

/** Was die Aufgabe ausmacht — Texte und Pfeile zählen nicht. */
function taskOf(l: Pick<CourseLineContent, 'fen' | 'moves' | 'startPly' | 'isInfoOnly'>): string {
  return JSON.stringify([l.fen, l.moves, l.startPly, l.isInfoOnly]);
}
