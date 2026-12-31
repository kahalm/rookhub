import { Component, OnInit, HostListener, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import { ParsedGame, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { readingKey } from '../../shared/reading/reading-keys';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingOf } from '../../shared/reading/reading.util';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { ReadingEngineDirective } from '../games/reading-engine.directive';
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

/** Öffentliche Nur-Ansehen-Seite einer geteilten Repertoire-Linie (Route <c>/l/:token</c>, kein Login nötig), in der Leseansicht. */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-shared-line',
  standalone: true,
  imports: [
    CommonModule, MatButtonModule, MatIconModule, MatCardModule, MatProgressSpinnerModule,
    TranslatePipe, SanPipe, RouterLink, ShareUnavailableComponent, LoadErrorComponent, ReadingEngineDirective, ReadingViewComponent,
  ],
  template: `
    <div class="shared-page">
      @if (loading) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (loadFailed) {
        <mat-card class="load-card"><app-load-error (retry)="load()" /></mat-card>
      } @else if (notFound) {
        <!-- d12: EIN Zustand für alle ungültigen Teilen-Links (DESIGN 5.10/5.11) — mit Weg zurück statt Sackgasse. -->
        <app-share-unavailable textKey="repertoire.shareLine.notFound">
          @if (loggedIn) {
            <a mat-stroked-button routerLink="/repertoires" class="to-repertoires">{{ 'repertoire.list.title' | translate }}</a>
          }
        </app-share-unavailable>
      } @else if (line) {
        <mat-card class="viewer">
          <div class="header">
            <span class="title">{{ (line.title | san:'text') || ('repertoire.shareLine.defaultTitle' | translate) }}</span>
            <span class="meta">
              @if (line.repertoireName) { <span class="rep" [attr.title]="line.repertoireName">{{ line.repertoireName }}</span> }
              <span class="date">{{ line.createdAt | date:'mediumDate' }}</span>
              @if (line.expiresAt) {
                <span class="date">{{ 'repertoire.shareLine.validUntil' | translate: { date: (line.expiresAt | date:'mediumDate') } }}</span>
              }
            </span>
            <!-- Geteiltes Kapitel: je Linie eine Partie im PGN → Linie wählen, vor/zurück. -->
            @if (games.length > 1) {
              <div class="line-picker">
                <button mat-icon-button (click)="pickLine(index - 1)" [disabled]="index <= 0"
                        [attr.aria-label]="'repertoire.shareLine.prevLine' | translate"><mat-icon>chevron_left</mat-icon></button>
                <select class="line-select" [value]="index" (change)="pickLine(+$any($event.target).value)"
                        [attr.aria-label]="'repertoire.shareLine.pickLine' | translate">
                  @for (g of games; track $index) {
                    <option [value]="$index" [selected]="$index === index">{{ lineLabel($index) }}</option>
                  }
                </select>
                <button mat-icon-button (click)="pickLine(index + 1)" [disabled]="index >= games.length - 1"
                        [attr.aria-label]="'repertoire.shareLine.nextLine' | translate"><mat-icon>chevron_right</mat-icon></button>
                <span class="line-count">{{ 'repertoire.shareLine.lineOf' | translate: { n: index + 1, total: games.length } }}</span>
              </div>
            }
          </div>
          <app-reading-view appReadingEngine [cursor]="reading" [split]="splitComment" />
        </mat-card>
      }
    </div>
  `,
  styles: [`
    /* Brettgröße wie auf der geteilten Partie (d2-rk-shared-board-fixed): wächst mit dem Fenster statt fest 400 px. */
    .shared-page { --board-size: clamp(360px, min(calc(100vh - 260px), calc(100vw - 520px)), 680px);
      max-width: calc(var(--board-size) + 520px); margin: 0 auto; padding: 16px; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 32px; text-align: center; }
    .empty-state mat-icon { font-size: 40px; width: 40px; height: 40px; opacity: 0.5; }
    .viewer { padding: 16px; }
    .header { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
    .title { font-weight: 600; font-size: 1.1rem; }
    /* a1-rk-geteilte-linie-datum-handy: Datum bricht nie um, Trenner „ · “ als ::before des Datums (DESIGN 5.13). */
    .meta { display: flex; flex-wrap: wrap; row-gap: 2px; min-width: 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .rep { font-weight: 500; }
    .date { white-space: nowrap; }
    .rep + .date::before { content: '·'; margin: 0 6px; }
    .date + .date::before { content: '·'; margin: 0 6px; }
    .line-picker { display: flex; align-items: center; gap: 4px; margin-top: 4px; min-width: 0; }
    .line-select { flex: 1 1 auto; min-width: 0; max-width: 420px; padding: 6px 8px; border-radius: 4px; font: inherit;
      border: 1px solid color-mix(in srgb, currentColor 20%, transparent); background: var(--mat-sys-surface-container); color: inherit; }
    .line-count { white-space: nowrap; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-left: 4px; }
    app-reading-view { --reading-board: var(--board-size); }
    @media (max-width: 2399.98px) { .shared-page:has(app-reading-view.columns) { max-width: min(var(--page-max-width-columns), 96vw); } }
    @media (max-width: 899.98px) { .shared-page { --board-size: max(360px, calc(100vh - 260px)); } }
    .load-card { padding: 8px 24px; }
    @media (max-width: 768px) {
      /* Randlos nur der Betrachter — Fehler-/Leerkarte behält 16 px Seitenrand (d12-rk-l-invalid-karte-ohne-rand). */
      .shared-page:has(> .viewer) { padding: 0; }
      .viewer { padding: 0; border-radius: 0; }
      .header { padding: 12px 16px; }
      /* Handy: „Name · Datum“ in EINER Zeile, der Name kürzt mit „…“ (5.3), das Datum bleibt ganz. */
      .meta { flex-wrap: nowrap; }
      .line-picker { padding: 0; }
      .line-count { display: none; }
      .rep { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .date { flex: none; }
    }
    @media (max-width: 299.98px) { .meta { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    /* a1-rk-geteilt-brett-ultrawide: Breitbild-Stufe (DESIGN 4.1) — Brett bis zur Fensterhöhe statt höchstens 680 px;
       die Seite rechnet weiter Brett + 520 px. */
    @media (min-width: 2400px) {
      .shared-page { --board-size: clamp(360px, calc(100vh - 260px), 1080px); }
    }
  `]
})
export class SharedLineComponent implements OnInit {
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
    const id = shortcutOf(event), by = id === 'variantUp' || id === 'previousLine' ? -1 : id === 'variantDown' || id === 'nextLine' ? 1 : 0;
    // Bild↓/Bild↑ rollen hier weiter den Text.
    if (!by || this.games.length < 2 || event.key.startsWith('Page')) return;
    if (id === 'previousLine' || id === 'nextLine') { event.preventDefault(); this.pickLine(this.index + by); return; }
    // Varianten gehen vor wie überall; die Linie wechselt nur, wer in keiner steht.
    if (this.reading.away()) return;
    event.preventDefault();
    if (!readingKey(id, this.reading, splitLineComment)) this.pickLine(this.index + by);
  }

  /** Linie eines geteilten Kapitels wählen (außerhalb des Bereichs: nichts). */
  pickLine(index: number): void {
    if (index < 0 || index >= this.games.length) return;
    this.index = index;
    this.reading.load(readingOf(this.games[index], this.raw[index]));
  }

  /** Eintrag der Linienauswahl: „3. Sizilianisch, Najdorf — 6. Lg5“ (Titel + letzter Zug, damit gleiche Titel unterscheidbar sind). */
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
      lastText = parts[1] === 'b' ? `${fullmove}…${san}` : `${fullmove}. ${san}`;
    }
    return [`${index + 1}.`, title, lastText ? `— ${lastText}` : ''].filter(Boolean).join(' ');
  }
}
