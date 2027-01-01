import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Title } from '@angular/platform-browser';
import { LeagueApiService } from '../../core/league-api.service';
import { tn } from '../../core/league-format';
import { GameSources, SharedFixture, SharedRound } from '../../core/league.models';
import { SOURCES_RETRIES, SOURCES_RETRY_MS } from '../../core/game-sources';
import { FixtureViewComponent } from '../../shared/fixture-view.component';
import { RoundLineupsComponent } from '../../shared/round-lineups.component';
import { ClubContextService } from '../../core/club-context.service';
import { AuthService } from '@rh/core/auth.service';

/**
 * Geteilte Begegnung (`/s/:token`) — OHNE Anmeldung. Zeigt genau die geteilte Begegnung samt Meldeliste
 * und Spielerkarten; Online-Konten nur „sicher" (entscheidet der Server). Abgelaufen/widerrufen (404) → „Link ungültig";
 * jeder andere Fehler (429 aus demselben Vereins-WLAN, Funkloch, 5xx) sagt das und bietet „Neu laden" — F7-009.
 * Seit 0.838.0 (Wunsch 2026-10-25: „die Aufstellung für die Runde soll auch bei den anonymen Links verfügbar sein") darunter
 * derselbe Knopf wie auf der Ligaseite, „Alle Aufstellungen der Runde N" (`lh-round-lineups` über den Link, nur lesen;
 * Zustand in der Adresse `?aufstellungen=1`).
 * Seit 0.899.0 (Wunsch 2026-11-08: „der anonyme Link soll es ermöglichen, innerhalb der Liga, in der er geteilt wurde, die Runden zu
 * wechseln"): ein Auswahlfeld „Runde" über der Begegnung; die Wahl steht in der Adresse (`?runde=N`), alle Abfragen laufen dann über
 * `{token}~{runde}` — der Server zeigt dieselbe Mannschaft in dieser Runde (nur teilbare Runden derselben Liga).
 */
@Component({
  selector: 'lh-share-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FixtureViewComponent, RoundLineupsComponent, RouterLink],
  template: `
    @if (invalid()) {
      <section class="gate">
        <h2>Link ungültig</h2>
        <p>Dieser Link ist abgelaufen oder wurde widerrufen.</p>
        <!-- 0.846.4: wer angemeldet ist und das Recht hat, darf die Prognosen ohnehin sehen — wohin der Link zeigte, weiß der Server nach einem
             Widerruf nicht mehr (abgelaufene Links leiten direkt weiter, siehe load()). -->
        <!-- UI-Sweep 2026-11-30 (d12-l-link-ungueltig-gast-ohne-weg): auch Gäste bekommen einen Weg weiter. -->
        @if (canView) {
          <div class="actions"><a class="btn-sec" routerLink="/">Zu den Prognosen</a></div>
        } @else if (loggedIn) {
          <div class="actions"><a class="btn-sec" routerLink="/">← Zur Startseite</a></div>
        } @else {
          <div class="actions"><a class="btn-sec" routerLink="/login">Anmelden, um Prognosen zu sehen</a></div>
        }
      </section>
    } @else if (loadError(); as e) {
      <section class="gate" role="alert">
        <h2>Gerade nicht erreichbar</h2>
        <p>{{ e }}</p>
        <div class="actions"><button type="button" class="btn-sec" (click)="load()">Neu laden</button></div>
      </section>
    } @else if (data(); as d) {
      <!-- Ganz oben und auffällig (Wunsch des Nutzers): wer den Link bekommt, soll seine Partien beisteuern. -->
      <!-- UI-Sweep 2026-10-11 (d2-l-teilen-cta): kurz statt ~360 px — Titel, (i) und zwei Knöpfe nebeneinander; der Erklärtext
           hinter (i). Die Stand-Zeile am Handy einzeilig (Datenstand erst ab 641 px). -->
      <section class="cta" aria-labelledby="cta-title">
        <div class="cta-head">
          <!-- 0.838.2, Wunsch 2026-10-25: „Gegen die Liga gespielt?“ klang schief — es geht um die Partien dieser Runde. -->
          <h2 id="cta-title">In der Runde gespielt? Partien hochladen</h2>
          <button type="button" class="chk-btn" [attr.aria-expanded]="ctaInfo()" aria-label="Wie das Hochladen funktioniert"
                  title="Wie das Hochladen funktioniert" (click)="ctaInfo.set(!ctaInfo())">i</button>
        </div>
        @if (ctaInfo()) {
          <p class="cta-info">Ein Foto vom Partieformular oder eine PGN-Datei genügt – ohne Anmeldung. Jede Partie hilft der Vorbereitung;
            Spieler von {{ d.club?.name ?? 'unserem Verein' }} werden nach außen durch „{{ d.club?.anonName ?? 'Verein' }}“ ersetzt, und es wird
            nicht gespeichert, wer hochgeladen hat.</p>
        }
        <div class="cta-actions">
          <a class="btn-pri" [routerLink]="['/s', token(), 'hochladen']" [queryParams]="{ art: 'formular' }">Formular fotografieren</a>
          <a class="btn-sec" [routerLink]="['/s', token(), 'hochladen']" title="PGN-Datei hochladen">PGN</a>
        </div>
      </section>
      @if ((d.rounds ?? []).length > 1) {
        <label class="share-round"><span class="share-round-lbl">Runde</span>
          <select (change)="pickRound(+$any($event.target).value)" aria-label="Runde wählen">
            @for (r of d.rounds; track r.round) { <option [value]="r.round" [selected]="r.round === d.round">{{ roundText(r) }}</option> }
          </select>
        </label>
      }
      @for (t of [token()]; track t) {
      <lh-fixture [leagueName]="d.league" [round]="d.round" [team]="d.team" [fixture]="d.fixture" [shareToken]="t" [sources]="sources()" />
      <!-- 0.838.0: alle Aufstellungen der Runde auch über den Link — derselbe Textknopf wie auf der Ligaseite, nur lesen. -->
      <div class="lineups-toggle share-lineups">
        <button type="button" class="btn-link" [attr.aria-expanded]="showLineups()" aria-controls="round-lineups" (click)="toggleLineups()">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" d="M4 6h16M4 12h16M4 18h16M9 4v16"/></svg>
          {{ showLineups() ? 'Aufstellungen ausblenden' : 'Alle Aufstellungen der Runde ' + d.round }}
        </button>
      </div>
      @if (showLineups()) {
        <div id="round-lineups"><lh-round-lineups [shareToken]="t" [shareTeam]="d.team" [coveredFides]="covered()" /></div>
      }
      }
      <!-- d13-l-teilen-link-vorlauf-zu-hoch: hinter der Begegnung statt darüber — kostete oben ~30 px. -->
      <p class="stand share-stand"><span class="desk-only">Stand der Daten: {{ d.generated }} · </span>Link gültig bis {{ until(d.expires) }}</p>
      <div class="foot-note">
        <p>Quelle: Paarungen und Meldelisten von chess-results.com bzw. dem Ligamanager des Bayerischen Schachbunds; Partien aus Lumbra's
          GigaBase, der ChessBase-Megabase, der Partiedatenbank von chess-results.com und den Vereinspartien{{ d.club ? ' von ' + d.club.name : '' }}.</p>
        <p>Die Prozente kommen aus einem Modell, das an früheren Saisonen gelernt hat, wer aufgestellt wird. Die Bretter folgen der Meldeliste.</p>
      </div>
    } @else {
      <p class="muted">Lade …</p>
    }
  `,
  styles: [`
    /* Spalte minmax(0, 1fr) + max-width: die Auswahl ist sonst so breit wie ihr längster Eintrag („Runde 1 · Sa 03.10. · gegen
       Spg …“) — am Handy 527 px auf 390 px, die ganze Seite scrollte waagerecht (UI-Sweep 2026-11-09). */
    .share-round { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; max-width: 420px; margin: 0 0 10px;
      font: 600 14px/1.2 var(--cond); color: var(--muted); }
    .share-round select { font: 500 16px/1.2 var(--body); color: var(--ink); background: var(--surface); border: 1px solid var(--field-line);
      border-radius: 6px; padding: 10px; min-height: 44px; min-width: 0; max-width: 100%; }
    /* d13-l-teilen-link-vorlauf-zu-hoch: jeder Eintrag beginnt mit „Runde n“, das Feld hat sein aria-label — am Handy entfällt das Wort darüber. */
    @media (max-width: 640px) { .share-round-lbl { display: none; } }
    .share-lineups { margin: 14px 0 6px; }
    .share-lineups .btn-link { display: inline-flex; align-items: center; gap: 6px; }
  `],
})
export class SharePageComponent implements OnInit {
  private readonly api = inject(LeagueApiService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** Der Verein des Links gilt auf dieser Seite (Karten, Paarungen): 0.698.0. */
  private readonly clubs = inject(ClubContextService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  /** Angemeldet (0.846.4): ein abgelaufener Link führt zur Prognose der Begegnung, ein widerrufener bietet „Zu den Prognosen". */
  readonly loggedIn = this.auth.isLoggedIn;
  /** Ohne dieses Recht endet „Zu den Prognosen“ auf der Sperrkarte. */
  readonly canView = this.loggedIn && this.auth.has('league.view');
  /** Das Token aus der Adresse — ohne Runde. */
  readonly baseToken = this.route.snapshot.paramMap.get('token') ?? '';
  /** Gewählte Runde (0.899.0, `?runde=N`); `null` = die Runde des Links. */
  readonly pickedRound = signal<number | null>(Number(this.route.snapshot.queryParamMap?.get('runde')) || null);
  /** Token für alle Abfragen: mit gewählter Runde `{token}~{runde}`. */
  readonly token = computed(() => this.pickedRound() ? `${this.baseToken}~${this.pickedRound()}` : this.baseToken);
  readonly data = signal<SharedFixture | null>(null);
  /** Alle Aufstellungen der Runde aufgeklappt (0.838.0) — in der Adresse `?aufstellungen=1`. */
  readonly showLineups = signal(this.route.snapshot.queryParamMap?.get('aufstellungen') === '1');
  /** FIDE-IDs bzw. Schlüssel der Meldeliste des Links — nur für sie öffnet die Spielerkarte ohne Anmeldung. */
  readonly covered = computed(() => (this.data()?.fixture.roster ?? []).map(r => r.fide ?? r.key ?? '').filter(Boolean));
  readonly invalid = signal(false);
  /** Partien je Quelle wie auf der Startseite (0.627.0; als Tabelle mit Gegner seit 0.628.0); fehlt die Zählung, fehlt nur die Tabelle. */
  readonly sources = signal<GameSources | null>(null);
  private destroyed = false;
  constructor() { this.destroyRef.onDestroy(() => (this.destroyed = true)); }
  /** Vorübergehender Fehler (kein 404): der Link kann gültig sein — Klartext und „Neu laden" statt „Link ungültig". */
  readonly loadError = signal<string | null>(null);
  /** Erklärtext der Aufforderung hinter (i) (d2-l-teilen-cta). */
  readonly ctaInfo = signal(false);

  ngOnInit(): Promise<void> {
    return this.load();
  }

  /** Zählt die Ladevorgänge — nur der jüngste darf schreiben (Codereview F4-004: schneller Rundenwechsel 3 → 4, die
   *  Antwort für 3 kam nach der für 4, und die Seite zeigte Runde 3 unter `?runde=4`). */
  private seq = 0;

  async load(): Promise<void> {
    const mine = ++this.seq;
    this.loadError.set(null);
    try {
      const d = await this.api.shared(this.token());
      if (mine !== this.seq) return;
      this.data.set(d);
      this.clubs.useShareClub(d.club ?? null);
      this.title.setTitle(`${tn(d.team)} – Runde ${d.round} | LeagueHub`);
    } catch (err) {
      if (mine !== this.seq) return;
      const status = err instanceof HttpErrorResponse ? err.status : null;
      if (status === 404) {
        // 0.846.4, Wunsch 2026-10-26: „wenn man eingeloggt ist und ein Link abgelaufen ist, aber das sowieso sehen darf, sollte
        // die Seite auch aufgehen" — der Server kennt das Ziel eines abgelaufenen Links noch; angemeldet geht es dorthin.
        if (this.loggedIn && await this.redirectToTarget()) return;
        this.invalid.set(true);
      }
      else this.loadError.set(
        status === 429 ? 'Gerade kamen sehr viele Anfragen aus deinem Netz (etwa dasselbe WLAN). Bitte in einer Minute neu laden.'
        : status === 0 ? 'Der Server ist gerade nicht erreichbar – prüfe die Verbindung und lade neu.'
        : status !== null ? `Der Server hatte ein Problem (HTTP ${status}). Bitte gleich noch einmal versuchen.`
        : 'Die Begegnung ließ sich gerade nicht laden. Bitte neu laden.');
      return;
    }
    // Läuft die Gesamtzählung am Server noch (`pending`, 28.10.2026), kommt die Antwort ohne sie — dann nachfragen.
    for (let attempt = 0; ; attempt++) {
      let s: GameSources;
      try {
        s = await this.api.sources(this.token());
      } catch {
        if (mine === this.seq) this.sources.set(null);
        return;
      }
      if (this.destroyed || mine !== this.seq) return;
      this.sources.set(s);
      if (!s.pending || attempt >= SOURCES_RETRIES) return;
      await new Promise(r => setTimeout(r, SOURCES_RETRY_MS));
      if (this.destroyed || mine !== this.seq) return;
    }
  }

  until(iso: string): string {
    return (iso || '').split('-').reverse().join('.');
  }

  /** Zur Prognose der Begegnung, auf die der (abgelaufene) Link zeigte — `false`, wenn der Server den Link nicht mehr kennt
   *  (widerrufen) oder der Angemeldete die Prognosen nicht sehen darf (403). */
  private async redirectToTarget(): Promise<boolean> {
    try {
      const t = await this.api.shareTarget(this.token());
      await this.router.navigate(['/'], { queryParams: { liga: t.tnr, runde: t.round, verein: t.team }, replaceUrl: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Andere Runde derselben Liga (0.899.0): Adresse merken und neu laden. */
  pickRound(round: number): void {
    const own = this.data()?.round;
    if (!round || round === own) return;
    this.pickedRound.set(round);
    this.sources.set(null);
    void this.router.navigate([], { queryParams: { runde: round }, queryParamsHandling: 'merge', replaceUrl: true });
    void this.load();
  }

  /** „Runde 4 · Sa 07.11. · gegen Wörgl" (+ „gespielt"). */
  roundText(r: SharedRound): string {
    const date = r.date ? ` · ${r.date.replace(/\d{4}$/, '')}` : '';
    const opp = r.opp ? ` · ${r.home === false ? 'bei' : 'gegen'} ${tn(r.opp)}` : '';
    return `Runde ${r.round}${date}${opp}${r.status === 'played' ? ' (gespielt)' : ''}`;
  }

  toggleLineups(): void {
    this.showLineups.update(v => !v);
    void this.router.navigate([], { queryParams: { aufstellungen: this.showLineups() ? 1 : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
