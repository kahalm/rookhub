import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService, wantsNewTab } from '@rh/core/handoff.service';
import { rookHubUrlForLeagueHub } from '@rh/core/partner-site';
import { ChessBoardComponent } from '@rh/shared/pgn-viewer/chess-board.component';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';
import { localizeSanText } from '@rh/shared/chess/keyboard-move.util';
import { firstValueFrom } from 'rxjs';
import { AccessGateComponent } from '../../shared/access-gate.component';
import { pct, tn } from '../../core/league-format';
import { ReportTaskComponent } from './report-task.component';
import { ReportTextComponent } from './report-text.component';
import {
  Edition, OpeningGame, ReportBoard, ReportDoc, ReportMoment, ReportOptions, ReportPlayer, SeasonReport, SeasonReportApiService, SummaryState,
  moveText, ownResult, pts,
} from './season-report.models';

/** Überschrift je Art eines Schlüsselmoments — intern benennt sie, was passiert ist; öffentlich bleibt sie erzählend. */
const KIND_INTERNAL: Record<string, string> = {
  error: 'Entscheidender Fehler', missed: 'Verpasste Chance', save: 'Rettung', seized: 'Chance genutzt', chosen: 'Schlüsselmoment',
};
const KIND_PUBLIC: Record<string, string> = {
  error: 'Wendepunkt', missed: 'Wendepunkt', save: 'Gehalten', seized: 'Zugeschlagen', chosen: 'Schlüsselmoment',
};

/**
 * Saisonbericht (`/bericht`, 1.048.0, Wunsch 2026-11-29): je Liga, Saison und eigener Mannschaft (Auswahl oben, Vorgabe = laufende
 * Saison des Vereins) die Tabelle nach Runde N, alle Begegnungen mit jeder Partie (Analyse OHNE Engine im RookHub-Analysebrett und
 * Zusammenfassung — ausgegraut, solange keine da ist), die Bilanz je Spieler, Schlüsselmomente mit Diagramm, die Eröffnungsbilanz,
 * Trainingsaufgaben aus den eigenen Fehlern und der Ausblick auf die restlichen Runden samt wahrscheinlicher Gegner und deren
 * Eröffnungen. Zwei Fassungen derselben Daten: **intern** (Kritik je Spieler, Aufgaben, Gegner-Vorbereitung, Datenlücken) und
 * **öffentlich** (erzählend, ohne Einzelkritik, ohne Aufgaben und ohne Vorbereitung). Texte lädt ein Admin als JSON hoch; ohne
 * sie stehen alle berechneten Teile da. Lesen mit `league.view` — auch die öffentliche Fassung ist (noch) nicht öffentlich.
 */
@Component({
  selector: 'lh-season-report-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccessGateComponent, ChessBoardComponent, NgTemplateOutlet, ReportTaskComponent, ReportTextComponent],
  template: `
    @if (!allowed) {
      <lh-access-gate text="Den Saisonbericht sehen Admins und die Vereinsgruppen der teilnehmenden Vereine." />
    } @else {
      <section class="sr-head">
        <h1>Saisonbericht</h1>
        @if (options(); as o) {
          @if (o.leagues.length) {
            <!-- d13-l-bericht-kopf-handy-zu-hoch: am Handy EINE Zeile mit der Wahl + „Ändern ▾“ wie auf der Prognoseseite
                 (.pick-bar/.pick-area in leaguehub.scss); breit bleibt alles offen. -->
            <div class="pick-bar">
              <span class="pick-sum">{{ pickSummary() }}</span>
              <button type="button" class="btn-sec pick-change" [attr.aria-expanded]="pickOpen()" aria-controls="sr-pick"
                      (click)="pickOpen.set(!pickOpen())">{{ pickOpen() ? 'Fertig ▴' : 'Ändern ▾' }}</button>
            </div>
            <div class="pick-area" id="sr-pick" [class.open]="pickOpen()">
            <div class="pick sr-pick">
              <label>Liga und Saison
                <select [value]="tnr() ?? ''" (change)="pickLeague($any($event.target).value)">
                  @for (l of o.leagues; track l.tnr) { <option [value]="l.tnr" [selected]="l.tnr === tnr()">{{ l.season }} · {{ l.name }}</option> }
                </select>
              </label>
              @if (teams().length > 1) {
                <label>Mannschaft
                  <select (change)="pickTeam($any($event.target).value)">
                    @for (t of teams(); track t) { <option [value]="t" [selected]="t === team()">{{ tn(t) }}</option> }
                  </select>
                </label>
              }
              @if (roundsUpTo().length > 1) {
                <label>Stand nach
                  <select (change)="pickUpTo($any($event.target).value)">
                    @for (n of roundsUpTo(); track n) { <option [value]="n" [selected]="n === shownUpTo()">Runde {{ n }}</option> }
                  </select>
                </label>
              }
            </div>
            </div>
          }
        }
        <div class="seg sr-edition" role="group" aria-label="Fassung">
          <button type="button" [attr.aria-pressed]="edition() === 'internal'" (click)="setEdition('internal')">Intern</button>
          <button type="button" [attr.aria-pressed]="edition() === 'public'" (click)="setEdition('public')">Öffentlich</button>
        </div>
      </section>

      @if (error(); as e) {
        <p class="err" role="alert">{{ e }} <button type="button" class="btn-link" (click)="load()">Erneut versuchen</button></p>
      } @else if (options()?.leagues?.length === 0) {
        <p class="muted">Noch keine Liga mit einer Mannschaft des Vereins.</p>
      } @else if (report(); as r) {
        <!-- Am Handy steht die Wahl schon in der Auswahlzeile, die Fassung im Schalter — übrig bleibt der Satz zum Entwurf (d13). -->
        <p class="sr-sub" [class.pub]="edition() === 'public'"><span class="sr-wide">{{ tn(r.team) }} · {{ r.league }} {{ r.season }} · nach Runde {{ r.played }} von {{ r.rounds }}</span>
          @if (edition() === 'public') { <span class="muted"><span class="sr-wide sr-dot">· öffentliche Fassung (</span>Entwurf, nur für Vereinsmitglieder sichtbar<span class="sr-wide">)</span></span> }</p>
        <!-- UI-Sweep 2026-11-30 (d12-l-bericht-zu-lang-en): 16 Bildschirme ohne Gliederung — Sprungleiste zu jedem Abschnitt
             (Knöpfe statt href="#…": das würde gegen die base-URL zur Startseite navigieren). -->
        <nav class="sr-jump" aria-label="Zum Abschnitt springen">
          @for (j of jumps(); track j.id) { <button type="button" class="sr-chip" (click)="jump(j.id)">{{ j.label }}</button> }
        </nav>
        @if (doc()?.intro; as t) { <section class="panel"><lh-report-text [markdown]="t" /></section> }

        <!-- Tabelle -->
        <section class="panel" id="sr-tabelle">
          <h2>Tabelle nach Runde {{ r.played }}</h2>
          <div class="sr-scroll">
            <table class="rtable sr-table">
              <thead><tr><th class="num">Pl.</th><th>Mannschaft</th><th class="num">Sp.</th><th class="num hide-s">S</th><th class="num hide-s">R</th>
                <th class="num hide-s">N</th><th class="num">MP</th><th class="num">BP</th></tr></thead>
              <tbody>
                @for (s of r.standings; track s.team) {
                  <tr [class.own]="s.own">
                    <td class="num">{{ s.rank }}</td><td>{{ tn(s.team) }}@if (s.provisional) { <span class="muted small" title="Ergebnis aus den Vereinspartien, chess-results noch ohne"> (vorläufig)</span>}</td>
                    <td class="num">{{ s.played }}</td><td class="num hide-s">{{ s.won }}</td><td class="num hide-s">{{ s.drawn }}</td><td class="num hide-s">{{ s.lost }}</td>
                    <td class="num b">{{ s.matchPoints }}</td><td class="num">{{ p(s.boardPoints) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!r.standingsComplete) { <p class="muted small">Nicht alle Begegnungen bis Runde {{ r.played }} haben schon ein Ergebnis.</p> }
          @if (doc()?.standings; as t) { <lh-report-text [markdown]="t" /> }
        </section>

        <!-- Runden und Partien -->
        <section class="panel" id="sr-partien">
          <h2>Runden und Partien</h2>
          <p class="muted small">{{ summaryCount(r) }}</p>
          @for (m of r.matches; track m.round) {
            @if (m.round <= r.played) {
              <article class="sr-match">
                <h3><span>Runde {{ m.round }}@if (m.date) {<span class="muted"> · {{ date(m.date) }}</span>}</span>
                  @if (isBye(m)) { <span class="sr-vs">spielfrei</span> } @else {
                  <span class="sr-vs">{{ m.home ? 'gegen' : 'bei' }} {{ tn(m.opponent) }}</span>
                  <span class="sr-score">{{ p(m.ownPoints) }} : {{ p(m.oppPoints) }}@if (m.provisional) { <span class="muted small">vorläufig</span>}</span> }</h3>
                @if (!isBye(m)) {
                <ol class="sr-boards">
                  @for (b of m.boards; track b.number) {
                    <li class="sr-board">
                      <span class="sr-no" [attr.aria-label]="'Brett ' + b.number">{{ b.number }}</span>
                      <span class="sq" [class.w]="b.ownWhite" [class.s]="!b.ownWhite" role="img" [attr.aria-label]="b.ownWhite ? 'mit Weiß' : 'mit Schwarz'"></span>
                      <span class="sr-names">{{ b.ownPlayer ?? 'nicht besetzt' }} <span class="muted">–</span> {{ b.oppPlayer ?? 'nicht besetzt' }}@if (b.oppElo) { <span class="muted small sr-elo">{{ b.oppElo }}</span>}</span>
                      <span class="sr-res">{{ res(b) }}</span>
                      <span class="sr-links">
                        @if (b.clubGameId && b.pgn && rookHub) {
                          <button type="button" class="btn-link" (click)="analyse(b, $event)" (auxclick)="analyse(b, $event)"
                                  title="Im Analysebrett von RookHub ohne Engine durchgehen">Analyse ohne Engine</button>
                        } @else if (!b.clubGameId) { <span class="muted small">keine Partie</span> }
                        @if (b.clubGameId && rookHub) {
                          @if (b.summary === 'done') {
                            <button type="button" class="btn-link" (click)="summary(b.clubGameId, $event)" (auxclick)="summary(b.clubGameId, $event)">Zusammenfassung</button>
                          } @else {
                            <span class="sr-nosum" [title]="summaryHint(b.summary)">{{ summaryLabel(b.summary) }}</span>
                          }
                        }
                      </span>
                    </li>
                  }
                </ol>
                }
              </article>
            }
          }
        </section>

        <!-- Spieler -->
        <section class="panel" id="sr-bilanz">
          <h2>Bilanz je Spieler</h2>
          <div class="sr-scroll">
            <table class="rtable">
              <thead><tr><th>Spieler</th><th class="num">Pkt.</th><th class="num hide-s">Bretter</th><th class="num">Ø Gegner</th><th class="num">Leistung</th>
                @if (internal()) { <th class="num">± Erw.</th> }<th class="num hide-s">Weiß</th><th class="num hide-s">Schwarz</th>
                @if (internal()) { <th class="num hide-s">Genauigkeit</th> }</tr></thead>
              <tbody>
                @for (pl of r.players; track pl.key) {
                  <tr>
                    <td>{{ pl.name }}@if (pl.elo) { <span class="muted small sr-elo">{{ pl.elo }}</span>}</td>
                    <td class="num b">{{ p(pl.points) }}/{{ pl.games }}</td>
                    <td class="num hide-s">{{ pl.boards.join(', ') }}</td>
                    <td class="num">{{ pl.avgOpp ?? '–' }}</td>
                    <td class="num" [class.up]="internal() && perfUp(pl)" [class.down]="internal() && perfDown(pl)">{{ pl.performance ?? '–' }}</td>
                    @if (internal()) { <td class="num">{{ signed(pl.diff) }}</td> }
                    <td class="num hide-s">{{ p(pl.white.points) }}/{{ pl.white.games }}</td>
                    <td class="num hide-s">{{ p(pl.black.points) }}/{{ pl.black.games }}</td>
                    @if (internal()) { <td class="num hide-s">{{ pl.accuracy != null ? pl.accuracy + ' %' : '–' }}</td> }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="muted small">Leistung = Gegnerschnitt + dp (FIDE-Tabelle)@if (internal()) {; ± Erw. = Punkte minus FIDE-Erwartung aus der eigenen Elo}.</p>
          @if (internal()) {
            @for (pl of r.players; track pl.key) {
              @if (playerText(pl); as t) {
                <div class="sr-ptext"><h3>{{ pl.name }}</h3><lh-report-text [markdown]="t.text" />
                  @if (maximOf(t.maxim); as mx) { <p class="sr-maxim"><span class="b">Merksatz:</span> {{ mx }}</p> }</div>
              }
            }
          }
        </section>

        <!-- Schlüsselmomente -->
        @if (moments().length) {
          <section class="panel" id="sr-momente">
            <h2>Schlüsselmomente</h2>
            <div class="sr-moments">
              @for (mo of moments(); track mo.key) {
                <article class="sr-moment">
                  <div class="sr-mboard"><app-chess-board [fen]="mo.fen" [flipped]="!mo.ownWhite" fullscreenMode="flip" /></div>
                  <div>
                    <h3>{{ momentTitle(mo) }}</h3>
                    <p class="muted small">Runde {{ mo.round }}, Brett {{ mo.board }}: {{ mo.player }} – {{ mo.oppPlayer ?? '?' }} ({{ ownResultText(mo.ownScore) }})</p>
                    @if (momentText(mo); as t) {
                      <lh-report-text [markdown]="t" />
                    } @else {
                      <p>{{ momentFacts(mo) }}</p>
                    }
                    @if (maximOf(momentMaxim(mo)); as mx) { <p class="sr-maxim"><span class="b">Merksatz:</span> {{ mx }}</p> }
                  </div>
                </article>
              }
            </div>
          </section>
        }

        <!-- Eröffnungen -->
        @if (r.openings.length) {
          <section class="panel" id="sr-eroeffnungen">
            <h2>Eröffnungen</h2>
            @for (side of [true, false]; track side) {
              @let list = openingsOf(side);
              @if (list.length) {
                <h3>Mit {{ side ? 'Weiß' : 'Schwarz' }}</h3>
                <ul class="sr-openings">
                  @for (o of list; track o.key) {
                    <li>
                      <span class="b">@if (o.eco) {{{ o.eco }} }{{ o.name ?? de(o.line) }}</span>
                      @if (o.name) { <span class="muted small">{{ de(o.line) }}</span> }
                      <span>{{ p(o.points) }}/{{ o.games }}@if (internal() && o.worse) { · <span class="down">{{ o.worse }}× nach Zug 15 schlechter</span>}</span>
                      @if (internal()) {
                        <ul class="sr-ogames">
                          @for (g of o.items; track g.clubGameId) {
                            <li class="small">R{{ g.round }}/{{ g.board }} {{ g.player }} – {{ g.oppPlayer ?? '?' }}: {{ p(g.score) }}
                              @if (g.evalCp != null || g.evalMate != null) { <span [class.down]="worseAfter(g)" class="muted">· nach Zug 15 {{ evalText(g) }}</span> }
                              @if (g.variation && g.variation !== o.name) { <span class="muted">· {{ g.eco }} {{ g.variation }}</span> }</li>
                          }
                        </ul>
                      }
                    </li>
                  }
                </ul>
              }
            }
            @if (doc()?.openings; as t) { <lh-report-text [markdown]="t" /> }
          </section>
        }

        <!-- Aufgaben (nur intern) -->
        @if (internal() && r.tasks.length) {
          <section class="panel" id="sr-aufgaben">
            <h2>Trainingsaufgaben aus den eigenen Partien</h2>
            <p class="muted small">Stellung vor dem eigenen Fehler – du bist am Zug, finde den besseren Zug.</p>
            @for (pt of r.tasks; track pt.playerKey) {
              <details class="sr-tasks">
                <summary><h3>{{ pt.player }} <span class="muted small">{{ pt.items.length }} Aufgabe{{ pt.items.length === 1 ? '' : 'n' }}</span></h3></summary>
                <div class="sr-task-list">
                  @for (t of pt.items; track t.key) {
                    <lh-report-task [task]="t" [text]="taskText(t.key)" [maxim]="maximOf(taskText(t.key)?.maxim)" />
                  }
                </div>
              </details>
            }
          </section>
        }

        <!-- Ausblick -->
        <!-- d12-l-bericht-zu-lang-en: jede Runde mit Prognose zuklappbar, nur die nächste offen; ohne Inhalt eine einfache Zeile; Eröffnungen nur beim wahrscheinlichsten
             Kandidaten offen, beim zweiten hinter einem Aufklapper. -->
        @if (r.outlook.length) {
          <section class="panel" id="sr-ausblick">
            <h2>Ausblick</h2>
            @if (doc()?.outlook; as t) { <lh-report-text [markdown]="t" /> }
            @for (f of r.outlook; track f.round) {
              @if (hasForecast(f)) {
              <details class="sr-outlook" [open]="f.round === openRound()">
                <summary><ng-container *ngTemplateOutlet="roundHead; context: { $implicit: f }" /></summary>
                  <ol class="sr-fboards">
                    @for (b of f.boards; track b.board) {
                      <li>
                        <span class="sr-no" [attr.aria-label]="'Brett ' + b.board">{{ b.board }}</span>
                        <span class="muted small">{{ b.oppWhite ? 'Gegner Weiß' : 'Gegner Schwarz' }}</span>
                        @for (c of b.candidates; track c.name; let top = $first) {
                          <div class="sr-cand">
                            <span class="b">{{ c.name }}</span><span class="muted small sr-elo">{{ candMeta(c) }}</span>
                            @if (lineCount(c)) {
                              @if (top) {
                                <ng-container *ngTemplateOutlet="candLines; context: { $implicit: c }" />
                              } @else {
                                <details class="sr-more"><summary class="small">Eröffnungen ({{ lineCount(c) }})</summary>
                                  <ng-container *ngTemplateOutlet="candLines; context: { $implicit: c }" />
                                </details>
                              }
                            }
                          </div>
                        } @empty { <span class="muted small">keine Prognose</span> }
                      </li>
                    }
                  </ol>
              </details>
              } @else {
                <div class="sr-outlook"><ng-container *ngTemplateOutlet="roundHead; context: { $implicit: f }" /></div>
              }
            }
          </section>
        }
        <ng-template #roundHead let-f>
          <h3><span>Runde {{ f.round }}@if (f.date) {<span class="muted"> · {{ date(f.date) }}</span>}</span>
            @if (isBye(f)) { <span class="sr-vs">spielfrei</span> } @else {
              <span class="sr-vs">{{ f.home ? 'gegen' : 'bei' }} {{ tn(f.opponent) }}</span>
              @if (f.oppRank) { <span class="muted small">Platz {{ f.oppRank }}, {{ f.oppMatchPoints }} MP</span> }
            }</h3>
        </ng-template>
        <ng-template #candLines let-c>
          @for (l of c.lines; track l.moves) { <div class="small">{{ de(l.moves) }} <span class="muted">({{ l.games }}×, {{ l.score }} %)</span></div> }
          @for (l of c.vsE4; track l.moves) { <div class="small">{{ de(l.moves) }} <span class="muted">({{ l.games }}×, {{ l.score }} %)</span></div> }
          @for (l of c.vsD4; track l.moves) { <div class="small">{{ de(l.moves) }} <span class="muted">({{ l.games }}×, {{ l.score }} %)</span></div> }
        </ng-template>

        @if (doc()?.closing; as t) { <section class="panel"><lh-report-text [markdown]="t" /></section> }

        <!-- Datenlücken (intern) -->
        @if (internal() && r.gaps.length) {
          <section class="panel sr-gaps">
            <h2>Lücken in den Daten</h2>
            <ul>@for (g of r.gaps; track $index) { <li>{{ g.text }}</li> }</ul>
          </section>
        }

        @if (isAdmin) {
          <section class="panel sr-admin">
            <h2>Texte ({{ edition() === 'internal' ? 'intern' : 'öffentlich' }})</h2>
            <p class="small">@if (doc(); as d) { Stand {{ stamp(d) }}@if (d.model) { · {{ d.model }}@if (d.effort) { ({{ d.effort }})}} } @else { Noch keine Texte – alle Zahlen oben sind berechnet. }</p>
            <label class="btn-sec sr-upload">JSON hochladen<input type="file" accept="application/json,.json" (change)="upload($event)" hidden /></label>
            @if (doc()) { <button type="button" class="btn-link" (click)="removeTexts()">Texte löschen</button> }
            @if (adminMsg(); as msg) { <p class="small" role="status">{{ msg }}</p> }
          </section>
        }
      } @else {
        <p class="muted">Lade Saisonbericht …</p>
      }
    }
  `,
  styles: [`
    /* Containerabfrage statt Bildschirmbreite: die Seite steht in main.wrap, die Breite des Inhalts entscheidet (wie .pairings-wrap). */
    :host { display: block; container-type: inline-size; }
    .sr-head { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 16px; margin-bottom: 8px; }
    .sr-head h1 { margin: 0 auto 0 0; }
    .sr-head > .pick-area { flex: 1 1 420px; min-width: 0; }
    .sr-pick { grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr)); margin: 0; }
    .sr-edition button { min-height: 44px; padding: 0 14px; }
    .sr-sub { margin: 0 0 12px; }
    /* d12-l-bericht-zu-lang-en: Sprungleiste wie lh-round-lineups (.lu-jump) */
    .sr-jump { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
    .sr-chip { border: 1px solid var(--line); background: var(--surface); color: var(--ink); border-radius: 999px; min-height: 36px;
      padding: 4px 12px; font: 500 14px/1.2 var(--body); cursor: pointer; }
    .sr-chip:hover { background: var(--paper); }
    @media (pointer: coarse), (max-width: 640px) { .sr-chip { min-height: 44px; } }   /* Tippziel (DESIGN 7) */
    section.panel[id] { scroll-margin-top: 12px; }
    /* Elo/Prozent neben dem Namen: Abstand per CSS — Angular entfernt das Leerzeichen im @if-Block (d12-l-bericht-elo-klebt-am-namen). */
    .sr-elo { margin-left: .35em; white-space: nowrap; }
    .sr-scroll { overflow-x: auto; }
    .sr-table tr.own td { font-weight: 700; }
    .b { font-weight: 700; }
    .small { font-size: 14px; }
    .up { color: var(--ok); }
    .down { color: var(--red); }
    .sr-match { border-top: 1px solid var(--line); padding: 8px 0; }
    .sr-match h3, .sr-outlook h3 { margin: 0 0 4px; font: 600 17px/1.25 var(--cond); display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; }
    .sr-score { margin-left: auto; font-weight: 700; white-space: nowrap; }
    .sr-boards, .sr-fboards { list-style: none; margin: 0; padding: 0; }
    .sr-board { display: grid; grid-template-columns: 1.4em 14px minmax(0, 1fr) auto; grid-template-areas: "no sq names res" ". . links links";
      gap: 2px 8px; align-items: baseline; padding: 4px 0; font-size: 15px; }
    .sr-dot { margin-left: .3em; }
    .sr-no { grid-area: no; color: var(--muted); text-align: right; }
    .sr-board .sq { grid-area: sq; display: inline-block; width: 11px; height: 11px; }
    .sr-names { grid-area: names; overflow-wrap: anywhere; }
    .sr-res { grid-area: res; font-weight: 700; white-space: nowrap; }
    .sr-links { grid-area: links; display: flex; flex-wrap: wrap; gap: 0 12px; }
    .sr-links .btn-link { min-height: 44px; }
    .sr-nosum { color: var(--muted); font-size: 14px; align-self: center; }
    .sr-moments { display: grid; gap: 14px; }
    .sr-moment { display: grid; grid-template-columns: minmax(0, 280px) minmax(0, 1fr); gap: 12px; align-items: start; }
    .sr-moment h3 { margin: 0 0 2px; font: 600 17px/1.25 var(--cond); }
    .sr-maxim { font-style: italic; }
    .sr-openings { margin: 0 0 8px; padding-left: 18px; }
    .sr-openings li { margin: 4px 0; display: grid; gap: 1px; }
    .sr-ogames { margin: 2px 0 6px; padding-left: 16px; }
    .sr-ogames li { display: block; overflow-wrap: anywhere; }
    .sr-tasks > summary { list-style: none; cursor: pointer; min-height: 44px; display: flex; align-items: center; border-bottom: 1px solid var(--line); }
    .sr-tasks > summary::-webkit-details-marker { display: none; }
    .sr-tasks > summary::before { content: '▸'; color: var(--red); margin-right: 8px; transition: transform .15s; }
    .sr-tasks[open] > summary::before { transform: rotate(90deg); }
    .sr-tasks h3 { margin: 0; font: 600 17px/1.25 var(--cond); }
    .sr-task-list { display: grid; gap: 10px; margin: 10px 0; }
    .sr-outlook { border-top: 1px solid var(--line); padding: 8px 0; }
    .sr-outlook > summary { list-style: none; cursor: pointer; min-height: 44px; display: flex; align-items: center; }
    .sr-outlook > summary::-webkit-details-marker, .sr-more > summary::-webkit-details-marker { display: none; }
    .sr-outlook > summary::before, .sr-more > summary::before { content: '▸'; color: var(--red); margin-right: 8px; transition: transform .15s; }
    .sr-outlook[open] > summary::before, .sr-more[open] > summary::before { transform: rotate(90deg); }
    .sr-more > summary { list-style: none; cursor: pointer; color: var(--muted); min-height: 32px; display: flex; align-items: center; }
    .sr-fboards li { display: grid; grid-template-columns: 1.4em minmax(0, 1fr); gap: 2px 8px; padding: 4px 0; }
    .sr-fboards .sr-no { grid-area: 1 / 1; }
    .sr-fboards li > .muted { grid-column: 2; }
    .sr-cand { grid-column: 2; overflow-wrap: anywhere; }
    .sr-ptext h3 { margin: 12px 0 2px; font: 600 16px/1.2 var(--cond); }
    .sr-upload { display: inline-flex; align-items: center; min-height: 44px; cursor: pointer; }
    @container (max-width: 640px) {
      .hide-s { display: none; }
      .sr-moment { grid-template-columns: minmax(0, 1fr); }
      /* d12-l-bericht-auswahl-abgeschnitten-en: der Liganame braucht die ganze Zeile, „Mannschaft“ und „Stand nach“ teilen die nächste */
      .sr-pick > label:first-child { grid-column: 1 / -1; }
    }
    /* d13-l-bericht-kopf-handy-zu-hoch (561 px = 66 % von 844): Titel + Fassung, Auswahlzeile, Sprungchips — je eine Zeile. Grenze
       wie .pick-bar in leaguehub.scss (Fensterbreite, nicht Container). */
    @media (max-width: 640px) {
      .sr-head { align-items: center; gap: 8px; }
      .sr-head h1 { font-size: 28px; line-height: 1.2; }
      .sr-edition { order: 1; }
      .sr-edition button { padding: 0 10px; }   /* Titel + Schalter auch bei 360 px in einer Zeile */
      .sr-head > .pick-bar { order: 2; flex: 1 1 100%; margin: 0; }
      .sr-head > .pick-bar .pick-sum { white-space: normal; line-height: 1.2; }   /* zwei Zeilen sind nicht höher als der Knopf */
      .sr-head > .pick-area { order: 3; flex-basis: 100%; }
      .sr-head > .pick-area:not(.open) { display: none; }
      .sr-wide, .sr-sub:not(.pub) { display: none; }
      .sr-sub { margin: 0 0 6px; font-size: 14px; }
      /* eine wischbare Zeile mit Maske rechts wie die Reiter; 5 px Innenabstand für den Fokusrahmen der Chips */
      .sr-jump { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: -5px -5px 7px; padding: 5px 28px 5px 5px;
        -webkit-mask-image: linear-gradient(to right, black calc(100% - 28px), transparent);
        mask-image: linear-gradient(to right, black calc(100% - 28px), transparent); }
      .sr-jump::-webkit-scrollbar { display: none; }
      .sr-chip { flex: none; }
    }
  `],
})
export class SeasonReportPageComponent implements OnInit {
  private readonly api = inject(SeasonReportApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly handoff = inject(HandoffService);
  private readonly confirm = inject(ConfirmService);
  readonly allowed = this.auth.has('league.view');
  readonly isAdmin = !!this.auth.isAdmin;
  readonly rookHub = rookHubUrlForLeagueHub();
  readonly tn = tn;
  readonly p = pts;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly options = signal<ReportOptions | null>(null);
  readonly report = signal<SeasonReport | null>(null);
  readonly error = signal<string | null>(null);
  readonly tnr = signal<number | null>(null);
  readonly team = signal<string | null>(null);
  readonly upTo = signal<number | null>(null);
  readonly edition = signal<Edition>('internal');
  readonly adminMsg = signal<string | null>(null);

  readonly internal = computed(() => this.edition() === 'internal');
  readonly teams = computed(() => this.options()?.leagues.find(l => l.tnr === this.tnr())?.teams ?? []);
  readonly doc = computed<ReportDoc | null>(() => {
    const t = this.report()?.texts;
    return t ? (this.edition() === 'internal' ? t.internal : t.public) : null;
  });
  /** Momente der Fassung: hat die Fassung eigene Momente (Text), gelten deren Schlüssel — sonst die berechneten. */
  readonly moments = computed<ReportMoment[]>(() => {
    const r = this.report();
    if (!r) return [];
    const keys = this.doc()?.moments?.map(m => m.key);
    if (!keys?.length) return r.moments;
    const byKey = new Map(r.moments.map(m => [m.key, m]));
    const own = keys.map(k => byKey.get(k)).filter((m): m is ReportMoment => !!m);
    return own.length ? own : r.moments;
  });
  readonly shownUpTo = computed(() => this.report()?.played ?? null);
  /** Auswahl am Handy aufgeklappt (d13) — breit ohne Wirkung. */
  readonly pickOpen = signal(false);
  /** Zeile der zugeklappten Auswahl: „2026/27 · Landesliga · nach Runde 2 von 9“, bei mehreren Mannschaften mit deren Namen. */
  readonly pickSummary = computed(() => {
    const l = this.options()?.leagues.find(x => x.tnr === this.tnr());
    const r = this.report(), team = this.team();
    return [l?.season, l?.name, this.teams().length > 1 && team ? tn(team) : null,
      r ? `nach Runde\u00a0${r.played} von\u00a0${r.rounds}` : null].filter(Boolean).join(' · ');
  });
  readonly roundsUpTo = computed(() => {
    const max = Math.max(this.report()?.played ?? 0, ...((this.report()?.matches ?? []).filter(m => m.ownPoints != null).map(m => m.round)));
    return Array.from({ length: max }, (_, i) => i + 1);
  });

  async ngOnInit(): Promise<void> {
    if (!this.allowed) return;
    const q = this.route.snapshot.queryParamMap;
    if (q.get('fassung') === 'oeffentlich') this.edition.set('public');
    const upTo = parseInt(q.get('runde') ?? '', 10);
    if (upTo > 0) this.upTo.set(upTo);
    await this.load(parseInt(q.get('liga') ?? '', 10) || null, q.get('team'));
  }

  /** Zählt die Ladevorgänge: nur die Antwort (oder der Fehler) zur letzten Auswahl zählt. */
  private generation = 0;

  async load(tnr: number | null = this.tnr(), team: string | null = this.team()): Promise<void> {
    const generation = ++this.generation;
    this.error.set(null);
    try {
      const o = this.options() ?? await this.api.options();
      if (generation !== this.generation) return;
      this.options.set(o);
      const league = o.leagues.find(l => l.tnr === tnr) ?? o.leagues.find(l => l.tnr === o.defaultTnr) ?? o.leagues[0];
      if (!league) return;
      this.tnr.set(league.tnr);
      this.team.set(team && league.teams.includes(team) ? team : league.teams[0] ?? null);
      this.report.set(null);
      const report = await this.api.report(league.tnr, this.team(), this.upTo());
      if (generation === this.generation) this.report.set(report);
    } catch (err) {
      if (generation !== this.generation) return;
      const s = err instanceof HttpErrorResponse ? err.status : 0;
      this.error.set(s === 403 ? 'Der Saisonbericht ist für dein Konto nicht freigeschaltet.'
        : s === 404 ? 'Für diese Liga gibt es keine Mannschaft des Vereins.'
        : `Saisonbericht nicht geladen (${s ? `HTTP ${s}` : 'keine Verbindung'}).`);
    }
  }

  private remember(): void {
    void this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { liga: this.tnr(), team: this.teams().length > 1 ? this.team() : null, runde: this.upTo(),
        fassung: this.edition() === 'public' ? 'oeffentlich' : null },
    });
  }

  pickLeague(v: string): void { this.upTo.set(null); void this.load(parseInt(v, 10), null).then(() => this.remember()); }
  pickTeam(v: string): void { void this.load(this.tnr(), v).then(() => this.remember()); }
  pickUpTo(v: string): void {
    const n = parseInt(v, 10);
    const full = Math.max(...this.roundsUpTo());
    this.upTo.set(n >= full ? null : n);
    void this.load().then(() => this.remember());
  }
  setEdition(e: Edition): void { this.edition.set(e); this.remember(); }

  // ── Anzeige ──
  date(iso: string): string { return iso.split('-').reverse().join('.'); }
  /** Zugfolge mit Nummern („1.d4 Nf6 2.c4") oder Text mit Zügen in deutschen Figurenbuchstaben (nur echte Zug-Token). */
  de(line: string): string { return localizeSanText(line, 'de'); }
  /** Bewertung nach Zug 15 aus eigener Sicht („+0,35", „−1,20", „Matt in 3"). */
  evalText(g: OpeningGame): string {
    if (g.evalMate != null) { const m = parseInt(g.evalMate, 10); return m > 0 ? `Matt in ${m}` : `wird in ${-m} matt`; }
    if (g.evalCp == null) return '–';
    const v = g.evalCp / 100;
    return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2).replace('.', ',')}`;
  }
  worseAfter(g: OpeningGame): boolean {
    return g.evalMate != null ? parseInt(g.evalMate, 10) < 0 : (g.evalCp ?? 0) <= -50;
  }
  pct(p: number): string { return pct(p); }
  /** „2102 · 82 %“ — mit geschützten Leerzeichen, ohne Elo nur der Prozentwert (d12-l-bericht-ausblick-elo-prozent-verschmolzen). */
  candMeta(c: { elo?: number | null; probability: number }): string {
    return c.elo ? `${c.elo}\u00a0·\u00a0${pct(c.probability)}` : pct(c.probability);
  }
  /** Freilos: chess-results nennt den Gegner „spielfrei“ oder lässt ihn leer (wie `LeagueStandingsView.IsBye`). */
  isBye(m: { opponent: string | null }): boolean { return !m.opponent?.trim() || m.opponent === 'spielfrei'; }
  /** Nur mit Prognose gibt es etwas aufzuklappen — öffentlich nie. */
  hasForecast(f: SeasonReport['outlook'][number]): boolean { return this.internal() && f.boards.length > 0 && !this.isBye(f); }
  readonly openRound = computed(() => this.report()?.outlook.find(f => this.hasForecast(f))?.round ?? null);
  lineCount(c: { lines?: unknown[] | null; vsE4?: unknown[] | null; vsD4?: unknown[] | null }): number {
    return (c.lines?.length ?? 0) + (c.vsE4?.length ?? 0) + (c.vsD4?.length ?? 0);
  }
  /** Sprungleiste: nur Abschnitte, die gerade dastehen. */
  readonly jumps = computed(() => {
    const r = this.report();
    if (!r) return [];
    const all: { id: string; label: string; on: boolean }[] = [
      { id: 'sr-tabelle', label: 'Tabelle', on: true },
      { id: 'sr-partien', label: 'Runden und Partien', on: true },
      { id: 'sr-bilanz', label: 'Bilanz', on: true },
      { id: 'sr-momente', label: 'Schlüsselmomente', on: this.moments().length > 0 },
      { id: 'sr-eroeffnungen', label: 'Eröffnungen', on: r.openings.length > 0 },
      { id: 'sr-aufgaben', label: 'Trainingsaufgaben', on: this.internal() && r.tasks.length > 0 },
      { id: 'sr-ausblick', label: 'Ausblick', on: r.outlook.length > 0 },
    ];
    return all.filter(j => j.on);
  });
  jump(id: string): void {
    this.host.nativeElement.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  signed(v: number | null): string { return v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1).replace('.', ',')}`; }
  ownResultText(s: number | null): string { return ownResult(s); }
  res(b: ReportBoard): string { return b.forfeit && b.ownScore != null ? `${pts(b.ownScore)} kampflos` : b.ownScore == null ? '–' : `${pts(b.ownScore)}`; }
  perfUp(pl: ReportPlayer): boolean { return pl.performance != null && pl.elo != null && pl.performance >= pl.elo + 50; }
  perfDown(pl: ReportPlayer): boolean { return pl.performance != null && pl.elo != null && pl.performance <= pl.elo - 50; }
  stamp(d: ReportDoc): string { return d.updatedAt ? new Date(d.updatedAt).toLocaleString('de-AT') : '–'; }

  summaryCount(r: SeasonReport): string {
    const all = r.matches.filter(m => m.round <= r.played).flatMap(m => m.boards).filter(b => b.clubGameId);
    const done = all.filter(b => b.summary === 'done').length;
    return `${all.length} Partien in der Vereins-Datenbank, ${done} mit Zusammenfassung.`;
  }
  summaryLabel(s: SummaryState | null): string {
    return s === 'requested' || s === 'running' ? 'Zusammenfassung angefordert' : 'Zusammenfassung noch nicht da';
  }
  summaryHint(s: SummaryState | null): string {
    return s === 'failed' ? 'Die letzte Anforderung ist gescheitert.' : s === 'requested' || s === 'running'
      ? 'Wird geschrieben, sobald die Hintergrund-Analyse fertig ist.' : 'Ein Admin kann sie auf der Partieseite anfordern.';
  }

  openingsOf(white: boolean) { return (this.report()?.openings ?? []).filter(o => o.ownWhite === white); }

  playerText(pl: ReportPlayer): { text: string; maxim?: string | null } | null {
    const t = this.doc()?.players?.[pl.key];
    return t?.text ? { text: t.text, maxim: t.maxim } : null;
  }
  maximOf(id: string | null | undefined): string | null {
    return id ? this.report()?.texts.maxims[id] ?? null : null;
  }
  taskText(key: string) { return this.doc()?.tasks?.[key] ?? null; }

  momentTitle(m: ReportMoment): string {
    const own = this.doc()?.moments?.find(x => x.key === m.key)?.title;
    if (own) return this.de(own);
    return (this.internal() ? KIND_INTERNAL : KIND_PUBLIC)[m.kind] ?? 'Schlüsselmoment';
  }
  momentText(m: ReportMoment): string | null { return this.doc()?.moments?.find(x => x.key === m.key)?.text ?? null; }
  momentMaxim(m: ReportMoment): string | null { return this.doc()?.moments?.find(x => x.key === m.key)?.maxim ?? null; }
  /** Ohne Text: die Fakten in einem Satz (gespielter Zug, besserer Zug, Bewertung vorher → nachher). */
  momentFacts(m: ReportMoment): string {
    const played = moveText(m.fen, m.playedSan);
    const best = m.bestSan && m.bestSan !== m.playedSan ? moveText(m.fen, m.bestSan) : null;
    const evals = m.evalBefore && m.evalAfter ? ` (${m.evalBefore} → ${m.evalAfter})` : '';
    if (!this.internal()) return played ? `Gespielt wurde ${played}.` : '';
    return `${played ? `Gespielt: ${played}${evals}.` : ''}${best ? ` Besser war ${best}.` : ''}`;
  }

  // ── Wege nach RookHub ──
  analyse(b: ReportBoard, ev?: MouseEvent): void {
    if (!b.clubGameId || !b.pgn) return;
    const path = `analysis?blind=1&game=${encodeURIComponent(`/club-games/${b.clubGameId}`)}&pgn=${encodeURIComponent(b.pgn)}`;
    if (wantsNewTab(ev)) { ev?.preventDefault(); void this.handoff.jumpToRookHub(path, true); }
    else void this.handoff.jumpToRookHub(path);
  }
  summary(id: number, ev?: MouseEvent): void {
    if (wantsNewTab(ev)) { ev?.preventDefault(); void this.handoff.jumpToRookHub(`club-games/${id}/summary`, true); }
    else void this.handoff.jumpToRookHub(`club-games/${id}/summary`);
  }

  // ── Admin ──
  async upload(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const r = this.report();
    if (!file || !r) return;
    this.adminMsg.set(null);
    let doc: unknown;
    try { doc = JSON.parse(await file.text()); } catch { this.adminMsg.set('Die Datei ist kein JSON.'); return; }
    try {
      await this.api.saveTexts(r.tnr, r.team, this.edition(), doc);
      this.adminMsg.set('Texte gespeichert.');
      await this.load();
    } catch (err) {
      const body = err instanceof HttpErrorResponse ? err.error as { message?: string } | null : null;
      this.adminMsg.set(`Nicht gespeichert: ${body?.message ?? 'Fehler'}`);
    }
  }

  async removeTexts(): Promise<void> {
    const r = this.report();
    if (!r || !(await firstValueFrom(this.confirm.ask('Texte dieser Fassung löschen? Die berechneten Teile bleiben.', undefined, { confirm: 'Löschen' })))) return;
    try { await this.api.deleteTexts(r.tnr, r.team, this.edition()); this.adminMsg.set('Texte gelöscht.'); await this.load(); }
    catch { this.adminMsg.set('Nicht gelöscht.'); }
  }
}
