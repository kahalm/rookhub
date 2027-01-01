import { Component, OnInit, DestroyRef, inject, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, of } from 'rxjs';
import { switchMap, catchError, tap } from 'rxjs/operators';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FriendsService } from '../../core/friends.service';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatListModule } from '@angular/material/list';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTabsModule } from '@angular/material/tabs';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatBadgeModule } from '@angular/material/badge';
import { MatMenuModule } from '@angular/material/menu';
import { SnackbarService } from '../../core/snackbar.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { Friend, FriendRequest, SentFriendRequest, UserSearchResult } from '../../core/models';
import { ChallengeService, IncomingChallenge, OutgoingChallenge } from '../../core/challenge.service';
import { RevengeService, RevengeNotification } from '../../core/revenge.service';
import { InAppNotificationService } from '../../core/in-app-notification.service';
import { apiErrorText } from '../../core/api-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { PuzzleThemePipe, puzzleThemeList } from '../puzzles/puzzle-theme.pipe';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-friends',
  standalone: true,
  imports: [GoldIconComponent, CommonModule, FormsModule, RouterModule, MatCardModule, MatListModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, MatTabsModule, IconLabelDirective, MatBadgeModule, MatMenuModule, TranslatePipe, LoadingSpinnerComponent, PuzzleThemePipe, LoadErrorComponent],
  template: `
    <div class="friends-container">
      <h1>{{ 'friends.title' | translate }}</h1>

      <mat-card class="search-card">
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="search-field">
          <mat-label>{{ 'friends.searchUsers' | translate }}</mat-label>
          <input matInput [(ngModel)]="searchQuery" (keyup.enter)="search()">
        </mat-form-field>
        <button mat-flat-button color="primary" (click)="search()">{{ 'common.search' | translate }}</button>
      </mat-card>

      @if (searchNote) {
        <p class="search-note" role="status">{{ (searchNote === 'short' ? 'friends.searchShort' : 'friends.searchNone') | translate }}</p>
      }
      @if (searchResults.length > 0) {
        <mat-card class="results-card">
          <mat-card-header><mat-card-title>{{ 'friends.searchResults' | translate }}</mat-card-title></mat-card-header>
          <mat-list>
            @for (user of searchResults; track user.userId) {
              <mat-list-item class="wrap-item">
                <span matListItemTitle>{{ user.username }}</span>
                <span matListItemLine>{{ user.displayName || '' }}</span>
                @let ids = getChessIdentities(user);
                @if (ids.length) {
                  <span matListItemLine class="chess-identities wrap-text"><span class="rh-dots">@for (id of ids; track id) { <span>{{ id }}</span> }</span></span>
                }
                @let relation = relationTo(user.userId);
                @if (relation === 'none') {
                  <button mat-icon-button (click)="sendRequest(user.userId)" matListItemMeta [appIconLabel]="'friends.aria.sendRequest' | translate">
                    <mat-icon>person_add</mat-icon>
                  </button>
                } @else if (relation === 'incoming') {
                  <button mat-icon-button color="primary" (click)="acceptFrom(user.userId)" matListItemMeta [appIconLabel]="'friends.aria.accept' | translate">
                    <mat-icon>check</mat-icon>
                  </button>
                } @else {
                  <span matListItemMeta class="status relation">{{ (relation === 'friend' ? 'friends.alreadyFriends' : 'friends.requests.awaiting') | translate }}</span>
                }
              </mat-list-item>
            }
          </mat-list>
        </mat-card>
      }

      <!-- Drei Reiter auf voller Breite, kurze Namen + Zähler als Badge — am Handy sonst „Cha…" hinter Pfeilen. -->
      <mat-tab-group class="friends-tabs" mat-stretch-tabs [selectedIndex]="tabIndex" (selectedIndexChange)="tabIndex = $event">
        <mat-tab>
          <ng-template mat-tab-label>{{ 'friends.tabs.friends' | translate }}<span class="tab-count">{{ friends.length }}</span></ng-template>
          @if (loading) {
            <app-loading-spinner />
          } @else {
            <mat-list>
              @for (friend of friends; track friend.friendshipId) {
                <mat-list-item>
                  <span matListItemTitle>{{ friend.username }}</span>
                  <span matListItemLine>{{ friend.displayName || '' }}</span>
                  <div matListItemMeta>
                    <button mat-icon-button color="primary" [routerLink]="['/friends', friend.userId, 'stats']" [appIconLabel]="'friends.stats.compare' | translate">
                      <mat-icon>bar_chart</mat-icon>
                    </button>
                    <button mat-icon-button [color]="friend.openRevengeCount ? 'warn' : 'primary'"
                            [routerLink]="['/friends', friend.userId, 'revenge']"
                            [appIconLabel]="(friend.openRevengeCount ? (friend.openRevengeCount === 1 ? 'friends.revenge.menuOpenOne' : 'friends.revenge.menuOpen') : 'friends.revenge.menu') | translate:{ count: friend.openRevengeCount }">
                      <mat-icon [matBadge]="friend.openRevengeCount" [matBadgeHidden]="!friend.openRevengeCount"
                                matBadgeColor="warn" matBadgeSize="small">sports_martial_arts</mat-icon>
                    </button>
                    <!-- UI-Sweep z2 (z2-rk-freunde-entfernen): „Freund entfernen" ist gefährlich und steht deshalb
                         zuletzt im ⋮-Menü statt als Symbol direkt neben Statistik und Duell (DESIGN 5.4/5.5). -->
                    <button mat-icon-button class="friend-more" [matMenuTriggerFor]="friendMenu"
                            [appIconLabel]="'common.moreActions' | translate">
                      <mat-icon>more_vert</mat-icon>
                    </button>
                    <mat-menu #friendMenu="matMenu" xPosition="before">
                      <button mat-menu-item class="delete-item" (click)="removeFriend(friend)">
                        <mat-icon>person_remove</mat-icon>
                        <span>{{ 'friends.aria.removeFriend' | translate }}</span>
                      </button>
                    </mat-menu>
                  </div>
                </mat-list-item>
              } @empty {
                <div class="empty-state">
                  <app-gold-icon name="community" />
                  <p>{{ 'friends.empty.friends' | translate }}</p>
                </div>
              }
            </mat-list>
          }
        </mat-tab>
        <mat-tab>
          <ng-template mat-tab-label>{{ 'friends.tabs.requests' | translate }}<span class="tab-count">{{ requests.length + sentRequests.length }}</span></ng-template>
          <h3 class="section-title">{{ 'friends.requests.incoming' | translate }}</h3>
          <mat-list>
            @for (req of requests; track req.friendshipId) {
              <mat-list-item [class.req-highlight]="req.friendshipId === highlightRequestId"
                             [attr.data-request-id]="req.friendshipId">
                <span matListItemTitle>{{ req.requesterUsername }}</span>
                <span matListItemLine>{{ 'friends.sentOn' | translate:{ date: (req.createdAt | date) } }}</span>
                <div matListItemMeta>
                  <button mat-icon-button color="primary" (click)="acceptRequest(req.friendshipId)" [appIconLabel]="'friends.aria.accept' | translate">
                    <mat-icon>check</mat-icon>
                  </button>
                  <button mat-icon-button color="warn" (click)="declineRequest(req.friendshipId)" [appIconLabel]="'friends.aria.decline' | translate">
                    <mat-icon>close</mat-icon>
                  </button>
                </div>
              </mat-list-item>
            } @empty {
              <p class="empty-state">{{ 'friends.empty.requests' | translate }}</p>
            }
          </mat-list>

          <h3 class="section-title">{{ 'friends.requests.sent' | translate }}</h3>
          <mat-list>
            @for (req of sentRequests; track req.friendshipId) {
              <mat-list-item>
                <span matListItemTitle>{{ req.addresseeDisplayName || req.addresseeUsername }}</span>
                <span matListItemLine class="status"><span class="st"><mat-icon aria-hidden="true">hourglass_empty</mat-icon><span>{{ 'friends.requests.awaiting' | translate }} · {{ 'friends.sentOn' | translate:{ date: (req.createdAt | date) } }}</span></span></span>
                <button mat-icon-button color="warn" matListItemMeta (click)="withdrawRequest(req.friendshipId)" [appIconLabel]="'friends.aria.withdraw' | translate">
                  <mat-icon>undo</mat-icon>
                </button>
              </mat-list-item>
            } @empty {
              @if (sentError) {
                <app-load-error [error]="sentError" (retry)="loadSentRequests()" />
              } @else {
                <p class="empty-state">{{ 'friends.requests.emptySent' | translate }}</p>
              }
            }
          </mat-list>
        </mat-tab>
        <mat-tab>
          <ng-template mat-tab-label>{{ 'friends.challenges.tab' | translate }}<span class="tab-count">{{ incoming.length }}</span></ng-template>
          <h3 class="section-title">{{ 'friends.challenges.inbox' | translate }}</h3>
          <mat-list>
            @for (c of incoming; track c.id) {
              <mat-list-item class="wrap-item">
                <span matListItemTitle class="wrap-text">{{ 'friends.challenges.fromLine' | translate:{ name: c.fromDisplayName || c.fromUsername, rating: c.rating } }}</span>
                <span matListItemLine class="themes wrap-text">@if (c.title) { <span>{{ c.title }}</span> } @else { @for (t of themeList(c.themes); track t) { <span class="theme">{{ t | puzzleTheme }}</span> } }</span>
                <!-- UI-Sweep 2026-10-11 (d1-rk-revenge-loesen-knopf-kaputt): matListItemMeta auf dem Container, nicht auf
                     dem Knopf — sonst übernimmt der Knopf Schrift/Farbe/Ausrichtung des Listen-Endbereichs. -->
                <div matListItemMeta class="item-action">
                  <button mat-flat-button color="primary" (click)="solveChallenge(c)">
                    <mat-icon>sports_esports</mat-icon> {{ 'friends.challenges.solve' | translate }}
                  </button>
                </div>
              </mat-list-item>
            } @empty {
              @if (incomingError) {
                <app-load-error [error]="incomingError" (retry)="loadChallenges()" />
              } @else {
                <p class="empty-state">{{ 'friends.challenges.emptyInbox' | translate }}</p>
              }
            }
          </mat-list>

          <h3 class="section-title">{{ 'friends.challenges.sent' | translate }}</h3>
          <mat-list>
            @for (c of outgoing; track c.id) {
              <mat-list-item class="wrap-item">
                <span matListItemTitle class="wrap-text">{{ 'friends.challenges.toLine' | translate:{ name: c.toDisplayName || c.toUsername, rating: c.rating } }}</span>
                <span matListItemLine class="status" [class.solved]="c.status === 'Solved'" [class.failed]="c.status === 'Failed'">
                  @switch (c.status) {
                    @case ('Solved') { <span class="st"><mat-icon aria-hidden="true">check_circle</mat-icon><span>{{ 'friends.challenges.statusSolved' | translate:{ time: c.timeSpentSeconds } }}</span></span> }
                    @case ('Failed') { <span class="st"><mat-icon aria-hidden="true">cancel</mat-icon><span>{{ 'friends.challenges.statusFailed' | translate }}</span></span> }
                    @default { <span class="st"><mat-icon aria-hidden="true">hourglass_empty</mat-icon><span>{{ 'friends.challenges.statusPending' | translate }}</span></span> }
                  }
                </span>
              </mat-list-item>
            } @empty {
              @if (outgoingError) {
                <app-load-error [error]="outgoingError" (retry)="loadChallenges()" />
              } @else {
                <p class="empty-state">{{ 'friends.challenges.emptySent' | translate }}</p>
              }
            }
          </mat-list>

          <h3 class="section-title">{{ 'friends.revengeNotifications.title' | translate }}</h3>
          <mat-list>
            @for (n of revengeNotifications; track n.id) {
              <mat-list-item class="wrap-item" [class.unseen]="!n.seen">
                <span matListItemTitle class="wrap-text">
                  @if (n.solved) {
                    <span>{{ 'friends.revengeNotifications.solved' | translate:{ name: n.avengerDisplayName || n.avengerUsername, rating: n.rating } }}</span>
                  } @else {
                    <span>{{ 'friends.revengeNotifications.failed' | translate:{ name: n.avengerDisplayName || n.avengerUsername, rating: n.rating } }}</span>
                  }
                </span>
                <span matListItemLine class="when">{{ n.createdAt | date:'short' }}</span>
                <button mat-icon-button matListItemMeta [routerLink]="['/puzzles', n.puzzleId]"
                        [appIconLabel]="'common.openPuzzle' | translate">
                  <mat-icon>visibility</mat-icon>
                </button>
              </mat-list-item>
            } @empty {
              <p class="empty-state">{{ 'friends.revengeNotifications.empty' | translate }}</p>
            }
          </mat-list>
        </mat-tab>
      </mat-tab-group>
    </div>
  `,
  styles: [`
    /* Aus der Benachrichtigung angesteuerte Anfrage kurz hervorheben — sonst sucht man sie
       in einer langen Liste. */
    .req-highlight {
      border-radius: 8px;
      background: color-mix(in srgb, var(--mat-sys-primary) 16%, transparent);
      animation: reqPulse 2.4s ease-out 1;
    }
    @keyframes reqPulse {
      0% { background: color-mix(in srgb, var(--mat-sys-primary) 38%, transparent); }
      100% { background: color-mix(in srgb, var(--mat-sys-primary) 16%, transparent); }
    }
    /* UI-Sweep 2026-10-11 (d2-rk-friends-oberer-abstand): 16 px Seitenpolster wie die anderen Seiten, Titel ohne
       Standard-Oberabstand — sonst ~56 px Leere über dem Titel und Vorlauf über 40 %. */
    .friends-container { padding: 16px; max-width: 800px; margin: 0 auto; }
    .friends-container > h1 { margin: 0 0 12px; }
    /* mat-card ist von Haus aus eine Spalte — ausdrücklich Zeile, sonst schrumpft das Feld auf Inhaltsbreite. */
    .search-card { display: flex; flex-direction: row; align-items: center; gap: 1rem; padding: 8px 12px; margin-bottom: 8px; }
    .search-field { flex: 1; min-width: 0; }
    .results-card { margin-bottom: 16px; }
    .search-note { margin: 0 0 8px; padding: 0 12px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    /* Das Polster der Leerzeile reicht; der Absatzrand käme obendrauf (Vorlauf, DESIGN 4.6). */
    .friends-tabs .empty-state { margin: 0; }
    .search-card button { flex: none; }
    .friends-tabs ::ng-deep .mdc-tab { min-width: 0; padding: 0 8px; }
    .tab-count {
      display: inline-block; min-width: 1.4em; margin-left: 6px; padding: 0 6px; border-radius: 10px;
      font-size: 0.75rem; line-height: 1.4; text-align: center;
      background: color-mix(in srgb, currentColor 14%, transparent);
    }
    /* Suchtreffer und Duelle: Texte brechen um statt mit „…“ zu enden, die Zeile wächst mit (Muster .rev-item der
       Revanche-Seite; die Material-Liste setzt sonst nowrap und feste 64/88 px). */
    .wrap-item.mat-mdc-list-item { height: auto; padding-top: 8px; padding-bottom: 8px; }
    .wrap-item .wrap-text.mdc-list-item__primary-text, .wrap-item .wrap-text.mat-mdc-list-item-line {
      white-space: normal; overflow: visible; text-overflow: clip; height: auto; overflow-wrap: anywhere;
    }
    .chess-identities { font-size: 0.75rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    /* Materials Grundlinien-Stütze gäbe vor dem Flex-Kasten (.rh-dots) eine leere Zeile. */
    .wrap-item .chess-identities.mat-mdc-list-item-line::before { display: none; }
    .section-title { margin: 8px 1rem 0; font-size: 0.95rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .themes { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .theme + .theme::before { content: ', '; }
    .item-action { display: flex; align-items: center; height: 100%; }
    .status { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .st { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; vertical-align: top; }
    .st mat-icon { flex: none; font-size: 16px; width: 16px; height: 16px; }
    .st > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .status.solved { color: var(--rh-success); }
    .status.failed { color: var(--rh-error); }
    .when { font-size: 0.72rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .unseen { background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent); border-radius: 6px; }
    @media (max-width: 768px) {
      .friends-container { padding: 0.75rem; }
      h1 { font-size: 1.4rem; }
    }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6). */
    @media (max-width: 768px) and (max-height: 720px) {
      .friends-container { padding-top: 8px; }
      .friends-container > h1 { margin-bottom: 8px; }
    }
  `]
})
export class FriendsComponent implements OnInit {
  friends: Friend[] = [];
  requests: FriendRequest[] = [];
  /** 0 = Freunde, 1 = Anfragen, 2 = Herausforderungen. Aus `?tab=` vorbelegt. */
  tabIndex = 0;
  /** Aus `?request=` — die Anfrage, die die Benachrichtigung meinte. */
  highlightRequestId: number | null = null;
  private highlightPending = false;
  sentRequests: SentFriendRequest[] = [];
  searchResults: UserSearchResult[] = [];
  /** Rückmeldung statt Treffern: Eingabe zu kurz oder niemand gefunden. */
  searchNote: 'short' | 'none' | null = null;
  incoming: IncomingChallenge[] = [];
  outgoing: OutgoingChallenge[] = [];
  /** Ladefehler je Liste (G3-006): dann steht dort app-load-error statt des Leerzustands „keine …“. */
  sentError: unknown = null;
  incomingError: unknown = null;
  outgoingError: unknown = null;
  revengeNotifications: RevengeNotification[] = [];
  searchQuery = '';
  loading = true;

  private destroyRef = inject(DestroyRef);
  private confirm = inject(ConfirmService);
  // Such-Trigger über switchMap: ein neuer Suchlauf bricht den vorigen ab, damit eine
  // langsamere ältere Antwort nicht ein neueres Ergebnis überschreibt (Out-of-order-Race).
  private searchTrigger = new Subject<string>();

  constructor(
    private friendsService: FriendsService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private router: Router,
    private challenge: ChallengeService,
    private revenge: RevengeService,
    private notif: InAppNotificationService,
    private route: ActivatedRoute
  ) {}

  ngOnInit(): void {
    this.searchTrigger.pipe(
      switchMap(q => this.friendsService.search(q).pipe(
        catchError(() => { this.snackbar.info(this.translate.instant('friends.errors.search')); return of(null); })
      )),
      tap(r => { if (r) { this.searchResults = r; this.searchNote = r.length ? null : 'none'; } }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe();
    // Neue Benachrichtigung (z. B. Anfrage angenommen) → Listen still nachladen (ohne Spinner-Flackern).
    this.notif.arrived$.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => this.loadData(true));
    this.applyDeepLink();
    this.loadData();
  }

  /**
   * Die Benachrichtigung zu einer Freundschaftsanfrage verlinkt auf `?tab=requests&request=<id>`.
   * Ohne das landete man auf der Freundesliste — die Anfrage steht aber auf einem anderen Tab, und
   * man musste sie dort selbst suchen.
   */
  private applyDeepLink(): void {
    const params = this.route.snapshot.queryParamMap;
    const tab = params.get('tab');
    if (tab === 'requests') this.tabIndex = 1;
    else if (tab === 'challenges') this.tabIndex = 2;

    const request = Number(params.get('request'));
    if (request > 0) {
      this.highlightRequestId = request;
      this.highlightPending = true;
    }
  }

  /**
   * Nach dem Laden pruefen, ob es die angesteuerte Anfrage ueberhaupt noch gibt. Eine schon
   * beantwortete Anfrage laesst die Seite sonst wortlos leer wirken.
   */
  private resolveHighlight(): void {
    if (!this.highlightPending || this.highlightRequestId === null) return;
    this.highlightPending = false;

    const target = this.requests.find(r => r.friendshipId === this.highlightRequestId);
    if (!target) {
      this.highlightRequestId = null;
      this.snackbar.info(this.translate.instant('friends.requests.gone'));
      return;
    }
    // Erst nach dem Rendern scrollen — vorher gibt es die Zeile noch nicht.
    setTimeout(() => document
      .querySelector(`[data-request-id="${target.friendshipId}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  loadData(quiet = false): void {
    if (!quiet) this.loading = true;
    this.friendsService.getFriends().subscribe({
      next: f => { this.friends = f; this.loading = false; },
      error: () => { this.loading = false; this.snackbar.info(this.translate.instant('friends.errors.loadFriends')); }
    });
    this.friendsService.getRequests().subscribe({
      next: r => { this.requests = r; this.resolveHighlight(); },
      error: () => this.snackbar.info(this.translate.instant('friends.errors.loadRequests'))
    });
    this.loadSentRequests();
    this.loadChallenges();
  }

  loadSentRequests(): void {
    this.friendsService.getSentRequests().subscribe({
      next: r => { this.sentRequests = r; this.sentError = null; },
      error: err => this.sentError = err ?? true,
    });
  }

  loadChallenges(): void {
    // getIncoming() aktualisiert dabei den Navbar-Badge-Zähler.
    this.challenge.getIncoming().subscribe({
      next: c => { this.incoming = c; this.incomingError = null; },
      error: err => this.incomingError = err ?? true,
    });
    this.challenge.getOutgoing().subscribe({
      next: c => { this.outgoing = c; this.outgoingError = null; },
      error: err => this.outgoingError = err ?? true,
    });
    // Revanche-Benachrichtigungen laden und (da der User sie jetzt sieht) als gelesen markieren → Badge leert sich.
    // Flach via switchMap statt verschachteltem subscribe (kein subscribe-in-subscribe).
    this.revenge.getNotifications().pipe(
      tap(n => this.revengeNotifications = n),
      switchMap(n => n.some(x => !x.seen) ? this.revenge.markSeen().pipe(catchError(() => of(null))) : of(null)),
      catchError(() => of(null)),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe();
  }

  /** Eingehende Challenge lösen: zum passenden Solver navigieren (Standard- vs. Buch-Puzzle),
   *  challengeId mitgeben → Resolve nach dem Versuch. */
  solveChallenge(c: IncomingChallenge): void {
    const path = c.source === 'Book' ? ['/puzzles/book', c.puzzleId] : ['/puzzles', c.puzzleId];
    this.router.navigate(path, { queryParams: { challengeId: c.id } });
  }

  themeList(themes: string | null): string[] {
    return puzzleThemeList(themes);
  }

  search(): void {
    this.searchNote = null;
    if (this.searchQuery.trim().length < 2) {
      this.searchResults = [];
      this.searchNote = 'short';
      return;
    }
    this.searchTrigger.next(this.searchQuery);
  }

  /** Wie stehe ich zu diesem Treffer? Nur bei `none` ergibt eine Anfrage Sinn. */
  relationTo(userId: number): 'friend' | 'sent' | 'incoming' | 'none' {
    if (this.friends.some(f => f.userId === userId)) return 'friend';
    if (this.sentRequests.some(r => r.addresseeId === userId)) return 'sent';
    return this.requests.some(r => r.requesterId === userId) ? 'incoming' : 'none';
  }

  acceptFrom(userId: number): void {
    const req = this.requests.find(r => r.requesterId === userId);
    if (req) this.acceptRequest(req.friendshipId);
  }

  sendRequest(userId: number): void {
    this.friendsService.sendRequest(userId).subscribe({
      next: () => { this.snackbar.success(this.translate.instant('friends.requestSent')); this.loadData(true); },
      error: (err) => this.snackbar.info(apiErrorText(err, this.translate, 'friends.errors.sendRequest'))
    });
  }

  acceptRequest(id: number): void {
    this.friendsService.accept(id).subscribe({
      next: () => this.loadData(),
      error: () => this.snackbar.info(this.translate.instant('friends.errors.acceptRequest'))
    });
  }

  declineRequest(id: number): void {
    this.friendsService.decline(id).subscribe({
      next: () => this.loadData(),
      error: () => this.snackbar.info(this.translate.instant('friends.errors.declineRequest'))
    });
  }

  /** Freundschaft beenden — erst nach Rückfrage (F5-016): zurück geht es nur über eine neue Anfrage,
   *  die der andere wieder annehmen muss. */
  removeFriend(friend: Friend): void {
    this.confirm.ask('friends.removeConfirm', { name: friend.username }, { confirm: this.translate.instant('common.remove') }).subscribe(ok => {
      if (!ok) return;
      this.friendsService.remove(friend.friendshipId).subscribe({
        next: () => this.loadData(),
        error: () => this.snackbar.info(this.translate.instant('friends.errors.removeFriend'))
      });
    });
  }

  /** Eine von mir gesendete, noch ausstehende Anfrage zurückziehen (löscht die Pending-Friendship). */
  withdrawRequest(id: number): void {
    this.friendsService.remove(id).subscribe({
      next: () => { this.snackbar.success(this.translate.instant('friends.requests.withdrawn')); this.loadData(); },
      error: () => this.snackbar.info(this.translate.instant('friends.errors.withdrawRequest'))
    });
  }

  getChessIdentities(user: UserSearchResult | Friend): string[] {
    const parts: string[] = [];
    if (user.chessComUsername) parts.push(`chess.com: ${user.chessComUsername}`);
    if (user.lichessUsername) parts.push(`Lichess: ${user.lichessUsername}`);
    if (user.fideId) parts.push(`FIDE: ${user.fideId}`);
    if (user.chessResultsId) parts.push(`CR: ${user.chessResultsId}`);
    return parts;
  }
}
