import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { tn, pct } from '../core/league-format';
import { points } from '../core/lineups';
import type { StandingForecast, Standings } from '../core/league.models';
import { barHeights, dec1, distTitle, forecastLabel, hasForecast, placePct, sortByForecast } from '../core/standings-format';
import { ClubContextService, ownsTeam } from '../core/club-context.service';

/** Backtest (1.062.0, Prod-Abzug 2026-11-30, alle abgeschlossenen Ligen früherer Saisonen): mittlere Abweichung des Ø-Platzes
 *  vom echten Endplatz — zur Saisonmitte und nach der vorletzten Runde. Steht so auch in der Doku. */
export const BACKTEST = { mid: '1,1', late: '0,5', base: '1,5' } as const;

/**
 * Tabelle einer Liga mit der Spalte „Prognose" (geschätzter Endplatz, 1.062.0). Nur in der Übersicht und auf der Prognoseseite —
 * nicht im Saisonbericht und nicht auf Teilen-Links. Antippen der Prognose klappt darunter die Verteilung je Platz als
 * Balken auf (wahrscheinlichster Platz in `--red`, übrige `--bar`); der Titel nennt die Prozente auch beim Überfahren.
 * Nach der letzten Runde (alles entschieden) fällt die Spalte weg. Mit Prognose sortiert nach Ø Endplatz, dann erwarteten
 * Brettpunkten, dann jetzigem Platz (Wunsch 2026-11-30); „Pl.“ zeigt weiter den jetzigen Platz.
 * Die Säulen sind Knöpfe (1.149.0): Antippen/Klicken, Tastaturfokus oder Überfahren mit der Maus zeigt in der Zeile unter den
 * Säulen „4. Platz: 18 %“ und rahmt die Säule ein — am Handy und auf E-Ink gibt es kein Hover, dort trägt das Antippen.
 */
@Component({
  selector: 'lh-standings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let st = standings();
    <section class="panel lh-standings" [attr.aria-label]="'Tabelle' + (st.after ? ' nach Runde ' + st.after : '')">
      <h2 class="st-head">Tabelle@if (st.after) {<span class="muted"> nach Runde {{ st.after }}</span>}</h2>
      @if (forecast()) {
        <p class="info-inline st-note">„Prognose“: geschätzter Endplatz am Saisonende&nbsp;– Bereich und Ø, danach sortiert; antippen für die
          <span class="info-tail">Verteilung<button type="button" class="chk-btn" [attr.aria-expanded]="info()" aria-controls="st-info"
            aria-label="Wie die Endplatz-Prognose zustande kommt" title="Wie die Endplatz-Prognose zustande kommt"
            (click)="info.set(!info())">i</button></span></p>
        @if (info()) {
          <div class="info-panel" id="st-info">
            <p class="note">Die restliche Saison wird {{ runs() }}-mal durchgespielt. Je offenem Brett kommt ein Spieler aus der
              Aufstellungs-Prognose (fehlt sie: die Meldeliste nach bisherigen Einsätzen), das Ergebnis folgt der Elo-Erwartung mit
              kleinem Weißvorteil@if (st.model?.adv; as adv) { (+{{ round(adv) }})}; wie oft remis, hängt von Niveau und Abstand
              ab – gelernt aus {{ games() }} Ligapartien. Kampflose Bretter kommen so oft vor wie bisher bei der Mannschaft.
              Gewertet wird nach Mannschafts-, dann Brettpunkten, ohne Feinwertung; Gleichstand teilt der Zufall.</p>
            <p class="note">Bereich = 80&nbsp;% der Durchläufe. Im Rückblick auf frühere Saisonen lag der Ø-Platz zur Saisonmitte im
              Schnitt {{ backtest.mid }} Plätze neben dem Endplatz (der Tabellenstand allein: {{ backtest.base }}), nach der
              vorletzten Runde {{ backtest.late }}.</p>
          </div>
        }
      }
      <div class="st-scroll">
        <table class="rtable st-table">
          <thead>
            <tr>
              <th class="num" scope="col"><abbr title="Platz">Pl.</abbr></th>
              <th scope="col">Mannschaft</th>
              <th class="num hide-s" scope="col"><abbr title="Begegnungen">Sp</abbr></th>
              <th class="num" scope="col"><abbr title="Mannschaftspunkte">MP</abbr></th>
              <th class="num" scope="col"><abbr title="Brettpunkte">BP</abbr></th>
              @if (forecast()) { <th scope="col">Prognose</th> }
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.team; let i = $index) {
              <tr [class.own]="own(r.team)">
                <td class="num">{{ r.rank }}.</td>
                <td class="team">{{ tn(r.team) }}</td>
                <td class="num hide-s">{{ r.played }}</td>
                <td class="num">{{ r.mp }}</td>
                <td class="num">{{ pts(r.bp) }}</td>
                @if (forecast()) {
                  <td class="fc">
                    @if (r.fc; as fc) {
                      <button type="button" class="btn-link fc-btn" [attr.aria-expanded]="open() === r.team"
                              [attr.aria-controls]="'st-dist-' + i" [title]="distTitle(fc)" (click)="toggle(r.team)">{{ label(fc) }}</button>
                    }
                  </td>
                }
              </tr>
              @if (open() === r.team && r.fc; as fc) {
                <tr class="fc-row" [id]="'st-dist-' + i">
                  <td colspan="6">
                    <div class="fc-dist" role="group" [attr.aria-label]="'Endplatz ' + tn(r.team)" (pointerleave)="hover.set(null)">
                      @for (h of heights(fc); track $index) {
                        <button type="button" class="fc-col" [class.on]="shown() === $index" [attr.aria-pressed]="pick() === $index"
                                [attr.aria-label]="placeText(fc, $index)" (click)="pick.set($index)" (focus)="pick.set($index)"
                                (pointerenter)="$event.pointerType === 'mouse' && hover.set($index)">
                          <span class="fc-bar"><span class="fc-fill" [class.mode]="$index + 1 === fc.mode" [style.height.%]="h"></span></span>
                          <span class="fc-pl">{{ $index + 1 }}</span>
                        </button>
                      }
                    </div>
                    <p class="fc-pick" aria-live="polite">
                      @if (shown() !== null) { <b>{{ placeText(fc, shown()!) }}</b> }
                      @else { <span class="muted">Säule antippen: Wahrscheinlichkeit für diesen Platz</span> }
                    </p>
                    <p class="muted fc-meta">Am wahrscheinlichsten {{ fc.mode }}. ({{ pct(fc.dist[fc.mode - 1]) }}) · Ø&nbsp;{{ dec1(fc.exp) }} ·
                      am Ende Ø&nbsp;{{ dec1(fc.mp) }}&nbsp;MP, {{ dec1(fc.bp) }}&nbsp;BP</p>
                  </td>
                </tr>
              }
            }
          </tbody>
        </table>
      </div>
    </section>
  `,
  styles: [`
    .lh-standings { margin-top: 14px; }
    .st-head { margin: 0 0 4px; }
    .st-head .muted { font-size: 0.7em; font-weight: 500; }
    .st-note { margin: 0 0 6px; font-size: 15px; }
    .st-scroll { overflow-x: auto; }
    .st-table { margin-top: 4px; }
    /* der 44-px-Knopf der Prognose rückte seinen Text tiefer — alle Werte einer Zeile auf einer Grundlinie (d14) */
    .st-table tbody tr:not(.fc-row) td { vertical-align: baseline; }
    /* die Platzspalte nur so breit wie ihr Inhalt, bündig mit Überschrift und Erklärsatz */
    .st-table th:first-child, .st-table tbody tr:not(.fc-row) td:first-child { width: 1%; white-space: nowrap; padding-left: 0; }
    .st-table td.team { overflow-wrap: anywhere; }
    .st-table tr.own td { font-weight: 700; }
    .st-table td.fc { white-space: nowrap; }
    .fc-btn { min-height: 44px; display: inline-flex; align-items: center; font-variant-numeric: tabular-nums; }
    .fc-row td { padding-top: 2px; }
    .fc-dist { display: flex; gap: 3px; align-items: flex-end; max-width: 520px; }
    .fc-col { flex: 1 1 0; min-width: 0; display: grid; justify-items: stretch; gap: 2px; margin: 0; padding: 2px 0 0;
              border: 0; background: none; color: inherit; font: inherit; cursor: pointer; border-radius: 4px; }
    .fc-bar { box-sizing: border-box; display: flex; align-items: flex-end; height: 56px; background: var(--track); border-radius: 3px; overflow: hidden; }
    .fc-fill { display: block; width: 100%; background: var(--bar); }
    .fc-fill.mode { background: var(--red); }
    .fc-pl { font-size: 12px; text-align: center; color: var(--muted); }
    /* gewählte/überfahrene Säule: Rahmen in Textfarbe (trägt auch auf E-Ink, ohne Farbe), Platzzahl fett */
    .fc-col.on .fc-bar { outline: 2px solid var(--ink); outline-offset: 1px; }
    .fc-col.on .fc-pl { color: var(--ink); font-weight: 700; }
    .fc-pick { margin: 6px 0 0; min-height: 1.5em; font-size: 15px; }
    .fc-meta { margin: 6px 0 0; font-size: 14px; }
    @media (max-width: 640px) {
      .hide-s { display: none; }
    }
  `],
})
export class StandingsTableComponent {
  private readonly clubs = inject(ClubContextService);
  readonly standings = input.required<Standings>();
  readonly forecast = computed(() => !this.standings().final && hasForecast(this.standings().rows));
  /** Mit Prognose nach Ø Endplatz → erwartete BP → jetziger Platz; ohne wie geliefert (MP → BP). „Pl.“ bleibt der jetzige Platz. */
  readonly rows = computed(() => (this.forecast() ? sortByForecast(this.standings().rows) : this.standings().rows));
  /** Aufgeklappte Verteilung (Mannschaft) — höchstens eine. */
  readonly open = signal<string | null>(null);
  /** Angetippte/fokussierte Säule (Index) der offenen Verteilung; `hover` nur mit Maus, hat beim Überfahren Vorrang. */
  readonly pick = signal<number | null>(null);
  readonly hover = signal<number | null>(null);
  readonly shown = computed(() => this.hover() ?? this.pick());
  readonly info = signal(false);
  readonly backtest = BACKTEST;
  readonly runs = computed(() => this.standings().runs.toLocaleString('de-DE'));
  readonly games = computed(() => (this.standings().model?.games ?? 0).toLocaleString('de-DE'));
  readonly tn = tn;
  readonly pts = (x: number): string => points(x) || '0';
  readonly pct = pct;
  readonly dec1 = dec1;
  readonly distTitle = distTitle;
  readonly label = forecastLabel;
  readonly heights = (fc: StandingForecast): number[] => barHeights(fc.dist);
  readonly round = Math.round;

  own(team: string): boolean {
    return ownsTeam(this.clubs.current()?.teamPrefix ?? null, team, this.clubs.current()?.region);
  }

  toggle(team: string): void {
    this.open.set(this.open() === team ? null : team);
    this.pick.set(null);
    this.hover.set(null);
  }

  /** „4. Platz: 18 %“ — Vorlesetext der Säule und Anzeige darunter. */
  placeText(fc: StandingForecast, i: number): string {
    return `${i + 1}. Platz: ${placePct(fc.dist[i] ?? 0)}`;
  }
}
