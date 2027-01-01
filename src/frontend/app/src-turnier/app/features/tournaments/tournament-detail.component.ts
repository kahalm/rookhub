import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleChange, MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { IconLabelDirective } from '@rh/shared/icon-label/icon-label.directive';
import { MatMenuModule } from '@angular/material/menu';
import { SnackbarService } from '@rh/core/snackbar.service';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Sort } from '@angular/material/sort';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subscription as RxSubscription } from 'rxjs';
import { LoadingSpinnerComponent } from '@rh/shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '@rh/shared/load-error/load-error.component';
import { ShareUnavailableComponent } from '@rh/shared/share-unavailable/share-unavailable.component';
import { ShareTournamentDialogComponent } from './share-tournament-dialog.component';
import { TeamPlayersDialogComponent } from './team-players-dialog.component';
import { openPlayerEncounters } from './player-encounters-dialog.component';
import { TournamentTablesComponent } from './tournament-tables.component';
import { Tournament, TournamentGroup, TournamentPlayer, TournamentTeam, DisplayPairing, Subscription } from '@rh/core/models';
import { OpenTournamentService } from '../../core/open-tournament.service';
import { watchCrawlJob } from '../../core/watch-crawl-job';
import { requireAccount } from '../../core/require-account';
import { wideScreen } from '../../core/wide-screen';
import { TournamentRoundMonitor } from './tournament-round-monitor';
import { AuthService } from '@rh/core/auth.service';
import { publicOrigin } from '@rh/core/partner-site';
import { PLAYER_COLUMNS, TEAM_COLUMNS, PAIRING_COLUMNS, toDisplayPairings } from './tournament-table.util';
import { TournamentDetailService } from './tournament-detail.service';
import { displayedTables } from './tournament-favorites.util';
import { LatestRequest } from '@rh/shared/latest-request.util';
import { LiveBoardsService } from './live/live-boards.service';
import { LiveStatus } from './live/live-boards.models';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-tournament-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, MatCardModule, MatButtonModule, MatButtonToggleModule, MatIconModule, IconLabelDirective, MatMenuModule, MatProgressBarModule, MatDialogModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent, ShareUnavailableComponent, TournamentTablesComponent],
  templateUrl: './tournament-detail.component.html',
  styleUrls: ['./tournament-detail.component.scss'],
})
export class TournamentDetailComponent implements OnInit, OnDestroy {
  tournament: Tournament | null = null;
  players: TournamentPlayer[] = [];
  teams: TournamentTeam[] = [];
  pairings: DisplayPairing[] = [];
  rounds: number[] = [];
  selectedRound = 1;
  loading = true;
  /**
   * Warum kein Turnier da ist: `notFound` (404 — nie geholt oder entfernt) oder `error` (Server/Netz).
   * Ohne das blieb unter der Navbar eine leere Seite, und nur ein 3-s-Snackbar sagte etwas
   * (Codereview F6-013).
   */
  loadFailure: 'notFound' | 'error' | null = null;
  /** Das Fehlerobjekt dazu: `app-load-error` nennt daraus die Ursache und erkennt den Neustart des Servers. */
  loadError: unknown = null;
  playersLoading = false;
  teamsLoading = false;
  pairingsLoading = false;

  playerColumns = PLAYER_COLUMNS;
  teamColumns = TEAM_COLUMNS;
  pairingColumns = PAIRING_COLUMNS;
  showFavoritesOnly = false;
  favoriteSnrs: Set<number> = new Set();
  favoriteTeamSnrs: Set<number> = new Set();
  selectedTabIndex = 0;
  /** Ab 2400 px stehen die Paarungen neben den Spielern (u1-t-turnier-paarungen) — dann gleich laden, nicht erst beim Reiter. */
  readonly split = wideScreen(wide => { if (wide && this.tournament && this.pairings.length === 0) this.loadPairings(); });
  /** Sind die Paarungen gerade zu sehen? Eigener Reiter oder (ab 2400 px) die rechte Spalte. */
  private get pairingsShown(): boolean { return this.selectedTabIndex === 2 || this.split(); }
  hasTeamPairings = false;

  // Cached display data (refreshed via refreshDisplayed())
  displayedPlayers: TournamentPlayer[] = [];
  displayedTeams: TournamentTeam[] = [];
  displayedPairings: DisplayPairing[] = [];

  // Sort states
  playerSort: Sort = { active: '', direction: '' };
  teamSort: Sort = { active: '', direction: '' };
  pairingSort: Sort = { active: '', direction: '' };

  subscription: Subscription | null = null;
  /** Alle Abos des Nutzers — das dieses Turniers wird erst gewaehlt, wenn auch das Turnier da ist (siehe `matchSubscription`). */
  private subscriptions: Subscription[] | null = null;
  toggling = false;
  refreshing = false;
  private refreshWatch: RxSubscription | null = null;

  /**
   * „Beobachten" (Runden-Monitor). UI-Sweep 2026-10-11 (r2-t-public-actions): Status, An/aus, 30-s-Abfrage und Meldung
   * bei neuer Runde liegen in `TournamentRoundMonitor` — derselbe Baustein steht auf dem geteilten Link /t/:id. Hier
   * bleibt nur, was die Detailansicht bei einer neuen Runde nachlaedt.
   */
  readonly monitor = new TournamentRoundMonitor(() => this.id, (round) => {
    this.reloadAll();
    if (this.pairingsShown) {
      this.selectedRound = round;
      this.loadPairings();
    }
  });
  get monitoring(): boolean { return this.monitor.monitoring(); }
  get monitorActiveUntil(): Date | null { return this.monitor.activeUntil(); }
  get monitorToggling(): boolean { return this.monitor.toggling(); }

  private static readonly TAB_NAMES = ['players', 'teams', 'pairings'];
  private id!: string;

  constructor(private route: ActivatedRoute, private router: Router, private api: TournamentDetailService, private snackbar: SnackbarService, private dialog: MatDialog, private translate: TranslateService) {}

  private readonly opener = inject(OpenTournamentService);
  private readonly auth = inject(AuthService);
  private readonly liveApi = inject(LiveBoardsService);

  /**
   * Live-Bretter (1.014.0): ist eine Lichess-Übertragung verknüpft (oder findet der Server eine), zeigt die Seite den Knopf
   * „Live-Bretter“; sonst nur den ⋮-Eintrag „Übertragung verknüpfen“. Fehler: kein Knopf (still, Hintergrund-Abfrage).
   */
  liveStatus: LiveStatus | null = null;
  get liveLinked(): boolean { return !!this.liveStatus?.linked; }
  get liveLink(): string[] { return ['/tournaments', this.id, 'live']; }

  private loadLive(): void {
    this.liveApi.status(this.id).subscribe({
      next: s => { this.liveStatus = s; },
      error: () => { this.liveStatus = null; },
    });
  }

  /**
   * Angemeldet? Seit 0.643.0 ist die Seite ohne Konto offen: Teilnehmer, Paarungen, Tabelle, Aktualisieren und
   * Teilen gehen für alle; Merken, Beobachten und Vereine nachtragen führen ohne Konto zur Anmeldung. Sterne und
   * „Nur Favoriten" liegen bei Gästen auf dem Gerät — wie in der öffentlichen Ansicht /t/{id}, mit denselben
   * Schlüsseln, damit beide Ansichten dieselben Sterne zeigen.
   */
  get loggedIn(): boolean { return this.auth.isLoggedIn; }
  /** Welche Gruppe gerade geoeffnet wird — sperrt die Leiste, bis die Seite wechselt. */
  readonly opening = this.opener.opening;

  /**
   * Die Gruppen derselben Veranstaltung (chess-results „Turnierauswahl"): an einem Rallye-Tag
   * Gruppe A, B, Maedchen und Schnellschach, bei der Olympiade Open und Women. Unter zwei gibt es
   * nichts umzuschalten.
   */
  get groups(): TournamentGroup[] {
    const groups = this.tournament?.groups ?? [];
    return groups.length > 1 ? groups : [];
  }

  /**
   * In eine andere Gruppe wechseln — auf demselben Reiter. Ist sie noch nicht geholt, holt der
   * Dienst sie (bis zu zwei Minuten, mit Meldung). Die Leiste springt sofort auf die eigene Gruppe
   * zurueck: sie zeigt, wo man IST, und die neue Seite markiert dann die neue.
   */
  switchGroup(change: MatButtonToggleChange): void {
    const target = change.value as string;
    change.source.buttonToggleGroup.value = this.tournament?.chessResultsId;
    if (!target || target === this.tournament?.chessResultsId) return;
    this.opener.open(target, TournamentDetailComponent.TAB_NAMES[this.selectedTabIndex]);
  }

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('id')!;
    const tab = this.route.snapshot.queryParams['tab'];
    const tabIndex = TournamentDetailComponent.TAB_NAMES.indexOf(tab);
    if (tabIndex >= 0) this.selectedTabIndex = tabIndex;
    this.loadTournament();
    if (!this.loggedIn) {
      // Merkliste, Beobachtung und Server-Favoriten gehören einem Konto — die Abrufe endeten nur in 401
      // (und „Abo-Status konnte nicht geladen werden" bei jedem Aufruf).
      this.loadLocalFavorites();
      return;
    }
    this.loadFavorites();
    this.loadSubscription();
    this.loadMonitorStatus();
  }

  /** Das Turnier selbst; „Erneut versuchen" auf der Fehlerkarte ruft nur diesen Teil noch einmal. */
  loadTournament(): void {
    this.loading = true;
    this.loadFailure = null;
    this.loadError = null;
    this.api.getTournament(this.id).subscribe({
      next: (t) => {
        this.tournament = t;
        this.loading = false;
        this.matchSubscription();
        if (t.totalRounds) {
          this.rounds = Array.from({ length: t.totalRounds }, (_, i) => i + 1);
        }
        this.loadPlayers();
        this.loadTeams();
        if (this.pairingsShown) this.loadPairings();
        this.loadLive();
      },
      error: (err: unknown) => {
        this.loading = false;
        this.loadFailure = err instanceof HttpErrorResponse && err.status === 404 ? 'notFound' : 'error';
        this.loadError = err;
      }
    });
  }

  ngOnDestroy(): void {
    this.refreshWatch?.unsubscribe();
    this.stopClubPoll();
  }

  loadSubscription(): void {
    this.api.getSubscriptions().subscribe({
      next: (subs) => {
        this.subscriptions = subs;
        this.matchSubscription();
      },
      error: () => this.snackbar.info(this.translate.instant('tournaments.detail.loadSubscriptionFailed'))
    });
  }

  /**
   * Das Abo dieses Turniers. Der Server speichert es unter der chess-results-NUMMER (wie Kalender und
   * Auto-Abo), die Route traegt aber die Crawler-DB-Id — ein Alt-Abo von hier steht noch unter ihr.
   * Beide gelten; die Nummer kennt die Seite erst mit dem Turnier, deshalb aus beiden Antworten.
   */
  private matchSubscription(): void {
    if (!this.subscriptions) return;
    const number = this.tournament?.chessResultsId?.replace(/^tnr/i, '');
    this.subscription = this.subscriptions.find(s =>
      s.crawlerTournamentId === this.id || (!!number && s.crawlerTournamentId === number)) ?? null;
  }

  subscribe(): void {
    if (!requireAccount(this.auth, this.router)) return;
    this.toggling = true;
    this.api.subscribe(this.id, this.tournament?.name ?? '').subscribe({
      next: (sub) => {
        this.subscription = sub;
        this.subscriptions = [...(this.subscriptions ?? []).filter(s => s.id !== sub.id), sub];
        this.toggling = false;
        this.snackbar.success(this.translate.instant('tournamentDirectory.bookmarked'));
      },
      error: (err) => {
        this.toggling = false;
        this.snackbar.info(err.error?.message || this.translate.instant('tournamentDirectory.bookmarkError'));
      }
    });
  }

  unsubscribe(): void {
    if (!this.subscription) return;
    this.toggling = true;
    const subscriptionId = this.subscription.id;
    this.api.unsubscribe(subscriptionId).subscribe({
      next: () => {
        this.subscription = null;
        this.subscriptions = (this.subscriptions ?? []).filter(s => s.id !== subscriptionId);
        this.toggling = false;
        this.snackbar.success(this.translate.instant('tournamentDirectory.bookmarkRemoved'));
      },
      error: () => {
        this.toggling = false;
        this.snackbar.info(this.translate.instant('tournamentDirectory.bookmarkRemoveError'));
      }
    });
  }

  loadMonitorStatus(): void {
    this.monitor.load();
  }

  toggleMonitor(): void {
    this.monitor.toggle();
  }

  refresh(): void {
    if (!this.tournament?.chessResultsId) return;
    this.refreshing = true;
    // Strip tnr prefix if present - crawler adds it automatically
    const crawlId = this.tournament.chessResultsId.replace(/^tnr/i, '');
    this.api.startCrawl(crawlId).subscribe({
      next: (job) => this.pollRefreshJob(job.id),
      error: (err: unknown) => {
        // 409: fuer dieses Turnier laeuft schon ein Auftrag (Runden-Monitor, Nachtabruf, ein
        // anderer Nutzer) — kein Fehlschlag, die frischen Daten kommen ohnehin. Nennt der Crawler
        // die Nummer des laufenden Auftrags, wird er verfolgt wie ein eigener; sonst sagt die
        // Meldung, was los ist (Codereview 2026-09-29, I2-009).
        if (err instanceof HttpErrorResponse && err.status === 409) {
          const jobId = (err.error as { jobId?: unknown } | null)?.jobId;
          if (typeof jobId === 'number') { this.pollRefreshJob(jobId); return; }
          this.refreshing = false;
          this.snackbar.info(this.translate.instant('tournaments.detail.refreshAlreadyRunning'));
          return;
        }
        this.refreshing = false;
        this.snackbar.info(this.translate.instant('tournaments.detail.refreshStartFailed'));
      }
    });
  }

  /** Höchstens so lange wird ein Aktualisieren-Auftrag verfolgt; danach läuft er serverseitig weiter (F6-012). */
  private static readonly RefreshMaxMs = 5 * 60_000;

  private pollRefreshJob(jobId: number): void {
    this.refreshWatch?.unsubscribe();
    this.refreshWatch = watchCrawlJob(id => this.api.getCrawlJob(id), jobId,
      { maxMs: TournamentDetailComponent.RefreshMaxMs }).subscribe(w => {
      if (w.state === 'running') return;
      this.refreshing = false;
      this.refreshWatch = null;
      if (w.state === 'completed') {
        this.snackbar.success(this.translate.instant('tournaments.detail.dataRefreshed'));
        this.reloadAll();
      } else if (w.state === 'failed') {
        this.snackbar.info(w.job.errorMessage || this.translate.instant('tournaments.detail.refreshFailed'));
      } else if (w.state === 'timeout') {
        this.snackbar.info(this.translate.instant('turnier.history.fetchSlow'));
      } else {
        this.snackbar.info(this.translate.instant('tournaments.list.crawlConnectionLost'));
      }
    });
  }

  private reloadAll(): void {
    this.api.getTournament(this.id).subscribe({
      next: (t) => {
        this.tournament = t;
        if (t.totalRounds) {
          this.rounds = Array.from({ length: t.totalRounds }, (_, i) => i + 1);
        }
      },
      error: () => this.snackbar.info(this.translate.instant('tournaments.detail.reloadTournamentFailed'))
    });
    this.loadPlayers();
    this.teams = [];
    this.displayedTeams = [];   // sonst zeigt die Tabelle veraltete Zeilen trotz Count 0
    this.pairings = [];
    // Aktiven Tab sofort neu laden; inaktive Tabs laden via onTabChange (length === 0) neu.
    if (this.selectedTabIndex === 1) this.loadTeams();
    if (this.pairingsShown) this.loadPairings();
  }

  onTabChange(event: { index: number }): void {
    this.selectedTabIndex = event.index;
    const tabName = TournamentDetailComponent.TAB_NAMES[event.index];
    this.router.navigate([], { queryParams: { tab: tabName }, queryParamsHandling: 'merge', replaceUrl: true });
    if (event.index === 1 && this.teams.length === 0) this.loadTeams();
    if (event.index === 2 && this.pairings.length === 0) this.loadPairings();
  }

  loadPlayers(): void {
    this.playersLoading = true;
    this.api.getPlayers(this.id).subscribe({
      next: (p) => { this.players = p; this.playersLoading = false; this.refreshDisplayed(); },
      error: () => { this.playersLoading = false; this.snackbar.info(this.translate.instant('tournaments.detail.loadPlayersFailed')); }
    });
  }

  // --- Vereine nachtragen ---

  /** Laeuft die Vereinssuche fuer dieses Turnier? Traegt den Knopf-Zustand. */
  clubsBusy = false;
  private clubPoll: ReturnType<typeof setInterval> | null = null;
  private static readonly ClubPollMs = 5000;

  /**
   * Startet die Suche ueber die chess-results-Spielersuche (ein Abruf je Spieler, im Hintergrund)
   * und fragt nach, bis sie fertig ist — zwischendurch kommen die gefundenen Vereine schon in die
   * Tabelle, weil die Seite die Spieler neu laedt, sobald sich die Zahl der offenen aendert.
   */
  fillClubs(): void {
    if (this.clubsBusy) return;
    // Bis zu 150 Abrufe bei chess-results je Druck — das bleibt angemeldeten Nutzern vorbehalten.
    if (!requireAccount(this.auth, this.router)) return;
    this.clubsBusy = true;
    this.api.fillClubs(this.id).subscribe({
      next: (res) => {
        if (!res.queued) { this.clubsBusy = false; this.loadPlayers(); return; }
        this.snackbar.info(this.translate.instant('tournaments.players.clubsStarted', { count: res.queued }));
        this.startClubPoll();
      },
      error: (err) => {
        // 409: fuer dieses Turnier laeuft schon eine Suche — dann eben mitwarten.
        if (err?.status === 409) { this.startClubPoll(); return; }
        this.clubsBusy = false;
        this.snackbar.info(this.translate.instant('tournaments.players.clubsFailed'));
      },
    });
  }

  private startClubPoll(): void {
    this.stopClubPoll();
    let lastPending: number | null = null;
    this.clubPoll = setInterval(() => {
      this.api.getClubStatus(this.id).subscribe({
        next: (status) => {
          if (lastPending !== null && status.pending !== lastPending) this.loadPlayers();
          lastPending = status.pending;
          if (!status.running) {
            this.stopClubPoll();
            this.clubsBusy = false;
            this.loadPlayers();
            this.snackbar.success(this.translate.instant('tournaments.players.clubsDone'));
          }
        },
        error: () => { /* still: der naechste Takt fragt wieder */ },
      });
    }, TournamentDetailComponent.ClubPollMs);
  }

  private stopClubPoll(): void {
    if (this.clubPoll) clearInterval(this.clubPoll);
    this.clubPoll = null;
  }

  loadTeams(): void {
    this.teamsLoading = true;
    this.api.getTeams(this.id).subscribe({
      next: (t) => { this.teams = t; this.teamsLoading = false; this.refreshDisplayed(); },
      error: () => { this.teamsLoading = false; this.snackbar.info(this.translate.instant('tournaments.detail.loadTeamsFailed')); }
    });
  }

  /** Nur die Antwort der zuletzt gewählten Runde zählt (Pfeiltasten in der Rundenauswahl, Monitor meldet neue
   *  Runde): ein neuer Abruf bricht den vorigen ab (G3-005). */
  private readonly pairingsRequest = new LatestRequest();

  loadPairings(): void {
    this.pairingsLoading = true;
    this.pairingsRequest.run(this.api.getPairings(this.id, this.selectedRound), {
      next: (p) => {
        const { pairings, hasTeamPairings } = toDisplayPairings(p);
        this.pairings = pairings;
        this.hasTeamPairings = hasTeamPairings;
        this.pairingsLoading = false;
        this.refreshDisplayed();
      },
      error: () => { this.pairingsLoading = false; this.snackbar.info(this.translate.instant('tournaments.detail.loadPairingsFailed')); }
    });
  }

  onRoundChange(round: number): void {
    this.selectedRound = round;
    this.loadPairings();
  }

  // --- Sorting ---

  // --- Favorites für Gäste (gerätelokal, dieselben Schlüssel wie die öffentliche Ansicht /t/{id}) ---

  private get playerFavKey(): string { return `public_fav_players_${this.id}`; }
  private get teamFavKey(): string { return `public_fav_teams_${this.id}`; }
  private get filterKey(): string { return `public_fav_filter_${this.id}`; }

  private loadLocalFavorites(): void {
    try {
      const players = localStorage.getItem(this.playerFavKey);
      if (players) this.favoriteSnrs = new Set(JSON.parse(players));
      const teams = localStorage.getItem(this.teamFavKey);
      if (teams) this.favoriteTeamSnrs = new Set(JSON.parse(teams));
      const filter = localStorage.getItem(this.filterKey);
      if (filter) this.showFavoritesOnly = JSON.parse(filter);
    } catch {
      // Gesperrter Speicher (Privatmodus): dann eben ohne Sterne vom letzten Mal.
    }
    this.refreshDisplayed();
  }

  private saveLocal(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Voller/gesperrter Speicher: der Stern gilt bis zum Neuladen.
    }
  }

  // --- Favorites (server-side) ---

  /** Favoriten oder Filtereinstellung kamen nicht (Codereview F4-007): leere Sterne sähen sonst wie „keine Favoriten“
   *  aus, und wer sie neu setzte, hielt sie für verloren. Hinweis mit „Wiederholen“, die Sterne ruhen bis dahin. */
  favoritesFailed = false;

  loadFavorites(): void {
    this.favoritesFailed = false;
    this.api.getFavorites(this.id).subscribe({
      next: (favs) => {
        this.favoriteSnrs = new Set(favs.filter(f => f.playerSnr).map(f => f.playerSnr!));
        this.favoriteTeamSnrs = new Set(favs.filter(f => f.teamSnr).map(f => f.teamSnr!));
        this.refreshDisplayed();
      },
      error: () => { this.favoritesFailed = true; }
    });
    this.api.getFavoriteSettings(this.id).subscribe({
      next: (s) => { this.showFavoritesOnly = s.showFavoritesOnly; this.refreshDisplayed(); },
      error: () => { this.favoritesFailed = true; }
    });
  }

  /** Solange die Favoriten nicht geladen sind, setzt ein Stern nichts (der Stand dahinter ist unbekannt). */
  private favoritesUnknown(): boolean {
    if (!this.favoritesFailed) return false;
    this.snackbar.warn(this.translate.instant('tournaments.favorites.loadFailed'));
    return true;
  }

  /**
   * Der Filter wirkt sofort und bleibt auch bei einem Speicherfehler an (der Nutzer will die Favoriten
   * JETZT sehen) — aber er erfaehrt, dass die Einstellung beim naechsten Laden zurueckspringt.
   */
  onFavoritesToggle(checked: boolean): void {
    this.showFavoritesOnly = checked;
    this.refreshDisplayed();
    if (!this.loggedIn) { this.saveLocal(this.filterKey, checked); return; }
    this.api.saveFavoriteSettings(this.id, checked).subscribe({
      error: () => this.snackbar.warn(this.translate.instant('tournaments.favorites.filterSaveFailed'))
    });
  }

  get hasFavorites(): boolean {
    return this.favoriteSnrs.size > 0 || this.favoriteTeamSnrs.size > 0;
  }

  get subtitle(): string {
    return [this.tournament?.location, this.tournament?.date].filter(Boolean).join(' | ');
  }

  onPlayerSort(sort: Sort): void {
    this.playerSort = sort;
    this.refreshDisplayed();
  }

  onTeamSort(sort: Sort): void {
    this.teamSort = sort;
    this.refreshDisplayed();
  }

  onPairingSort(sort: Sort): void {
    this.pairingSort = sort;
    this.refreshDisplayed();
  }

  /** Favoriten-Filter und Sortierung wie in der öffentlichen Ansicht (tournament-favorites.util). */
  private refreshDisplayed(): void {
    const d = displayedTables(this);
    this.displayedPlayers = d.players;
    this.displayedTeams = d.teams;
    this.displayedPairings = d.pairings;
  }

  isFavorite(player: TournamentPlayer): boolean {
    return this.favoriteSnrs.has(player.snr);
  }

  toggleFavorite(player: TournamentPlayer): void {
    if (this.loggedIn && this.favoritesUnknown()) return;
    const add = !this.favoriteSnrs.has(player.snr);
    this.favoriteSnrs = withSnr(this.favoriteSnrs, player.snr, add);
    this.refreshDisplayed();
    if (!this.loggedIn) { this.saveLocal(this.playerFavKey, [...this.favoriteSnrs]); return; }
    this.saveFavorite(
      add ? this.api.addPlayerFavorite(this.id, player.snr) : this.api.removePlayerFavorite(this.id, player.snr),
      add, player.name,
      () => { this.favoriteSnrs = withSnr(this.favoriteSnrs, player.snr, !add); });
  }

  isTeamFavorite(team: TournamentTeam): boolean {
    return this.favoriteTeamSnrs.has(team.snr);
  }

  toggleTeamFavorite(team: TournamentTeam): void {
    if (this.loggedIn && this.favoritesUnknown()) return;
    const add = !this.favoriteTeamSnrs.has(team.snr);
    this.favoriteTeamSnrs = withSnr(this.favoriteTeamSnrs, team.snr, add);
    this.refreshDisplayed();
    if (!this.loggedIn) { this.saveLocal(this.teamFavKey, [...this.favoriteTeamSnrs]); return; }
    this.saveFavorite(
      add ? this.api.addTeamFavorite(this.id, team.snr) : this.api.removeTeamFavorite(this.id, team.snr),
      add, team.name,
      () => { this.favoriteTeamSnrs = withSnr(this.favoriteTeamSnrs, team.snr, !add); });
  }

  /**
   * Der Stern springt sofort um (optimistisch), die Bestaetigung kommt erst mit der Serverantwort.
   * Scheitert der Request (schlechter Empfang im Turniersaal, 500), springt der Stern zurueck und eine
   * Warnung sagt es — sonst waere der Favorit beim naechsten Laden still weg (vorgetaeuschtes Speichern).
   * 409 beim Hinzufuegen bzw. 404 beim Entfernen heissen: der Server hat den gewuenschten Stand schon.
   */
  private saveFavorite(request: Observable<unknown>, add: boolean, name: string, revert: () => void): void {
    const confirm = () => this.snackbar.quick(this.translate.instant(add ? 'tournaments.favorites.added' : 'tournaments.favorites.removed', { name }));
    request.subscribe({
      next: confirm,
      error: (err: HttpErrorResponse) => {
        if (err?.status === (add ? 409 : 404)) { confirm(); return; }
        revert();
        this.refreshDisplayed();
        this.snackbar.warn(this.translate.instant('tournaments.favorites.saveFailed', { name }));
      }
    });
  }

  // --- Team detail dialog ---

  share(): void {
    const url = publicOrigin() + '/t/' + this.id;
    // d8-t-teilen-link-abgeschnitten: Fokus auf die Dialogfläche, nicht ins Linkfeld — sonst sprang es ans Ende („s://…“)
    this.dialog.open(ShareTournamentDialogComponent, {
      data: { url, name: this.tournament?.name ?? '' },
      width: '400px',
      maxWidth: '94vw',
      autoFocus: 'dialog'
    });
  }

  /** Begegnungen eines Spielers (Klick auf den Namen in Startliste, Paarungen oder Mannschaftsaufstellung). */
  showPlayer(player: TournamentPlayer): void {
    // Aus der Mannschaftsaufstellung kommt der Spieler ohne alle Felder der Startliste — dort nachschlagen.
    const full = this.players.find(p => p.snr === player.snr && p.name === player.name) ?? player;
    openPlayerEncounters(this.dialog, {
      tournamentId: this.id,
      chessResultsId: this.tournament?.chessResultsId ?? null,
      player: full,
      players: this.players,
      live: this.liveLinked && !this.hasTeamPairings ? { link: this.liveLink, query: { player: full.name } } : undefined,
    });
  }

  showTeamPlayers(teamName: string): void {
    const team = this.teams.find(t => t.name === teamName);
    if (!team) return;
    this.api.getTeamDetails(this.id, team.snr).subscribe({
      next: (result) => {
        this.dialog.open(TeamPlayersDialogComponent, {
          data: {
            teamName: result.name, players: result.players || [], onPlayer: (pl: TournamentPlayer) => this.showPlayer(pl),
            live: this.liveStatus ? { linked: this.liveLinked, link: this.liveLink,
              query: { team: result.name, ...(this.pairingsShown ? { round: this.selectedRound } : {}) } } : undefined,
          },
          width: '500px',
          maxWidth: '94vw',
          autoFocus: 'dialog'   // d9-t-team-dialog-schliessen-gefuellt: sonst trägt „Schließen“ beim Öffnen die Fokus-Tonfläche
        });
      },
      error: () => {
        this.snackbar.info(this.translate.instant('tournaments.detail.loadTeamDetailsFailed'));
      }
    });
  }
}

/** Kopie von `set` mit bzw. ohne `snr` (neue Referenz, damit die Tabellen neu filtern). */
function withSnr(set: Set<number>, snr: number, present: boolean): Set<number> {
  const next = new Set(set);
  if (present) next.add(snr); else next.delete(snr);
  return next;
}
