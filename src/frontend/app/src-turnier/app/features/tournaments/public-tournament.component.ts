import { Component, OnInit, ChangeDetectionStrategy, inject, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '@rh/core/auth.service';
import { publicOrigin } from '@rh/core/partner-site';
import { requireAccount } from '../../core/require-account';
import { wideScreen } from '../../core/wide-screen';
import { TournamentDetailService } from './tournament-detail.service';
import { PublicTournamentService } from '../../core/public-tournament.service';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { IconLabelDirective } from '@rh/shared/icon-label/icon-label.directive';
import { SnackbarService } from '@rh/core/snackbar.service';
import { Sort } from '@angular/material/sort';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LoadingSpinnerComponent } from '@rh/shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '@rh/shared/load-error/load-error.component';
import { ShareUnavailableComponent } from '@rh/shared/share-unavailable/share-unavailable.component';
import { TeamPlayersDialogComponent } from './team-players-dialog.component';
import { openPlayerEncounters } from './player-encounters-dialog.component';
import { ShareTournamentDialogComponent } from './share-tournament-dialog.component';
import { TournamentTablesComponent } from './tournament-tables.component';
import { Tournament, TournamentPlayer, TournamentTeam, DisplayPairing, Subscription, CrawlerPairing } from '@rh/core/models';
import { PLAYER_COLUMNS, TEAM_COLUMNS, PAIRING_COLUMNS, toDisplayPairings } from './tournament-table.util';
import { displayedTables } from './tournament-favorites.util';
import { TournamentRoundMonitor } from './tournament-round-monitor';
import { LatestRequest } from '@rh/shared/latest-request.util';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-public-tournament',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterLink, MatCardModule, MatButtonModule, MatIconModule, MatMenuModule, IconLabelDirective, MatDialogModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent, ShareUnavailableComponent, TournamentTablesComponent],
  templateUrl: './public-tournament.component.html',
  styleUrls: ['./public-tournament.component.scss'],
})
export class PublicTournamentComponent implements OnInit {
  tournament: Tournament | null = null;
  players: TournamentPlayer[] = [];
  teams: TournamentTeam[] = [];
  pairings: DisplayPairing[] = [];
  rounds: number[] = [];
  selectedRound = 1;
  loading = true;
  /** Warum kein Turnier da ist — wie in der Detailansicht: `notFound` (404) oder `error` (Server/Netz). */
  loadFailure: 'notFound' | 'error' | null = null;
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

  // Angezeigte Zeilen (gefiltert + sortiert), neu berechnet in refreshDisplayed()
  displayedPlayers: TournamentPlayer[] = [];
  displayedTeams: TournamentTeam[] = [];
  displayedPairings: DisplayPairing[] = [];

  playerSort: Sort = { active: '', direction: '' };
  teamSort: Sort = { active: '', direction: '' };
  pairingSort: Sort = { active: '', direction: '' };

  /** Die Turnier-Id der Adresse — auch Ziel von „Volle Ansicht" (/tournaments/:id). */
  id!: string;

  // --- Merken (UI-Sweep 2026-10-11, r2-t-public-actions) ---
  // Signale: die Antworten kommen ausserhalb der Zone an (Angular 22, OnPush-Regel der Turnierseite).
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly api = inject(TournamentDetailService);
  /** Das Abo dieses Turniers, wenn der angemeldete Nutzer es gemerkt hat. */
  readonly subscription = signal<Subscription | null>(null);
  readonly toggling = signal(false);
  private subscriptions: Subscription[] | null = null;

  /**
   * „Beobachten" direkt am geteilten Link (UI-Sweep 2026-10-11, r2-t-public-actions) — vorher nur ueber „Volle Ansicht".
   * Derselbe Baustein wie in der Detailansicht (`TournamentRoundMonitor`: Status, An/aus, 30-s-Abfrage, Meldung bei neuer
   * Runde); abgemeldet fuehrt der Knopf zur Anmeldung und zurueck auf diesen Link, wie Merken.
   */
  readonly monitor = new TournamentRoundMonitor(() => this.id, (round) => this.reloadAfterNewRound(round));

  constructor(
    private route: ActivatedRoute,
    private tournaments: PublicTournamentService,
    private snackbar: SnackbarService,
    private dialog: MatDialog,
    private translate: TranslateService
  ) {}

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('id')!;
    this.loadLocalFavorites();
    this.loadSubscription();
    this.monitor.load();
    this.loadTournament();
  }

  loadTournament(): void {
    this.loading = true;
    this.loadFailure = null;
    this.loadError = null;
    this.tournaments.getTournament(this.id).subscribe({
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
      },
      error: (err: unknown) => {
        this.loading = false;
        this.loadError = err;
        this.loadFailure = err instanceof HttpErrorResponse && err.status === 404 ? 'notFound' : 'error';
      }
    });
  }

  // --- Merken (wie in der Detailansicht; r2-t-public-actions) ---

  /** Gemerkte Turniere nur fuer Angemeldete holen — ein Gast hat keine, und der Endpunkt verlangt ein Konto. */
  private loadSubscription(): void {
    if (!this.auth.isLoggedIn) return;
    this.api.getSubscriptions().subscribe({
      next: (subs) => { this.subscriptions = subs; this.matchSubscription(); },
      // Sonst stünde „Merken“ statt „Gemerkt“, ohne dass jemand erfährt, warum (Codereview F4-007).
      error: () => this.snackbar.info(this.translate.instant('tournaments.detail.loadSubscriptionFailed')),
    });
  }

  /** Dieselbe Zuordnung wie in der Detailansicht: unter der Route-Id ODER der chess-results-Nummer gespeichert. */
  private matchSubscription(): void {
    if (!this.subscriptions) return;
    const number = this.tournament?.chessResultsId?.replace(/^tnr/i, '');
    this.subscription.set(this.subscriptions.find(s =>
      s.crawlerTournamentId === this.id || (!!number && s.crawlerTournamentId === number)) ?? null);
  }

  /** Merken — abgemeldet zur Anmeldung und danach zurueck auf diesen Link. */
  subscribe(): void {
    if (!requireAccount(this.auth, this.router)) return;
    this.toggling.set(true);
    this.api.subscribe(this.id, this.tournament?.name ?? '').subscribe({
      next: (sub) => {
        this.subscriptions = [...(this.subscriptions ?? []).filter(s => s.id !== sub.id), sub];
        this.subscription.set(sub);
        this.toggling.set(false);
        this.snackbar.success(this.translate.instant('tournamentDirectory.bookmarked'));
      },
      error: (err) => {
        this.toggling.set(false);
        this.snackbar.info(err.error?.message || this.translate.instant('tournamentDirectory.bookmarkError'));
      },
    });
  }

  unsubscribe(): void {
    const current = this.subscription();
    if (!current) return;
    this.toggling.set(true);
    this.api.unsubscribe(current.id).subscribe({
      next: () => {
        this.subscriptions = (this.subscriptions ?? []).filter(s => s.id !== current.id);
        this.subscription.set(null);
        this.toggling.set(false);
        this.snackbar.success(this.translate.instant('tournamentDirectory.bookmarkRemoved'));
      },
      error: () => {
        this.toggling.set(false);
        this.snackbar.info(this.translate.instant('tournamentDirectory.bookmarkRemoveError'));
      },
    });
  }

  /** Neue Runde laut Beobachtung: Runden, Teilnehmer, Mannschaften und — auf dem Paarungs-Reiter — die neue Runde laden. */
  private reloadAfterNewRound(round: number): void {
    this.tournaments.getTournament(this.id).subscribe({
      next: (t) => {
        this.tournament = t;
        if (t.totalRounds) this.rounds = Array.from({ length: t.totalRounds }, (_, i) => i + 1);
      },
      error: () => {},
    });
    this.loadPlayers();
    this.loadTeams();
    if (this.pairingsShown) {
      this.selectedRound = round;
      this.loadPairings();
    }
  }

  // --- Share ---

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

  // --- Data loading ---

  onTabChange(event: { index: number }): void {
    this.selectedTabIndex = event.index;
    if (event.index === 1 && this.teams.length === 0) this.loadTeams();
    if (event.index === 2 && this.pairings.length === 0) this.loadPairings();
  }

  loadPlayers(): void {
    this.playersLoading = true;
    this.tournaments.getPlayers(this.id).subscribe({
      next: (p) => { this.players = p; this.playersLoading = false; this.refreshDisplayed(); },
      error: () => { this.playersLoading = false; }
    });
  }

  loadTeams(): void {
    this.teamsLoading = true;
    this.tournaments.getTeams(this.id).subscribe({
      next: (t) => { this.teams = t; this.teamsLoading = false; this.refreshDisplayed(); },
      error: () => { this.teamsLoading = false; }
    });
  }

  /** Nur die Antwort der zuletzt gewählten Runde zählt (Pfeiltasten in der Rundenauswahl, Monitor meldet neue
   *  Runde): ein neuer Abruf bricht den vorigen ab (G3-005). */
  private readonly pairingsRequest = new LatestRequest();

  loadPairings(): void {
    this.pairingsLoading = true;
    // Response can be either TeamPairingResponse[] or TournamentPairing[] depending on tournament type
    this.pairingsRequest.run(this.tournaments.getPairings<CrawlerPairing[]>(this.id, this.selectedRound), {
      next: (p) => {
        const { pairings, hasTeamPairings } = toDisplayPairings(p);
        this.pairings = pairings;
        this.hasTeamPairings = hasTeamPairings;
        this.pairingsLoading = false;
        this.refreshDisplayed();
      },
      error: () => { this.pairingsLoading = false; }
    });
  }

  onRoundChange(round: number): void {
    this.selectedRound = round;
    this.loadPairings();
  }

  // --- localStorage Favorites ---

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
    } catch {}
  }

  private saveLocalFavorites(): void {
    localStorage.setItem(this.playerFavKey, JSON.stringify([...this.favoriteSnrs]));
    localStorage.setItem(this.teamFavKey, JSON.stringify([...this.favoriteTeamSnrs]));
  }

  onFavoritesToggle(checked: boolean): void {
    this.showFavoritesOnly = checked;
    this.refreshDisplayed();
    localStorage.setItem(this.filterKey, JSON.stringify(checked));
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

  /** Favoriten-Filter und Sortierung wie in der angemeldeten Ansicht (tournament-favorites.util). */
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
    if (this.favoriteSnrs.has(player.snr)) {
      this.favoriteSnrs.delete(player.snr);
      this.snackbar.quick(this.translate.instant('tournaments.favorites.removedShort', { name: player.name }));
    } else {
      this.favoriteSnrs.add(player.snr);
      this.snackbar.quick(this.translate.instant('tournaments.favorites.addedShort', { name: player.name }));
    }
    this.favoriteSnrs = new Set(this.favoriteSnrs);
    this.refreshDisplayed();
    this.saveLocalFavorites();
  }

  isTeamFavorite(team: TournamentTeam): boolean {
    return this.favoriteTeamSnrs.has(team.snr);
  }

  toggleTeamFavorite(team: TournamentTeam): void {
    if (this.favoriteTeamSnrs.has(team.snr)) {
      this.favoriteTeamSnrs.delete(team.snr);
      this.snackbar.quick(this.translate.instant('tournaments.favorites.removedShort', { name: team.name }));
    } else {
      this.favoriteTeamSnrs.add(team.snr);
      this.snackbar.quick(this.translate.instant('tournaments.favorites.addedShort', { name: team.name }));
    }
    this.favoriteTeamSnrs = new Set(this.favoriteTeamSnrs);
    this.refreshDisplayed();
    this.saveLocalFavorites();
  }

  // --- Team detail dialog ---

  /** Begegnungen eines Spielers (Klick auf den Namen in Startliste, Paarungen oder Mannschaftsaufstellung). */
  showPlayer(player: TournamentPlayer): void {
    // Aus der Mannschaftsaufstellung kommt der Spieler ohne alle Felder der Startliste — dort nachschlagen.
    const full = this.players.find(p => p.snr === player.snr && p.name === player.name) ?? player;
    openPlayerEncounters(this.dialog, {
      tournamentId: this.id,
      chessResultsId: this.tournament?.chessResultsId ?? null,
      player: full,
      players: this.players,
    });
  }

  showTeamPlayers(teamName: string): void {
    const team = this.teams.find(t => t.name === teamName);
    if (!team) return;
    this.tournaments.getTeam(this.id, team.snr).subscribe({
      next: (result) => {
        this.dialog.open(TeamPlayersDialogComponent, {
          data: { teamName: result.name, players: result.players || [], onPlayer: (pl: TournamentPlayer) => this.showPlayer(pl) },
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
