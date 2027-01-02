import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Observable, catchError, map, of, switchMap, take } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { apiErrorText } from '../../../core/api-error';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { GamesService } from '../../games/games.service';
import { readAnalysisParams } from '../analysis-route';
import { AnalysisNode, createRoot, mainline, parsePgnTree, toDto } from '../analysis-tree';
import { uciPath } from './analysis-room-state';
import { AnalysisRoomService } from './analysis-room.service';
import { ROOM_TITLE_MAX } from './room-create-dialog.component';
import { RoomLauncherService } from './room-launcher.service';
import { RoomSeed, pgnRoomTitle } from './room-launch';
import { rememberRoomSettings, rulesRequest, storedRoomSettings } from './room-rules';
import { RoomRulesFormComponent } from './room-rules-form.component';

export type { RoomSeed } from './room-launch';

/** Raum-Inhalt aus einem PGN bis zum Halbzug `ply` (ohne/zu groß = bis zum letzten gespielten Zug). `null` = unlesbar. */
export function seedFromPgn(pgn: string, ply: number | null): RoomSeed | null {
  const parsed = parsePgnTree(pgn);
  if (!parsed) return null;
  const line = mainline(parsed.root);
  const upto = ply == null || ply > line.length ? line.length : Math.max(0, ply);
  // Nur die Hauptlinie bis zum aktuellen Zug — was danach kam (oder Varianten der Übertragung) gehört nicht hinein.
  const root = createRoot(parsed.root.fen);
  let cur = root;
  for (const n of line.slice(0, upto)) {
    const child: AnalysisNode = { ...n, parent: cur, children: [] };
    cur.children.push(child);
    cur = child;
  }
  return { root, current: cur };
}

/**
 * `/analysis/room/new` — Raum anlegen und sofort hinein, mit dem Teilen-Dialog (Link + QR-Code) obendrauf. Einstieg für
 * Oberflächen, die den Raum nicht selbst anlegen sollen (Phase 3):
 * - Live-Bretter der Turnierseite: `?live=roundId.gameId&ply=n` — die Partie bis zum aktuellen Zug als Hauptlinie;
 * - ClubHub (Trainingseinheit): ohne Parameter bzw. `?fen=` — leeres Brett für die Gruppe.
 * Seit 1.103.0 erst ein Feld „Name des Raums“ (`?title=` vom Einstieg, sonst aus den PGN-Kopfzeilen bzw. „Analyse <Datum>“),
 * dann „Raum eröffnen“.
 * Der Raum entsteht hier, auf der Domain der App: Teilnehmer-Kennung, Token und Bearbeitungsschlüssel liegen damit im
 * Speicher dieser Domain, der Ersteller ist im Raum Leiter (auf der Turnierseite angelegt wäre er es nicht).
 */
@Component({
  selector: 'app-room-start-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, MatButtonModule, MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, TranslatePipe, RoomRulesFormComponent, IconLabelDirective],
  template: `
    <div class="start-page">
      <div class="header">
        <a mat-icon-button class="back" routerLink="/analysis" [appIconLabel]="'analysisRoom.toBoard' | translate"><mat-icon>arrow_back</mat-icon></a>
        <h1>{{ 'analysisRoom.title' | translate }}</h1>
      </div>
      @if (loadFailed(); as e) {
        <mat-card class="error-card"><mat-card-content>
          <p role="alert">{{ e }}</p>
          <span class="actions">
            <button mat-flat-button color="primary" type="button" (click)="prepare()"><mat-icon>refresh</mat-icon> {{ 'common.retry' | translate }}</button>
            <a mat-stroked-button routerLink="/analysis"><mat-icon>arrow_back</mat-icon> {{ 'analysisRoom.toBoard' | translate }}</a>
          </span>
        </mat-card-content></mat-card>
      } @else if (seed()) {
        <mat-card class="name-card"><mat-card-content>
          <form (ngSubmit)="start()">
            <mat-form-field appearance="outline" class="title-field">
              <mat-label>{{ 'analysisRoom.titleLabel' | translate }}</mat-label>
              <input matInput name="roomTitle" [(ngModel)]="title" [maxlength]="max" autocomplete="off">
              <mat-hint align="end">{{ title.length }} / {{ max }}</mat-hint>
            </mat-form-field>
            <p class="hint">{{ 'analysisRoom.create.hint' | translate }}</p>
            <app-room-rules-form class="rules" [(settings)]="settings" />
            @if (error(); as e) { <p class="error" role="alert">{{ e }}</p> }
            <span class="actions">
              <button mat-flat-button color="primary" type="submit" class="create-btn" [disabled]="busy()">
                <mat-icon>groups</mat-icon> {{ 'analysisRoom.create.submit' | translate }}
              </button>
            </span>
          </form>
        </mat-card-content></mat-card>
      } @else {
        <p class="busy" role="status"><mat-spinner diameter="24" /> {{ 'common.loading' | translate }}</p>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .start-page { max-width: 640px; margin: 0 auto; padding: 12px 16px 24px; box-sizing: border-box; }
    .header { display: flex; align-items: center; gap: 4px; }
    .busy { display: flex; align-items: center; gap: 12px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .title-field { width: 100%; }
    .hint { margin: 0 0 12px; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    .rules { margin-bottom: 16px; }
    .error { color: var(--rh-error); }
  `],
})
export class RoomStartPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rooms = inject(AnalysisRoomService);
  private readonly games = inject(GamesService);
  private readonly auth = inject(AuthService);
  private readonly translate = inject(TranslateService);
  private readonly launcher = inject(RoomLauncherService);
  /** Inhalt des Raums (geladen), dann steht das Namensfeld da. */
  readonly seed = signal<RoomSeed | null>(null);
  readonly loadFailed = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly settings = signal(storedRoomSettings());
  readonly busy = signal(false);
  title = '';
  readonly max = ROOM_TITLE_MAX;
  private pgnTitle: string | null = null;

  ngOnInit(): void { this.prepare(); }

  /** Inhalt bestimmen (Live-Partie, Stellung oder Grundstellung). */
  private load(): Observable<RoomSeed | null> {
    const q = this.route.snapshot.queryParamMap;
    const p = readAnalysisParams(q, fen => { try { new Chess(fen); return true; } catch { return false; } });
    const plyRaw = parseInt(q.get('ply') ?? '', 10);
    const ply = Number.isFinite(plyRaw) && plyRaw >= 0 ? plyRaw : null;
    if (p.live) return this.games.livePgn(p.live.roundId, p.live.gameId).pipe(map(pgn => {
      this.pgnTitle = pgnRoomTitle(pgn, this.translate.currentLang() || 'de',
        round => this.translate.instant('tournaments.pairings.roundLabel', { round }));
      return seedFromPgn(pgn, ply);
    }));
    const root = createRoot(p.fen ?? new Chess().fen());
    return of({ root, current: root });
  }

  prepare(): void {
    this.loadFailed.set(null);
    // FALLE Kaltstart (d13-rk-raum-neu-roher-schluessel, wie core/blocked-notice.ts): Turnierseite und ClubHub öffnen diese
    // Adresse in einem neuen Tab. `instant()` lieferte vor der Sprachdatei den rohen Schlüssel als Raumnamen — `get()`
    // wartet auf die laufende Datei, danach stimmen Name, Datum und Fehlertexte. Scheitert sie, geht es ohne weiter.
    this.translate.get('analysisRoom.defaultTitle').pipe(
      take(1),
      catchError(() => of(null)),
      switchMap(() => this.load()),
    ).subscribe({
      next: seed => {
        if (!seed) { this.loadFailed.set(this.translate.instant('analysis.liveLoadFailed')); return; }
        const fromQuery = (this.route.snapshot.queryParamMap.get('title') ?? '').trim().slice(0, ROOM_TITLE_MAX);
        this.title = fromQuery || this.pgnTitle || this.launcher.fallbackTitle();
        this.seed.set(seed);
      },
      error: (err: unknown) => this.loadFailed.set(err instanceof HttpErrorResponse
        ? apiErrorText(err, this.translate, 'analysis.liveLoadFailed')
        : this.translate.instant('analysis.liveLoadFailed')),
    });
  }

  start(): void {
    const seed = this.seed();
    if (!seed || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const name = this.auth.isLoggedIn ? null : (this.rooms.guestName() || null);
    this.rooms.create(seed.root.fen, toDto(seed.root).tree, uciPath(seed.current), name, this.title,
      { ...rulesRequest(this.settings()), study: false }).subscribe({
      next: room => {
        rememberRoomSettings(this.settings());
        if (room.editKey) this.rooms.rememberKey(room.token, room.editKey);
        // Ersetzt diese Adresse: „Zurück“ legt keinen zweiten Raum an. Der Raum zeigt den Teilen-Dialog gleich beim Öffnen.
        void this.router.navigate(['/analysis/room', room.token], { replaceUrl: true, state: { share: true } });
      },
      error: err => {
        this.busy.set(false);
        this.error.set(apiErrorText(err, this.translate, 'analysisRoom.createFailed'));
      },
    });
  }
}
