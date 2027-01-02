import { Component, OnDestroy, OnInit, HostListener, ChangeDetectionStrategy, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ParsedGame, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { HasPresentation, PresentView } from '../../shared/present/present-frame';
import { lineListKey } from '../../shared/reading/line-list-keys';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingOf } from '../../shared/reading/reading.util';
import { LineStore } from '../lines/line-store';
import { injectLineStores } from '../lines/line-stores';
import { LineViewComponent } from '../lines/line-view.component';
import { splitLineComment } from './reading-comment.util';
import { RepertoireService, SharedLine } from '../../core/repertoire.service';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf } from '../../shared/shortcuts/shortcuts';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { AuthService } from '../../core/auth.service';
import { localizeSan } from '../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../shared/chess/san-notation';
import { numberedMove } from '../../shared/chess/move-number';

/** Öffentliche Nur-Ansehen-Seite einer geteilten Repertoire-Linie (Route <c>/l/:token</c>, kein Login nötig), in der Leseansicht. */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-shared-line',
  standalone: true,
  imports: [
    CommonModule, MatButtonModule, MatIconModule, MatCardModule, MatFormFieldModule, MatProgressSpinnerModule, MatSelectModule,
    TranslatePipe, RouterLink, ShareUnavailableComponent, LoadErrorComponent, LineViewComponent,
  ],
  template: `
    <div class="page" [class.message]="!line">
      @if (loading) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (loadFailed) {
        <mat-card class="load-card"><app-load-error (retry)="load()" /></mat-card>
      } @else if (notFound) {
        <!-- d12: EIN Zustand für alle ungültigen Teilen-Links (DESIGN 5.10/5.11) — mit Weg zurück statt Sackgasse. -->
        <app-share-unavailable textKey="repertoire.shareLine.notFound">
          @if (loggedIn) {
            <a mat-stroked-button routerLink="/repertoires" class="to-repertoires">{{ 'repertoire.list.link' | translate }}</a>
          }
        </app-share-unavailable>
      } @else if (line && store()) {
        <app-line-view area="repertoires" [cursor]="reading" [store]="store()!" [title]="line.title || ('repertoire.shareLine.defaultTitle' | translate)" [split]="splitComment">
          <ng-container line-meta>
            @if (line.repertoireName) { <span class="rep">{{ line.repertoireName }}</span> }
            <span class="date">{{ line.createdAt | date:'mediumDate' }}</span>
            @if (line.expiresAt) { <span class="date">{{ 'repertoire.shareLine.validUntil' | translate: { date: (line.expiresAt | date:'mediumDate') } }}</span> }
          </ng-container>
          <!-- Geteiltes Kapitel: je Linie eine Partie im PGN → Linie wählen, vor/zurück. -->
          @if (games.length > 1) {
          <div line-actions class="line-picker">
            <button mat-icon-button (click)="pickLine(index - 1)" [disabled]="index <= 0"
                    [attr.aria-label]="'repertoire.shareLine.prevLine' | translate"><mat-icon>chevron_left</mat-icon></button>
            <mat-form-field class="line-select" appearance="outline" subscriptSizing="dynamic">
              <mat-select [value]="index" (selectionChange)="pickLine($event.value)"
                          [aria-label]="'repertoire.shareLine.pickLine' | translate">
                @for (g of games; track $index) {
                  <mat-option [value]="$index">{{ lineLabel($index) }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <button mat-icon-button (click)="pickLine(index + 1)" [disabled]="index >= games.length - 1"
                    [attr.aria-label]="'repertoire.shareLine.nextLine' | translate"><mat-icon>chevron_right</mat-icon></button>
            <span class="line-count">{{ 'repertoire.shareLine.lineOf' | translate: { n: index + 1, total: games.length } }}</span>
          </div>
          }
        </app-line-view>
      }
    </div>
  `,
  styles: [`
    .message { max-width: 1160px; margin: 0 auto; padding: 16px; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .load-card { padding: 8px 24px; }
    /* Der Name steht ganz da, Datum und Gültigkeit rutschen als Ganzes (a1-rk-geteilte-linie-datum-handy). */
    .rep, .date { padding: 1px 8px; border-radius: 10px; background: color-mix(in srgb, currentColor 7%, transparent); color: color-mix(in srgb, var(--rh-ink) 75%, transparent); }
    .rep { overflow-wrap: anywhere; }
    .date { white-space: nowrap; }
    .line-picker { display: flex; align-items: center; gap: 4px; min-width: 0; }
    .line-select { flex: 1 1 260px; min-width: 0; max-width: 420px; --mat-form-field-container-height: 44px; --mat-form-field-container-vertical-padding: 10px; }
    .line-count { white-space: nowrap; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-left: 4px; }
    @media (max-width: 1150.98px) { .line-count { display: none; } }
    @media (max-width: 768px) { .line-picker { width: 100%; } }
  `]
})
export class SharedLineComponent implements OnInit, OnDestroy, HasPresentation {
  line: SharedLine | null = null;
  loading = true;
  notFound = false;
  /** Netz/5xx: „Erneut versuchen“ statt „gibt es nicht“ (loadErrorKind). */
  loadFailed = false;
  /** Die geteilten Linien; `index` ist die offene. */
  games: ParsedGame[] = [];
  private raw: string[] = [];
  index = 0;
  readonly reading = new ReadingCursor();
  readonly store = signal<LineStore | null>(null);
  private readonly lineStores = injectLineStores(this.reading);
  private readonly lineView = viewChild(LineViewComponent);
  presentView(): PresentView | null { return this.lineView()?.presentView() ?? null; }
  readonly splitComment = splitLineComment;
  private readonly auth = inject(AuthService);
  private readonly translate = inject(TranslateService);
  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  constructor(
    private route: ActivatedRoute,
    private repertoires: RepertoireService,
  ) {}

  ngOnInit(): void { this.fetch(); }

  loadPgn(pgn: string): void {
    const parsed = parsePgnTextWithSource(pgn);
    this.games = parsed.map(p => p.game);
    this.raw = parsed.map(p => p.raw);
    this.index = 0;
    if (this.games.length) this.pickLine(0); else this.reading.load([]);
  }

  /** „Erneut versuchen“ nach einem Netz-/Serverfehler. */
  load(): void {
    this.loading = true; this.notFound = false; this.loadFailed = false;
    this.fetch();
  }

  private fetch(): void {
    const token = this.route.snapshot.paramMap.get('token') || '';
    this.repertoires.getSharedLine(token).subscribe({
      next: l => { this.line = l; this.loadPgn(l.pgn); this.loading = false; },
      error: err => {
        if (loadErrorKind(err) === 'missing') this.notFound = true; else this.loadFailed = true;
        this.loading = false;
      },
    });
  }

  shortcuts(): ShortcutId[] {
    return available([this.index < this.games.length - 1, 'nextLine'], [this.index > 0, 'previousLine']);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!isBoardHotkey(event)) return;
    // Bild↓/Bild↑ rollen hier weiter den Text.
    if (this.games.length < 2 || event.key.startsWith('Page')) return;
    const by = lineListKey(shortcutOf(event), this.reading, splitLineComment);
    if (!by) return;
    event.preventDefault();
    this.pickLine(this.index + by);
  }

  private closeLine(): void {
    const store = this.store();
    this.store.set(null);
    store?.destroy();
  }

  ngOnDestroy(): void { this.closeLine(); }

  /** Linie eines geteilten Kapitels wählen (außerhalb des Bereichs: nichts). */
  pickLine(index: number): void {
    if (index < 0 || index >= this.games.length) return;
    this.index = index;
    this.closeLine();
    const store = this.lineStores(readingOf(this.games[index], this.raw[index]), this.line?.title ?? null);
    this.reading.load(store.lines());
    this.store.set(store);
  }

  /** Eintrag der Linienauswahl: „3. Sizilianisch, Najdorf — 6.Lg5“ (Titel + letzter Zug, damit gleiche Titel unterscheidbar sind). */
  lineLabel(index: number): string {
    const g = this.games[index];
    if (!g) return '';
    const title = g.headers['Event'] && g.headers['Event'] !== '?' ? g.headers['Event'] : '';
    const last = g.moves.length > 0 ? g.moves[g.moves.length - 1] : null;
    let lastText = '';
    if (last) {
      const fen = g.fens[g.moves.length - 1] ?? '';
      const parts = fen.split(' ');
      const fullmove = Number(parts[5]) || 0;
      // fens[i] = Stellung VOR Halbzug i → Zugnummer + wer zieht; Schwarz ⇒ „N…Sf6“.
      const san = localizeSan(last.san, this.translate.currentLang(), spokenNotation());   // Eintrag der Auswahl: wird vorgelesen
      lastText = numberedMove(fullmove, parts[1] !== 'b', san);
    }
    return [`${index + 1}.`, title, lastText ? `– ${lastText}` : ''].filter(Boolean).join(' ');
  }
}
