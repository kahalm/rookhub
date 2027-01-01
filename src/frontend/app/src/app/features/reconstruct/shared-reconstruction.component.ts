import { ChangeDetectionStrategy, ChangeDetectorRef, Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { START_FEN } from '../analysis/position-setup.component';
import { PreferencesService } from '../../core/preferences.service';
import { withSideToMove } from './reconstruct-moves.util';
import { PartKind, ReconstructService, SharedReconstruction, SharedReconstructionPart } from './reconstruct.service';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf } from '../../shared/shortcuts/shortcuts';
import { localizeSan } from '../puzzles/keyboard-move.util';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { AuthService } from '../../core/auth.service';
import { formatResult } from '../../shared/format/result';
import { BoardTapComponent } from '../../shared/move-nav/board-tap.component';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';

/**
 * Eine Zeile der geteilten Partie: ein Zug, eine erinnerte Stellung oder eine LÜCKE.
 *
 * <p>Die Lücke ist hier eine Zeile wie jede andere und kein Fehler — eine Rekonstruktion besteht
 * aus Bruchstücken, und wer den Link bekommt, soll genau sehen, wo die Partie abreißt.</p>
 */
export interface SharedRow {
  type: 'gap' | 'position' | 'move';
  /** Stellung, die das Brett bei dieser Zeile zeigt (Lücken-Zeilen haben keine). */
  fen?: string;
  san?: string;
  /** Zugnummer, solange die Kette ab der Grundstellung durchgeht (sonst null). */
  moveNo?: number | null;
  /** Zug von Schwarz? (Entscheidet über „12…" statt „12.".) */
  black?: boolean;
  /** War sich der Besitzer bei dem Teil sicher, aus dem die Zeile stammt? */
  certain: boolean;
  /** Notiz des Teils — steht nur an seiner ERSTEN Zeile. */
  note?: string | null;
  /** Erste Zeile ihres Teils? Dort stehen Notiz und „unsicher". */
  first: boolean;
}

/**
 * Die Teile einer geteilten Rekonstruktion in die Zeilen der Anzeige übersetzen.
 *
 * <p>Bewusst eine reine Funktion ohne Angular: das Nachspielen der Züge (chess.js ab der Stellung
 * vor dem Teil) ist die ganze Logik dieser Seite und soll einzeln prüfbar bleiben. Ein Zug, der
 * sich nicht spielen lässt, bricht das Teil ab — er steht noch in der Liste, aber das Brett bleibt
 * bei der letzten Stellung, die es wirklich gab.</p>
 */
export function buildRows(parts: SharedReconstructionPart[]): SharedRow[] {
  const rows: SharedRow[] = [];
  parts.forEach((part, index) => {
    // Kein Anschluss heißt: dazwischen fehlt etwas. Das erste Teil hat nichts vor sich.
    if (index > 0 && !part.continuesPrevious) rows.push({ type: 'gap', certain: true, first: true });

    if (part.kind === PartKind.Position) {
      rows.push({ type: 'position', fen: part.fen ?? '', certain: part.certain, note: part.note, first: true });
      return;
    }

    // Ohne Anker ist die Stellung davor unbekannt — dann sagt nur der gespeicherte Haken, wer zog.
    const start = part.startFen || withSideToMove(START_FEN, part.blackToMove);
    let chess: Chess | null;
    try { chess = new Chess(start); } catch { chess = null; }

    const tokens = (part.moves ?? '').split(/\s+/).filter(t => t);
    tokens.forEach((san, i) => {
      const ply = part.startPly == null ? null : part.startPly + i;
      const black = chess ? chess.turn() === 'b' : ply !== null && ply % 2 === 1;
      let fen: string | undefined;
      if (chess) {
        try { chess.move(san); fen = chess.fen(); } catch { chess = null; }
      }
      rows.push({
        type: 'move', san, fen,
        moveNo: ply === null ? null : Math.floor(ply / 2) + 1,
        black,
        certain: part.certain,
        note: i === 0 ? part.note : null,
        first: i === 0,
      });
    });
  });
  return rows;
}

/** Eine Tabellenzeile: ein voller Zug (Weiß und/oder Schwarz) oder eine Lücke/Stellung über die ganze Breite. */
export interface SharedTableRow {
  row?: SharedRow;
  moveNo?: number | null;
  white?: SharedRow;
  black?: SharedRow;
  notes: string[];
}

/** Halbzüge zu Vollzügen zusammenfassen; fehlt die Zugnummer, gehören nur Züge desselben Teils zusammen. */
export function toTable(rows: SharedRow[]): SharedTableRow[] {
  const table: SharedTableRow[] = [];
  for (const row of rows) {
    const notes = row.first && row.note ? [row.note] : [];
    if (row.type !== 'move') { table.push({ row, notes }); continue; }
    const last = table.at(-1);
    const joins = !!row.black && !!last?.white && !last.black && last.moveNo === row.moveNo && (row.moveNo !== null || !row.first);
    if (joins) { last!.black = row; last!.notes.push(...notes); }
    else table.push({ moveNo: row.moveNo, [row.black ? 'black' : 'white']: row, notes });
  }
  return table;
}

/**
 * Die öffentliche Ansicht einer geteilten Rekonstruktion (Route <c>/r/:token</c>, ohne Anmeldung).
 *
 * <p>Sie zeigt die Partie so, wie sie zusammengetragen ist: Züge, erinnerte Stellungen und die
 * Lücken dazwischen. Bewusst kein PGN-Viewer — ein PGN kann eine Stellung ohne den Weg dorthin
 * nicht ausdrücken, und genau daraus besteht eine Rekonstruktion. Wer den Link bekommt, soll die
 * offenen Stellen sehen; das ist der Grund, warum man so einen Link verschickt.</p>
 */
@Component({
  // Default + markForCheck: Angular 22 refresht nach HTTP-Antworten keine unmarkierte View.
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-shared-reconstruction',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule,
    TranslatePipe, ChessBoardComponent, RouterLink, ShareUnavailableComponent, LoadErrorComponent, MoveNavComponent, BoardTapComponent, HelpHintComponent],
  template: `
    <div class="shared-page">
      @if (loading) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (loadFailed) {
        <mat-card class="load-card"><app-load-error (retry)="load()" /></mat-card>
      } @else if (!game) {
        <!-- d12: EIN Zustand für alle ungültigen Teilen-Links (DESIGN 5.10/5.11) — mit Weg zurück statt Sackgasse. -->
        <app-share-unavailable textKey="reconstruct.shared.notFound">
          @if (loggedIn) {
            <a mat-stroked-button routerLink="/reconstruct" class="to-list">{{ 'reconstruct.backToList' | translate }}</a>
          }
        </app-share-unavailable>
      } @else {
        <mat-card class="viewer">
          <div class="header">
            <h1>{{ game.title }}</h1>
            @if (game.white || game.black) {
              <span class="players"><strong>{{ game.white || '?' }}</strong> – <strong>{{ game.black || '?' }}</strong></span>
            }
            <span class="meta">
              @if (game.event) { <span>{{ game.event }}</span> }
              @if (game.playedOn) { <span>{{ game.playedOn | date:'mediumDate' }}</span> }
              @if (formatResult(game.result); as r) { <span class="result">{{ r }}</span> }
            </span>
            <div class="chips">
              <span class="chip ok">{{ 'reconstruct.knownPlies' | translate:{ count: game.knownPlies } }}</span>
              @if (game.gaps > 0) {
                <span class="chip warn">{{ (game.gaps === 1 ? 'reconstruct.gapsOne' : 'reconstruct.gaps') | translate:{ count: game.gaps } }}</span>
              }
            </div>
            <p class="muted small">{{ 'reconstruct.shared.intro' | translate }}<span class="rh-nowrap keys-hint">&nbsp;<app-help-hint [text]="'reconstruct.shared.introKeys' | translate" /></span></p>
          </div>

          <div class="body">
            <div class="board-section">
              <div class="board-wrap">
                <app-chess-board [fen]="boardFen()" />
                <app-board-tap (previous)="go(-1)" (next)="go(1)" />
              </div>
              <div class="nav">
                <app-move-nav [atStart]="stepIndex <= 0" [atEnd]="stepIndex >= steps.length - 1" (first)="go('start')" (previous)="go(-1)" (next)="go(1)" (last)="go('end')">
                  <span class="muted ply-count">{{ 'reconstruct.shared.stepPosition' | translate:{ shown: stepIndex + 1, total: steps.length } }}</span>
                </app-move-nav>
              </div>
            </div>

            <!-- Die Partie als Folge: Züge, erinnerte Stellungen, Lücken — in dieser Reihenfolge.
                 Die Spalte ist so hoch wie Brett + Leiste (die Liste liegt absolut darin und rollt). -->
            <div class="moves-col">
            <div class="moves-section">
              @if (rows.length === 0) {
                <p class="muted empty-line">{{ 'reconstruct.shared.nothing' | translate }}</p>
              }
              @for (entry of table; track $index) {
                @if (entry.row; as row) {
                @if (row.type === 'gap') {
                  <div class="gap-row">
                    <mat-icon class="gap-icon">more_horiz</mat-icon>
                    <span class="muted">{{ 'reconstruct.gap.here' | translate }} – {{
                      (table[$index + 1]?.row?.type === 'position' ? 'reconstruct.shared.gapToPosition' : 'reconstruct.shared.gapToMoves') | translate }}</span>
                  </div>
                } @else {
                  <div class="pos-row" [class.current]="isCurrent(row)" (click)="show(row)">
                    <mat-icon>grid_on</mat-icon>
                    <span>{{ 'reconstruct.shared.position' | translate }}</span>
                    @if (!row.certain) {
                      <span class="chip warn">{{ 'reconstruct.unsure' | translate }}</span>
                    }
                  </div>
                }
                } @else {
                  <div class="move-row">
                    <span class="no">@if (entry.moveNo) {{{ entry.moveNo }}.}</span>
                    @for (half of [entry.white, entry.black]; track $index) {
                      @if (half) {
                        <span class="cell"><span class="move" [class.current]="isCurrent(half)" [class.unsure]="!half.certain"
                              (click)="show(half)">{{ sanShown(half.san) }}</span></span>
                      } @else if ($first) {
                        <span class="cell muted">…</span>
                      }
                    }
                  </div>
                }
                @for (note of entry.notes; track $index) { <div class="muted note">{{ note }}</div> }
              }
            </div>
            </div>
          </div>

          @if (game.note) { <p class="head-note">{{ game.note }}</p> }
        </mat-card>
      }
    </div>
  `,
  styles: [`
    /* Brettgröße wie auf der geteilten Partie (d2-rk-shared-board-fixed): wächst mit dem Fenster statt fest 400 px.
       330 px = Kopf (~256 px: Titel, Spieler, Chips, Erklärzeile) + Blätter-Leiste unter dem Brett (~50 px) — sonst lag
       die Leiste am Laptop unter der Falz (z2-rk-shared-recon-blaettern). svh: am Handy ohne die einblendbare Adressleiste. */
    .shared-page { --board-size: clamp(360px, min(calc(100svh - 330px), calc(100vw - 520px)), 680px);
      max-width: calc(var(--board-size) + 520px); margin: 0 auto; padding: 16px; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 32px; text-align: center; }
    .empty-state mat-icon { font-size: 40px; width: 40px; height: 40px; opacity: 0.5; }
    .viewer { padding: 16px; }
    .header { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
    .header h1 { margin: 0; font-size: 1.3rem; }
    .meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .result { color: var(--rh-accent); font-weight: 600; }
    /* Pfeiltasten nur bei feiner Zeigesteuerung nennen (DESIGN 5.11). */
    @media (pointer: coarse) { .keys-hint { display: none; } }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
    .chip { font-size: 0.75rem; padding: 2px 8px; border-radius: 10px; background: color-mix(in srgb, currentColor 10%, transparent); }
    .chip.ok { background: color-mix(in srgb, var(--rh-success) 18%, transparent); }
    .chip.warn { background: color-mix(in srgb, var(--rh-warn) 22%, transparent); }
    :host-context(html.eink) .chip { border: 1px solid currentColor; }
    .muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .small { font-size: 0.85rem; }
    .body { display: flex; gap: 16px; align-items: stretch; }
    .board-section { width: var(--board-size); display: flex; flex-direction: column; align-items: center; gap: 8px; flex-shrink: 0; }
    .board-wrap { width: var(--board-size); position: relative; }
    .board-wrap app-chess-board { display: block; width: var(--board-size); }
    .nav { display: flex; gap: 4px; align-items: center; }
    @media (max-width: 299.98px) { .nav { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .ply-count { font-size: 0.8rem; }
    .moves-col { flex: 1; min-width: 200px; position: relative; }
    @media (max-width: 299.98px) { .moves-col { min-width: 0; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .moves-section {
      position: absolute; inset: 0; overflow: auto; padding: 8px;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 4px;
      line-height: 2;
    }
    .empty-line { margin: 0; }
    .move { cursor: pointer; padding: 1px 5px; border-radius: 4px; white-space: nowrap; }
    .move:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .move.current { background: color-mix(in srgb, var(--rh-accent) 28%, transparent); font-weight: 600; }
    .move.unsure { font-style: italic; opacity: 0.85; }
    .move-row { display: grid; grid-template-columns: 2.6em minmax(0, 1fr) minmax(0, 1fr); max-width: 420px; }
    .move-row .no { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-variant-numeric: tabular-nums; }
    .gap-row, .pos-row { display: flex; align-items: center; gap: 6px; margin: 6px 0; line-height: 1.4; }
    .gap-row { padding: 6px 8px; border: 1px dashed color-mix(in srgb, currentColor 35%, transparent); border-radius: 8px; }
    .pos-row { cursor: pointer; padding: 2px 4px; border-radius: 4px; }
    .pos-row:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .pos-row.current { background: color-mix(in srgb, var(--rh-accent) 28%, transparent); }
    .gap-icon { opacity: 0.6; }
    .note { font-size: 0.8rem; line-height: 1.4; margin: 0 0 4px 4px; }
    .head-note { margin: 12px 0 0; white-space: pre-wrap; }
    /* a1-rk-geteilt-recon-tablet: zweispaltig erst ab 900 px (DESIGN 4.2). Tablet hochkant (769–899 px) stapelt Brett
       über Zugliste — nebeneinander blieb das Brett beim Mindestwert 360 px und die untere Hälfte leer. Das Brett nimmt
       die Kartenbreite, höchstens bis zur Fensterhöhe (330 px Kopf + Blätter-Leiste wie oben). */
    @media (max-width: 899.98px) {
      .body { flex-direction: column; align-items: stretch; }
      .board-section { width: 100%; }
      .board-wrap { width: min(100%, max(360px, calc(100svh - 330px))); }
      .board-wrap app-chess-board { width: 100%; }
      .nav { justify-content: center; }
      /* Einspaltig läuft die Zugliste mit der Seite, ohne Rollkasten (DESIGN 5.3). */
      .moves-section { position: static; width: auto; max-height: none; overflow: visible; }
    }
    .load-card { padding: 8px 24px; }
    @media (max-width: 768px) {
      /* Randlos nur der Betrachter — die Fehlerkarte behält ihren Rand (d12-rk-geteilt-recon-fehlerkarte-randlos). */
      .shared-page:has(> .viewer) { padding: 0; }
      .viewer { padding: 0; border-radius: 0; }
      .header { padding: 12px 16px 0; }
      .body { padding: 8px; }
      .board-wrap { width: 100%; }
      .head-note { padding: 0 16px 16px; }
    }
    /* a1-rk-geteilt-brett-ultrawide: Breitbild-Stufe (DESIGN 4.1) — Brett bis zur Fensterhöhe statt höchstens 680 px;
       die Seite rechnet weiter Brett + 520 px. */
    @media (min-width: 2400px) {
      .shared-page { --board-size: clamp(360px, calc(100svh - 330px), 1080px); }
    }
  `],
})
export class SharedReconstructionComponent implements OnInit {
  protected readonly formatResult = formatResult;
  game: SharedReconstruction | null = null;
  loading = true;
  /** Netz/5xx: „Erneut versuchen“ statt „gibt es nicht“. */
  loadFailed = false;
  rows: SharedRow[] = [];
  table: SharedTableRow[] = [];
  /** Die anspringbaren Zeilen (alles außer den Lücken) — sie tragen eine Stellung. */
  steps: SharedRow[] = [];
  stepIndex = 0;

  private service = inject(ReconstructService);
  private route = inject(ActivatedRoute);
  private cdr = inject(ChangeDetectorRef);
  readonly preferences = inject(PreferencesService);
  private translate = inject(TranslateService);
  private auth = inject(AuthService);
  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  ngOnInit(): void { this.fetch(); }

  /** „Erneut versuchen“ nach einem Netz-/Serverfehler. */
  load(): void {
    this.loading = true; this.loadFailed = false;
    this.fetch();
  }

  private fetch(): void {
    const token = this.route.snapshot.paramMap.get('token') || '';
    this.service.getShared(token).subscribe({
      next: game => {
        this.game = game;
        this.rows = buildRows(game.parts);
        this.table = toTable(this.rows);
        this.steps = this.rows.filter(r => r.type !== 'gap' && !!r.fen);
        this.stepIndex = 0;
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: err => { this.loadFailed = loadErrorKind(err) === 'failed'; this.loading = false; this.cdr.markForCheck(); },
    });
  }

  /** Die Stellung auf dem Brett — vor dem ersten Schritt die Grundstellung. */
  boardFen(): string {
    return this.steps[this.stepIndex]?.fen || START_FEN;
  }

  /** Der Zug in den Figurenbuchstaben der Oberfläche („Sf3" statt „Nf3"). */
  sanShown(san: string | undefined): string {
    return localizeSan(san ?? '', this.translate.currentLang());
  }

  isCurrent(row: SharedRow): boolean {
    return this.steps[this.stepIndex] === row;
  }

  /** Eine angeklickte Zeile aufs Brett holen. */
  show(row: SharedRow): void {
    const index = this.steps.indexOf(row);
    if (index >= 0) this.stepIndex = index;
  }

  go(delta: number | 'start' | 'end'): void {
    if (this.steps.length === 0) return;
    if (delta === 'start') { this.stepIndex = 0; return; }
    if (delta === 'end') { this.stepIndex = this.steps.length - 1; return; }
    this.stepIndex = Math.max(0, Math.min(this.stepIndex + delta, this.steps.length - 1));
  }

  shortcuts(): ShortcutId[] { return available([this.stepIndex > 0, 'previous'], [this.stepIndex < this.steps.length - 1, 'next']); }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!isBoardHotkey(event)) return;
    const id = shortcutOf(event);
    if (id === 'previous') { event.preventDefault(); this.go(-1); }
    else if (id === 'next') { event.preventDefault(); this.go(1); }
  }
}
