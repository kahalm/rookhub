import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Observable, map, of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { apiErrorText } from '../../../core/api-error';
import { GamesService } from '../../games/games.service';
import { readAnalysisParams } from '../analysis-route';
import { AnalysisNode, createRoot, mainline, parsePgnTree, toDto } from '../analysis-tree';
import { uciPath } from './analysis-room-state';
import { AnalysisRoomService } from './analysis-room.service';

/** Was der neue Raum enthält: Ausgangsstellung + Baum und die Stelle, an der er beginnt. */
export interface RoomSeed { root: AnalysisNode; current: AnalysisNode; }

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
 * Der Raum entsteht hier, auf der Domain der App: Teilnehmer-Kennung, Token und Bearbeitungsschlüssel liegen damit im
 * Speicher dieser Domain, der Ersteller ist im Raum Leiter (auf der Turnierseite angelegt wäre er es nicht).
 */
@Component({
  selector: 'app-room-start-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe],
  template: `
    <div class="start-page">
      <h1>{{ 'analysisRoom.title' | translate }}</h1>
      @if (error(); as e) {
        <mat-card class="error-card"><mat-card-content>
          <p role="alert">{{ e }}</p>
          <span class="actions">
            <button mat-flat-button color="primary" type="button" (click)="start()"><mat-icon>refresh</mat-icon> {{ 'common.retry' | translate }}</button>
            <a mat-stroked-button routerLink="/analysis"><mat-icon>arrow_back</mat-icon> {{ 'analysisRoom.toBoard' | translate }}</a>
          </span>
        </mat-card-content></mat-card>
      } @else {
        <p class="busy" role="status"><mat-spinner diameter="24" /> {{ 'analysisRoom.creating' | translate }}</p>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .start-page { max-width: 640px; margin: 0 auto; padding: 12px 16px 24px; box-sizing: border-box; }
    .busy { display: flex; align-items: center; gap: 12px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  `],
})
export class RoomStartPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rooms = inject(AnalysisRoomService);
  private readonly games = inject(GamesService);
  private readonly auth = inject(AuthService);
  private readonly translate = inject(TranslateService);
  readonly error = signal<string | null>(null);

  ngOnInit(): void { this.start(); }

  /** Inhalt bestimmen (Live-Partie, Stellung oder Grundstellung). */
  private seed(): Observable<RoomSeed | null> {
    const q = this.route.snapshot.queryParamMap;
    const p = readAnalysisParams(q, fen => { try { new Chess(fen); return true; } catch { return false; } });
    const plyRaw = parseInt(q.get('ply') ?? '', 10);
    const ply = Number.isFinite(plyRaw) && plyRaw >= 0 ? plyRaw : null;
    if (p.live) return this.games.livePgn(p.live.roundId, p.live.gameId).pipe(map(pgn => seedFromPgn(pgn, ply)));
    const root = createRoot(p.fen ?? new Chess().fen());
    return of({ root, current: root });
  }

  start(): void {
    this.error.set(null);
    const fail = (err: unknown) => this.error.set(err instanceof HttpErrorResponse
      ? apiErrorText(err, this.translate, 'analysisRoom.createFailed')
      : this.translate.instant('analysisRoom.createFailed'));
    this.seed().subscribe({
      next: seed => {
        if (!seed) { this.error.set(this.translate.instant('analysis.liveLoadFailed')); return; }
        const name = this.auth.isLoggedIn ? null : (this.rooms.guestName() || null);
        this.rooms.create(seed.root.fen, toDto(seed.root).tree, uciPath(seed.current), name).subscribe({
          next: room => {
            if (room.editKey) this.rooms.rememberKey(room.token, room.editKey);
            // Ersetzt diese Adresse: „Zurück“ legt keinen zweiten Raum an. Der Raum zeigt den Teilen-Dialog gleich beim Öffnen.
            void this.router.navigate(['/analysis/room', room.token], { replaceUrl: true, state: { share: true } });
          },
          error: fail,
        });
      },
      error: fail,
    });
  }
}
