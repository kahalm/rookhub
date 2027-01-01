import { Component, OnInit, inject, ChangeDetectionStrategy, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, switchMap } from 'rxjs/operators';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatInputModule } from '@angular/material/input';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatChipsModule } from '@angular/material/chips';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CatalogService, CatalogItem, CatalogRequest, CatalogGrants, CatalogGrantUser } from './catalog.service';
import { AuthService } from '../../core/auth.service';
import { AdminService, GroupOption } from '../../core/admin.service';
import { FriendsService } from '../../core/friends.service';
import { UserSearchResult } from '../../core/models';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';

/** Videolänge als Schlüssel + Werte: unter einer Stunde „45 min“, sonst „3 h 20 min“ bzw. glatt „2 h“. */
export interface VideoDuration { key: 'catalog.videoMin' | 'catalog.videoH' | 'common.durationHourMin'; h: number; m: number; }

/** Auf ganze Minuten gerundet (mindestens 1); ohne Video null. Erst runden, dann teilen — sonst stünde „0 h 60 min“ da. */
export function videoDuration(seconds: number | null | undefined): VideoDuration | null {
  if (!seconds || seconds <= 0) return null;
  const total = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return { key: h === 0 ? 'catalog.videoMin' : m === 0 ? 'catalog.videoH' : 'common.durationHourMin', h, m };
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-catalog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule,
    MatSelectModule, MatInputModule, IconLabelDirective, MatChipsModule, TranslatePipe, LoadErrorComponent,
  ],
  template: `
  <div class="catalog">
    <h1>{{ 'catalog.title' | translate }}</h1>

    <!-- Viewer: freigegebene Liste -->
    <mat-card>
      <h2>{{ 'catalog.listTitle' | translate }}</h2>
      @if (loading) {
        <p class="empty">…</p>
      } @else if (loadError) {
        <app-load-error (retry)="loadList()" />
      } @else if (items.length === 0) {
        <!-- UI-Sweep z1 (z1-rk-catalog-leer): Leerzustand mit Erklärung, wer freigibt, und einem Weg weiter. -->
        <div class="catalog-empty">
          <p class="catalog-empty-text">{{ 'catalog.empty' | translate }} {{ 'catalog.emptyHint' | translate }}</p>
          <a [matButton]="isAdmin && adminOpen ? 'outlined' : 'filled'" routerLink="/courses">{{ 'catalog.toCourses' | translate }}</a>
        </div>
      } @else {
        <div class="item-list">
          @for (i of items; track i.itemType + i.itemId) {
            <div class="item-row">
              <mat-icon class="type-icon">{{ i.itemType === 'course' ? 'menu_book' : 'account_tree' }}</mat-icon>
              <span class="item-name">{{ i.name }}</span>
              <!-- Wie viel Video der Kurs mitbringt (die Videos, die der Besitzer dazu gesichert hat). -->
              @if (videoDuration(i.videoSeconds); as v) {
                <span class="item-video" [attr.title]="(i.videoCount === 1 ? 'catalog.videosOne' : 'catalog.videos') | translate:{ count: i.videoCount }">
                  <mat-icon aria-hidden="true">smart_display</mat-icon>
                  <span class="sr-only">{{ (i.videoCount === 1 ? 'catalog.videosOne' : 'catalog.videos') | translate:{ count: i.videoCount } }},</span>
                  <span>{{ v.key | translate:{ h: v.h, m: v.m } }}</span>
                </span>
              }
              <span class="item-owner">{{ i.ownerName }}</span>
              @switch (i.status) {
                @case ('shared') {
                  @if (i.itemType === 'course') {
                    <a mat-stroked-button [routerLink]="['/courses', i.itemId, 'sequential']">
                      <mat-icon>play_arrow</mat-icon> {{ 'catalog.open' | translate }}
                    </a>
                  } @else {
                    <a mat-stroked-button [routerLink]="['/repertoires', i.itemId]">
                      <mat-icon>play_arrow</mat-icon> {{ 'catalog.open' | translate }}
                    </a>
                  }
                }
                @case ('pending') {
                  <span class="pending"><mat-icon aria-hidden="true">hourglass_top</mat-icon><span>{{ 'catalog.pending' | translate }}</span></span>
                }
                @default {
                  <button mat-flat-button color="primary" (click)="requestItem(i)" [disabled]="busyItem === (i.itemType + i.itemId)">
                    <mat-icon>send</mat-icon> {{ 'catalog.request' | translate }}
                  </button>
                }
              }
            </div>
          }
        </div>
      }
    </mat-card>

    <!-- Besitzer/Admin: Freigaben + offene Anforderungen -->
    <!-- UI-Sweep 2026-10-11 (d2-rk-catalog-freigaben-zuerst): die Liste ist die Hauptsache und steht oben; die
         Freigabe-Verwaltung liegt zugeklappt darunter (Kopfzeile mit Zählern), aufgeklappt nur bei offenen Anforderungen. -->
    @if (isAdmin) {
      <mat-card class="admin-card">
        <h2 class="admin-head"><button type="button" class="admin-toggle" (click)="adminOpen = !adminOpen" [attr.aria-expanded]="adminOpen">
          <span class="admin-toggle-text">
            {{ 'catalog.admin.manageTitle' | translate }}
            <span class="admin-summary">· {{ (grantUsers.length === 1 ? 'catalog.admin.summaryUsersOne' : 'catalog.admin.summaryUsers') | translate:{ count: grantUsers.length } }}
              · {{ 'catalog.admin.summaryOpen' | translate:{ count: requests.length } }}</span>
          </span>
          <mat-icon>{{ adminOpen ? 'expand_less' : 'expand_more' }}</mat-icon>
        </button></h2>
        @if (adminOpen) {
        <h3>{{ 'catalog.admin.grantsTitle' | translate }}</h3>
        <p class="hint">{{ 'catalog.admin.grantsHint' | translate }}</p>

        <!-- User wie bei „Freunde" suchen (Name, Anzeigename, chess.com, lichess, FIDE, CR) statt einer langen Auswahlliste. -->
        <h4>{{ 'catalog.admin.grantedUsers' | translate }}</h4>
        @if (grantUsers.length === 0) {
          <p class="muted-line">{{ 'catalog.admin.noGrantedUsers' | translate }}</p>
        } @else {
          <mat-chip-set class="granted-users">
            @for (u of grantUsers; track u.userId) {
              <mat-chip (removed)="removeUser(u.userId)">
                {{ u.username }}@if (u.displayName) { <span class="chip-sub">· {{ u.displayName }}</span> }
                <button matChipRemove [attr.aria-label]="'common.remove' | translate"><mat-icon>cancel</mat-icon></button>
              </mat-chip>
            }
          </mat-chip-set>
        }
        <div class="user-search">
          <mat-form-field appearance="outline" class="search-field">
            <mat-label>{{ 'friends.searchUsers' | translate }}</mat-label>
            <mat-icon matPrefix>search</mat-icon>
            <input matInput [(ngModel)]="searchQuery" (ngModelChange)="searchInput.next($event)" (keyup.enter)="search()">
          </mat-form-field>
          <button mat-stroked-button (click)="search()" [disabled]="searchQuery.trim().length < 2">{{ 'common.search' | translate }}</button>
        </div>
        <p class="muted-line search-hint">{{ 'catalog.admin.searchHint' | translate }}</p>
        @if (searched) {
          @if (searchResults.length === 0) {
            <p class="muted-line">{{ 'catalog.admin.noResults' | translate }}</p>
          } @else {
            <div class="search-results">
              @for (u of searchResults; track u.userId) {
                <div class="search-row">
                  <span class="search-text">
                    <strong>{{ u.username }}</strong>
                    @if (u.displayName) { <span class="sub">{{ u.displayName }}</span> }
                    @if (chessIdentities(u)) { <span class="sub ids">{{ chessIdentities(u) }}</span> }
                  </span>
                  @if (isGranted(u.userId)) {
                    <mat-icon class="granted-mark">check_circle</mat-icon>
                  } @else {
                    <button mat-icon-button (click)="addUser(u)" [appIconLabel]="'catalog.admin.add' | translate">
                      <mat-icon>person_add</mat-icon>
                    </button>
                  }
                </div>
              }
            </div>
          }
        }

        <div class="grant-selects">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'catalog.admin.groups' | translate }}</mat-label>
            <mat-select multiple [(ngModel)]="grantGroupIds">
              @for (g of groups; track g.id) { <mat-option [value]="g.id">{{ g.isEveryone ? ('ebooks.visibility.everyone' | translate) : g.name }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <button [matButton]="requests.length > 0 ? 'outlined' : 'filled'" (click)="saveGrants()" [disabled]="savingGrants || !grantsLoaded">
            <mat-icon>save</mat-icon> {{ 'common.save' | translate }}
          </button>
        </div>

        <h3>{{ 'catalog.admin.requestsTitle' | translate }}</h3>
        @if (requests.length === 0) {
          <p class="muted-line">{{ 'catalog.admin.noRequests' | translate }}</p>
        } @else {
          <div class="req-list">
            @for (r of requests; track r.id) {
              <div class="req-row">
                <span class="req-text">
                  <strong>{{ r.requesterName }}</strong>
                  {{ (r.itemType === 'course' ? 'catalog.type.course' : 'catalog.type.repertoire') | translate }}:
                  {{ r.itemName }}
                </span>
                <span class="req-actions">
                  <button mat-flat-button color="primary" (click)="approve(r)" [disabled]="busyId === r.id">
                    <mat-icon>check</mat-icon> {{ 'catalog.admin.approve' | translate }}
                  </button>
                  <button mat-stroked-button (click)="decline(r)" [disabled]="busyId === r.id">
                    <mat-icon>close</mat-icon> {{ 'catalog.admin.decline' | translate }}
                  </button>
                </span>
              </div>
            }
          </div>
        }
        }
      </mat-card>
    }
  </div>
  `,
  styles: [`
    .catalog { max-width: 900px; margin: 24px auto; padding: 0 16px; }
    /* UI-Sweep 2026-10-11 (r2-rp-catalog-padding): die Karten trugen kein mat-card-content — Inhalt stand bündig
       an der Kartenkante. 16 px Polster wie überall; oben übernimmt der h2-Abstand. */
    .catalog > mat-card { padding: 0 16px 16px; }
    h2 { margin: 16px 0 8px; }
    .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 0 0 8px; }
    .empty { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-style: italic; }
    .catalog-empty { padding: 0 0 4px; }
    .catalog-empty-text { margin: 0 0 12px; max-width: 75ch; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    h3 { margin: 16px 0 8px; font-size: 1.1rem; }
    h4 { margin: 12px 0 6px; font-size: 1rem; }
    .granted-users { display: block; margin-bottom: 8px; }
    .chip-sub { color: var(--mat-sys-on-surface-variant); font-weight: 400; margin-left: 4px; }
    .user-search { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .user-search .search-field { flex: 1; min-width: 220px; margin-bottom: -1.25em; }
    .search-results { display: flex; flex-direction: column; gap: 4px; margin: 12px 0; }
    .search-row { display: flex; align-items: center; gap: 12px; padding: 4px 10px;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 8px; }
    .search-text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; column-gap: 8px; align-items: baseline; }
    .search-text .sub { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: .85rem; }
    .search-text .ids { flex-basis: 100%; }
    .granted-mark { color: var(--mat-sys-primary, #2e7d32); margin: 0 8px; }
    .grant-selects { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .grant-selects mat-form-field { min-width: 220px; }
    .admin-card { margin-top: 16px; }
    .catalog > mat-card.admin-card { padding: 0 16px; }
    .admin-card > :last-child:not(.admin-head) { margin-bottom: 16px; }
    .admin-head { margin: 0; }
    .admin-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;
      padding: 12px 0; background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .admin-toggle:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; border-radius: 4px; }
    .admin-summary { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-left: 4px; font-size: 1rem; font-weight: 400; }
    .muted-line { margin: 4px 0 8px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 0.9rem; }
    .req-list, .item-list { display: flex; flex-direction: column; gap: 6px; }
    .req-row, .item-row { display: flex; align-items: center; gap: 12px; padding: 8px 10px;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 8px; }
    .req-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .req-actions { display: flex; flex-wrap: wrap; gap: 8px; flex: none; }
    .item-name { flex: 1; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
    .item-owner { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); font-size: 0.85rem; }
    .type-icon { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .item-video { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-size: 0.85rem;
      color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .item-video mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .pending { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; font-size: 0.85rem; white-space: nowrap;
      color: var(--mat-sys-on-surface-variant); background: color-mix(in srgb, currentColor 10%, transparent); }
    .pending mat-icon { font-size: 16px; width: 16px; height: 16px; }
    :host-context(html.eink) .pending { border: 1px solid currentColor; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    /* Gleich hohe Zeilen (das Abzeichen ist niedriger als der Knopf) und gemeinsame Spalten über alle Zeilen; ohne subgrid
       (Chromium vor 117, Boox) bleibt je Zeile ein eigener Flex-Kasten. */
    @media (min-width: 600px) {
      .item-row { min-height: 58px; box-sizing: border-box; }
      :host-context(html.eink) .item-row { min-height: 60px; }   /* dickerer Rahmen */
      @supports (grid-template-columns: subgrid) {
        .item-list { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto; gap: 6px 12px; }   /* auto: Rahmen und Polster der Zeile zählen zur Symbolspalte */
        .item-row { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
        .item-video { grid-column: 3; }
        .item-owner { grid-column: 4; }
        .item-row > a, .item-row > button, .item-row > .pending { grid-column: 5; justify-self: end; }
      }
    }
    /* Am Handy steht der Name in einer eigenen Zeile (umbrechend); darunter links Videolänge und Besitzer untereinander,
       rechts der Knopf — neben vier Angaben bliebe sonst kein Platz für den Namen, und der Knopf spränge je nach Länge
       der Angaben in eine dritte Zeile. */
    @media (max-width: 599px) {
      .item-row { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; column-gap: 12px; row-gap: 2px; }
      .item-name { grid-column: 2 / 4; }
      .item-video { grid-column: 2; grid-row: 2; }
      .item-owner { grid-column: 2; grid-row: 3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .item-name + .item-owner { grid-row: 2 / 4; }
      .item-row > a, .item-row > button, .item-row > .pending { grid-column: 3; grid-row: 2 / 4; justify-self: end; }
      .req-row { flex-wrap: wrap; }
      .req-text, .req-actions { flex: 1 1 100%; }
    }
    /* Sehr schmal: der Knopf bekommt seine eigene Zeile, sonst reicht der Platz nicht für die Videolänge. */
    @media (max-width: 359px) {
      .item-row > a, .item-row > button, .item-row > .pending { grid-column: 2 / 4; grid-row: 4; margin-top: 4px; }
    }
    mat-chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
  `],
})
export class CatalogComponent implements OnInit {
  private svc = inject(CatalogService);
  private auth = inject(AuthService);
  private adminService = inject(AdminService);
  private friends = inject(FriendsService);
  private destroyRef = inject(DestroyRef);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);

  isAdmin = false;
  /** Freigabe-Verwaltung aufgeklappt? Zu Beginn zu; offene Anforderungen klappen sie auf. */
  adminOpen = false;
  loading = true;
  /** Laden der Liste gescheitert — sonst saehe sie aus wie „nichts freigegeben". */
  loadError = false;
  items: CatalogItem[] = [];
  readonly videoDuration = videoDuration;
  requests: CatalogRequest[] = [];
  groups: GroupOption[] = [];
  /** Freigegebene User mit Namen — Quelle der Wahrheit fürs Speichern (userIds werden daraus gebildet). */
  grantUsers: CatalogGrantUser[] = [];
  grantGroupIds: number[] = [];
  /** Erst nach erfolgreichem Laden true — setGrants ERSETZT alle Freigaben; ein Speichern auf dem leeren
   *  Stand nach einem Ladefehler entzöge sonst allen Nutzern und Gruppen den Katalog. */
  grantsLoaded = false;
  savingGrants = false;
  busyId: number | null = null;
  busyItem: string | null = null;
  searchQuery = '';
  searchResults: UserSearchResult[] = [];
  /** Erst nach einer Suche true — sonst stünde „Keine Treffer" schon vor der ersten Eingabe da. */
  searched = false;
  readonly searchInput = new Subject<string>();
  private searchNow = new Subject<string>();

  ngOnInit(): void {
    // Besitzer ist, wer catalog.manage hat (Admins immer) — wie der Server seit F5-005.
    this.isAdmin = this.auth.has('catalog.manage');
    this.loadList();
    if (this.isAdmin) {
      this.svc.getGrants().subscribe({
        next: g => { this.applyGrants(g); this.grantsLoaded = true; },
        error: () => this.snackbar.info(this.translate.instant('common.error')),
      });
      // Offene Anforderungen sind eine Aufgabe → dann die Verwaltung gleich aufgeklappt zeigen.
      this.svc.getRequests().subscribe(r => { this.requests = r; if (r.length > 0) this.adminOpen = true; });
      // Nur die Auswahl (Id + Name) — die volle Liste verlangt groups.manage, Katalog-Besitzer haben catalog.manage.
      this.adminService.getGroupOptions().subscribe(g => this.groups = g);
      // Tippen sucht nach kurzer Pause, Enter/Knopf sofort; switchMap verwirft überholte Antworten.
      this.searchInput.pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
        .subscribe(q => this.searchNow.next(q));
      this.searchNow.pipe(
        switchMap(q => {
          const t = q.trim();
          if (t.length < 2) return of(null);
          return this.friends.search(t).pipe(catchError(() => {
            this.snackbar.info(this.translate.instant('common.error')); return of(null);
          }));
        }),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe(r => {
        if (r) { this.searchResults = r; this.searched = true; }
        else { this.searchResults = []; this.searched = false; }
      });
    }
  }

  search(): void {
    if (this.searchQuery.trim().length < 2) return;
    this.searchNow.next(this.searchQuery);
  }

  isGranted(userId: number): boolean {
    return this.grantUsers.some(u => u.userId === userId);
  }

  addUser(u: UserSearchResult): void {
    if (this.isGranted(u.userId)) return;
    this.grantUsers = [...this.grantUsers, { userId: u.userId, username: u.username, displayName: u.displayName }]
      .sort((a, b) => a.username.localeCompare(b.username));
  }

  removeUser(userId: number): void {
    this.grantUsers = this.grantUsers.filter(u => u.userId !== userId);
  }

  chessIdentities(u: UserSearchResult): string {
    const parts: string[] = [];
    if (u.chessComUsername) parts.push(`chess.com: ${u.chessComUsername}`);
    if (u.lichessUsername) parts.push(`Lichess: ${u.lichessUsername}`);
    if (u.fideId) parts.push(`FIDE: ${u.fideId}`);
    if (u.chessResultsId) parts.push(`CR: ${u.chessResultsId}`);
    return parts.join(' | ');
  }

  private applyGrants(g: CatalogGrants): void {
    // Ältere Server liefern noch keine Namen — dann wenigstens die Id zeigen statt die Freigabe zu verlieren.
    const named = new Map((g.users ?? []).map(u => [u.userId, u]));
    this.grantUsers = g.userIds.map(id => named.get(id) ?? { userId: id, username: `#${id}`, displayName: null });
    this.grantGroupIds = g.groupIds;
  }

  loadList(): void {
    this.loading = true;
    this.loadError = false;
    this.svc.list().subscribe({
      next: items => { this.items = items; this.loading = false; },
      error: () => { this.items = []; this.loading = false; this.loadError = true; },
    });
  }

  requestItem(i: CatalogItem): void {
    this.busyItem = i.itemType + i.itemId;
    this.svc.request(i.itemType, i.itemId).subscribe({
      next: res => { i.status = (res.status as CatalogItem['status']) || 'pending'; this.busyItem = null;
        this.snackbar.info(this.translate.instant('catalog.requested')); },
      error: () => { this.busyItem = null; this.snackbar.info(this.translate.instant('catalog.requestFailed')); },
    });
  }

  saveGrants(): void {
    if (!this.grantsLoaded || this.savingGrants) return;
    this.savingGrants = true;
    this.svc.setGrants({ userIds: this.grantUsers.map(u => u.userId), groupIds: this.grantGroupIds }).subscribe({
      next: g => { this.applyGrants(g); this.savingGrants = false;
        this.snackbar.info(this.translate.instant('catalog.admin.grantsSaved')); },
      error: () => { this.savingGrants = false; this.snackbar.info(this.translate.instant('common.error')); },
    });
  }

  approve(r: CatalogRequest): void {
    this.busyId = r.id;
    this.svc.approve(r.id).subscribe({
      next: () => { this.requests = this.requests.filter(x => x.id !== r.id); this.busyId = null;
        this.snackbar.info(this.translate.instant('catalog.admin.approved')); this.loadList(); },
      error: () => { this.busyId = null; this.snackbar.info(this.translate.instant('common.error')); },
    });
  }

  decline(r: CatalogRequest): void {
    this.busyId = r.id;
    this.svc.decline(r.id).subscribe({
      next: () => { this.requests = this.requests.filter(x => x.id !== r.id); this.busyId = null; },
      error: () => { this.busyId = null; this.snackbar.info(this.translate.instant('common.error')); },
    });
  }
}
