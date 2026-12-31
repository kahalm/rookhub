import { ChangeDetectorRef, DestroyRef, Directive, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { Observable, Subject, catchError, debounceTime, distinctUntilChanged, forkJoin, of, switchMap } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FriendsService } from '../../core/friends.service';
import { Friend, UserSearchResult } from '../../core/models';
import { SnackbarService } from '../../core/snackbar.service';

/** Nutzer, mit dem das Objekt bereits geteilt ist (identisch für Kurs- und Repertoire-Freigaben). */
export interface ShareRecipient {
  userId: number;
  username: string;
  displayName: string | null;
  sharedAt: string;
}

/** Ein vom Server übersprungener Empfänger (`CourseShareSkipDto`/`RepertoireShareSkipDto`), z. B. `not_friends`. */
export interface ShareSkip {
  userId: number;
  reason: string;
}

/** Antwort eines Batch-Teilens: wie viele gingen durch, wer wurde übersprungen. */
export interface ShareBatchResult {
  shared: number;
  skipped?: ShareSkip[];
}

/**
 * Bausteine des Teilen-Dialogs (Kurs/Repertoire/…): Multi-Select über die Freundesliste plus
 * Liste der bereits belieferten Nutzer mit Zurücknehmen-Knopf.
 *
 * FALLE: Template UND Styles liegen bewusst als exportierte Konstanten hier — jede konkrete
 * Dialog-Klasse (Kurs, Repertoire) referenziert sie in ihrem @Component. Wer stattdessen das
 * Markup kopiert, pflegt jede UI-Änderung doppelt; genau so sind die beiden Dialoge früher
 * auseinandergedriftet. Die i18n-Keys unterscheiden sich nur im Namensraum (`i18nPrefix`),
 * die Unterschlüssel (hint/sharedWith/…) heißen in allen Namensräumen gleich; den kurzen Titel nennt `titleKey`,
 * der Name des geteilten Objekts steht als Unterzeile darunter.
 */
export const SHARE_DIALOG_IMPORTS = [
  CommonModule, MatDialogModule, MatButtonModule, MatIconModule, MatCheckboxModule, MatSlideToggleModule,
  MatProgressSpinnerModule, IconLabelDirective, TranslatePipe,
];

export const SHARE_DIALOG_TEMPLATE = `
    <h2 mat-dialog-title>{{ titleKey | translate }}</h2>
    <mat-dialog-content>
      <p class="subtitle" [attr.title]="targetName">{{ targetName }}</p>
      @if (loading) {
        <div class="center"><mat-spinner diameter="32"></mat-spinner></div>
      } @else {
        <p class="hint">{{ tk('hint') | translate }}</p>

        @if (recipients.length > 0) {
          <div class="section">
            <h3>{{ tk('sharedWith') | translate }}</h3>
            <ul class="recipient-list">
              @for (r of recipients; track r.userId) {
                <li class="recipient-row">
                  <mat-icon class="ok-icon">check_circle</mat-icon>
                  <span class="rname">{{ r.displayName || r.username }}</span>
                  <button mat-icon-button class="remove-btn" [disabled]="busy"
                          [appIconLabel]="tk('unshareTooltip') | translate"
                          (click)="unshare(r)">
                    <mat-icon>close</mat-icon>
                  </button>
                </li>
              }
            </ul>
          </div>
        }

        <div class="section">
          <h3>{{ tk('pickFriends') | translate }}</h3>
          @if (selectableFriends.length === 0) {
            <p class="empty-state">{{ tk('noFriends') | translate }}</p>
          } @else {
            <div class="friend-list">
              @for (f of selectableFriends; track f.userId) {
                <mat-checkbox [checked]="selected.has(f.userId)" (change)="toggle(f.userId, $event.checked)">
                  {{ f.displayName || f.username }}
                </mat-checkbox>
              }
            </div>
          }
        </div>

        <!-- Nutzersuche (nur Dialoge mit searchUsers = true, z. B. Aufgabenblatt-Mitbearbeiter 1.144.0): auch an
             Nicht-Freunde. Gefundene landen angehakt in derselben Auswahl wie die Freunde. -->
        @if (searchUsers) {
          <div class="section">
            <h3>{{ tk('searchLabel') | translate }}</h3>
            <input class="user-search" type="search" data-testid="share-user-search" autocomplete="off"
                   [attr.aria-label]="tk('searchLabel') | translate"
                   [placeholder]="tk('searchPlaceholder') | translate"
                   (input)="onSearch($any($event.target).value)">
            @if (searchResults.length > 0) {
              <div class="friend-list">
                @for (u of searchResults; track u.userId) {
                  <mat-checkbox [checked]="selected.has(u.userId)" (change)="pickFound(u, $event.checked)">
                    {{ u.displayName || u.username }}
                    @if (u.displayName) { <span class="uname">{{ '@' + u.username }}</span> }
                  </mat-checkbox>
                }
              </div>
            } @else if (searchDone) {
              <p class="empty-state">{{ tk('searchNone') | translate }}</p>
            }
          </div>
        }
        @if (option; as o) {
          <mat-slide-toggle class="share-option" [checked]="o.on" [disabled]="busy" (change)="setOption($event.checked)">{{ tk(o.key) | translate }}</mat-slide-toggle>
          <p class="hint">{{ tk(o.key + 'Hint') | translate }}</p>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <!-- d9-rk-share-dialog-button-grund: gesperrtes „Teilen (0)“ sagt, was fehlt (DESIGN 5.6, Gestaltung global in
           styles.scss). Ohne Freunde steht schon „noFriends“ im Inhalt — dann kein zweiter Grund. -->
      @if (!loading && !busy && selected.size === 0 && (selectableFriends.length > 0 || searchUsers)) {
        <span class="why" role="status">{{ 'common.pickFriendFirst' | translate }}</span>
      }
      <button mat-button (click)="dialogRef.close()">{{ 'common.close' | translate }}</button>
      <button mat-flat-button color="primary" [disabled]="selected.size === 0 || busy" (click)="share()">
        {{ tk('shareButton') | translate:{ count: selected.size } }}
      </button>
    </mat-dialog-actions>
  `;

export const SHARE_DIALOG_STYLES = `
    .center { display: flex; justify-content: center; padding: 24px; }
    .subtitle { margin: 0 0 8px; font-size: .9rem; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hint { margin: 0 0 12px; font-size: 0.88rem; color: var(--mat-sys-on-surface-variant); }
    .section { margin-bottom: 14px; min-width: min(360px, 80vw); }
    .section h3 { font-size: 0.85rem; font-weight: 600; margin: 0 0 6px; opacity: 0.75; }
    .recipient-list { list-style: none; margin: 0; padding: 0; }
    .recipient-row { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
    .ok-icon { color: var(--rh-success); font-size: 18px; width: 18px; height: 18px; }
    .rname { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .remove-btn { width: 30px; height: 30px; padding: 3px; }
    .remove-btn mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .friend-list { display: flex; flex-direction: column; gap: 4px; max-height: 260px; overflow-y: auto; }
    .user-search { box-sizing: border-box; width: 100%; padding: 8px 10px; margin-bottom: 6px; font: inherit;
      color: inherit; background: transparent; border: 1px solid var(--mat-sys-outline); border-radius: 6px; }
    .uname { margin-left: 6px; font-size: 0.82rem; color: var(--mat-sys-on-surface-variant); }
  `;

/**
 * Ablauf-Logik des Teilen-Dialogs. Die Ableitung liefert nur noch den i18n-Namensraum, den
 * Anzeigenamen und die drei Service-Aufrufe (laden/teilen/zurücknehmen).
 *
 * FALLE: `@Directive()` ohne Selektor ist Pflicht — eine Basisklasse, die Angular-Features
 * (inject/ngOnInit) nutzt, muss dekoriert sein, sonst bricht der AOT-Build mit NG2007.
 */
@Directive()
export abstract class ShareWithFriendsDialogBase implements OnInit {
  loading = true;
  busy = false;
  friends: Friend[] = [];
  recipients: ShareRecipient[] = [];
  selected = new Set<number>();

  /** Zusätzlich eine Nutzersuche über alle Konten zeigen (Teilen auch mit Nicht-Freunden). */
  protected readonly searchUsers: boolean = false;
  searchResults: UserSearchResult[] = [];
  /** Es wurde gesucht und nichts gefunden (statt leerer Fläche „niemand gefunden“). */
  searchDone = false;
  /** Über die Suche angehakte Nutzer — für die Empfängerliste nach dem Teilen. */
  private found = new Map<number, UserSearchResult>();
  private search$ = new Subject<string>();
  private destroyRef = inject(DestroyRef);
  /** Ableitungen dürfen OnPush sein: jede asynchrone Antwort markiert die Ansicht (Angular-22-Zeichenfalle). */
  private cdr = inject(ChangeDetectorRef);

  readonly dialogRef = inject<MatDialogRef<unknown>>(MatDialogRef);
  private friendsService = inject(FriendsService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);

  /** i18n-Namensraum der Dialog-Texte, z. B. „courses.share". */
  protected abstract readonly i18nPrefix: string;
  /** Kurzer Dialogtitel (voller i18n-Key), ohne den Namen. */
  protected abstract readonly titleKey: string;
  /** Name des geteilten Objekts (Unterzeile unter dem Titel). */
  abstract get targetName(): string;

  protected abstract loadRecipients(): Observable<ShareRecipient[]>;
  protected abstract shareWith(userIds: number[]): Observable<ShareBatchResult>;
  protected abstract unshareFrom(userId: number): Observable<void>;

  /** Voller i18n-Key im Namensraum des konkreten Dialogs. */
  tk(key: string): string {
    return `${this.i18nPrefix}.${key}`;
  }

  ngOnInit(): void {
    if (this.searchUsers) {
      this.search$.pipe(
        debounceTime(250),
        distinctUntilChanged(),
        // catchError INNEN: ein Fehler beendet sonst den ganzen Suchstrom (Codereview F5-004).
        switchMap(q => q.length < 2 ? of(null) : this.friendsService.search(q).pipe(catchError(() => of([])))),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe(list => {
        const shared = new Set(this.recipients.map(r => r.userId));
        this.searchResults = (list ?? []).filter(u => !shared.has(u.userId));
        this.searchDone = list !== null && this.searchResults.length === 0;
        this.cdr.markForCheck();
      });
    }
    forkJoin({
      friends: this.friendsService.getFriends(),
      recipients: this.loadRecipients(),
    }).subscribe({
      next: ({ friends, recipients }) => {
        this.friends = friends;
        this.recipients = recipients;
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant(this.tk('loadFailed')), { action: 'common.ok', duration: 3000 });
        this.dialogRef.close();
      },
    });
  }

  /** Freunde, die noch nicht Empfänger sind (bereits geteilte stehen in der oberen Liste). */
  get selectableFriends(): Friend[] {
    const shared = new Set(this.recipients.map(r => r.userId));
    return this.friends.filter(f => !shared.has(f.userId));
  }

  onSearch(query: string): void {
    this.search$.next((query ?? '').trim());
  }

  pickFound(user: UserSearchResult, checked: boolean): void {
    if (checked) this.found.set(user.userId, user);
    this.toggle(user.userId, checked);
  }

  toggle(userId: number, checked: boolean): void {
    if (checked) this.selected.add(userId); else this.selected.delete(userId);
  }

  share(): void {
    if (this.selected.size === 0 || this.busy) return;
    this.busy = true;
    const ids = [...this.selected];
    this.shareWith(ids).subscribe({
      next: res => {
        this.busy = false;
        this.selected.clear();
        // Frisch geteilte Empfänger oben einsortieren (aus der geladenen Freundesliste) — ohne die, die der Server
        // übersprungen hat (Freundschaft inzwischen beendet, Konto weg; Codereview F8-015).
        const known = new Set(this.recipients.map(r => r.userId));
        const skippedIds = new Set((res.skipped ?? []).map(s => s.userId));
        const candidates: { userId: number; username: string; displayName: string | null }[] =
          [...this.friends, ...[...this.found.values()].filter(u => !this.friends.some(f => f.userId === u.userId))];
        for (const f of candidates) {
          if (ids.includes(f.userId) && !known.has(f.userId) && !skippedIds.has(f.userId)) {
            known.add(f.userId);
            this.recipients = [...this.recipients, {
              userId: f.userId, username: f.username, displayName: f.displayName, sharedAt: new Date().toISOString(),
            }];
          }
        }
        this.searchResults = this.searchResults.filter(u => !known.has(u.userId));
        this.cdr.markForCheck();
        const skipped = res.skipped?.length ?? 0;
        if (res.shared > 0 && skipped === 0) {
          this.snackbar.success(this.translate.instant(this.tk(res.shared === 1 ? 'sharedOne' : 'shared'), { count: res.shared }));
        } else if (res.shared > 0) {
          this.snackbar.info(this.translate.instant(this.tk('sharedPartial'), { shared: res.shared, skipped }));
        } else {
          this.snackbar.info(this.translate.instant(this.tk('nothingShared')), { action: 'common.ok', duration: 3000 });
        }
      },
      error: err => {
        this.busy = false;
        this.cdr.markForCheck();
        this.snackbar.info(err?.error?.message || this.translate.instant(this.tk('failed')), { action: 'common.ok', duration: 3000 });
      },
    });
  }

  /** Zusätzlicher Schalter des Dialogs (Texte `<key>` und `<key>Hint`), sofort gespeichert. */
  protected readonly option: { key: string; on: boolean } | null = null;
  protected saveOption(_on: boolean): Observable<unknown> { return of(null); }

  setOption(on: boolean): void {
    if (!this.option || this.busy) return;
    const option = this.option;
    option.on = on;
    this.busy = true;
    this.saveOption(on).subscribe({
      next: () => { this.busy = false; this.cdr.markForCheck(); },
      error: () => {
        option.on = !on;
        this.busy = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant(this.tk('optionFailed')), { action: 'common.ok', duration: 3000 });
      },
    });
  }

  unshare(r: ShareRecipient): void {
    if (this.busy) return;
    this.busy = true;
    this.unshareFrom(r.userId).subscribe({
      next: () => {
        this.busy = false;
        this.recipients = this.recipients.filter(x => x.userId !== r.userId);
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant(this.tk('unshared'), { name: r.displayName || r.username }), { action: 'common.ok', duration: 2500 });
      },
      error: () => {
        this.busy = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant(this.tk('failed')), { action: 'common.ok', duration: 3000 });
      },
    });
  }
}
