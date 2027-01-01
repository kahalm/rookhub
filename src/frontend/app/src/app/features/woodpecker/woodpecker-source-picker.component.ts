import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { SnackbarService } from '../../core/snackbar.service';
import { CourseChapter, CourseListItem, CourseService } from '../courses/course.service';
import { Ebook, EbookService, ebookAuthor } from '../ebooks/ebook.service';
import { WoodpeckerSource } from './woodpecker.service';

/** Auswahl samt Summe; `books` = Kurse mit mindestens einer gewählten Aufgabe. */
export interface WoodpeckerSelection { sources: WoodpeckerSource[]; puzzles: number; books: number; }

/** Stand der Kapitelliste eines aufgeklappten Kurses. */
type ChapterState = CourseChapter[] | 'loading' | 'failed';

/** Kapitelschlüssel der API: der Name, „“ = ohne Kapitel. */
const keyOf = (c: CourseChapter): string => c.name ?? '';

/**
 * Auswahl für den festen Satz: je Kurs ganz (Häkchen) oder einzelne Kapitel (Pfeil klappt sie auf, lädt sie erst dann).
 * Alle Kapitel einzeln angekreuzt = ganzer Kurs. Reihenfolge des ersten Ankreuzens = Reihenfolge in Zyklus 1. E-Books:
 * Buch suchen → es wird als persönlicher Kurs angelegt (vorhandener Weg „Als Kurs anlegen“) und gleich ganz gewählt.
 */
@Component({
  selector: 'app-woodpecker-source-picker',
  imports: [DecimalPipe, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule,
    TranslatePipe, IconLabelDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (c of courses(); track c.bookId) {
      @let open = expanded().has(c.bookId);
      <div class="row" [attr.data-book]="c.bookId">
        <mat-checkbox class="course" [checked]="isWhole(c.bookId)" [indeterminate]="isPartial(c.bookId)" [disabled]="disabled()"
          (change)="toggleCourse(c.bookId, $event.checked)">
          <span class="name">{{ c.displayName }}</span>
          <span class="count">{{ (c.puzzleCount === 1 ? 'woodpecker.puzzlesOne' : 'woodpecker.puzzles') | translate: { count: (c.puzzleCount | number) } }}</span>
          @if (metaOf()(c); as meta) { <span class="meta">{{ meta }}</span> }
        </mat-checkbox>
        <button mat-icon-button type="button" class="expand" [attr.aria-expanded]="open" (click)="toggleExpand(c.bookId)"
          [appIconLabel]="(open ? 'woodpecker.fixed.hideChapters' : 'woodpecker.fixed.showChapters') | translate: { name: c.displayName }">
          <mat-icon>{{ open ? 'expand_less' : 'expand_more' }}</mat-icon>
        </button>
      </div>
      @if (open) {
        <div class="chapters">
          @let list = chapters()[c.bookId];
          @if (list === 'failed') {
            <button mat-button type="button" (click)="loadChapters(c.bookId)"><mat-icon>refresh</mat-icon>{{ 'woodpecker.fixed.chaptersFailed' | translate }}</button>
          } @else if (!list || list === 'loading') {
            <mat-progress-bar mode="indeterminate" />
          } @else {
            @for (ch of list; track ch.index) {
              <mat-checkbox class="chapter" [checked]="isChapter(c.bookId, ch)" [disabled]="disabled()" (change)="toggleChapter(c.bookId, ch, $event.checked)">
                <span class="name">{{ ch.label ?? ch.name ?? ('courses.browse.noChapter' | translate) }}</span>
                <span class="count">{{ ch.puzzleCount | number }}</span>
              </mat-checkbox>
            }
          }
        </div>
      }
    }

    <details class="ebooks">
      <summary>{{ 'woodpecker.fixed.ebookTitle' | translate }}</summary>
      <p class="hint">{{ 'woodpecker.fixed.ebookHint' | translate }}</p>
      <form class="ebook-search" (submit)="$event.preventDefault(); searchEbooks(q.value)">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>{{ 'woodpecker.fixed.ebookSearch' | translate }}</mat-label>
          <input #q matInput enterkeyhint="search" />
        </mat-form-field>
        <button mat-icon-button type="submit" [disabled]="searching()" [appIconLabel]="'woodpecker.fixed.ebookSearch' | translate"><mat-icon>search</mat-icon></button>
      </form>
      @if (searching()) { <mat-progress-bar mode="indeterminate" /> }
      @if (ebooks(); as found) {
        @for (b of found; track b.id) {
          <div class="row ebook">
            <span class="ebook-name"><span class="name">{{ b.title }}</span><span class="count">{{ ebookAuthor(b.author) }}</span></span>
            <button mat-stroked-button type="button" [disabled]="adding() !== null || disabled()" (click)="addEbook(b)">
              {{ (adding() === b.id ? 'woodpecker.fixed.ebookAdding' : 'common.add') | translate }}
            </button>
          </div>
        } @empty {
          <p class="hint">{{ 'woodpecker.fixed.ebookNone' | translate }}</p>
        }
      }
    </details>
  `,
  styles: [`
    :host { display: block; }
    .row { display: flex; align-items: center; gap: 4px; }
    .course { flex: 1 1 auto; min-width: 0; }
    .expand { flex: none; }
    .chapter { display: block; }
    .chapters { margin: 0 0 8px 20px; padding-left: 8px; border-left: 1px solid var(--mat-sys-outline-variant); }
    /* Ganze Zeile ≥ 44 px und antippbar (DESIGN 2.5/7), wie die Kursliste des Dialogs. */
    :host ::ng-deep mat-checkbox .mdc-form-field { display: flex; width: 100%; min-height: 44px; align-items: center; }
    :host ::ng-deep mat-checkbox .mdc-label { flex: 1 1 auto; min-width: 0; padding-block: 4px; }
    .name { margin-right: .5em; overflow-wrap: anywhere; }
    .count { font-size: .85em; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .meta { display: block; font-size: .8em; color: var(--mat-sys-on-surface-variant); }
    .course .count, .chapter .count { white-space: nowrap; }
    .ebooks { margin-top: 12px; }
    .ebooks summary { cursor: pointer; min-height: 44px; padding: 10px 0; box-sizing: border-box; }
    .hint { margin: 0 0 8px; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .ebook-search { display: flex; align-items: center; gap: 4px; }
    .ebook-search mat-form-field { flex: 1 1 auto; min-width: 0; }
    .ebook { min-height: 52px; }
    .ebook-name { flex: 1 1 auto; min-width: 0; }
    .ebook button { flex: none; }
  `],
})
export class WoodpeckerSourcePickerComponent {
  readonly ebookAuthor = ebookAuthor;
  /** Angezeigte Kurse (schon gefiltert). */
  readonly courses = input.required<CourseListItem[]>();
  readonly disabled = input(false);
  /** Unterscheidende Zeile für gleichnamige Kurse („“ = keine). */
  readonly metaOf = input<(c: CourseListItem) => string>(() => '');
  readonly selectionChange = output<WoodpeckerSelection>();
  /** Aus einem E-Book ist ein Kurs geworden (bzw. es gab ihn schon) — der Dialog nimmt ihn in seine Liste auf. */
  readonly courseAdded = output<{ bookId: number; displayName: string; puzzleCount: number }>();

  private readonly courseService = inject(CourseService);
  private readonly ebookService = inject(EbookService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly expanded = signal<ReadonlySet<number>>(new Set());
  readonly chapters = signal<Record<number, ChapterState>>({});
  /** Gewählt, in Reihenfolge des ersten Ankreuzens; `chapters: null` = ganzer Kurs. */
  readonly selected = signal<WoodpeckerSource[]>([]);
  private readonly byId = computed(() => new Map(this.selected().map(s => [s.bookId, s])));
  /** Aufgaben je Kurs, auch wenn der Filter ihn gerade ausblendet. */
  private readonly sizes = new Map<number, number>();

  readonly ebooks = signal<Ebook[] | null>(null);
  readonly searching = signal(false);
  readonly adding = signal<number | null>(null);

  isWhole(bookId: number): boolean { return this.byId().get(bookId)?.chapters === null; }
  isPartial(bookId: number): boolean { return !!this.byId().get(bookId)?.chapters?.length; }
  isChapter(bookId: number, c: CourseChapter): boolean {
    const s = this.byId().get(bookId);
    return !!s && (s.chapters === null || s.chapters.includes(keyOf(c)));
  }

  toggleCourse(bookId: number, checked: boolean): void { this.set(bookId, checked ? null : []); }

  toggleChapter(bookId: number, chapter: CourseChapter, checked: boolean): void {
    const all = this.loaded(bookId).map(keyOf);
    const now = this.byId().get(bookId)?.chapters;
    const rest = (now === null ? all : now ?? []).filter(k => k !== keyOf(chapter));
    const next = checked ? [...rest, keyOf(chapter)] : rest;
    this.set(bookId, next.length === all.length ? null : next);
  }

  toggleExpand(bookId: number): void {
    const open = new Set(this.expanded());
    if (!open.delete(bookId)) open.add(bookId);
    this.expanded.set(open);
    this.revealChapters(bookId);
    if (open.has(bookId) && !Array.isArray(this.chapters()[bookId])) this.loadChapters(bookId);
  }

  loadChapters(bookId: number): void {
    const put = (s: ChapterState) => this.chapters.update(m => ({ ...m, [bookId]: s }));
    put('loading');
    this.courseService.getChapters(bookId, this.translate.getCurrentLang()).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: list => { put(list); this.revealChapters(bookId); },
        error: () => { put('failed'); this.revealChapters(bookId); },
      });
  }

  /** Endet der aufgeklappte Block unter dem sichtbaren Rollbereich, kommt die Kurszeile nach oben (DESIGN 4.6). */
  private revealChapters(bookId: number): void {
    afterNextRender(() => {
      const row = this.expanded().has(bookId) ? this.host.nativeElement.querySelector(`[data-book="${bookId}"]`) : null;
      const block = row?.nextElementSibling;
      if (!row || !block) return;
      let box = row.parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      const bottom = Math.min(window.innerHeight, box?.getBoundingClientRect().bottom ?? window.innerHeight);
      if (block.getBoundingClientRect().bottom > bottom) row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, { injector: this.injector });
  }

  searchEbooks(term: string): void {
    if (!term.trim() || this.searching()) return;
    this.searching.set(true);
    this.ebookService.list({ search: term.trim(), pageSize: 50 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      // Nur Bücher mit erkannten Diagrammen; ob Lösungen dabei sind, sagt erst das Anlegen.
      next: r => { this.searching.set(false); this.ebooks.set(r.items.filter(b => b.diagramState === 'done' && b.diagramCount > 0)); },
      error: () => { this.searching.set(false); this.snackbar.warn(this.translate.instant('woodpecker.fixed.ebookFailed')); },
    });
  }

  addEbook(book: Ebook): void {
    if (this.adding() !== null) return;
    this.adding.set(book.id);
    this.ebookService.createCourse(book.id, true).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: c => {
        this.adding.set(null);
        this.ebooks.update(list => list?.filter(b => b.id !== book.id) ?? null);
        this.sizes.set(c.bookId, c.puzzleCount);
        this.courseAdded.emit({ bookId: c.bookId, displayName: c.displayName, puzzleCount: c.puzzleCount });
        this.set(c.bookId, null);
        this.snackbar.success(this.translate.instant('woodpecker.fixed.ebookAdded', { name: c.displayName }));
      },
      error: (e: HttpErrorResponse) => {
        this.adding.set(null);
        this.snackbar.warn(this.translate.instant(e.status === 400 ? 'ebooks.reader.courseNoSolutions' : 'woodpecker.fixed.ebookFailed'));
      },
    });
  }

  private loaded(bookId: number): CourseChapter[] {
    const list = this.chapters()[bookId];
    return Array.isArray(list) ? list : [];
  }

  private set(bookId: number, chapters: string[] | null): void {
    const course = this.courses().find(c => c.bookId === bookId);
    if (course) this.sizes.set(bookId, course.puzzleCount);
    const entry: WoodpeckerSource = { bookId, chapters };
    this.selected.update(list => chapters?.length === 0 ? list.filter(s => s.bookId !== bookId)
      : list.some(s => s.bookId === bookId) ? list.map(s => (s.bookId === bookId ? entry : s)) : [...list, entry]);
    const sources = this.selected();
    const size = (s: WoodpeckerSource) => s.chapters === null ? this.sizes.get(s.bookId) ?? 0
      : this.loaded(s.bookId).filter(c => s.chapters!.includes(keyOf(c))).reduce((n, c) => n + c.puzzleCount, 0);
    this.selectionChange.emit({ sources, puzzles: sources.reduce((n, s) => n + size(s), 0), books: sources.length });
  }
}
