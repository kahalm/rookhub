import { Component, OnInit, DestroyRef, inject, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { debounceTime, distinctUntilChanged, switchMap, catchError, tap } from 'rxjs/operators';
import { SnackbarService } from '../../../core/snackbar.service';
import { AuthService } from '../../../core/auth.service';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LatestRequest } from '../../../shared/latest-request.util';
import { AdminService, AdminUser } from '../../../core/admin.service';
import { MessageService, AdminThreadSummary, ChatMessage } from '../../../core/message.service';
import { LinkPartsPipe } from '../../../shared/link-text/link-parts.pipe';

/**
 * Admin-Tab „Nachrichten" (Admin↔User-Direktnachrichten): Thread-Liste, Konversationsansicht,
 * Claim/Freigabe und Neustart einer Konversation per User-Suche. Aus <c>AdminComponent</c>
 * ausgegliedert; öffnet per Deep-Link <c>?thread=&lt;userId&gt;</c> direkt den passenden Thread
 * (eigenes queryParamMap-Abo — der `?tab=`-Teil bleibt im Parent).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-admin-messages',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatMenuModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent, LinkPartsPipe,
  ],
  templateUrl: './admin-messages.component.html',
  styleUrl: './admin-messages.component.scss',
})
export class AdminMessagesComponent implements OnInit {
  threads: AdminThreadSummary[] = [];
  threadsLoading = false;
  /** Letztes Laden der Thread-Liste gescheitert (bei leerer Liste statt „keine Threads" angezeigt). */
  threadsLoadError = false;
  selectedThreadUserId: number | null = null;
  selectedThreadName = '';
  threadMessages: ChatMessage[] = [];
  threadLoading = false;
  /** Der Verlauf des geöffneten Threads ließ sich nicht laden. */
  threadLoadError = false;
  adminDraft = '';
  /** Angefangene Antworten der anderen Threads, je Empfänger. */
  private readonly drafts = new Map<number, string>();
  adminSending = false;
  /** „Senden“ ohne Text gedrückt: der Grund steht unter dem Feld (DESIGN 5.4). */
  emptyHint = false;
  msgUserSearch = '';
  msgUserResults: AdminUser[] = [];
  msgSearching = false;

  /** Per Deep-Link zu öffnender Thread (User-Id), sobald die Thread-Liste geladen ist. */
  private pendingThreadUserId: number | null = null;
  private destroyRef = inject(DestroyRef);
  /** Die Admin-Seite ist OnPush, und Angular 22 zeichnet nach einer HTTP-Antwort nicht von selbst neu: ohne
   *  markForCheck blieb der Tab per Direktlink/Glocke (`/admin?tab=messages`) am Ladekreis (UI-Sweep 10.11.2026). */
  private readonly cdr = inject(ChangeDetectorRef);
  // Such-Trigger für die User-Suche: gedrosselt + switchMap, damit nicht jeder Tastendruck einen
  // Request feuert und eine ältere Antwort keine neuere überschreibt (Out-of-order-Race).
  private msgUserSearchTrigger = new Subject<string>();
  // Verlauf des geöffneten Threads: ein Klick auf einen anderen Thread bricht das Laden des vorigen ab —
  // sonst stünde A's Verlauf unter B's Kopf, und die Antwort darauf ginge an B.
  private threadRequest = new LatestRequest();

  constructor(
    private messageService: MessageService,
    private adminService: AdminService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private auth: AuthService,
    private route: ActivatedRoute,
  ) {}

  ngOnInit(): void {
    this.msgUserSearchTrigger.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      tap(() => { this.msgSearching = true; this.cdr.markForCheck(); }),
      switchMap(q => this.adminService.getUsers(q, 1, 10).pipe(catchError(() => of(null)))),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(res => { this.msgUserResults = res ? res.items : this.msgUserResults; this.msgSearching = false; this.cdr.markForCheck(); });

    // Deep-Link aus Benachrichtigungen: /admin?tab=messages&thread=<userId>. Als laufendes Abo, damit
    // aufeinanderfolgende Glocken-Klicks auf verschiedene Threads jeweils greifen.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(qp => {
      const thread = qp.get('thread');
      if (thread && !isNaN(+thread)) {
        const uid = +thread;
        const t = this.threads.find(x => x.userId === uid);
        if (t) this.openThread(uid, t.username);   // Liste schon geladen → sofort öffnen
        else this.pendingThreadUserId = uid;        // sonst öffnet loadThreads(), sobald die Liste da ist
      }
    });

    this.loadThreads();
  }

  loadThreads(): void {
    this.threadsLoading = true;
    this.messageService.getThreads().subscribe({
      next: list => {
        this.threads = list;
        this.threadsLoading = false;
        this.threadsLoadError = false;
        this.cdr.markForCheck();
        if (this.pendingThreadUserId != null) {
          const uid = this.pendingThreadUserId;
          this.pendingThreadUserId = null;
          const t = this.threads.find(x => x.userId === uid);
          if (t) this.openThread(uid, t.username);
        }
      },
      error: () => { this.threadsLoading = false; this.threadsLoadError = true; this.cdr.markForCheck(); },
    });
  }

  /** Bestehenden Thread öffnen + User-Antworten als gelesen markieren. */
  openThread(userId: number, username: string): void {
    this.showThread(userId, username);
    this.msgUserResults = [];
    this.msgUserSearch = '';
    this.threadLoading = true;
    this.cdr.markForCheck();   // auch aus dem queryParamMap-Abo (Glocke) aufgerufen, nicht nur per Klick
    this.threadRequest.run(this.messageService.getAdminThread(userId), {
      next: list => {
        this.threadMessages = list;
        this.threadLoading = false;
        this.cdr.markForCheck();
        if (list.some(m => !m.fromAdmin && !m.readByRecipient)) {
          this.messageService.markAdminSeen(userId).subscribe({
            next: () => this.loadThreads(),
            error: () => {},
          });
        }
      },
      error: () => { this.threadLoading = false; this.threadLoadError = true; this.cdr.markForCheck(); },
    });
  }

  /** Kopf, Verlauf und Entwurf auf diesen Empfänger umstellen: nichts vom vorigen bleibt stehen. */
  private showThread(userId: number, username: string): void {
    this.threadLoadError = false;
    this.selectedThreadName = username;
    if (userId === this.selectedThreadUserId) return;
    if (this.selectedThreadUserId != null) this.drafts.set(this.selectedThreadUserId, this.adminDraft);
    this.selectedThreadUserId = userId;
    this.threadMessages = [];
    this.emptyHint = false;
    this.adminDraft = this.drafts.get(userId) ?? '';
  }

  /** Nachricht des Admins absenden (startet den Thread, falls neu). */
  sendAdminMessage(): void {
    if (this.adminSending || this.selectedThreadUserId == null) return;
    const body = this.adminDraft.trim();
    this.emptyHint = !body;
    if (!body) return;
    const userId = this.selectedThreadUserId;
    this.adminSending = true;
    this.messageService.sendToUser(userId, body).subscribe({
      next: m => {
        this.drafts.delete(userId);
        if (userId === this.selectedThreadUserId) {
          if (!this.threadMessages.some(x => x.id === m.id)) this.threadMessages = [...this.threadMessages, m];
          this.adminDraft = '';
        }
        this.adminSending = false;
        this.cdr.markForCheck();
        this.loadThreads();
      },
      error: () => {
        this.adminSending = false;
        this.cdr.markForCheck();
        this.snackbar.show(this.translate.instant('messages.sendError'), { duration: 3000 });
      },
    });
  }

  /** User für eine neue Konversation suchen (Username/E-Mail). */
  searchMsgUsers(): void {
    const q = this.msgUserSearch.trim();
    if (q.length < 1) { this.msgUserResults = []; this.msgSearching = false; return; }
    this.msgUserSearchTrigger.next(q);
  }

  /** Neue (oder bestehende) Konversation mit dem gewählten User beginnen. */
  startConversation(user: AdminUser): void {
    const existing = this.threads.find(t => t.userId === user.id);
    if (existing) { this.openThread(user.id, user.username); return; }
    this.threadRequest.cancel();
    this.threadLoading = false;
    this.showThread(user.id, user.username);
    this.msgUserResults = [];
    this.msgUserSearch = '';
  }

  closeThread(): void {
    this.threadRequest.cancel();
    this.threadLoading = false;
    this.threadLoadError = false;
    if (this.selectedThreadUserId != null) this.drafts.delete(this.selectedThreadUserId);
    this.selectedThreadUserId = null;
    this.threadMessages = [];
    this.emptyHint = false;
    this.adminDraft = '';
  }

  /** Übersicht-Eintrag des gerade offenen Threads (für Claim-Status im Detail-Header). */
  get selectedThread(): AdminThreadSummary | null {
    return this.threads.find(t => t.userId === this.selectedThreadUserId) ?? null;
  }

  /** Eigene Admin-Id (zum Erkennen „von mir übernommen"). */
  get myId(): number | null {
    return this.auth.currentUser?.userId ?? null;
  }

  /** Thread übernehmen (Zuweisung an mich). */
  claimThread(userId: number): void {
    this.messageService.claimThread(userId).subscribe({
      next: () => this.loadThreads(),
      error: () => this.snackbar.warn(this.translate.instant('admin.messages.assignFailed')),
    });
  }

  /** Thread wieder freigeben. */
  releaseThread(userId: number): void {
    this.messageService.releaseThread(userId).subscribe({
      next: () => this.loadThreads(),
      error: () => this.snackbar.warn(this.translate.instant('admin.messages.assignFailed')),
    });
  }
}
