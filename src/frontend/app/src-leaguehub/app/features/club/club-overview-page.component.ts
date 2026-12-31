import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal, viewChildren } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '@rh/core/auth.service';
import { ClubOverview, GameMarkers, LineupBoard, LineupMatch, LineupsApiService, points, seatColor, seatText } from '../../core/lineups';
import { boardResult, tn } from '../../core/league-format';
import { ownsTeam, ClubContextService } from '../../core/club-context.service';
import { BoardGameComponent } from '../../shared/board-game.component';
import { AccessGateComponent } from '../../shared/access-gate.component';
import { GameBadgesComponent } from '../../shared/game-badges.component';
import { StandingsTableComponent } from '../../shared/standings-table.component';
import { MarkedPositionsGame, openMarkedPositions } from '../../shared/marked-positions-dialog.component';

/**
 * Vereinsübersicht (`/verein/uebersicht`, 0.848.0, Wunsch 2026-10-26: „Übersichtsseite für den Verein — zeigt alle Begegnungen +
 * Partien + Marker neben Partien mit interessanten Stellungen"): je Liga der laufenden Saison jede Runde mit den Begegnungen der
 * eigenen Mannschaften, darunter die Bretter (Spieler, Farbe, Ergebnis) und die vorhandene Partie (`lh-board-game`: Nachspielen
 * mit Sprungmarken, Analyse). Ein Marker „◆ n" steht neben jeder Partie mit markierten Stellungen; „Nur mit interessanten
 * Stellungen" blendet die übrigen Bretter aus. Lesen mit `league.view`.
 * Seit 0.849.0 (Wunsch 2026-10-27: „zeige auch !! an") steht daneben „!! n" für brillante Züge: nach der Übersicht lädt die
 * Seite für alle Partien PGN + Bewertungen in Paketen (`club/games/reviews`) und rechnet den Rückblick wie RookHub; der
 * Filter nimmt Partien mit „!!" mit. Seit 0.851.1 (Wunsch 2026-10-27) steht an der Partie nur „Partie vorhanden", ohne
 * Halbzüge und erste Züge. Seit 0.855.1 (Wunsch 2026-10-27: „sortiere die übersicht auch umgekehrt") dreht „Neueste zuerst"
 * die Runden je Liga um; die Wahl merkt sich der Browser. Seit 0.862.0 (Wunsch 2026-10-27: „je Runde und je Liga eine Anzeige
 * +30, Klick bringt diese 30 Stellungen, jeweils mit ‚in der Partie zeigen'") steht „+n" neben Liga und Runde; es öffnet das
 * Stellungsfenster über alle Partien dort, „In der Partie zeigen" klappt das Nachspielen des Bretts auf. Seit 0.866.0 (Wunsch
 * 2026-10-28: „Landesliga, darunter Erste und dann Gebietsklasse — mach die jeweils einklappbar, vor allem für mobile feiner")
 * ist jede Liga ein Aufklapper (`<details>`, Kopf = Liganame); zugeklappte Ligen merkt sich der Browser.
 */
/** Merkt „Neueste zuerst" (`'1'`) im Browser. */
export const NEWEST_FIRST_KEY = 'lh-overview-newest-first';
/** Merkt die zugeklappten Ligen (JSON-Liste der Turniernummern) im Browser. */
export const COLLAPSED_KEY = 'lh-overview-collapsed';

function storedCollapsed(): ReadonlySet<number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : []);
  } catch { return new Set(); }
}

function storedNewestFirst(): boolean {
  try { return localStorage.getItem(NEWEST_FIRST_KEY) === '1'; } catch { return false; }
}

@Component({
  selector: 'lh-club-overview-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardGameComponent, AccessGateComponent, GameBadgesComponent, RouterLink, StandingsTableComponent],
  template: `
    @if (!allowed) {
      <lh-access-gate text="Die Vereinsübersicht sehen Admins und die Vereinsgruppen der teilnehmenden Vereine." />
    } @else {
      <section class="ov-head">
        <h1>Übersicht@if (data()?.season; as s) { <span class="muted">{{ s }}</span>}</h1>
        <a class="ov-report" routerLink="/bericht">Saisonbericht</a>
        <label class="ov-filter"><input type="checkbox" [checked]="onlyMarked()" (change)="onlyMarked.set(!onlyMarked())" />
          Nur Partien mit + oder !!@if (markedTotal()) { ({{ markedTotal() }})}</label>
        <label class="ov-filter"><input type="checkbox" [checked]="newestFirst()" (change)="setNewestFirst(!newestFirst())" />
          Neueste zuerst</label>
      </section>
      @if (error(); as e) {
        <p class="err" role="alert">{{ e }} <button type="button" class="btn-link" (click)="load()">Erneut versuchen</button></p>
      } @else if (data(); as d) {
        @if (!d.leagues.length) {
          <p class="muted">Noch keine Begegnungen mit Aufstellung in dieser Saison.</p>
        } @else if (onlyMarked() && !markedTotal()) {
          <!-- Codereview F4-014: ohne Treffer standen nur leere Liga-Köpfe da — das wirkte wie ein Ladefehler. -->
          <p class="muted ov-none" role="status">{{ markersLoading()
            ? 'Marker werden noch geladen …'
            : 'Keine Partie mit + oder !! — Marker entstehen, sobald Partien analysiert sind.' }}</p>
        }
        @for (l of (onlyMarked() && !markedTotal() ? [] : d.leagues); track l.tnr) {
          <details class="ov-league" [attr.aria-label]="l.name" [open]="!collapsed().has(l.tnr)" (toggle)="onToggle(l.tnr, $event)">
            @let lm = leagueMatches(l);
            <!-- „+n" im Kopf öffnet das Stellungsfenster, ohne die Liga auf- oder zuzuklappen. -->
            <summary><h2>{{ l.name }}@if (markers.markTotal(lm); as n) { <span class="ov-plus" (click)="$event.preventDefault()"><lh-game-badges [marks]="n" (pick)="openMarks(lm, true)" /></span>}</h2></summary>
            <div class="ov-league-body">
            <!-- Tabelle + geschätzter Endplatz (1.062.0) -->
            @if (l.standings; as st) { <lh-standings [standings]="st" /> }
            @for (r of ordered(l.rounds); track r.number) {
              @let shown = visible(r.matches);
              @if (shown.length) {
                <h3 class="ov-round">Runde {{ r.number }}@if (r.date) {<span class="muted">&nbsp;· {{ date(r.date) }}</span>}@if (markers.markTotal(r.matches); as n) { <lh-game-badges class="ov-plus" [marks]="n" (pick)="openMarks(r.matches, false)" />}</h3>
                @for (m of shown; track $index) {
                  <article class="lu-match">
                    <h4 class="lu-head">
                      <span class="lu-teams">{{ tn(m.home) }} <span class="muted">–</span> {{ tn(m.away) }}</span>
                      @if (m.homePts != null || m.awayPts != null) { <span class="lu-score">{{ pts(m.homePts) }} : {{ pts(m.awayPts) }}</span> }
                    </h4>
                    <ol class="lu-boards">
                      @for (b of boards(m); track b.board) {
                        <li class="lu-board">
                          <span class="lu-no" [attr.aria-label]="'Brett ' + b.board">{{ b.board }}</span>
                          <span class="lu-home">
                            @if (color(b, 'home'); as c) {
                              <span class="sq" [class.w]="c === 'w'" [class.s]="c === 's'" role="img" [attr.aria-label]="c === 's' ? 'Heim hat Schwarz' : 'Heim hat Weiß'"></span>
                            } @else { <span class="sq none" aria-hidden="true"></span> }
                            {{ seat(b, 'home') }}@if (b.homeElo) { <span class="muted lu-elo">{{ b.homeElo }}</span>}
                          </span>
                          <span class="lu-res">{{ boardResult(b.result) || '–' }}</span>
                          <span class="lu-away">
                            @if (color(b, 'away'); as c) {
                              <span class="sq" [class.w]="c === 'w'" [class.s]="c === 's'" role="img" [attr.aria-label]="c === 's' ? 'Gast hat Schwarz' : 'Gast hat Weiß'"></span>
                            } @else { <span class="sq none" aria-hidden="true"></span> }
                            {{ seat(b, 'away') }}@if (b.awayElo) { <span class="muted lu-elo">{{ b.awayElo }}</span>}
                          </span>
                          @if (b.game; as g) {
                            <span class="lu-moves">
                              <lh-board-game [game]="g" [tnr]="l.tnr" [round]="r.number" [team]="m.home" [board]="b.board"
                                             [title]="'Brett ' + b.board + ': ' + (b.homePlayer ?? '–') + ' – ' + (b.awayPlayer ?? '–')"
                                             [flipped]="ownIsBlack(m, b)" [brief]="true" [markCount]="markCount(b)"
                                             [brilliantPlies]="markers.brilliantPlies(b)" />
                            </span>
                          }
                        </li>
                      }
                    </ol>
                  </article>
                }
              }
            }
            </div>
          </details>
        }
      } @else {
        <p class="muted">Lade Übersicht …</p>
      }
    }
  `,
  styles: [`
    .ov-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 16px; margin: 0 0 8px; }
    .ov-head h1 { margin: 0; }
    .ov-head h1 .muted { font-size: 0.6em; margin-left: 8px; }
    .ov-head .ov-filter:first-of-type { margin-left: auto; }
    /* d12-l-uebersicht-saisonbericht-link-blau: die Klasse hebelt die Tinte-Grundregel a:not([class]) aus — Farbe hier setzen */
    .ov-report { font-size: 15px; display: inline-flex; align-items: center; min-height: 44px; color: var(--ink); text-underline-offset: 3px;
      text-decoration-color: color-mix(in srgb, var(--ink) 45%, transparent); }
    .ov-filter { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; }
    .ov-league { margin: 0 0 18px; }
    .ov-league-body { display: grid; gap: 10px; }
    /* Liga-Kopf als Aufklapper (DESIGN 8.4, wie details.legal-fold): ganze Zeile tippbar (≥ 44 px), ▸ in Tiroler Rot. */
    .ov-league > summary { list-style: none; cursor: pointer; display: flex; align-items: center; min-height: 44px;
      margin: 12px 0 0; border-bottom: 1px solid var(--line); }
    .ov-league > summary::-webkit-details-marker { display: none; }
    .ov-league > summary::before { content: '▸'; color: var(--red); margin-right: 8px; transition: transform .15s; }
    .ov-league[open] > summary::before { transform: rotate(90deg); }
    .ov-league[open] > summary { margin-bottom: 10px; }
    .ov-league h2 { margin: 0; }
    .ov-round { margin: 6px 0 0; font: 600 17px/1.2 var(--cond); }
    .ov-plus { margin-left: 8px; font-size: 14px; }
    .lu-match { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px 6px; }
    .lu-head { margin: 0 0 6px; display: flex; align-items: baseline; justify-content: space-between; gap: 4px 12px; font: 600 19px/1.2 var(--cond); }
    .lu-teams { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .lu-score { flex: none; font-weight: 700; white-space: nowrap; }
    .lu-boards { list-style: none; margin: 0; padding: 0; }
    .lu-board { display: grid; grid-template-columns: 1.6em minmax(0, 1fr) auto minmax(0, 1fr);
      grid-template-areas: "no home res away" ". moves moves moves"; gap: 2px 8px; align-items: baseline;
      padding: 6px 0; border-top: 1px solid var(--line); font-size: 15px; }
    .lu-no { grid-area: no; color: var(--muted); text-align: right; }
    .lu-home { grid-area: home; overflow-wrap: anywhere; }
    .lu-res { grid-area: res; font-weight: 700; white-space: nowrap; text-align: center; }
    .lu-away { grid-area: away; overflow-wrap: anywhere; text-align: right; }
    .lu-moves { grid-area: moves; display: grid; gap: 2px; min-width: 0; }
    .lu-elo { font-size: 13px; margin-left: 3px; }
    .lu-board .sq { display: inline-block; width: 11px; height: 11px; margin: 0 4px 0 0; vertical-align: baseline; }
    /* Farbe unbekannt: leerer Platz, damit die Namen bündig bleiben */
    .sq.none { visibility: hidden; }
    /* Der Gast trägt seinen Punkt nur am Handy — dort steht er unter dem Heimspieler (d14-l-aufstellung-handy-gast-versetzt) */
    .lu-board .lu-away .sq { display: none; }
    @media (max-width: 640px) {
      .lu-board { grid-template-columns: 1.6em minmax(0, 1fr) auto; grid-template-areas: "no home res" ". away ." ". moves moves"; }
      .lu-away { text-align: left; }
      .lu-board .lu-away .sq { display: inline-block; }
    }
  `],
})
export class ClubOverviewPageComponent implements OnInit {
  private readonly api = inject(LineupsApiService);
  private readonly auth = inject(AuthService);
  private readonly clubs = inject(ClubContextService);
  private readonly dialog = inject(MatDialog);
  private readonly boardGames = viewChildren(BoardGameComponent);
  readonly allowed = this.auth.has('league.view');
  readonly data = signal<ClubOverview | null>(null);
  readonly error = signal<string | null>(null);
  readonly onlyMarked = signal(false);
  /** Runden absteigend (jüngste oben) statt aufsteigend. */
  readonly newestFirst = signal(storedNewestFirst());
  /** Zugeklappte Ligen (Turniernummern). */
  readonly collapsed = signal<ReadonlySet<number>>(storedCollapsed());
  readonly tn = tn;
  readonly boardResult = boardResult;
  readonly pts = points;
  /** „◆"/„!!" je Partie (`GameMarkers`, 0.850.0 geteilt mit den Aufstellungen einer Runde); „!!" füllt sich paketweise. */
  readonly markers = new GameMarkers(this.api);
  /** Die „!!" laden noch paketweise nach — Treffer sind dann noch unbekannt (F4-014). */
  readonly markersLoading = signal(false);
  /** Partien mit markierter Stellung oder „!!" — Zahl hinter dem Filter. */
  readonly markedTotal = computed(() => {
    const ids = new Set<number>();
    for (const [id, n] of Object.entries(this.markers.marks())) if (n > 0) ids.add(Number(id));
    for (const [id, plies] of Object.entries(this.markers.brilliant())) if (plies.length) ids.add(Number(id));
    return ids.size;
  });

  ngOnInit(): Promise<void> | void {
    if (this.allowed) return this.load();
  }

  async load(): Promise<void> {
    this.error.set(null);
    try {
      const d = await this.api.overview();
      this.data.set(d);
      this.markersLoading.set(true);
      void this.markers.load(GameMarkers.idsOf(d.leagues.flatMap(l => l.rounds.flatMap(r => r.matches))), d.marks)
        .finally(() => this.markersLoading.set(false));
    } catch (err) {
      const s = err instanceof HttpErrorResponse ? err.status : 0;
      this.error.set(s === 403 ? 'Die Vereinsübersicht ist für dein Konto nicht freigeschaltet.'
        : `Übersicht nicht geladen (${s ? `HTTP ${s}` : 'keine Verbindung'}).`);
    }
  }

  setNewestFirst(on: boolean): void {
    this.newestFirst.set(on);
    try { if (on) localStorage.setItem(NEWEST_FIRST_KEY, '1'); else localStorage.removeItem(NEWEST_FIRST_KEY); } catch { /* nur Bequemlichkeit */ }
  }

  /** Auf-/Zuklappen einer Liga merken (auch das Aufklappen durch „In der Partie zeigen"). */
  onToggle(tnr: number, ev: Event): void {
    this.setCollapsed(tnr, !(ev.target as HTMLDetailsElement).open);
  }

  private setCollapsed(tnr: number, closed: boolean): void {
    if (this.collapsed().has(tnr) === closed) return;
    const next = new Set(this.collapsed());
    if (closed) next.add(tnr); else next.delete(tnr);
    this.collapsed.set(next);
    try {
      if (next.size) localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); else localStorage.removeItem(COLLAPSED_KEY);
    } catch { /* nur Bequemlichkeit */ }
  }

  ordered<T>(rounds: readonly T[]): readonly T[] {
    return this.newestFirst() ? [...rounds].reverse() : rounds;
  }

  /** Alle Begegnungen einer Liga, Runden in Spielreihenfolge. */
  leagueMatches(l: ClubOverview['leagues'][number]): LineupMatch[] {
    return l.rounds.flatMap(r => r.matches);
  }

  /** „+n" neben Liga/Runde: die markierten Stellungen aller Bretter dort; „In der Partie zeigen" springt im Brett hin. */
  async openMarks(matches: readonly LineupMatch[], withRound: boolean): Promise<void> {
    const rounds = new Map<LineupMatch, number>();
    for (const l of this.data()?.leagues ?? []) for (const r of l.rounds) for (const m of r.matches) rounds.set(m, r.number);
    const games: MarkedPositionsGame[] = this.markers.markedBoards(matches).map(({ match, board }) => ({
      clubGameId: board.game!.clubGameId!,
      flipped: this.ownIsBlack(match, board),
      subtitle: `${withRound ? `Runde ${rounds.get(match)} · ` : ''}Brett ${board.board}: ${board.homePlayer ?? '–'} – ${board.awayPlayer ?? '–'}`,
    }));
    const r = await openMarkedPositions(this.dialog, games);
    if (!r) return;
    // „In der Partie zeigen" in einer zugeklappten Liga: erst die Liga aufklappen.
    const league = this.data()?.leagues.find(l => l.rounds.some(rd => rd.matches.some(m => m.boards.some(b => b.game?.clubGameId === r.clubGameId))));
    if (league) this.setCollapsed(league.tnr, false);
    this.boardGames().find(c => c.game().clubGameId === r.clubGameId)?.showAt(r.start);
  }

  markCount(b: LineupBoard): number {
    return this.markers.markCount(b);
  }

  brilliantCount(b: LineupBoard): number {
    return this.markers.brilliantPlies(b).length;
  }

  /** Mit Filter nur Bretter, deren Partie markierte Stellungen oder „!!" hat. */
  boards(m: LineupMatch): LineupBoard[] {
    return this.onlyMarked() ? m.boards.filter(b => this.markCount(b) > 0 || this.brilliantCount(b) > 0) : m.boards;
  }

  visible(matches: LineupMatch[]): LineupMatch[] {
    return this.onlyMarked() ? matches.filter(m => this.boards(m).length > 0) : matches;
  }

  readonly seat = seatText;
  readonly color = seatColor;

  /** „2026-10-24" → „24.10.2026". */
  date(iso: string): string {
    return iso.split('-').reverse().join('.');
  }

  /** Brett aus Sicht des eigenen Spielers (wie in den Aufstellungen): spielt der Verein als Gast, hat er die Gegenfarbe. */
  ownIsBlack(m: LineupMatch, b: LineupBoard): boolean {
    const prefix = this.clubs.current()?.teamPrefix ?? null;
    const region = this.clubs.current()?.region;
    const ownIsAway = ownsTeam(prefix, m.away, region) && !ownsTeam(prefix, m.home, region);
    const homeBlack = b.homeColor === 's';
    return ownIsAway ? !homeBlack : homeBlack;
  }
}
