import { Component, OnInit, ChangeDetectionStrategy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { InAppNotificationService, AppNotification } from '../../core/in-app-notification.service';
import {
  notificationText, notificationIcon, notificationCategory,
  NotificationCategory, NOTIFICATION_CATEGORIES, openNotificationLink,
} from '../../core/notification-text';
import { PushService } from '../../core/push.service';
import { AuthService } from '../../core/auth.service';
import { HandoffService } from '../../core/handoff.service';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { mediaSignal } from '../../shared/layout/wide-media';

const HIDDEN_STORAGE_KEY = 'rookhub_notifications_hidden_categories';

/** Vollständige, paginierte Benachrichtigungs-History (von der Glocke aus „Alle anzeigen"). */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule, FormsModule, MatCardModule, MatIconModule, MatButtonModule, MatChipsModule, MatSlideToggleModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent],
  template: `
    <div class="notif-container">
      <h1>{{ 'notifications.historyTitle' | translate }}</h1>

      @if (loading && items.length === 0) {
        <app-loading-spinner />
      } @else if (loadError && items.length === 0) {
        <app-load-error (retry)="loadMore()" />
      } @else if (items.length === 0) {
        <p class="empty-state">{{ 'notifications.empty' | translate }}</p>
      } @else {
        @if (availableCategories.length > 0) {
          <div class="filter-bar">
            <!-- Am Handy zugeklappt wie bei den gespeicherten Partien (DESIGN 4.6 Nr. 7); ausgeblendete Kategorien bleiben als Chips sichtbar. -->
            @if (narrow()) {
              <button mat-stroked-button type="button" class="filters-toggle" [attr.aria-expanded]="filtersOpen()"
                      [attr.aria-controls]="filtersOpen() ? 'notif-filters' : null" (click)="filtersOpen.set(!filtersOpen())">
                {{ 'games.filtersToggle' | translate }} {{ filtersOpen() ? '▴' : '▾' }}
              </button>
            } @else {
              <span class="filter-label">{{ 'notifications.filter.label' | translate }}</span>
            }
            @if (!narrow() || filtersOpen()) {
            <mat-chip-set id="notif-filters" role="group" [attr.aria-label]="'notifications.filter.label' | translate">
              @for (cat of availableCategories; track cat) {
                <mat-chip class="filter-chip" [class.chip-off]="isHidden(cat)"
                          (click)="toggleCategory(cat)"
                          [attr.aria-pressed]="!isHidden(cat)"
                          [attr.title]="(isHidden(cat) ? 'notifications.filter.showTooltip' : 'notifications.filter.hideTooltip') | translate">
                  <mat-icon matChipAvatar>{{ isHidden(cat) ? 'visibility_off' : 'visibility' }}</mat-icon>
                  {{ ('notifications.category.' + cat) | translate }} ({{ counts[cat] || 0 }})
                </mat-chip>
              }
            </mat-chip-set>
            } @else {
              @for (cat of hiddenCategories; track cat) {
                <button type="button" class="hidden-chip" (click)="toggleCategory(cat)"
                        [attr.title]="'notifications.filter.showTooltip' | translate">
                  <mat-icon aria-hidden="true">visibility_off</mat-icon> {{ ('notifications.category.' + cat) | translate }}
                </button>
              }
            }
            @if (hidden.size > 0 && (!narrow() || filtersOpen())) {
              <button mat-button class="filter-reset" (click)="showAll()">
                {{ 'notifications.filter.showAll' | translate }}
              </button>
            }
          </div>
        }

        @if (visibleItems.length === 0) {
          <p class="empty-state">{{ 'notifications.filter.allHidden' | translate }}</p>
        } @else {
          <mat-card>
            <mat-card-content class="list">
              @for (n of visibleItems; track n.id) {
                <button class="row" [class.unseen]="!n.seen" [class.clickable]="!!n.link" (click)="open(n)">
                  <mat-icon class="row-icon">{{ icon(n) }}</mat-icon>
                  <span class="row-text">{{ text(n) }}</span>
                  <span class="row-date">{{ n.createdAt | date:'short' }}</span>
                </button>
              }
            </mat-card-content>
          </mat-card>
        }

        @if (items.length < total) {
          <div class="more">
            <button mat-stroked-button [disabled]="loading" (click)="loadMore()">
              {{ (loading ? 'common.loading' : 'notifications.loadMore') | translate }}
            </button>
          </div>
        }
        <p class="count">{{ 'notifications.shownOf' | translate:{ shown: visibleItems.length, total: total } }}</p>
      }

      <!-- UI-Sweep 2026-10-11 (d2-rk-notif-push-card): Push-Einstellungen sind Nebensache — unter der Liste; ohne
           verfügbaren Push nur eine leise Zeile statt einer Karte ohne Handlung. -->
      @if (!pushSupported || !pushPublicKey) {
        <p class="push-note">
          <mat-icon>notifications_off</mat-icon>
          {{ (!pushSupported ? 'notifications.push.unsupported' : 'notifications.push.notConfigured') | translate }}
        </p>
      } @else {
        <mat-card class="push-card">
          <mat-card-content>
            <div class="push-head">
              <mat-icon>notifications_active</mat-icon>
              <span class="push-title">{{ 'notifications.push.title' | translate }}</span>
            </div>
            <p class="push-hint">{{ 'notifications.push.hint' | translate }}</p>
            @if (pushDeviceInactive && !pushDenied) {
              <p class="push-hint push-device">{{ 'notifications.push.notOnDevice' | translate }}</p>
            }
            @if (pushDenied) {
              <p class="push-hint push-denied">{{ 'notifications.push.denied' | translate }}</p>
            }
            <div class="push-cats">
              @for (cat of pushCategories; track cat) {
                <mat-slide-toggle color="primary"
                    [checked]="isPushOn(cat)" [disabled]="pushBusy || pushDenied"
                    (change)="togglePush(cat, $event.checked, $event.source)">
                  {{ ('notifications.category.' + cat) | translate }}
                </mat-slide-toggle>
              }
            </div>
          </mat-card-content>
        </mat-card>
      }
    </div>
  `,
  styles: [`
    .notif-container { max-width: 760px; margin: 24px auto; padding: 0 16px; }
    .push-card { margin-top: 16px; }
    .push-note { display: flex; align-items: center; gap: 6px; margin: 16px 0 0; font-size: 0.85rem;
      color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .push-note mat-icon { font-size: 18px; width: 18px; height: 18px; flex: 0 0 auto; }
    .push-head { display: flex; align-items: center; gap: 8px; font-weight: 600; margin-bottom: 6px; }
    .push-hint { font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); margin: 0 0 10px; }
    .push-hint.push-denied { color: var(--rh-error); }
    .push-cats { display: flex; flex-wrap: wrap; gap: 8px 20px; }
    .filter-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin: 0 0 12px; }
    .filter-label { font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .filter-chip { cursor: pointer; user-select: none; }
    .filter-chip.chip-off { opacity: 0.45; text-decoration: line-through; }
    .filters-toggle { min-height: 44px; }
    .hidden-chip { position: relative; display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 2px 10px;
      border: 0; border-radius: 16px; font: inherit; font-size: .8rem; color: inherit; cursor: pointer;
      background: color-mix(in srgb, currentColor 10%, transparent); }
    .hidden-chip::after { content: ''; position: absolute; inset: -6px 0; }   /* Trefferfläche 44 px */
    .hidden-chip mat-icon { width: 18px; height: 18px; font-size: 18px; }
    .filter-reset { min-width: 0; padding: 0 8px; font-size: 0.8rem; }
    .list { display: flex; flex-direction: column; padding: 4px 0; }
    .row { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left;
           background: none; border: none; color: inherit; font: inherit; padding: 10px 12px;
           border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .row:last-child { border-bottom: none; }
    .row.clickable { cursor: pointer; }
    .row.clickable:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .row.unseen { font-weight: 600; }
    .row.unseen .row-icon { color: var(--mat-sys-primary); }
    .row-icon { color: color-mix(in srgb, var(--rh-ink) 45%, transparent); flex: 0 0 auto; }
    .row-text { flex: 1; min-width: 0; line-height: 1.3; overflow-wrap: anywhere; }
    .row-date { flex: 0 0 auto; font-size: 0.78rem; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); white-space: nowrap; }
    /* Am Handy steht der Zeitpunkt als Meta-Zeile unter dem Text, an dessen Kante (Symbol 24 + Abstand 12). */
    @media (max-width: 599.98px) {
      .row { flex-wrap: wrap; row-gap: 2px; }
      .row-text { flex: 1 1 calc(100% - 40px); }
      .row-date { margin-inline-start: 36px; }
    }
    .more { display: flex; justify-content: center; margin: 16px 0 4px; }
    .count { text-align: center; font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
  `]
})
export class NotificationsComponent implements OnInit {
  items: AppNotification[] = [];
  total = 0;
  loading = false;
  /** Ausgeblendete Kategorien (persistiert in localStorage). */
  hidden = new Set<NotificationCategory>();
  narrow = mediaSignal('(max-width: 599.98px)');
  readonly filtersOpen = signal(false);
  private page = 0;
  private readonly pageSize = 30;
  /** Letztes Seiten-Laden gescheitert — bei leerer Liste statt „keine Benachrichtigungen" angezeigt. */
  loadError = false;

  // ----- Push -----
  /** Bereiche im Push-Panel (Admin-Bereich nur für Admins). */
  pushCategories: NotificationCategory[] = [];
  /** VAPID-Key (null = serverseitig nicht konfiguriert). */
  pushPublicKey: string | null = null;
  /** Aktuell für Push aktivierte Bereiche. */
  private pushEnabled = new Set<NotificationCategory>();
  pushBusy = false;
  /** Bereiche sind am Konto an, aber dieses Gerät hat kein Abo (nach Ab-/Anmelden, neues Gerät) und ohne erteilte
   *  Berechtigung lässt es sich nicht still anlegen (Codereview F3-008). */
  pushDeviceInactive = false;

  constructor(
    private notif: InAppNotificationService,
    private translate: TranslateService,
    private router: Router,
    private push: PushService,
    private auth: AuthService,
    private snackbar: SnackbarService,
    private handoff: HandoffService,
  ) {
    this.hidden = readHiddenCategories();
    // „admin"-Bereich (neue Registrierungen) nur für die Nutzerverwaltung anbieten — wie der Server seit F5-005.
    this.pushCategories = NOTIFICATION_CATEGORIES.filter(c => c !== 'admin' || this.auth.has('users.manage'));
  }

  ngOnInit(): void {
    this.loadMore();
    if (this.pushSupported) this.push.getConfig().subscribe({
      next: cfg => {
        this.pushPublicKey = cfg.publicKey;
        this.pushEnabled = new Set(cfg.enabledCategories as NotificationCategory[]);
        if (this.pushEnabled.size > 0) void this.ensureDeviceSubscribed();
      },
      error: () => {},
    });
  }

  /** Die Push-Bereiche gehören dem KONTO, das Abo dem GERÄT: Abmelden löscht das Abo, die Bereiche bleiben. Sind
   *  Bereiche an, meldet die Seite das Gerät still (wieder) an — mit schon erteilter Berechtigung; sonst zeigt sie
   *  „auf diesem Gerät nicht aktiv“ (Codereview F3-008). */
  private async ensureDeviceSubscribed(): Promise<void> {
    if (!this.pushPublicKey) return;
    if (this.push.permissionGranted) {
      try { await this.push.ensureSubscribed(this.pushPublicKey); this.pushDeviceInactive = false; return; }
      catch { /* unten: Hinweis */ }
    }
    this.pushDeviceInactive = true;
  }

  get pushSupported(): boolean { return this.push.supported; }
  get pushDenied(): boolean { return this.push.permissionDenied; }
  isPushOn(cat: NotificationCategory): boolean { return this.pushEnabled.has(cat); }

  /** Einen Bereich für Push ein-/ausschalten: beim ersten Aktivieren Browser-Berechtigung anfordern +
   *  Subscription anlegen; beim Deaktivieren des letzten Bereichs die Subscription wieder abmelden.
   *  `toggle` ist der geklickte Schalter: er hat sich schon selbst umgestellt, und `[checked]` schreibt
   *  einen UNVERAENDERTEN Wert nicht zurueck — nach einem Fehler (Berechtigung weggeklickt, Server
   *  4xx/5xx) oder abweichender Server-Antwort stuende er sonst falsch. Daher am Ende explizit angleichen. */
  async togglePush(cat: NotificationCategory, checked: boolean, toggle?: { checked: boolean }): Promise<void> {
    if (this.pushBusy || !this.pushPublicKey) { if (toggle) toggle.checked = this.isPushOn(cat); return; }
    const next = new Set(this.pushEnabled);
    if (checked) next.add(cat); else next.delete(cat);
    this.pushBusy = true;
    try {
      if (checked) {
        // Aktivieren → Berechtigung + Subscription (kann bei Ablehnung werfen). Auch wenn schon Bereiche an sind: das
        // Gerät kann nach Ab-/Anmelden ohne Abo sein (F3-008); ensureSubscribed nimmt ein vorhandenes Abo wieder.
        await this.push.ensureSubscribed(this.pushPublicKey);
        this.pushDeviceInactive = false;
      }
      const eff = await this.push.setPreferences([...next]).toPromise();
      this.pushEnabled = new Set((eff?.categories ?? [...next]) as NotificationCategory[]);
      if (this.pushEnabled.size === 0) await this.push.removeSubscription();
    } catch {
      this.snackbar.warn(this.translate.instant('notifications.push.enableError'));
    } finally {
      this.pushBusy = false;
      if (toggle) toggle.checked = this.isPushOn(cat);
    }
  }

  /** Nur Kategorien anzeigen, für die wir tatsächlich Einträge geladen haben. */
  get availableCategories(): NotificationCategory[] {
    const seen = new Set<NotificationCategory>();
    for (const n of this.items) seen.add(notificationCategory(n.type));
    return NOTIFICATION_CATEGORIES.filter(c => seen.has(c));
  }

  get hiddenCategories(): NotificationCategory[] { return this.availableCategories.filter(c => this.hidden.has(c)); }

  /** Aktuell sichtbare Einträge (nach Kategoriefilter). */
  get visibleItems(): AppNotification[] {
    if (this.hidden.size === 0) return this.items;
    return this.items.filter(n => !this.hidden.has(notificationCategory(n.type)));
  }

  /** Zähler je Kategorie über die geladenen Einträge (für die Chip-Klammer). */
  get counts(): Record<NotificationCategory, number> {
    const c: Record<NotificationCategory, number> = {
      courses: 0, friends: 0, puzzles: 0, messages: 0, tournaments: 0, admin: 0, other: 0,
    };
    for (const n of this.items) c[notificationCategory(n.type)]++;
    return c;
  }

  isHidden(cat: NotificationCategory): boolean { return this.hidden.has(cat); }

  toggleCategory(cat: NotificationCategory): void {
    if (this.hidden.has(cat)) this.hidden.delete(cat); else this.hidden.add(cat);
    persistHiddenCategories(this.hidden);
  }

  showAll(): void {
    this.hidden.clear();
    persistHiddenCategories(this.hidden);
  }

  loadMore(): void {
    this.loading = true;
    this.loadError = false;
    this.notif.history(this.page + 1, this.pageSize).subscribe({
      next: res => {
        this.items = [...this.items, ...res.items];
        this.total = res.total;
        this.page++;
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.loadError = true;
        // „Mehr laden" geklickt und gescheitert: Liste bleibt stehen, aber nicht still.
        if (this.items.length > 0) this.snackbar.warn(this.translate.instant('common.loadFailed'));
      },
    });
  }

  open(n: AppNotification): void {
    if (!n.seen) { this.notif.markSeen(n.id).subscribe({ error: () => {} }); n.seen = true; }
    openNotificationLink(this.router, n.link, this.handoff);
  }

  text(n: AppNotification): string { return notificationText(this.translate, n); }
  icon(n: AppNotification): string { return notificationIcon(n); }
}

/** Liest die zuletzt ausgeblendeten Kategorien aus localStorage (still, wenn kaputt/nicht vorhanden). */
export function readHiddenCategories(): Set<NotificationCategory> {
  try {
    const raw = localStorage.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    const valid = new Set<NotificationCategory>(NOTIFICATION_CATEGORIES);
    return new Set(arr.filter((x): x is NotificationCategory => typeof x === 'string' && valid.has(x as NotificationCategory)));
  } catch { return new Set(); }
}

/** Schreibt den ausgeblendeten Zustand zurück; Fehler still schlucken (Storage voll / Safari-Private-Mode). */
export function persistHiddenCategories(hidden: Set<NotificationCategory>): void {
  try { localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify([...hidden])); } catch { /* ignore */ }
}
