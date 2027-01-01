import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '@rh/core/auth.service';
import { readJson, writeJson, localStore, sessionStore } from '@rh/core/local-json-store';
import { LeagueApiService } from '../../core/league-api.service';
import { roundLabel, tn } from '../../core/league-format';
import { SOURCES_RETRIES, SOURCES_RETRY_MS } from '../../core/game-sources';
import { loadErrorText } from '../../core/club-format';
import { ForecastSide, GameSources, League, LeagueIndex } from '../../core/league.models';
import { FixtureViewComponent } from '../../shared/fixture-view.component';
import { AccessGateComponent } from '../../shared/access-gate.component';
import { ClubContextService, ownsTeam } from '../../core/club-context.service';
import { RoundLineupsComponent } from '../../shared/round-lineups.component';
import { StandingsTableComponent } from '../../shared/standings-table.component';

const PICK_KEY = 'leaguehub';
/** Die gewählte Runde je Browser-Tab (Wunsch 2026-10-06: „Runde ändern, Reiter wechseln, zurück — soll er sich merken").
 *  Bewusst nur im sessionStorage: ein neuer Tab oder Tag beginnt wieder bei der ersten offenen Runde. */
const ROUND_KEY = 'leaguehub-round';
const POLL_MS = 4000;
/** Verwalter-Schalter „alle Ligen der Region" (0.710.0) — je Gerät gemerkt, Vorgabe aus. */
const ALL_KEY = 'lh-all-leagues';

interface Pick { liga?: number; verein?: string; sicht?: 'eigene' }

/**
 * Admin-Ansicht: Liga, Runde und Verein wählen → die Begegnung mit den Gegner-Prognosen je Brett.
 * Die Auswahl steht in der Adresse (`?liga=&runde=&verein=`, teilbar unter Admins) und Liga + Verein
 * zusätzlich im Gerät. „Daten aktualisieren" ist ein Knopf, KEIN Zeitplan (Wunsch des Nutzers).
 */
@Component({
  selector: 'lh-league-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FixtureViewComponent, AccessGateComponent, RoundLineupsComponent, NgTemplateOutlet, RouterLink, StandingsTableComponent],
  template: `
    @if (!allowed) {
      <lh-access-gate text="LeagueHub sehen Admins und die Vereinsgruppen der teilnehmenden Vereine." />
    } @else if (loadError()) {
      <section class="gate" role="alert">
        <h2>Daten nicht geladen</h2>
        <p>{{ loadError() }}</p>
        <div class="actions"><button type="button" class="btn-sec" (click)="loadIndex()">Neu laden</button></div>
      </section>
    } @else if (index(); as ix) {
      <ng-template #allToggle>
        @if (canManage) {
          <label class="all-leagues">
            <input type="checkbox" [checked]="showAll()" (change)="toggleAll($any($event.target).checked)" />
            alle Ligen der Region@if (ix.total) { ({{ ix.total }})}
          </label>
        }
      </ng-template>
      @if (!ix.leagues.length) {
        <ng-container *ngTemplateOutlet="allToggle" />
        @if (ix.filtered && ix.total) {
          <section class="gate no-own">
            <h2>Noch keine Liga mit einer Mannschaft von {{ clubName() }}</h2>
            @if (canManage) {
              <p>In der laufenden Saison hat {{ clubName() }} in keiner der {{ ix.total }} Ligen der Region eine Mannschaft — oder
                deren Daten sind noch nicht eingespielt.</p>
              <div class="actions">
                <button type="button" class="btn-sec" (click)="toggleAll(true)">Alle Ligen zeigen</button>
              </div>
            } @else {
              <p>Sobald die Ligen mit Mannschaften von {{ clubName() }} eingespielt sind, stehen sie hier. Ein Verwalter des Vereins
                spielt die Daten ein.</p>
            }
          </section>
        } @else {
          <section class="empty">
            <h2>Noch keine Daten</h2>
            <p>Es liegt noch kein Bestand vor. Ein Admin spielt ihn einmal über den Import ein.</p>
          </section>
        }
      } @else {
        <!-- UI-Sweep 2026-10-11 (d2-l-prognosen-filter): am Handy die Auswahl als EINE Zeile („Liga · R1 · Verein“ + „Ändern ▾“);
             Schalter, drei Felder und Datenstand erst aufgeklappt — vorher 626 px Vorlauf, kein Brett im ersten Bildschirm.
             Breit bleibt alles offen (.pick-bar nur am Handy). -->
        <div class="pick-bar">
          <span class="pick-sum">{{ pickSummary() }}</span>
          <button type="button" class="btn-sec pick-change" [attr.aria-expanded]="pickOpen()" aria-controls="lh-pick"
                  (click)="pickOpen.set(!pickOpen())">{{ pickOpen() ? 'Fertig ▴' : 'Ändern ▾' }}</button>
        </div>
        <div class="pick-area" id="lh-pick" [class.open]="pickOpen()">
        <form class="pick" autocomplete="off" (submit)="$event.preventDefault()">
          <label>Liga
            <select (change)="pickLeague(+$any($event.target).value)">
              @for (l of ix.leagues; track l.tnr) { <option [value]="l.tnr" [selected]="l.tnr === tnr()">{{ l.name }}</option> }
            </select>
          </label>
          <label>Runde
            <select (change)="pickRound(+$any($event.target).value)">
              @for (r of league()?.rounds ?? []; track r.round) { <option [value]="r.round" [selected]="r.round === round()">{{ label(r) }}</option> }
            </select>
          </label>
          <label>Mannschaft
            <select (change)="pickTeam($any($event.target).value)">
              @for (t of league()?.teams ?? []; track t) { <option [value]="t" [selected]="t === team()">{{ tn(t) }}</option> }
            </select>
          </label>
        </form>

        <!-- z1-l-prognosen-vorlauf-laptop: Schalter, Datenstand und „Alle Aufstellungen" in EINER leisen Zeile unter den Feldern.
             Am Handy bleibt bei zugeklappter Auswahl nur „Alle Aufstellungen" sichtbar (leaguehub.scss .pick-area:not(.open)). -->
        <div class="stand">
          <ng-container *ngTemplateOutlet="allToggle" />
          <span class="stand-at">Stand der Daten: {{ ix.generated ?? '–' }}</span>
          @if (canManage) {
            <!-- Wunsch 2026-11-08 („auf Daten aktualisieren geklickt, aber es passiert nix"): während des Laufs sagt der Knopf selbst,
                 dass und wie lange es schon läuft (0.896.1). -->
            <button type="button" class="btn-sec" [class.busy]="updating()" [disabled]="updating()" (click)="startUpdate()">{{ updateLabel() }}</button>
          }
          <!-- 2026-10-08, Wunsch: „für jede Runde einen Knopf, der mir alle Aufstellungen für diese Runde anzeigt" — aufklappbar,
               der Zustand steht in der Adresse (&aufstellungen=1) und mit der gemerkten Runde im Tab. -->
          @if (league()) {
            <div class="lineups-toggle">
              <!-- d2-l-prognosen-filter: als Textknopf statt als gerahmter Knopf -->
              <button type="button" class="btn-link" [attr.aria-expanded]="showLineups()" aria-controls="round-lineups" (click)="toggleLineups()">
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linecap="round" d="M4 6h16M4 12h16M4 18h16M9 4v16"/></svg>
                {{ showLineups() ? 'Aufstellungen ausblenden' : 'Alle Aufstellungen der Runde ' + round() }}
              </button>
              <!-- Saisonbericht der Liga (1.048.0) — die Seite wählt die eigene Mannschaft selbst -->
              <!-- d12-l-prognose-links-gedraengt: eigenes Symbol + Abstand (gap), sonst las sich „… Runde 1Saisonbericht“ als ein Link -->
              <a class="btn-link report-link" routerLink="/bericht" [queryParams]="{ liga: tnr() }">
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linejoin="round" stroke-linecap="round" d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7"/></svg>
                Saisonbericht</a>
            </div>
          }
          <span class="update-msg" [class.err]="updateErr()" role="status" aria-live="polite">{{ updateMsg() }}</span>
        </div>
        </div>

        @if (league()) {
          @if (showLineups()) {
            <div id="round-lineups"><lh-round-lineups [tnr]="tnr()" [round]="round()" [teamPrefix]="teamPrefix()" [region]="clubRegion()" /></div>
          }
        }

        @if (league(); as L) {
          <lh-fixture [leagueName]="L.name" [tnr]="canManage ? L.tnr : null" [leagueTnr]="L.tnr" [round]="round()" [team]="team()"
                      [fixture]="fixture()" [sources]="sources()"
                      [ownFixture]="ownFixture()" [side]="forecastSide()" (sideChange)="pickSide($event)" />
          <!-- Tabelle + geschätzter Endplatz (1.062.0) — nur hier und in der Übersicht, nicht auf Teilen-Links -->
          @if (L.standings; as st) { <lh-standings [standings]="st" /> }
        } @else if (leagueError(); as e) {
          <!-- F7-010: eine Liga, die nicht kommt, nimmt nicht die ganze Seite mit — Auswahl bleibt, andere Liga geht. -->
          <section class="gate" role="alert">
            <h2>Liga nicht geladen</h2>
            <p>{{ e }}</p>
            <div class="actions"><button type="button" class="btn-sec" (click)="retryLeague()">Erneut versuchen</button></div>
          </section>
        } @else {
          <p class="muted">Lade Liga …</p>
        }
      }
    } @else {
      <p class="muted">Lade …</p>
    }

    @if (index(); as ix) {
      <div class="foot-note">
        @if (ix.club?.region === 'bayern') {
          <p>Quelle: Spielpläne, Paarungen und Meldelisten aus dem Ligamanager des Bayerischen Schachbunds und vom Schachkreis
            Zugspitze (schachkreis-zugspitze.de), bis {{ ix.season }}.</p>
        } @else if (ix.club?.region === 'oberoesterreich') {
          <p>Quelle: Paarungen und Meldelisten der oberösterreichischen Ligen von chess-results.com, bis {{ ix.season }}.</p>
        } @else {
          <p>Quelle: Paarungen und Meldelisten von chess-results.com, Saisonen 2017/18 bis {{ ix.season }}.</p>
        }
        <p>Die Prozente kommen aus einem Modell, das an rund 50.000 Einsätzen früherer Saisonen gelernt hat, wer aufgestellt wird:
          zuletzt gespielt, Einsätze in der Vorsaison, Meldeplatz, Termine anderer Vereinsteams am selben Tag. Die Bretter folgen der Meldeliste.</p>
        @if (ix.club?.region === 'oberoesterreich') {
          <p>Für Oberösterreich rechnet LeagueHub mit dem an den Tiroler Ligen gelernten Modell — für ein eigenes gibt es noch zu wenige Saisonen.</p>
        }
      </div>
    }
  `,
  styles: [`
    .lineups-toggle { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 18px; }
    .lineups-toggle .btn-link { display: inline-flex; align-items: center; gap: 6px; }
  `],
})
export class LeaguePageComponent implements OnInit {
  private readonly api = inject(LeagueApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly clubs = inject(ClubContextService);

  readonly allowed = this.auth.has('league.view');
  readonly canManage = this.auth.has('league.manage');

  readonly index = signal<LeagueIndex | null>(null);
  /** Verwalter sehen auf Wunsch alle Ligen der Region statt nur der mit eigener Mannschaft (0.710.0); für andere immer aus. */
  readonly showAll = signal(this.canManage && readJson<boolean>(localStore(), ALL_KEY) === true);
  readonly clubName = computed(() => this.index()?.club?.name ?? this.clubs.current()?.name ?? 'deinem Verein');
  /** Partien je Quelle (0.626.0, Wunsch: „x Spiele aus Lumbra, y aus ChessBase, z aus Lichess, w aus chess.com"). */
  readonly sources = signal<GameSources | null>(null);
  /** Meldeliste der gezeigten Prognose (Gegner bzw. eigene Mannschaft) — ändert sie sich (oder die Liga), werden „Liga" und „Begegnung" neu geholt (0.628.0). */
  private readonly oppFides = computed(() => ((this.forecastSide() === 'own' ? this.ownFixture() ?? this.fixture() : this.fixture())?.roster ?? []).map(r => r.fide).filter((f): f is string => !!f));
  private sourcesKey = '';
  readonly league = signal<League | null>(null);
  readonly tnr = signal(0);
  readonly round = signal(0);
  readonly team = signal('');
  /** Der Bestand (Index) kam nicht — dann gibt es nichts zu wählen, die Seite zeigt nur das. */
  readonly loadError = signal<string | null>(null);
  /** Nur die gewählte Liga kam nicht — steht an Stelle der Begegnung, die Auswahl bleibt (F7-010). */
  readonly leagueError = signal<string | null>(null);
  readonly updating = signal(false);
  readonly updateMsg = signal('');
  readonly updateErr = signal(false);
  /** Beginn des laufenden Aktualisierens (Server-Zeit) und die Uhr, die bei jeder Nachfrage weiterzählt (0.896.1). */
  readonly updateSince = signal<number | null>(null);
  readonly clock = signal(Date.now());
  /** „Daten aktualisieren" bzw. „Aktualisiere … (läuft seit 3 Min.)". */
  readonly updateLabel = computed(() => {
    if (!this.updating()) return 'Daten aktualisieren';
    const since = this.updateSince();
    const min = since == null ? 0 : Math.floor(Math.max(0, this.clock() - since) / 60000);
    return min < 1 ? 'Aktualisiere … (gerade gestartet)' : `Aktualisiere … (läuft seit ${min} Min.)`;
  });

  /** Alle Aufstellungen der gewählten Runde aufgeklappt (2026-10-08) — in der Adresse `&aufstellungen=1`. */
  readonly showLineups = signal(false);
  readonly teamPrefix = computed(() => this.index()?.club?.teamPrefix ?? this.clubs.current()?.teamPrefix ?? null);
  readonly clubRegion = computed(() => this.index()?.club?.region ?? this.clubs.current()?.region ?? null);

  readonly fixture = computed(() => this.league()?.fixtures[this.team()]?.[String(this.round())]);
  /** „Gegner | Eigene Aufstellung" (Wunsch 2026-11-09) — bleibt beim Rundenwechsel, in der Adresse `&sicht=eigene` und
   *  gemerkt im localStorage (`leaguehub`.sicht, 2026-11-10). */
  readonly forecastSide = signal<ForecastSide>('opp');
  /** Die Prognose für die eigene Mannschaft ist die Begegnung aus Sicht des Gegners der Runde — keine eigene Rechnung nötig. */
  readonly ownFixture = computed(() => {
    const opp = this.fixture()?.opp;
    const own = opp ? this.league()?.fixtures[opp]?.[String(this.round())] : undefined;
    return own?.opp === this.team() ? own : undefined;
  });
  /** Auswahl am Handy aufgeklappt (d2-l-prognosen-filter) — beim Öffnen immer zu (z1-l-prognosen-filter-zu). */
  readonly pickOpen = signal(false);
  /** „1. Bundesliga · R1 · Schachklub Schwaz" — die aktive Wahl in der zugeklappten Zeile. */
  readonly pickSummary = computed(() => {
    const L = this.league();
    const name = L?.name ?? this.index()?.leagues.find(l => l.tnr === this.tnr())?.name ?? '';
    return [name, this.round() ? `R${this.round()}` : '', this.team() ? tn(this.team()) : ''].filter(x => !!x).join(' · ');
  });
  readonly tn = tn;
  readonly label = roundLabel;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private sourcesTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  /** Der zuletzt angeforderte Ligawechsel — „Erneut versuchen" wiederholt genau ihn. */
  private lastShow: [number, number, string, boolean] = [0, 0, '', false];
  private destroyed = false;

  /** Nebenbei: fehlt die Zählung, fehlt nur die Tabelle — die Prognose hängt nicht daran. Eine Antwort, die nach einem
   *  Wechsel der Begegnung eintrifft, wird verworfen. Läuft die Gesamtzählung am Server noch (`pending`, 28.10.2026), kommt die
   *  Antwort nach ein paar Sekunden ohne sie — dann wird nach {@link SOURCES_RETRY_MS} nachgefragt. */
  private async loadSources(tnr: number, fides: string[], attempt = 0): Promise<void> {
    const key = `${tnr}|${fides.join(',')}`;
    if (attempt === 0 && key === this.sourcesKey && this.sources()) return;
    this.sourcesKey = key;
    if (this.sourcesTimer) { clearTimeout(this.sourcesTimer); this.sourcesTimer = null; }
    try {
      const s = await this.api.sources(null, fides, tnr);
      if (this.sourcesKey !== key) return;
      this.sources.set(s);
      if (s.pending && attempt < SOURCES_RETRIES && !this.destroyed)
        this.sourcesTimer = setTimeout(() => void this.loadSources(tnr, fides, attempt + 1), SOURCES_RETRY_MS);
    } catch {
      if (this.sourcesKey === key) this.sources.set(null);
    }
  }

  constructor() {
    effect(() => {
      const tnr = this.league()?.tnr;
      if (!tnr) return;
      const fides = this.oppFides();
      untracked(() => void this.loadSources(tnr, fides));
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      if (this.pollTimer) clearTimeout(this.pollTimer);
      if (this.sourcesTimer) clearTimeout(this.sourcesTimer);
    });
  }

  async ngOnInit(): Promise<void> {
    if (!this.allowed) return;
    await this.loadIndex();
    if (this.canManage) {
      try {
        const st = await this.api.updateStatus();
        if (st.running) { this.noteRunning(st); this.poll(); }
      } catch { /* Status ist Beiwerk */ }
    }
  }

  /** Bestand holen und die gemerkte Auswahl zeigen — auch „Neu laden", wenn der Bestand nicht kam (UX-034). Seit 0.710.0
   *  nur Ligen mit eigener Mannschaft: eine gemerkte Liga, die nicht (mehr) in der Liste steht, fällt auf die erste eigene. */
  async loadIndex(keep?: { liga: number; runde: number; verein: string }): Promise<void> {
    this.loadError.set(null);
    const q = this.route.snapshot.queryParamMap;
    const saved = readJson<Pick>(localStore(), PICK_KEY) ?? {};
    // z1-l-prognosen-filter-zu: am Handy immer zugeklappt starten — eine Vorwahl (erste eigene Liga, Verein) gibt es immer,
    // die Zeile „Liga · R1 · Verein" zeigt sie; wer anderes will, klappt auf.
    if (!keep) this.pickOpen.set(false);
    // Die Adresse gewinnt; ohne Auswahl in der Adresse (frisch geöffnet) gilt die gemerkte Sicht (Wunsch 2026-11-10).
    if (!keep) this.forecastSide.set(q.get('sicht') === 'eigene' || (!q.get('liga') && saved.sicht === 'eigene') ? 'own' : 'opp');
    const pref = keep ?? {
      liga: Number(q.get('liga')) || saved.liga || 0,
      runde: Number(q.get('runde')) || 0,
      verein: q.get('verein') || saved.verein || '',
    };
    try {
      const ix = await this.api.index(this.showAll());
      this.index.set(ix);
      if (!ix.leagues.length) { this.league.set(null); this.tnr.set(0); return; }
      const tnr = ix.leagues.some(l => l.tnr === pref.liga) ? pref.liga : ix.leagues[0].tnr;
      const lastRound = readJson<{ liga: number; runde: number; aufstellungen?: boolean }>(sessionStore(), ROUND_KEY);
      this.showLineups.set(keep ? this.showLineups()
        : q.get('aufstellungen') === '1' || (!q.get('runde') && lastRound?.liga === tnr && lastRound.aufstellungen === true));
      await this.showLeague(tnr, pref.runde || (lastRound?.liga === tnr ? lastRound.runde : 0), pref.verein);
    } catch (err) {
      this.loadError.set(this.errorText(err));
    }
  }

  /** Verwalter-Schalter „alle Ligen der Region": merken und die Liste neu holen; die gewählte Liga bleibt, wenn sie noch dabei ist. */
  async toggleAll(on: boolean): Promise<void> {
    if (!this.canManage) return;
    this.showAll.set(on);
    writeJson(localStore(), ALL_KEY, on);
    const keep = this.tnr() ? { liga: this.tnr(), runde: this.round(), verein: this.team() } : undefined;
    await this.loadIndex(keep);
  }

  async pickLeague(tnr: number): Promise<void> {
    await this.showLeague(tnr, 0, this.team());
  }

  retryLeague(): Promise<void> {
    return this.showLeague(...this.lastShow);
  }

  pickRound(round: number): void {
    this.round.set(round);
    this.remember();
  }

  toggleLineups(): void {
    this.showLineups.update(v => !v);
    this.remember();
  }

  pickTeam(team: string): void {
    this.team.set(team);
    this.remember();
  }

  pickSide(side: ForecastSide): void {
    this.forecastSide.set(side);
    this.remember();
  }

  /** Liga laden und Runde/Verein wählen: gewünschte Runde, sonst die erste offene, sonst die letzte. */
  private async showLeague(tnr: number, wantRound: number, wantTeam: string, fresh = false): Promise<void> {
    this.lastShow = [tnr, wantRound, wantTeam, fresh];
    this.tnr.set(tnr);
    this.league.set(null);
    this.leagueError.set(null);
    let L: League;
    try {
      L = await this.api.league(tnr, fresh);
    } catch (err) {
      if (this.tnr() === tnr) this.leagueError.set(this.errorText(err));
      return;
    }
    if (this.tnr() !== tnr) return;   // inzwischen eine andere Liga gewählt
    const firstOpen = L.rounds.find(r => r.open) ?? L.rounds[L.rounds.length - 1];
    const round = L.rounds.some(r => r.round === wantRound) ? wantRound : firstOpen?.round ?? 1;
    // Vorauswahl: die gemerkte Mannschaft, sonst die erste des eigenen Vereins (0.698.0: TeamPrefix statt fest „Schwaz")
    // UI-Sweep 2026-10-11 (r2-l-default-verein): zuerst die eigenen Mannschaften laut Server — der Präfix allein fand
    // „Schachklub Schwaz" (1. Bundesliga) nicht, und vorgewählt war der alphabetisch erste Verein.
    const prefix = this.index()?.club?.teamPrefix ?? this.clubs.current()?.teamPrefix;
    const own = this.index()?.leagues.find(l => l.tnr === tnr)?.own ?? [];
    const team = L.teams.includes(wantTeam) ? wantTeam
      : L.teams.find(t => own.includes(t)) ?? L.teams.find(t => ownsTeam(prefix, t, this.clubRegion())) ?? L.teams[0] ?? '';
    this.round.set(round);
    this.team.set(team);
    this.league.set(L);
    this.remember();
  }

  private remember(): void {
    void this.router.navigate([], {
      queryParams: { liga: this.tnr(), runde: this.round(), verein: this.team(), ...(this.showLineups() ? { aufstellungen: 1 } : {}),
        ...(this.forecastSide() === 'own' ? { sicht: 'eigene' } : {}) },
      replaceUrl: true,
    });
    writeJson(localStore(), PICK_KEY, { liga: this.tnr(), verein: this.team(),
      ...(this.forecastSide() === 'own' ? { sicht: 'eigene' as const } : {}) } satisfies Pick);
    writeJson(sessionStore(), ROUND_KEY, { liga: this.tnr(), runde: this.round(), ...(this.showLineups() ? { aufstellungen: true } : {}) });
  }

  async startUpdate(): Promise<void> {
    this.updating.set(true);
    try {
      this.noteRunning(await this.api.startUpdate());
      this.poll();
    } catch (err) {
      const status = err instanceof HttpErrorResponse ? err.status : 0;
      if (status === 409) { this.poll(); return; }
      this.updating.set(false);
      this.setMsg(status === 429 ? 'Die Daten wurden eben erst aktualisiert. Versuch es in zwei Minuten noch einmal.'
        : status === 403 ? 'Aktualisieren ist nur für Admins möglich.'
        : `Aktualisieren hat nicht geklappt (${status ? `HTTP ${status}` : 'keine Verbindung'}).`, true);
    }
  }

  private poll(): void {
    this.updating.set(true);
    this.setMsg('Aktualisiere: lade Paarungen, Aufstellungen und neue Partien der Gegner von chess-results und rechne neu. Das dauert ein paar Minuten.', false);
    // Höchstens EINE Nachfrage-Schleife: der Status-Blick beim Öffnen und ein 409 beim Klick können beide hierher führen.
    if (this.polling) return;
    this.polling = true;
    const tick = async () => {
      if (this.destroyed) return;
      let s;
      try { s = await this.api.updateStatus(); } catch { this.pollTimer = setTimeout(tick, POLL_MS); return; }
      if (s.running) { this.noteRunning(s); this.pollTimer = setTimeout(tick, POLL_MS); return; }
      this.polling = false;
      this.updateSince.set(null);
      this.updating.set(false);
      if (s.ok) {
        this.api.clearCache();
        try {
          const ix = await this.api.index(this.showAll());
          this.index.set(ix);
          const tnr = ix.leagues.some(l => l.tnr === this.tnr()) ? this.tnr() : ix.leagues[0]?.tnr;
          if (tnr) await this.showLeague(tnr, this.round(), this.team(), true);
          this.setMsg(`Aktualisiert: ${s.message ?? ''}. Stand der Daten: ${ix.generated ?? '–'}.`, false);
        } catch (err) {
          this.setMsg(`Aktualisiert, aber neu laden hat nicht geklappt: ${this.errorText(err)}`, true);
        }
      } else {
        this.setMsg(`Aktualisierung fehlgeschlagen: ${s.message ?? 'unbekannter Fehler'}. Die bisherigen Daten bleiben stehen.`, true);
      }
    };
    this.pollTimer = setTimeout(tick, POLL_MS);
  }

  /** Laufbeginn vom Server übernehmen und die Uhr weiterstellen (Knopftext „läuft seit n Min."). */
  private noteRunning(s: { started: string | null } | null | undefined): void {
    const t = s?.started ? Date.parse(s.started) : NaN;
    if (!Number.isNaN(t)) this.updateSince.set(t);
    else if (this.updateSince() == null) this.updateSince.set(Date.now());
    this.clock.set(Date.now());
  }

  private setMsg(text: string, err: boolean): void {
    this.updateMsg.set(text);
    this.updateErr.set(err);
  }

  private errorText(err: unknown): string {
    if (err instanceof HttpErrorResponse && err.status === 403 && err.error?.reason === 'noClub')
      return 'Dein Konto gehört noch zu keinem Verein — ein Admin muss deine Gruppe einem Verein zuordnen.';
    if (err instanceof HttpErrorResponse && err.status === 403)
      return 'LeagueHub ist für dein Konto nicht freigeschaltet (Admins und die Vereinsgruppen der teilnehmenden Vereine).';
    return loadErrorText(err);
  }
}
