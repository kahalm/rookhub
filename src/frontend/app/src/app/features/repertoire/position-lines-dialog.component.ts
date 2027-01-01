import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EMPTY, Observable, Subscription, expand, last, map, of, switchMap, takeWhile, timeout } from 'rxjs';
import { RepertoireLineMatch, RepertoirePositionMatch, RepertoireScope, RepertoireService } from '../../core/repertoire.service';
import { SanPipe } from '../../shared/chess/san.pipe';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { PHONE_QUERY, mediaSignal } from '../../shared/layout/wide-media';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { ReadingLine, readingOf } from '../../shared/reading/reading.util';
import { shortcutOf, available } from '../../shared/shortcuts/shortcuts';
import { offerShortcuts } from '../../shared/shortcuts/shortcut.service';
import { ReadingEngineDirective } from '../games/reading-engine.directive';
import { splitLineComment } from './reading-comment.util';
import type { LineKeyResolver } from './repertoire-line-link';

export interface PositionLinesData {
  /** Gesuchte Stellung; an ihr beginnt jede Linie. */
  fen: string;
  repertoires: RepertoirePositionMatch[];
  sections: LineKeyResolver;
  scope?: RepertoireScope | null;
  flipped?: boolean;
}
/** Gewählte Aktion zur offenen Linie; der Aufrufer navigiert. */
export interface PositionLinesResult { target: 'train' | 'view'; rep: RepertoirePositionMatch; line: RepertoireLineMatch; }

const PAGE = 100;
const TIMEOUT_MS = 20_000;

/** „Alle durchgehen“: die Linien, in denen eine Stellung vorkommt, nacheinander in der Leseansicht, jede ab dieser Stellung. */
@Component({
  selector: 'app-position-lines-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, LoadErrorComponent, ReadingEngineDirective, ReadingViewComponent],
  host: { '(window:keydown)': 'onKeyDown($event)' },
  template: `
    <div class="lines" [class.phone]="phone()">
      <div class="head">
        <div class="picker">
          <button mat-icon-button type="button" class="prev" (click)="open(index() - 1)" [disabled]="index() <= 0"
                  [appIconLabel]="'repertoire.shareLine.prevLine' | translate"><mat-icon>chevron_left</mat-icon></button>
          <span class="count" aria-live="polite">{{ 'repertoire.shareLine.lineOf' | translate: { n: index() + 1, total } }}</span>
          <button mat-icon-button type="button" class="next" (click)="open(index() + 1)" [disabled]="index() >= total - 1"
                  [appIconLabel]="'repertoire.shareLine.nextLine' | translate"><mat-icon>chevron_right</mat-icon></button>
        </div>
        <div class="about">
          <span class="name">@if (line(); as l) { {{ (l.lineName | san:'text') || ('positionInReps.unnamedLine' | translate) }} } @else { &nbsp; }</span>
          <span class="origin">{{ origin() }}</span>
        </div>
        <button mat-icon-button type="button" class="train" (click)="finish('train')" [disabled]="!line()"
                [appIconLabel]="'positionInReps.train' | translate"><mat-icon>fitness_center</mat-icon></button>
        <button mat-icon-button type="button" class="view" (click)="finish('view')" [disabled]="!line()"
                [appIconLabel]="'positionInReps.view' | translate"><mat-icon>visibility</mat-icon></button>
        <button mat-icon-button type="button" class="close" (click)="ref.close()" [attr.aria-label]="'common.close' | translate"><mat-icon>close</mat-icon></button>
      </div>
      <div class="body">
        @if (failure()) {
          <app-load-error [error]="failure()" (retry)="open(index())" />
        } @else {
          <app-reading-view appReadingEngine [cursor]="reading" [split]="split" [flipped]="!!data.flipped" />
        }
      </div>
    </div>
  `,
  styles: [`
    .lines { display: flex; flex-direction: column; height: 90vh; max-height: 90vh; overflow: hidden; }
    .head {
      display: flex; align-items: center; gap: 4px 8px; flex: none; padding: 8px 12px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    }
    .picker { display: flex; align-items: center; flex: none; }
    .count { min-width: 8em; text-align: center; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
    .about { flex: 1; min-width: 0; }
    .name, .origin { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name { font-weight: 600; }
    .origin { font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .body {
      flex: 1; min-height: 0; overflow-y: auto; box-sizing: border-box; padding: 16px;
      width: min(94vw, calc(var(--board-size) + 508px));
      --board-size: clamp(300px, min(calc(90vh - 200px), calc(100vw - 480px)), 720px);
      --reading-board: var(--board-size);
    }
    @media (max-width: 768px) { .body { width: 100%; padding: 8px 0; } }
    @media (max-width: 599.98px) {
      .head { flex-wrap: wrap; padding: 4px 8px; }
      /* Oben blättern und schließen, darunter die Linie mit ihren Aktionen: sonst bricht ✕ bei 320 px um. */
      .close { margin-left: auto; }
      .about, .train, .view { order: 1; }
      .about { flex-basis: calc(100% - 112px); }
      .count { min-width: 6em; }
    }
    .lines.phone { height: 90dvh; max-height: 90dvh; }
    .phone .body { display: flex; flex-direction: column; padding: 0; overflow: hidden; --reading-phone-board: calc(90dvh - 380px); }
    .phone app-reading-view { flex: 1 1 0; }
  `],
})
export class PositionLinesDialogComponent implements OnInit, OnDestroy {
  readonly data = inject<PositionLinesData>(MAT_DIALOG_DATA);
  readonly ref = inject<MatDialogRef<PositionLinesDialogComponent, PositionLinesResult>>(MatDialogRef);
  private readonly api = inject(RepertoireService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly phone = mediaSignal(PHONE_QUERY);
  readonly reading = new ReadingCursor();
  readonly split = splitLineComment;
  /** Eigene Listen: nachgeladene Linien ändern die Trefferliste dahinter nicht. */
  private readonly reps = this.data.repertoires.map(r => ({ ...r, lines: [...r.lines] }));
  readonly total = this.reps.reduce((sum, r) => sum + countOf(r), 0);
  readonly index = signal(0);
  readonly line = signal<RepertoireLineMatch | null>(null);
  readonly failure = signal<unknown>(null);
  private readonly rep = signal<RepertoirePositionMatch | null>(null);
  readonly origin = computed(() => [this.rep()?.repertoireName, this.line()?.chapter].filter(Boolean).join(' · '));
  private loading: Subscription | null = null;

  constructor() { offerShortcuts(() => available([this.index() < this.total - 1, 'nextLine'], [this.index() > 0, 'previousLine'])); }

  ngOnInit(): void { this.open(0); }
  ngOnDestroy(): void { this.loading?.unsubscribe(); }

  /** Linie `index` öffnen (außerhalb: nichts). Die vorige Anfrage ist damit überholt. */
  open(index: number): void {
    if (index < 0 || index >= this.total) return;
    this.loading?.unsubscribe();
    this.index.set(index);
    this.failure.set(null);
    this.line.set(null);
    let at = index, r = 0;
    while (at >= countOf(this.reps[r])) at -= countOf(this.reps[r++]);
    const rep = this.reps[r];
    this.loading = this.lineAt(rep, at).pipe(
      switchMap(line => this.data.sections.section(rep.repertoireId, line).pipe(map(raw => ({ line, raw })))),
    ).subscribe({
      next: ({ line, raw }) => {
        const parsed = raw ? parsePgnTextWithSource(raw)[0] : undefined;
        if (!parsed) { this.failure.set(true); return; }   // Linie inzwischen gelöscht oder unlesbar: kein leeres Brett
        this.rep.set(rep);
        this.line.set(line);
        const lines = readingOf(parsed.game, parsed.raw);
        this.reading.load(lines, line.ply - 1);
        const inVariation = line.ply < 0 ? placeOf(lines, this.data.fen) : null;
        if (inVariation) this.reading.goTo(...inVariation);
      },
      error: (err: unknown) => this.failure.set(err ?? true),
    });
  }

  finish(target: 'train' | 'view'): void {
    const rep = this.rep(), line = this.line();
    if (rep && line) this.ref.close({ target, rep, line });
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key.startsWith('Page') || !isBoardHotkey(event, this.host)) return;   // Bild↓/Bild↑ rollen den Text
    const id = shortcutOf(event), by = id === 'nextLine' ? 1 : id === 'previousLine' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    this.open(this.index() + by);
  }

  /** Die Übersicht bringt je Repertoire nur die ersten Linien; fehlende seitenweise holen, bis `at` dabei ist. */
  private lineAt(rep: RepertoirePositionMatch, at: number): Observable<RepertoireLineMatch> {
    if (rep.lines[at]) return of(rep.lines[at]);
    const page = () => this.api.lookupPosition(this.data.fen, { repertoireId: rep.repertoireId, skip: rep.lines.length, take: PAGE, ...this.data.scope }).pipe(
      timeout(TIMEOUT_MS),
      map(res => {
        const known = new Set(rep.lines.map(l => l.gameIndex));
        const more = (res.repertoires?.find(r => r.repertoireId === rep.repertoireId)?.lines ?? []).filter(l => !known.has(l.gameIndex));
        rep.lines.push(...more);
        if (!more.length) throw new Error('line gone');   // Repertoire inzwischen geändert
        return rep.lines[at];
      }));
    return page().pipe(expand(line => line ? EMPTY : page()), takeWhile(line => !line, true), last());
  }
}

/** Linie und Zug, nach dem die Stellung auf dem Brett steht (ohne en passant und Zähler, die schreibt jeder anders). */
function placeOf(lines: readonly ReadingLine[], fen: string): [number, number] | null {
  const key = (f: string) => f.split(' ', 3).join(' '), wanted = key(fen);
  for (let id = 0; id < lines.length; id++) {
    const at = lines[id].moves.findIndex(m => key(m.fen) === wanted);
    if (at >= 0) return [id, at];
  }
  return null;
}

function countOf(rep: RepertoirePositionMatch): number { return rep.lineCount ?? rep.lines.length; }
