import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { LeagueApiService } from '../core/league-api.service';
import { ShareRef, ShareRevokeFailures } from '../core/share-revoke-failures';
import { PHASE_TEXT, boardResult, pct, shareText, shortTeam, tn } from '../core/league-format';
import { Board, Candidate, Fixture, FixturePairing, ForecastSide, ForecastStats, ForecastTally, GameSources } from '../core/league.models';
import { GameSourcesComponent } from './game-sources.component';
import { thousands } from '../core/game-sources';
import { PlayerCardComponent } from '@rh/shared/player-card/player-card.component';
import { GameReplayComponent, ReplayMark } from '@rh/shared/player-card/game-replay.component';
import { MatMenuModule } from '@angular/material/menu';
import { RouterLink } from '@angular/router';
import { HandoffService, wantsNewTab } from '@rh/core/handoff.service';
import { publicOrigin, rookHubUrlForLeagueHub } from '@rh/core/partner-site';
import { BoardMovesComponent } from './board-moves.component';
import { GameMarkers, LineupMatch, LineupsApiService, ReplayStart } from '../core/lineups';
import { MatDialog } from '@angular/material/dialog';
import { openMarkedPositions } from './marked-positions-dialog.component';
import { GameBadgesComponent } from './game-badges.component';
import { GameShareComponent } from './game-share.component';
import { AuthService } from '@rh/core/auth.service';
import { copyText } from '@rh/shared/clipboard.util';

/**
 * Eine Begegnung: Kopf (Runde, Datum, Ort, Paarung), Brett-Prognosen (drei Kandidaten je Brett,
 * Farbe des Gegners), bei gespielten Runden die echte Aufstellung, die Meldeliste des Gegners und die
 * Knöpfe „Auf WhatsApp teilen" (Text) und „Link teilen" (nur im Admin-Bereich). Genutzt von der
 * Liga-Seite und der geteilten Ansicht (<see cref="shareToken"/> gesetzt = ohne Anmeldung). Angemeldet schaltet „Gegner | Eigene
 * Aufstellung" die Prognose auf `ownFixture` um; der Umschalter fehlt auf Teilen-Links, in spielfreien und gesperrten Runden.
 */
interface ShareOut { kind: 'text' | 'link' | 'info' | 'error'; text: string; copied?: boolean; url: string; token: string; until: string; ref?: ShareRef; busy?: boolean }

@Component({
  selector: 'lh-fixture',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PlayerCardComponent, GameSourcesComponent, GameReplayComponent, RouterLink, MatMenuModule, BoardMovesComponent, GameBadgesComponent, GameShareComponent],
  template: `
    @let e = fixture();
    @if (!e) {
      <div class="empty"><p>Für diese Auswahl gibt es keine Daten.</p></div>
    } @else if (e.bye) {
      <article class="fixture">
        <p class="when">Runde {{ round() }}@if (e.date) {, {{ e.date }}}</p>
        <h2 class="match">{{ tn(team()) }} ist spielfrei.</h2>
      </article>
    } @else {
      <article class="fixture">
        <!-- UI-Sweep 2026-10-10 (l-fixture-head): die Paarung als Überschrift, darunter Runde + Datum, das Spiellokal
             vollständig in einer eigenen Zeile -->
        <h2 class="match">
          <span [class.me]="e.home">{{ tn(home()) }}</span><span class="vs">–</span><span [class.me]="!e.home">{{ tn(away()) }}</span>
          @if (e.score) { <span class="score">{{ e.score }}</span> }
        </h2>
        <p class="when">Runde {{ round() }}@if (e.date) { · {{ e.date }}}</p>
        @if (e.venue) { <p class="venue"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
          stroke-linejoin="round" d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/></svg>{{ e.venue }}</p> }
        <!-- 0.673.0, Wunsch 2026-10-05: bei gespielten Runden die Paarungen gleich unter dem Ergebnis, mit Partie, wo es eine gibt. -->
        <!-- 1.020.4 (gemeldet 25.11.: BL-Runde 1 „keine Partien"): chess-results hat die Bretter schon besetzt, aber noch kein
             Ergebnis — dann ist die Begegnung weder gespielt noch vorläufig. Liegt an einem Brett eine Vereinspartie, trotzdem zeigen. -->
        @if (pairings().length && (e.status === 'played' || provisional() || hasClubGame())) {
          @if (e.status !== 'played' && provisional()) {
            <!-- 0.739.0, Wunsch 2026-10-10: die laufende Runde aus den zugeordneten Vereinspartien -->
            <p class="muted small provisional-note">Aufstellung laut {{ shareToken() ? 'den hochgeladenen' : 'euren' }} Partien – vorläufig, bis chess-results die Runde bringt.</p>
          } @else if (e.status !== 'played') {
            <p class="muted small provisional-note">Ergebnisse folgen, sobald chess-results sie bringt.</p>
          }
          <!-- 0.869.5 (UI-Sweep 28.10.): eigener Container — schmal (< 480 px) brechen die Namen um, Elo in die zweite
               Zeile, Abzeichen/Analyse/⋮ stehen gestapelt in einer 44-px-Spalte; nichts ragt über das Handy hinaus -->
          <div class="pairings-wrap">
          <table class="pairings">
            <caption class="sr-only">Brettpaarungen</caption>
            <tbody>
              @for (p of pairings(); track p.board) {
                <tr>
                  <td class="num">{{ p.board }}</td>
                  <!-- 0.910.0, Wunsch 2026-11-08 („in der Übersicht machst du das mit den Farben hübsch — mach das auch hier"): Farbpunkte
                       wie in der Vereinsübersicht. Seit 0.912.0 („schau, dass die Heimmannschaft links und die andere rechts steht, gleich
                       wie bei der Übersicht"): Heim links, Gast rechts, das Ergebnis aus Sicht Heim – Gast; der Punkt sagt die Farbe. -->
                  @let sd = sides(p, e.status === 'played' ? 'nicht besetzt' : 'offen');
                  <td class="pw"><span class="sq mini" [class.w]="sd.leftWhite" [class.s]="!sd.leftWhite" role="img"
                        [attr.aria-label]="sd.leftWhite ? 'Weiß' : 'Schwarz'"></span>{{ sd.left }}@if (sd.leftElo) { <span class="muted elo"> {{ sd.leftElo }}</span>}</td>
                  <td class="pr">{{ boardResult(sd.result) }}</td>
                  <td class="pb"><span class="pb-in">{{ sd.right }}@if (sd.rightElo) { <span class="muted elo"> {{ sd.rightElo }}</span>}<span class="sq mini pb-sq"
                        [class.w]="!sd.leftWhite" [class.s]="sd.leftWhite" role="img" [attr.aria-label]="sd.leftWhite ? 'Schwarz' : 'Weiß'"></span></span></td>
                  <td class="pg">
                    <!-- 0.679.2 (Wunsch 2026-10-06): „Analyse" als Symbol, der Rest im ⋮ dahinter. An einer Vereinspartie
                         dieselben Wege wie in der Vereinsliste — angemeldet; über einen Teilen-Link seit 0.838.3 auch „Analyse"
                         (RookHubs Partieseite über den Link, Wunsch 2026-10-25), Bearbeiten/Korrigieren bleiben angemeldet. -->
                    <!-- 0.852.0: Abzeichen „+n"/„!!n" vor dem Analyse-Symbol (nur angemeldet); Klick = Nachspielen an der Stelle -->
                    <span class="pg-acts">
                    @if (p.clubGameId && p.pgn) {
                      <lh-game-badges [columns]="true" [marks]="markers.marksOf(p.clubGameId)" [brilliant]="markers.brilliantOf(p.clubGameId).length"
                                      (pick)="openAt(p, $event)" />
                    }
                    @if (p.clubGameId && rookHub) {
                      <button type="button" class="icon-btn" (click)="openInRookHub(p.clubGameId, $event)" (auxclick)="openInRookHub(p.clubGameId, $event)"
                              title="Analyse – RookHubs Partieseite mit Bewertungskurve, Fehlern und Zug-Klassen"
                              [attr.aria-label]="'Analyse Brett ' + p.board">
                        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
                          stroke-linecap="round" stroke-linejoin="round" d="M3 3v18h18M7 15l4-5 3 3 5-7"/></svg>
                      </button>
                    }
                    @if (p.pgn) {
                      <button type="button" class="btn-link more-btn" [matMenuTriggerFor]="pairMenu" [matMenuTriggerData]="{ p: p }"
                              [attr.aria-label]="'Weitere Aktionen Brett ' + p.board" title="Weitere Aktionen">⋮</button>
                    }
                    </span>
                  </td>
                </tr>
                <!-- 2026-10-08: die ersten Züge der Partie (angemeldet; über einen Teilen-Link nicht) -->
                <!-- 0.724.0: an Brettern MIT Partie keine Zug-Eingabe — die Partie steht schon in der Zeile darüber;
                     ein alter Handeintrag nur noch grau als „ersetzt durch die Partie". -->
                @if (movesBoard(p.board); as mb) {
                  @if (p.pgn || mb.game) {
                    @if (mb.moves) {
                      <tr class="moves-row replaced"><td></td><td colspan="4">
                        <lh-board-moves [key]="{ tnr: leagueTnr()!, round: round(), matchNo: ownMatch()!.matchNo ?? 0, board: p.board }"
                                        [title]="'Brett ' + p.board + ': ' + (p.white ?? '–') + ' – ' + (p.black ?? '–')"
                                        [initial]="mb.moves" [replaced]="true" [canDelete]="!!mb.canDeleteMoves" />
                      </td></tr>
                    }
                  } @else if (mb.moves || mb.canEditMoves) {
                    <tr class="moves-row"><td></td><td colspan="4">
                      <lh-board-moves [key]="{ tnr: leagueTnr()!, round: round(), matchNo: ownMatch()!.matchNo ?? 0, board: p.board }"
                                      [title]="'Brett ' + p.board + ': ' + (p.white ?? '–') + ' – ' + (p.black ?? '–')"
                                      [initial]="mb.moves" [canEdit]="mb.canEditMoves" [flipped]="ownIsBlack(p)" />
                    </td></tr>
                  }
                }
                @if (openBoard() === p.board && p.pgn) {
                  <tr class="replay-row"><td colspan="5">
                    <lh-game-replay [pgn]="p.pgn" [flipped]="ownIsBlack(p)" [marks]="replayMarks()" [startAt]="replayStart()"
                                    [evalsUrl]="p.clubGameId && !shareToken() ? '/api/league/club/games/' + p.clubGameId + '/evals' : null" />
                  </td></tr>
                }
              }
            </tbody>
          </table>
          </div>
          <lh-game-share #gameShare />
          <mat-menu #pairMenu="matMenu" xPosition="before" class="lh-menu">
            <ng-template matMenuContent let-p="p">
              <button mat-menu-item type="button" (click)="toggleBoard(p)">
                {{ openBoard() === p.board ? 'Nachspielen schließen' : 'Nachspielen' }}</button>
              <!-- 0.967.0, Wunsch 2026-11-14: nur wenn die Vereinspartie eine fertige Zusammenfassung hat (hasSummary kommt mit den
                   Paarungen mit) — RookHubs Seite, angemeldet per Einmal-Code, über den Teilen-Link ohne Anmeldung -->
              @if (p.hasSummary && p.clubGameId && rookHub) {
                <button mat-menu-item type="button" class="game-summary" (click)="openSummary(p.clubGameId)">Zusammenfassung</button>
              }
              @if (p.clubGameId && !shareToken() && p.canEdit) {
                <a mat-menu-item [routerLink]="['/verein']" [queryParams]="{ bearbeiten: p.clubGameId }">Bearbeiten (Namen, Ergebnis)</a>
                <a mat-menu-item [routerLink]="['/verein/partie', p.clubGameId, 'korrigieren']">Korrigieren (Züge)</a>
              }
              @if (canShareGame()) {
                <button mat-menu-item type="button" class="share-game" (click)="gameShare.create(leagueTnr()!, round(), team(), p.board)">Partie teilen</button>
              }
            </ng-template>
          </mat-menu>
        }
        <!-- Wunsch 2026-11-09: die Prognose der EIGENEN Aufstellung — die Rechnung des Gegners (Sicht seiner Begegnung), nur angemeldet.
             Paarungen oben bleiben: sie gehören zur gespielten Begegnung, nicht zur Prognose. -->
        @let f = shown() ?? e;
        @if (canSwitchSide()) {
          <div class="seg forecast-side" role="group" aria-label="Wessen Aufstellung die Prognose zeigt">
            <button type="button" class="side-opp" [attr.aria-pressed]="!ownView()" (click)="sideChange.emit('opp')">Gegner</button>
            <button type="button" class="side-own" [attr.aria-pressed]="ownView()" (click)="sideChange.emit('own')">Eigene Aufstellung</button>
          </div>
        }
        @if (ownMissing()) {
          <p class="note own-missing">Für {{ tn(team()) }} gibt es in dieser Runde keine Prognose.</p>
        } @else {
        @switch (f.status) {
          @case ('locked') {
            <p class="note">Die Prognose für diese Runde erscheint, sobald Runde {{ f.unlock_after }} gespielt ist.
              Erst dann ist bekannt, wer zuletzt gespielt hat, und das ist der stärkste Hinweis auf die nächste Aufstellung.</p>
          }
          @case ('nodata') {
            <p class="note">Für {{ tn(f.opp) }} gibt es noch keine Meldeliste.</p>
          }
          @default {
            @if (f.provisional) {
              <!-- 2026-10-06: spätere Runden mit vorläufiger Prognose statt gesperrt -->
              <p class="note provisional">Vorläufige Prognose – mit dem Stand von heute gerechnet. Genauer wird sie, sobald
                Runde {{ f.unlock_after }} gespielt ist; jedes Aktualisieren rechnet sie neu.</p>
            }
            <!-- Wunsch 2026-10-04: der Text am Anfang hinter zwei (i) — Partien der Begegnung und die Prognose samt Treffern. -->
            <div class="infos">
              @if (sources(); as s) {
                <p class="info-line">
                  <span>Partien {{ tn(f.opp) }}: <b>{{ gamesCount(s) }}</b></span>
                  <button type="button" class="chk-btn" [attr.aria-expanded]="openInfo() === 'games'" aria-label="Partien je Quelle"
                          title="Partien je Quelle" (click)="toggleInfo('games')">i</button>
                </p>
              }
              <p class="info-line">
                <!-- 0.659.4: „(Top 3: 61 %)" — die frühere „% korrekt" (Kalibrierung) war zu schmeichelhaft: auch gleichmäßiges
                     Raten wäre fast perfekt kalibriert. Top 3 = an wie vielen Brettern der Spieler unter den drei Vorschlägen war. -->
                <span>Prognose@if (stats(); as st) {@if (st.total.of) { (Top 3: {{ share(st.total.top3, st.total.of) }})}}</span>
                <button type="button" class="chk-btn" [attr.aria-expanded]="openInfo() === 'forecast'" aria-label="Wie die Prognose zustande kommt"
                        title="Wie die Prognose zustande kommt" (click)="toggleInfo('forecast')">i</button>
              </p>
            </div>
            @if (openInfo() === 'games' && sources(); as s) {
              <div class="info-panel"><lh-game-sources [sources]="s" [league]="leagueName()" [opponent]="f.opp" /></div>
            }
            @if (openInfo() === 'forecast') {
              <div class="info-panel">
                <p class="note">
                  @if (f.status === 'played') { Pro Brett oben, wer tatsächlich gespielt hat, darunter die Prognose, die vor der Runde galt. }
                  @else { Prognose für {{ tn(f.opp) }}: pro Brett die drei wahrscheinlichsten {{ ownView() ? 'eigenen ' : '' }}Spieler. }
                  @if (f.hit) { In alten Saisonen lagen in dieser Lage ({{ phaseText() }}) im Schnitt {{ hitText() }} von {{ f.boards?.length }} vorhergesagten Spielern richtig. }
                  Der Kreis neben der Brettnummer zeigt die Farbe {{ ownView() ? 'der eigenen Mannschaft' : 'des Gegners' }}. Bei jedem Namen steht, wie viele seiner Partien im Bestand sind.
                </p>
                @if (f.eval; as v) {
                  @if (v.top1 != null) {
                    <p class="note">In dieser Begegnung saß an {{ v.top1 }} von {{ v.of }} Brettern genau der erste Vorschlag, an {{ v.top2 }} der erste
                      oder zweite, an {{ v.top3 }} einer der drei.</p>
                  }
                }
                @if (stats(); as st) {
                  @if (st.total.fixtures) {
                    <p class="note">Bisher in der Saison {{ st.season }}, über alle Begegnungen aller Ligen (jede Begegnung zweimal: je eine Prognose
                      für jede Mannschaft): an wie vielen besetzten Brettern der tatsächliche Spieler der erste Vorschlag war (Platz 1), unter den
                      ersten beiden (Top 2) oder unter den dreien (Top 3). Klein darunter, wie oft es nach den angesagten Prozenten hätte
                      treffen sollen.</p>
                    <div class="src-scroll"><table class="src-tbl stats-tbl">
                      <thead><tr><th scope="col"></th><th scope="col" class="num hide-s">Prognosen</th><th scope="col" class="num">Platz 1</th>
                        <th scope="col" class="num">Top 2</th><th scope="col" class="num">Top 3</th></tr></thead>
                      <tbody>
                        <tr class="src-group"><th scope="rowgroup" colspan="5">Je Runde</th></tr>
                        @for (r of st.rounds; track r.round) {
                          <tr><td>Runde {{ r.round }}</td><td class="num hide-s">{{ r.fixtures }}</td>
                            <td class="num">{{ share(r.top1, r.of) }}<span class="exp">{{ exp(r.e1, r.of) }}</span></td>
                            <td class="num">{{ share(r.top2, r.of) }}<span class="exp">{{ exp(r.e2, r.of) }}</span></td>
                            <td class="num">{{ share(r.top3, r.of) }}<span class="exp">{{ exp(r.e3, r.of) }}</span></td></tr>
                        }
                        <tr class="src-group"><th scope="rowgroup" colspan="5">Je Liga</th></tr>
                        @for (l of st.leagues; track l.tnr) {
                          <tr [class.mine]="l.name === leagueName()">
                            <td>{{ l.name }}<span class="src-sub">{{ roundsText(l.rounds) }}</span></td><td class="num hide-s">{{ l.fixtures }}</td>
                            <td class="num">{{ share(l.top1, l.of) }}<span class="exp">{{ exp(l.e1, l.of) }}</span></td>
                            <td class="num">{{ share(l.top2, l.of) }}<span class="exp">{{ exp(l.e2, l.of) }}</span></td>
                            <td class="num">{{ share(l.top3, l.of) }}<span class="exp">{{ exp(l.e3, l.of) }}</span></td>
                          </tr>
                        }
                        <tr class="src-group total"><th scope="row">Gesamt</th><td class="num hide-s">{{ st.total.fixtures }}</td>
                          <td class="num">{{ share(st.total.top1, st.total.of) }}<span class="exp">{{ exp(st.total.e1, st.total.of) }}</span></td>
                            <td class="num">{{ share(st.total.top2, st.total.of) }}<span class="exp">{{ exp(st.total.e2, st.total.of) }}</span></td>
                            <td class="num">{{ share(st.total.top3, st.total.of) }}<span class="exp">{{ exp(st.total.e3, st.total.of) }}</span></td></tr>
                      </tbody>
                    </table></div>
                    @if (calibration(); as cal) {
                      <p class="note cal-h"><b>Sind die Prozente ehrlich?</b> Im Schnitt liegen angesagt und eingetroffen {{ cal.gap }} Prozentpunkte
                        auseinander. @if (cal.said) { Dem Spieler, der wirklich kam, gab die Prognose im Schnitt {{ cal.said }}&nbsp;%; Raten über die Meldeliste gäbe {{ cal.guess }}&nbsp;%. }</p>
                      <p class="note">Gemessen über alle Angaben ab 2&nbsp;% aller Bretter, nach Höhe gruppiert, gewichtet nach der angesagten
                        Wahrscheinlichkeit. Sagt die Prognose 30&nbsp;% und der Spieler kommt in 30&nbsp;% der Fälle, stimmt sie – auch wenn er oft nicht
                        kommt. Das misst nur, ob die Prozente ehrlich sind, nicht wie scharf die Prognose ist: auch gleichmäßiges Raten wäre
                        fast perfekt ehrlich. Wie oft sie trifft, steht oben (Platz 1, Top 2, Top 3).</p>
                      <div class="src-scroll"><table class="src-tbl stats-tbl cal-tbl">
                        <thead><tr><th scope="col">Angabe</th><th scope="col" class="num">Fälle</th><th scope="col" class="num">angesagt</th>
                          <th scope="col" class="num">eingetroffen</th></tr></thead>
                        <tbody>
                          @for (b of cal.rows; track b.from) {
                            <tr><td>{{ b.from }}–{{ b.from + 10 }} %</td><td class="num">{{ thousands(b.n) }}</td><td class="num">{{ b.said }} %</td>
                              <td class="num"><b>{{ b.came }} %</b></td></tr>
                          }
                        </tbody>
                      </table></div>
                    }
                  } @else {
                    <p class="note">Noch keine gespielte Runde mit Prognose in dieser Saison.</p>
                  }
                }
              </div>
            }
            @if (!ownView()) {
            <div class="share">
              <div class="actions">
                @if (f.status === 'open') { <button type="button" class="btn-sec" (click)="shareWhatsApp()">Auf WhatsApp teilen</button> }
                @if (canShareLink()) { <button type="button" class="btn-sec" [disabled]="sharing()" [attr.aria-busy]="sharing() || null" (click)="shareLink()">Link teilen</button> }
              </div>
              @if (shareOut(); as o) {
                <div class="share-out">
                  @if (o.kind === 'text') {
                    <p>{{ o.copied ? 'Text kopiert. In WhatsApp einfügen oder direkt öffnen:' : 'Text markieren und kopieren oder direkt öffnen:' }}
                      <a [href]="waLink(o.text)" target="_blank" rel="noopener">In WhatsApp öffnen</a></p>
                    <pre class="share-text">{{ o.text }}</pre>
                  } @else if (o.kind === 'link') {
                    <p>Wer diesen Link hat, sieht ohne Anmeldung nur diese Begegnung: Prognose, Meldeliste und Spielerkarten mit Partien.
                      Der Link bleibt nach „Daten aktualisieren“ aktuell und läuft am {{ o.until }} ab.</p>
                    <div class="linkrow">
                      <input type="text" readonly [value]="o.url" aria-label="Teilen-Link">
                      <button type="button" class="btn-sec" (click)="copy(o.url)">{{ copied() ? 'Kopiert' : 'Kopieren' }}</button>
                    </div>
                    <p class="actions">
                      <a [href]="waLink(linkMessage(o.url))" target="_blank" rel="noopener">In WhatsApp öffnen</a>
                      <button type="button" class="btn-sec" [disabled]="o.busy" [attr.aria-busy]="o.busy || null" (click)="revoke()">Link widerrufen</button>
                    </p>
                    @if (o.text) { <p class="err" role="alert">{{ o.text }}</p> }
                  } @else {
                    <p [class.err]="o.kind === 'error'">{{ o.text }}</p>
                  }
                </div>
              }
            </div>
            }
            <!-- z1-l-farbquadrat: die Farbe des Gegners als Steinchen (○/●) statt als Kästchen, einmal erklärt über den Brettern
                 (der Tooltip fehlt am Handy) -->
            @if (f.boards?.length) {
              <p class="sq-legend rh-dots muted small"><span><span class="sq mini w" aria-hidden="true"></span>{{ sideName() }} hat Weiß</span>
                <span><span class="sq mini s" aria-hidden="true"></span>{{ sideName() }} hat Schwarz</span></p>
            }
            <ol class="boards">
              @for (b of f.boards; track b.board) {
                <li class="board">
                  <span class="bno" [attr.aria-label]="'Brett ' + b.board">{{ b.board }}</span>
                  <span class="sq" [class.w]="b.opp_color === 'w'" [class.s]="b.opp_color === 's'" role="img"
                        [attr.aria-label]="colorName(b)" [attr.title]="colorName(b)"></span>
                  <div class="cands">
                    @if (b.actual; as a) {
                      <p class="played">Gespielt: <b>{{ a.n }}</b>@if (a.elo) { ({{ a.elo }})}&nbsp;– <span class="res">{{ a.score ?? '–' }}&nbsp;:&nbsp;{{ a.own ?? '–' }}</span> gegen {{ a.vs }}
                        @if (!inTop(b) && b.actual_p != null) { <span class="miss">– war nicht unter den Vorschlägen ({{ pct(b.actual_p) }})</span> }</p>
                    }
                    @for (c of b.cand; track c.n; let i = $index) {
                      <div class="cand" [class.first]="i === 0">
                        <span class="name">
                          @if (c.fide || c.key) { <button type="button" class="pl" (click)="openCard((c.fide || c.key)!, b.opp_color, b.board)"><span class="pl-t">{{ c.n }}</span></button> }
                          @else { <span class="pl-t">{{ c.n }}</span> }
                          @if (c.g) { <span class="g muted" [attr.title]="thousands(c.g) + ' Partien im Bestand'">({{ thousands(c.g) }})</span> }
                          @if (b.actual?.rank === i + 1) { <span class="hit">gespielt</span> }
                        </span>
                        <span class="elo">{{ c.elo ?? '–' }}</span>
                        <!-- am Handy statt Elo-Spalte und „(n)": eine kleine Zeile unter dem Namen (UI-Sweep 2026-10-10, l-names-mobile) -->
                        @if (candMeta(c); as meta) { <span class="meta">{{ meta }}</span> }
                        <span class="pct">{{ pct(c.p) }}</span>
                        <span class="bar" aria-hidden="true"><i [style.width.%]="c.p * 100"></i></span>
                      </div>
                    }
                    @if (b.other >= 0.01) { <span class="other">jemand anderer: {{ pct(b.other) }}</span> }
                  </div>
                </li>
              }
            </ol>
            <details class="roster">
              <summary>Alle Gemeldeten von {{ tn(f.opp) }} mit Einsatz-Wahrscheinlichkeit</summary>
              <div class="roster-scroll"><table class="rtable">
                <thead><tr><th class="num">Meld.</th><th>Spieler</th><th class="num">Elo</th><th class="num">spielt</th>
                  <th class="num">Partien</th>@if (anyAccounts()) { <th>Online</th> }<th class="hide-s">Vorsaison (Partien/Runden)</th><th class="hide-s">diese Saison</th></tr></thead>
                <tbody>
                  @for (r of f.roster; track $index) {
                    <tr>
                      <td class="num">{{ r.rb ?? '' }}</td>
                      <td>@if (r.fide || r.key) { <button type="button" class="pl" (click)="openCard((r.fide || r.key)!, null, null)">{{ r.n }}</button> } @else { {{ r.n }} }</td>
                      <td class="num">{{ r.elo ?? '–' }}</td>
                      <td class="num"><b>{{ pct(r.p) }}</b></td>
                      <td class="num">{{ r.g ? thousands(r.g) : '–' }}</td>
                      @if (anyAccounts()) { <td class="small acc-cell">
                        @for (a of r.acc; track a.url) {
                          <a [href]="a.url" target="_blank" rel="noopener" [attr.title]="a.site + ': ' + a.user + ' (' + a.conf + ')'">{{ a.site }}{{ a.conf === 'sicher' ? '' : '?' }}</a>{{ ' ' }}
                        } @empty { – }
                      </td> }
                      <td class="small hide-s">{{ r.prev || '–' }}</td>
                      <td class="small hide-s">{{ r.cur || '–' }}</td>
                    </tr>
                  }
                </tbody>
              </table></div>
            </details>
          }
        }
        }
      </article>
    }
    <lh-player-card />
  `,
})
export class FixtureViewComponent {
  private readonly api = inject(LeagueApiService);
  private readonly card = viewChild.required(PlayerCardComponent);

  readonly leagueName = input.required<string>();
  /** chess-results-Turniernummer — nur im Admin-Bereich (zum Anlegen eines Teilen-Links). */
  readonly tnr = input<number | null>(null);
  readonly round = input.required<number>();
  readonly team = input.required<string>();
  readonly fixture = input<Fixture | undefined>(undefined);
  /** Turniernummer der Liga — für die Paarungen gespielter Runden (immer gesetzt, anders als `tnr`). */
  readonly leagueTnr = input<number | null>(null);
  /** Gesetzt = geteilte Ansicht: Karten/PGN über den Link, kein „Link teilen". */
  readonly shareToken = input<string | null>(null);
  /** Partien je Quelle (Gesamt | Liga | Begegnung) — steht seit 0.650.0 hinter dem (i) „Partien". */
  readonly sources = input<GameSources | null>(null);
  /** Die Prognose für die eigene Mannschaft: die Begegnung aus Sicht des Gegners (dort ist `opp` die eigene Mannschaft). */
  readonly ownFixture = input<Fixture | undefined>(undefined);
  /** Welche Prognose gezeigt wird; der Zustand gehört der Seite (Adresse), Vorgabe „Gegner". */
  readonly side = input<ForecastSide>('opp');
  readonly sideChange = output<ForecastSide>();

  /** Welches (i) offen ist: Partien je Quelle oder Prognose samt Treffer-Statistik. */
  readonly openInfo = signal<'games' | 'forecast' | null>(null);
  readonly stats = signal<ForecastStats | null>(null);
  private statsFor: string | null | undefined = undefined;

  /** Ergebnis von „Auf WhatsApp teilen"/„Link teilen" — gehört zu DIESER Begegnung: wechselt Runde, Verein oder
   *  Liga, verschwindet es (sonst stünde der Link der vorigen Begegnung unter der neuen, und „In WhatsApp öffnen"
   *  schickte die alte Adresse mit den neuen Mannschaftsnamen). */
  readonly shareOut = linkedSignal({
    source: () => [this.fixture(), this.round(), this.team(), this.side()] as const,
    computation: (): ShareOut | null => null,
  });
  readonly copied = signal(false);
  private readonly destroyRef = inject(DestroyRef);
  private readonly revokeFailures = inject(ShareRevokeFailures);
  /** Zu welcher Begegnung ein Teilen-Link gehört. */
  private readonly shareKey = computed(() => `${this.tnr()}|${this.round()}|${this.team()}`);
  /** „Link teilen" ist unterwegs: der Knopf ist gesperrt, ein Doppeltipp legte sonst zwei gültige Links an (G1-006). Gilt je
   *  Begegnung: nach einem Wechsel ist er für die neue frei. */
  readonly sharing = linkedSignal({ source: this.shareKey, computation: () => false });

  readonly tn = tn;
  readonly pct = pct;
  readonly boardResult = boardResult;
  /** b1-l-partienzahl-format: „(3.115)“ hinter dem Namen wie „3.115 Partien“ am Handy. */
  readonly thousands = thousands;

  /** „2302 · 259 Partien" — Elo und Partien im Bestand, am Handy unter dem Namen (UI-Sweep 2026-10-10, l-names-mobile).
   *  Nur was es gibt; ohne beides leer. */
  candMeta(c: Candidate): string {
    const games = c.g ? `${thousands(c.g)} ${c.g === 1 ? 'Partie' : 'Partien'}` : null;
    return [c.elo, games].filter(x => x != null).join(' · ');
  }
  readonly home = computed(() => (this.fixture()?.home ? this.team() : this.fixture()?.opp ?? ''));
  readonly away = computed(() => (this.fixture()?.home ? this.fixture()?.opp ?? '' : this.team()));
  readonly canShareLink = computed(() => !this.shareToken() && this.tnr() !== null);
  private readonly auth = inject(AuthService);
  /** Eine einzelne Partie teilen: angemeldet mit Liga-Leserecht, nie auf einem Teilen-Link (Wunsch 2026-11-09). */
  readonly canShareGame = computed(() => !this.shareToken() && this.leagueTnr() !== null && this.auth.has('league.view'));
  /** Umschalter „Gegner | Eigene Aufstellung": angemeldet, nicht auf einem Teilen-Link, und nur wenn die Runde eine Prognose haben kann. */
  readonly canSwitchSide = computed(() => {
    const e = this.fixture();
    return !this.shareToken() && this.leagueTnr() !== null && this.auth.has('league.view') && !!e && !e.bye && e.status !== 'locked';
  });
  readonly ownView = computed(() => this.canSwitchSide() && this.side() === 'own');
  /** Die Begegnung, aus der der Prognose-Teil liest. Kopf und Paarungen bleiben immer bei `fixture()`. */
  readonly shown = computed(() => (this.ownView() ? this.ownFixture() : this.fixture()));
  /** Eigene Sicht ohne Bretter: Hinweis statt leerer Fläche („nodata" hat seinen eigenen Text). */
  readonly ownMissing = computed(() => {
    if (!this.ownView()) return false;
    const f = this.ownFixture();
    return !f || !!f.bye || (f.status !== 'nodata' && f.status !== 'locked' && !f.boards?.length);
  });
  /** Wessen Farbe der Kreis am Brett zeigt. */
  readonly sideName = computed(() => (this.ownView() ? 'Eigene Mannschaft' : 'Gegner'));
  /** Spalte „Online“ der Meldeliste nur, wenn jemand ein Konto hat. */
  readonly anyAccounts = computed(() => !!(this.shown() ?? this.fixture())?.roster?.some(r => r.acc.length > 0));
  readonly phaseText = computed(() => PHASE_TEXT[this.shown()?.phase ?? 'R1'] ?? this.shown()?.phase);
  readonly hitText = computed(() => String(this.shown()?.hit ?? '').replace('.', ','));

  /** Brettpaarungen samt Partien der gespielten Begegnung (0.673.0); späte Antworten einer anderen Begegnung fallen weg. */
  readonly pairings = signal<FixturePairing[]>([]);
  readonly openBoard = signal<number | null>(null);
  /** Mindestens ein Brett kommt aus einer zugeordneten Vereinspartie (laufende Runde, 0.739.0). */
  readonly provisional = computed(() => this.pairings().some(p => p.provisional));
  /** Mindestens ein Brett trägt eine Vereinspartie — dann zeigen, auch ohne Ergebnis von chess-results (1.020.4). */
  readonly hasClubGame = computed(() => this.pairings().some(p => p.source === 'club' && !!p.pgn));
  private pairingsFor = '';
  private readonly lineups = inject(LineupsApiService);
  private readonly dialog = inject(MatDialog);
  /** „+n"/„!!n" an den Vereinspartien der Begegnung (0.851.1, Abzeichen 0.852.0) — nur angemeldet. */
  readonly markers = new GameMarkers(this.lineups);
  /** Sprungmarken des aufgeklappten Bretts und wohin ein Klick aufs Abzeichen springt (0.852.0). */
  readonly replayMarks = signal<ReplayMark[]>([]);
  readonly replayStart = signal<ReplayStart | null>(null);

  /** Nachspielen eines Bretts auf-/zuklappen; an einer Vereinspartie mit markierten Stellungen kommen deren Sprungmarken mit. */
  toggleBoard(p: FixturePairing, keepStart = false): void {
    if (this.openBoard() === p.board && !keepStart) { this.openBoard.set(null); return; }
    if (!keepStart) this.replayStart.set(null);
    if (this.openBoard() === p.board) return;
    this.openBoard.set(p.board);
    this.replayMarks.set([]);
    const id = p.clubGameId;
    if (id && !this.shareToken() && this.markers.marksOf(id))
      Promise.resolve(this.lineups.clubGameMarks(id)).then(m => { if (this.openBoard() === p.board) this.replayMarks.set(m ?? []); }, () => undefined);
  }

  /** Abzeichen angeklickt: aufklappen und zur ersten markierten Stellung bzw. zum ersten „!!" springen. */
  /** „+" (0.862.0): erst das Fenster mit den Stellungen; „In der Partie zeigen" klappt das Nachspielen auf (Teilen-Link: direkt). */
  async openAt(p: FixturePairing, kind: 'mark' | 'brilliant'): Promise<void> {
    if (kind === 'mark' && p.clubGameId && !this.shareToken()) {
      const r = await openMarkedPositions(this.dialog, [{ clubGameId: p.clubGameId, flipped: this.ownIsBlack(p),
        subtitle: `Brett ${p.board}` }]);
      if (!r) return;
      this.replayStart.set(r.start);
      if (this.openBoard() !== p.board) this.toggleBoard(p, true);
      return;
    }
    this.replayStart.set(kind === 'mark' ? { kind: 'mark' } : { kind: 'ply', ply: this.markers.brilliantOf(p.clubGameId ?? 0)[0] ?? 0 });
    this.toggleBoard(p, true);
  }
  /** Die eigene Begegnung aus den Aufstellungen der Runde — trägt die ersten Züge je Brett (2026-10-08). */
  readonly ownMatch = signal<LineupMatch | null>(null);
  movesBoard(board: number) {
    return this.ownMatch()?.boards.find(b => b.board === board) ?? null;
  }

  constructor() {
    // Solange der Kasten seinen Link zeigt, steht ein gescheiterter Widerruf dort; ohne Kasten zeigt ihn die Hülle.
    effect(onCleanup => {
      const token = this.shareOut()?.token;
      if (!token) return;
      this.revokeFailures.boxed.set(token);
      onCleanup(() => this.revokeFailures.boxed.update(b => b === token ? null : b));
    });
    effect(() => {
      const f = this.fixture(), round = this.round(), team = this.team(), token = this.shareToken(), tnr = this.leagueTnr();
      const key = `${token ?? tnr}|${round}|${team}|${f?.status}`;
      if (key === this.pairingsFor) return;
      this.pairingsFor = key;
      this.pairings.set([]);
      this.ownMatch.set(null);
      this.markers.clear();
      this.openBoard.set(null);
      // 0.739.0: auch die laufende Runde — gezeigt wird sie nur, wenn ein Brett aus einer zugeordneten Partie kommt.
      // Seit 0.838.2 (Wunsch 2026-10-25: „seh ich die Paarungen von Runde 3 nicht im shared link") auch über den
      // Teilen-Link: der Server liefert dort dieselben vorläufigen Bretter, die eigene Seite anonymisiert.
      if (!f || (!token && tnr == null)) return;
      this.api.fixtureGames(tnr, round, team, token).then(
        p => {
          if (this.pairingsFor !== key) return;
          this.pairings.set(p);
          if (!token) void this.markers.load([...new Set(p.map(x => x.clubGameId).filter((id): id is number => !!id))]);
        },
        () => { if (this.pairingsFor === key) this.pairings.set([]); });
      // Erste Züge (2026-10-08) über die Aufstellungen der Runde — nur angemeldet; fehlen sie, fehlt nur die Zeile.
      if (!token && tnr != null)
        this.lineups.lineups(tnr, round).then(
          l => { if (this.pairingsFor === key) this.ownMatch.set(l.matches.find(m => m.home === team || m.away === team) ?? null); },
          () => undefined);
    });
    effect(() => {
      const token = this.shareToken();
      if (this.statsFor === token) return;
      this.statsFor = token;
      this.api.forecastStats(token).then(s => { if (this.statsFor === token) this.stats.set(s); }, () => this.stats.set(null));
    });
  }

  toggleInfo(which: 'games' | 'forecast'): void {
    this.openInfo.update(o => (o === which ? null : which));
  }

  /** Partien der Begegnung = Brett + online der Meldeliste des Gegners; ohne diesen Block alle. */
  gamesCount(s: GameSources): string {
    const n = s.opponent ? s.opponent.boardTotal + s.opponent.onlineTotal : s.boardTotal + s.onlineTotal;
    return thousands(n);
  }

  /** „64 %" — ohne Nenner „–". */
  share(n: number, of: number): string {
    return of ? `${Math.round((n / of) * 100)} %` : '–';
  }

  /** „R1 71 % · R2 58 %" — die Runden einer Liga (Spieler). */
  /** „erw. 31 %" — wie oft es nach den angesagten Prozenten hätte treffen sollen (`e*` in Tausendsteln je Brett). */
  exp(e: number | undefined, of: number): string {
    return of && e != null ? `erw. ${Math.round(e / of / 10)} %` : '';
  }

  /**
   * Kalibrierung: je Stufe angesagt Ø und eingetroffen in %, dazu die mittlere Abweichung — seit 0.659.0 gewichtet nach der
   * angesagten Wahrscheinlichkeit (eine 50-%-Angabe zählt mehr als eine 3-%-Angabe; nach Fällen gewichtet dominierten die
   * vielen kleinen Angaben) — und „korrekt" = 100 − Abweichung (Wunsch 2026-10-05). `said`/`guess`: was die Prognose dem gab,
   * der wirklich kam, und was gleichmäßiges Raten über die Meldeliste gäbe — ohne diese zweite Zahl wäre auch „jeder gleich"
   * perfekt kalibriert.
   */
  readonly calibration = computed(() => {
    const st = this.stats();
    const cal = st?.calibration?.filter(b => b.n > 0);
    if (!cal?.length) return null;
    const rows = cal.map(b => ({ from: b.from, n: b.n, said: Math.round(b.p / b.n / 10), came: Math.round((b.hits / b.n) * 100) }));
    const mass = cal.reduce((s, b) => s + b.p, 0);
    if (!mass) return null;
    const gap = cal.reduce((s, b) => s + Math.abs(b.p / b.n / 10 - (b.hits / b.n) * 100) * b.p, 0) / mass;
    const de = (x: number) => (Math.round(x * 10) / 10).toString().replace('.', ',');
    const t = st!.total;
    return {
      rows, gap: de(gap), score: de(Math.max(0, 100 - gap)),
      said: t.of && t.pa != null ? Math.round(t.pa / t.of / 10) : null,
      guess: t.of && t.pb != null ? Math.round(t.pb / t.of / 10) : null,
    };
  });

  /** „R1 31 % · R2 44 %" — Platz 1 je Runde einer Liga. */
  roundsText(rounds: (ForecastTally & { round: number })[]): string {
    return rounds.map(r => `R${r.round} ${this.share(r.top1, r.of)}`).join(' · ');
  }

  /** Brett aus Sicht des eigenen Vereins: Schwarz unten, wenn er an diesem Brett Schwarz hatte. */
  ownIsBlack(p: FixturePairing): boolean {
    const b = this.fixture()?.boards?.find(x => x.board === p.board);
    return b?.opp_color === 'w';
  }

  readonly rookHub = rookHubUrlForLeagueHub();
  private readonly handoff = inject(HandoffService);

  /** Die Vereinspartie auf RookHubs Partieseite (wie „Analyse" in der Vereinsliste), mit Einmal-Code angemeldet. */
  /** Angemeldet RookHubs `club-games/{id}` (Einmal-Code), über den Teilen-Link `s/{token}/club-games/{id}` ohne Anmeldung (0.838.3). */
  openInRookHub(id: number, ev?: MouseEvent): void {
    if (ev?.type === 'auxclick' && ev.button !== 1) return;        // rechte Maustaste: Kontextmenü, kein Sprung
    const token = this.shareToken();
    // `?ask=1` (0.855.1): drüben fragt die Partieseite „mit/ohne Engine" — über den Teilen-Link nicht (ohne Konto kein „ohne Engine").
    const path = token ? `s/${encodeURIComponent(token)}/club-games/${id}` : `club-games/${id}?ask=1`;
    // Strg/Cmd/Umschalt + Klick und die mittlere Maustaste öffnen einen neuen Tab (0.969.1).
    if (wantsNewTab(ev)) { ev?.preventDefault(); void this.handoff.jumpToRookHub(path, true); }
    else void this.handoff.jumpToRookHub(path);
  }

  /** Die fertige Zusammenfassung der Vereinspartie auf RookHub: angemeldet `club-games/{id}/summary` (Einmal-Code), über den
   *  Teilen-Link `s/{token}/club-games/{id}/summary` ohne Anmeldung (0.967.0). */
  openSummary(id: number): void {
    const token = this.shareToken();
    void this.handoff.jumpToRookHub(token ? `s/${encodeURIComponent(token)}/club-games/${id}/summary` : `club-games/${id}/summary`);
  }

  /** Eine Brettpaarung als Heim (links) – Gast (rechts) mit Farbe und Ergebnis aus Sicht Heim (0.912.0). */
  sides(p: FixturePairing, empty: string): { left: string; leftElo: number | null; right: string; rightElo: number | null; leftWhite: boolean; result: string } {
    const homeWhite = p.homeWhite !== false;
    const white = { n: p.white ?? empty, e: p.whiteElo }, black = { n: p.black ?? empty, e: p.blackElo };
    const [l, r] = homeWhite ? [white, black] : [black, white];
    const parts = (p.result ?? '').split(' - ');
    const result = homeWhite || parts.length !== 2 ? p.result : `${parts[1]} - ${parts[0]}`;
    return { left: l.n, leftElo: l.e, right: r.n, rightElo: r.e, leftWhite: homeWhite, result };
  }

  colorName(b: Board): string {
    return `${this.sideName()} hat ${b.opp_color === 'w' ? 'Weiß' : 'Schwarz'}`;
  }

  /** Über den Rang des Servers, nicht über den Namen: Spielbericht und Meldeliste schreiben ihn verschieden („… Mag.“). */
  inTop(b: Board): boolean {
    const rank = b.actual?.rank;
    return rank != null && rank <= b.cand.length;
  }

  openCard(fide: string, color: 'w' | 's' | null, board: number | null): void {
    void this.card().open(fide, color, board, this.shareToken());
  }

  waLink(text: string): string {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  linkMessage(url: string): string {
    return `${this.leagueName()} R${this.round()}: ${shortTeam(this.home())} – ${shortTeam(this.away())}, Gegner-Prognose je Brett:\n${url}`;
  }

  async shareWhatsApp(): Promise<void> {
    const text = shareText(this.leagueName(), this.team(), this.round(), this.fixture()!);
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    if (mobile && navigator.share) {
      try { await navigator.share({ text }); return; } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;   // im Teilen-Menü abgebrochen
      }
    }
    const copied = await copyText(text);   // am PC synchron im Klick (davor kein await), reiner Text
    this.shareOut.set({ kind: 'text', text, copied, url: '', token: '', until: '' });
  }

  async shareLink(): Promise<void> {
    if (this.sharing()) return;
    // Wechselt die Begegnung während der Anfrage, gehört die Antwort zur alten und wird verworfen (K40).
    const key = this.shareKey(), name = `${shortTeam(this.home())} – ${shortTeam(this.away())} (${this.leagueName()}, Runde ${this.round()})`;
    this.sharing.set(true);
    this.shareOut.set({ kind: 'info', text: 'Link wird erstellt …', url: '', token: '', until: '' });
    try {
      const r = await this.api.createShare(this.tnr()!, this.round(), this.team());
      if (this.shareKey() !== key) return;
      const url = `${publicOrigin()}/s/${r.token}`;
      this.copied.set(false);
      this.shareOut.set({ kind: 'link', text: '', url, token: r.token, until: r.expires.split('-').reverse().join('.'), ref: this.revokeFailures.ref(r.token, name) });
    } catch (err) {
      if (this.shareKey() !== key) return;
      const msg = (err as { error?: { message?: string } })?.error?.message ?? 'Link nicht erstellt.';
      this.shareOut.set({ kind: 'error', text: msg, url: '', token: '', until: '' });
    } finally {
      if (this.shareKey() === key) this.sharing.set(false);
    }
  }

  copy(url: string): void {
    void copyText(url).then(ok => { if (ok) this.copied.set(true); });   // sonst: Feld ist markierbar
  }

  async revoke(): Promise<void> {
    const out = this.shareOut(), ref = out?.ref;
    if (!ref || out.busy) return;
    // Der Kasten kann danach weg sein oder den Link einer anderen Begegnung zeigen (K40); dann meldet sich ein Fehlschlag in der Hülle.
    const box = (next: (o: ShareOut) => ShareOut) => { if (!this.destroyRef.destroyed) this.shareOut.update(o => o?.token === ref.token ? next(o) : o); };
    box(o => ({ ...o, busy: true }));
    const gone = await this.revokeFailures.revoke(ref);
    box(o => gone ? { kind: 'info', text: 'Link widerrufen. Wer ihn öffnet, sieht nur noch „Link ungültig“.', url: '', token: '', until: '' }
      : { ...o, busy: false, text: 'Widerrufen hat nicht geklappt. Der Link gilt weiter.' });
  }
}
