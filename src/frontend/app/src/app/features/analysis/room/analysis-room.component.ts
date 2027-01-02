import { HasPresentation, PresentView } from '../../../shared/present/present-frame';
import { treePresentView } from '../analysis-present';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Color, Key } from 'chessground/types';
import { DrawShape } from 'chessground/draw';
import { defaults as chessgroundDefaults } from 'chessground/state';
import { EMPTY, Observable, Subject, Subscription, catchError, concatMap, from, tap, timeout } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { apiErrorText } from '../../../core/api-error';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { ShortcutId, available, isShortcut, shortcutOf } from '../../../shared/shortcuts/shortcuts';
import { fullscreenSupported } from '../../../shared/fullscreen/fullscreen.util';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ShareUnavailableComponent } from '../../../shared/share-unavailable/share-unavailable.component';
import { AnalysisBoardComponent } from '../analysis-board.component';
import { AnalysisEngineCardComponent, arrowBrush } from '../analysis-engine-card.component';
import { AnalysisEngineService, AnalysisLine } from '../analysis-engine.service';
import { AnalysisGameActionsComponent } from '../analysis-game-actions.component';
import { AnalysisHistoryService } from '../analysis-history.service';
import { AnalysisMoveTreeComponent, MoveTreeAction, MoveTreeMarker } from '../analysis-move-tree.component';
import { NodeShapes, PgnShape, treeWithShapes } from '../analysis-game-pgn';
import { engineArrows, evalBar, legalDests, TerminalState, terminalStateOf } from '../analysis-readout';
import { AnalysisSettings, DEPTH_OPTIONS } from '../analysis-settings';
import { AnalysisNode, numberedSan, toDto } from '../analysis-tree';
import { PromptService } from '../../../shared/prompt-dialog/prompt-dialog.component';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { boardMove } from '../analysis-line-model';
import { EngineDisplayLine, toDisplayLines } from '../engine-lines.util';
import { EvalPeekComponent } from '../eval-peek.component';
import { AnalysisRoomState, deepestOnPath, nodeAtUciPath, uciPath } from './analysis-room-state';
import { AnalysisRoomService, randomId } from './analysis-room.service';
import {
  ROOM_PALETTE, RoomComment, RoomOpRequest, RoomParticipant, RoomShape, RoomStreamEvent, roomColor,
} from './analysis-room.models';
import { RoomNotesCardComponent } from './room-notes-card.component';
import {
  RoomEngineCardComponent, sharedDisplayLines, sharedToAnalysisLines, toSharedLines,
} from './room-engine-card.component';
import { RoomBarComponent } from './room-bar.component';
import { roomReturnUrl } from './room-additions';
import { RoomEndService } from './room-end.service';
import { RoomSettings, rulesRequest, settingsOf } from './room-rules';
import { RoomRulesDialogComponent, RoomRulesDialogData, RoomRulesResult } from './room-rules-dialog.component';
import { RoomShareDialogComponent } from './room-share-dialog.component';
import { MoveNavComponent } from '../../../shared/move-nav/move-nav.component';
import { MatMenuModule } from '@angular/material/menu';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { ShortcutKeyPipe } from '../../../shared/shortcuts/shortcut-key.pipe';
import { BOARD_FRAME_STYLES } from '../../../shared/board-view/board-frame.styles';
import { BoardTabsComponent } from '../../../shared/board-view/board-tabs.component';
import { BoardTabsState } from '../../../shared/board-view/board-tabs-state';
import { PresentService } from '../../../shared/present/present.service';

/** So oft meldet der Browser seine Stelle (freier Modus) höchstens. */
export const ROOM_CURSOR_MS = 1500;
/** Geteilte Engine-Linien: höchstens so oft (und nur bei neuer Tiefe oder neuem bestem Zug). */
export const ROOM_LINES_MS = 1000;
/** Sprünge in der Navigation werden so lange gesammelt, bevor die gemeinsame Stellung umgestellt wird (Pfeiltasten). */
export const ROOM_GOTO_MS = 250;
/** So lange wartet eine eigene Operation höchstens auf ihre Antwort, dann ist die nächste an der Reihe. */
export const ROOM_OP_TIMEOUT_MS = 15_000;
/** Pause vor dem einen automatischen Neustart der ausgefallenen eigenen Engine. */
export const ROOM_ENGINE_RETRY_MS = 10_000;
/** PGN kennt nur vier Pfeilfarben: je Teilnehmerfarbe die nächste ([%cal]/[%csl]). */
export const ROOM_PGN_COLORS: readonly PgnShape['color'][] = ['B', 'R', 'G', 'Y', 'B', 'G', 'R', 'Y'];
/** Pinsel der Teilnehmerfarben (`p0`…`p7`) fürs Brett, dazu die Engine-Pinsel unter eigenem Namen (`eng-green` …): die
 *  vier Standardpinsel zeichnen im Raum in der eigenen Farbe, Engine-Pfeile behalten ihre gewohnten Farben. */
const STANDARD_BRUSHES = chessgroundDefaults().drawable.brushes;
const ROOM_BRUSHES: Record<string, string> = {
  ...Object.fromEntries(ROOM_PALETTE.map((c, i) => [`p${i}`, c])),
  ...Object.fromEntries(Object.entries(STANDARD_BRUSHES).map(([name, b]) => [`eng-${name}`, b.color])),
};

/** Kurzzeichen je Teilnehmer: erster Buchstabe, bei Gleichstand die ersten beiden (E-Ink: die Initiale unterscheidet). */
export function participantLabels(people: readonly { id: string; name: string }[]): Map<string, string> {
  const first = (n: string, k: number) => Array.from(n.trim() || '?').slice(0, k).join('').toUpperCase();
  const counts = new Map<string, number>();
  for (const p of people) counts.set(first(p.name, 1), (counts.get(first(p.name, 1)) ?? 0) + 1);
  return new Map(people.map(p => [p.id, (counts.get(first(p.name, 1)) ?? 0) > 1 ? first(p.name, 2) : first(p.name, 1)]));
}

/**
 * „Gemeinsam analysieren“ (`/analysis/room/:token`): ein gemeinsamer Zugbaum für alle im Raum, gebaut aus den Bausteinen des
 * Analysebretts (Brett, Zugbaum, Engine-Karte). Drei Arten mitzumachen:
 * - **Frei** (Vorgabe): jeder bewegt sich selbst im gemeinsamen Baum;
 * - **Folgen** (Schalter je Teilnehmer): die eigene Stellung folgt dem Leiter;
 * - **Gemeinsames Brett** (Raumeinstellung, stellt Leiter bzw. Besitzer um): jeder Bearbeiter fährt, alle springen mit.
 * Die Engine läuft bei jedem lokal; „Bewertung zeigen“ verrät nur die Zahl, und nur dem, der drückt.
 */
@Component({
  selector: 'app-analysis-room',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule, RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatSlideToggleModule, TranslatePipe, IconLabelDirective, HelpHintComponent, LoadErrorComponent, ShareUnavailableComponent, AnalysisBoardComponent,
    AnalysisEngineCardComponent, AnalysisMoveTreeComponent, AnalysisGameActionsComponent, EvalPeekComponent,
    RoomNotesCardComponent, RoomEngineCardComponent, MoveNavComponent, RoomBarComponent, MatMenuModule, SanPipe, ShortcutKeyPipe, BoardTabsComponent],
  templateUrl: './analysis-room.component.html',
  styles: [BOARD_FRAME_STYLES],
  styleUrl: './analysis-room.component.scss',
})
export class AnalysisRoomComponent implements OnInit, OnDestroy, HasPresentation {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rooms = inject(AnalysisRoomService);
  readonly auth = inject(AuthService);
  readonly present = inject(PresentService);
  readonly tabs = new BoardTabsState(['moves', 'room'], 'rookhub_room_tab');
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  private readonly prompt = inject(PromptService);
  private readonly confirm = inject(ConfirmService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly engine = inject(AnalysisEngineService);
  private readonly history = inject(AnalysisHistoryService);
  private readonly ending = inject(RoomEndService);

  token = '';
  private key: string | null = null;
  readonly state: AnalysisRoomState;
  loaded = false;
  notFound = false;
  loadError: unknown = null;
  /** Gast ohne gemerkten Namen: erst Name eingeben, dann beitreten. */
  needsName = false;
  nameInput = '';
  joined = false;
  connection: 'live' | 'reconnecting' | 'offline' = 'reconnecting';
  saving = false;

  // Brett
  orientation: Color = 'white';
  boardFen = '';
  turnColor: Color = 'white';
  dests = new Map<Key, Key[]>();
  lastMove?: [Key, Key];
  isCheck = false;
  /** Alles, was das Brett automatisch zeichnet: Formen der anderen (in ihrer Farbe) + Engine-Pfeile. */
  shapes: DrawShape[] = [];
  private engineShapes: DrawShape[] = [];
  /** Eigene Formen dieser Stellung (das Brett zeichnet sie als eigene, Klick löscht sie nicht). */
  userShapes: DrawShape[] = [];
  readonly extraBrushes = ROOM_BRUSHES;
  terminal: TerminalState = null;

  // Anmerkungen (Phase 2)
  /** Wer wo steht (Marken im Zugbaum). */
  markers: ReadonlyMap<AnalysisNode, MoveTreeMarker[]> = new Map();
  /** Kurzzeichen je Teilnehmer (Liste und Marken). */
  labels = new Map<string, string>();
  /** Formen je Knoten fürs PGN. */
  pgnShapes: NodeShapes = new Map();
  readonly mayEditComment = (c: RoomComment) => this.state.mayEditComment(c);

  // Engine (lokal, wie am Analysebrett)
  engineOn = false;
  depthSetting = 22;
  linesCount = 3;
  readonly depthOptions = DEPTH_OPTIONS;
  depth = 0;
  displayLines: EngineDisplayLine[] = [];
  evalText = '0.00';
  /** Gibt es einen Wert (Engine-Zeile oder Partie-Ende)? Sonst ist die Leiste ein leerer, gestrichelter Rahmen (d15). */
  evalKnown = false;
  whiteHeight = 50;
  private readonly settings = new AnalysisSettings();

  private streamSub?: Subscription;
  private engineSub?: Subscription;
  private engineErrorSub?: Subscription;
  private cursorTimer?: ReturnType<typeof setTimeout>;
  private cursorSentAt = 0;
  private lastCursor = '';
  private gotoTimer?: ReturnType<typeof setTimeout>;
  private gotoPendingId: string | null = null;
  /** Eigene Operationen gehen der Reihe nach hinaus: ein Folgezug setzt voraus, dass der Server seinen Vorgänger kennt. Die
   *  Reihe läuft auch nach dem Verlassen der Seite zu Ende. */
  private readonly outbox = new Subject<() => Observable<unknown>>();
  /** Der Vollstand ließ sich nach einem Fehler nicht holen — nachholen, sobald der Strom wieder etwas liefert. */
  private resyncDue = false;
  /** Seite verlassen oder Raum gelöscht: späte Antworten öffnen keinen Strom und rechnen nichts mehr. */
  private closed = false;

  // Engine teilen (Phase 3): eigene Ausgabe gedrosselt an alle
  /** „Meine Engine zeigen“ an (nur der Leiter). */
  sharing = false;
  private linesSentAt = 0;
  private linesSentKey = '';
  private linesTimer?: ReturnType<typeof setTimeout>;
  /** Wofür die eigene Engine gerade rechnet (Stellung + Einstellungen, bzw. „aus“) — siehe {@link syncEngine}. */
  private engineKey: string | null = null;
  /** Die eigene Engine ist ausgefallen (startet nicht oder abgestürzt) — Hinweis mit „Erneut versuchen“. */
  engineFailed = false;
  /** Der eine automatische Neustart je Stellung und Einstellung ist verbraucht. */
  private engineRetried = false;
  private engineRetryTimer?: ReturnType<typeof setTimeout>;
  private lastLines: { path: string[]; depth: number; lines: AnalysisLine[] } | null = null;
  /** Nachweis des Teilnehmer-Tokens für den Strom (aus `join`). */
  private proof: string | null = null;
  constructor() {
    this.outbox.pipe(concatMap(run => run())).subscribe();
    this.state = new AnalysisRoomState(this.rooms.participantId());
    this.state.deletedName = () => this.translate.instant('analysisRoom.deletedAccount');
    ({ linesCount: this.linesCount, engineOn: this.engineOn, depthSetting: this.depthSetting } =
      this.settings.load({ linesCount: this.linesCount, engineOn: this.engineOn, depthSetting: this.depthSetting }));
  }

  get root(): AnalysisNode { return this.state.root; }
  get current(): AnalysisNode { return this.state.current; }
  get treeVersion(): number { return this.state.model.treeVersion; }
  get ply(): number { return this.state.model.ply; }
  get lineLength(): number { return this.state.model.line.length; }
  get displayName(): string | null { return this.auth.isLoggedIn ? null : (this.rooms.guestName() || null); }
  get leaderName(): string | null {
    return this.state.participants.find(p => p.id === this.state.leader)?.name ?? null;
  }
  /** Leiter ist nicht (mehr) da — „Brett übernehmen“ liegt dann nahe. */
  get leaderAway(): boolean { return !this.state.participants.some(p => p.id === this.state.leader); }
  /** Läuft die eigene Engine wirklich? (eingeschaltet UND laut Engine-Stufe erlaubt) */
  /** Vollbild-Knopfzeile über dem Brett: die Bewertungsleiste beginnt erst darunter (wie das Analysebrett). */
  readonly fsRow = fullscreenSupported();
  /** Über den Reitern: Hinweis, Name, Engine; ohne etwas davon entfällt die Zeile. */
  get topShown(): boolean {
    return this.state.privateTry || this.state.detached || this.onLocal || this.needsName || this.engineActive || !!this.engineFailed
      || this.state.canShareEngine || !!this.sharedHere || this.sharedElsewhere || this.state.engine !== 'free';
  }
  get engineActive(): boolean { return this.engineOn && this.state.ownEngineAllowed; }
  /** Geteilte Linien eines anderen zu genau dieser Stellung. */
  get sharedHere() { return this.state.sharedLinesAt(this.currentPath); }
  /** Jemand teilt, aber zu einer anderen Stellung (die Karte sagt das, statt still leer zu bleiben). */
  get sharedElsewhere(): boolean {
    const l = this.state.sharedLines;
    return !!l && l.by !== this.state.me && !this.sharedHere;
  }
  get sharedLinesView() { const l = this.sharedHere; return l ? sharedDisplayLines(this.current.fen, l) : []; }

  /** Gerade über `/analysis/room/new` angelegt: Teilen-Dialog gleich nach dem Laden zeigen (Link + QR-Code für die Gruppe). */
  private shareOnLoad = false;
  /** Seite, auf der der Raum eröffnet wurde — dorthin führt das Beenden zurück. */
  private cameFrom: string | null = null;

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    try {
      const from = history.state as { share?: boolean; from?: string } | null;
      this.shareOnLoad = !!from?.share;
      this.cameFrom = typeof from?.from === 'string' ? from.from : null;
    } catch { /* egal */ }
    this.takeKeyFromFragment();
    this.key = this.rooms.storedKey(this.token);
    this.engine.setDepth(this.depthSetting);
    this.engine.setMultiPv(this.linesCount);
    this.engineSub = this.engine.analysis$.subscribe(s => this.onEngine(s.fen, s.depth, s.lines));
    this.engineErrorSub = this.engine.engineFatalError$.subscribe(e => { if (e !== null) this.onEngineFailed(); });
    this.load();
  }

  /** Der Link zum Mitmachen trägt den Schlüssel im Anker (`#key=…`, geht nie an den Server): merken und aus der Adresse nehmen. */
  private takeKeyFromFragment(): void {
    const m = /(?:^|&)key=([A-Za-z0-9]{8,64})/.exec(this.route.snapshot.fragment ?? '');
    if (!m) return;
    this.rooms.rememberKey(this.token, m[1]);
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* egal */ }
  }

  load(): void {
    this.loadError = null;
    this.rooms.get(this.token, this.key).subscribe({
      next: dto => {
        if (this.closed) return;
        this.state.load(dto);
        this.loaded = true;
        this.refresh();
        if (this.shareOnLoad) {
          this.shareOnLoad = false;
          try { history.replaceState({ ...(history.state ?? {}), share: false }, ''); } catch { /* egal */ }
          this.share();
        }
        if (this.auth.isLoggedIn || this.rooms.guestName()) this.join();
        else { this.needsName = true; this.nameInput = ''; }
        this.cdr.markForCheck();
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 404) this.notFound = true; else this.loadError = err;
        this.cdr.markForCheck();
      },
    });
  }

  submitName(): void {
    const name = this.nameInput.trim();
    if (!name) return;
    this.rooms.setGuestName(name);
    this.needsName = false;
    this.join();
  }

  /**
   * Beitreten: erst das geheime Teilnehmer-Token anmelden (Phase 3 — damit niemand die gleich sichtbare Kennung vorher an sich
   * bindet), dann der Strom mit dem Nachweis. Scheitert die Anmeldung, geht es ohne Nachweis weiter (Zusehen klappt dann,
   * solange die Kennung niemandem gehört; Operationen meldet der Server einzeln).
   */
  private join(): void {
    if (this.closed) return;
    this.joined = true;
    if (this.proof) { this.openStream(); return; }
    this.rooms.claim(this.token, this.key).subscribe({
      next: proof => { this.proof = proof; this.openStream(); },
      error: (err: HttpErrorResponse) => {
        if (err.status === 403) this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.opFailed'));
        this.openStream();
      },
    });
  }

  private openStream(): void {
    if (this.closed) return;
    this.streamSub?.unsubscribe();
    this.streamSub = this.rooms.stream(this.token, this.displayName, () => this.state.version >= 0 ? this.state.version : null, this.proof)
      .subscribe(e => this.onEvent(e));
  }

  private onEvent(e: RoomStreamEvent): void {
    switch (e.type) {
      case 'snapshot':
        this.resyncDue = false;
        this.state.load(e.snapshot);
        this.refresh();
        break;
      case 'op': {
        const wasPrivate = this.state.privateTry;
        const r = this.state.apply(e.op);
        if (wasPrivate && !this.state.privateTry) this.privateEnded();
        if (r === 'gap') { this.join(); return; }   // Lücke: mit since = eigener Version neu verbinden
        if (r === 'applied') this.refresh();
        break;
      }
      case 'lines':
        this.state.sharedLines = e.lines;
        break;
      case 'presence': {
        const wasPrivate = this.state.privateTry;
        this.state.setParticipants(e.participants.map(p => p.name ? p : { ...p, name: this.state.deletedName() }), e.leader);
        if (wasPrivate && !this.state.privateTry) this.privateEnded();
        // Der Server merkt sich „privat“ je Kennung: nach Neuladen oder Abbruch den eigenen Stand wieder angleichen.
        const mine = e.participants.find(p => p.id === this.state.me);
        if (mine && !!mine.private !== this.state.privateTry) this.sendPrivateFlag();
        break;
      }
      case 'cursor':
        this.state.setCursor(e.id, e.path, e.private);
        break;
      case 'state':
        if (e.state === 'gone') { this.roomGone(); return; }
        this.connection = e.state === 'live' ? 'live' : e.state === 'offline' ? 'offline' : 'reconnecting';
        break;
    }
    if (this.resyncDue && (e.type === 'presence' || e.type === 'op')) this.outbox.next(() => this.resync());
    this.syncEngine();   // auch ohne Zug: die Leitung (und damit die Erlaubnis) kann allein mit der Anwesenheit wechseln
    this.updateRoomView();
    this.cdr.markForCheck();
  }

  // ── Operationen ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** Eigene Operation in die Reihe stellen ({@link outbox}). */
  private send(req: RoomOpRequest, pendingId?: string): void {
    this.outbox.next(() => this.deliver(req, pendingId));
  }

  private deliver(req: RoomOpRequest, pendingId?: string): Observable<unknown> {
    if (req.path && !nodeAtUciPath(this.root, req.path)) {
      // Den Zug, an dem sie hängt, gibt es nicht (mehr): abgelehnt mit dem Vorgänger oder inzwischen gelöscht.
      if (pendingId) this.settle(pendingId);
      if (req.op !== 'addMove' && req.op !== 'goto') this.snackbar.warn(this.translate.instant('analysisRoom.opFailed'));
      return EMPTY;
    }
    return this.rooms.op(this.token, this.key, req, this.displayName).pipe(
      timeout(ROOM_OP_TIMEOUT_MS),
      tap(evt => {
        const r = evt ? this.state.apply(evt) : null;
        if (r === 'applied') this.refresh();
        if (pendingId) {
          // Liegt der Strom noch hinter der Antwort (Lücke), bestätigt erst sein Ereignis — sonst spränge das Brett kurz zurück.
          // Kommt es nicht (Strom gestört), gilt nach 5 s trotzdem wieder der Stand des Servers.
          if (r === 'gap') setTimeout(() => this.settle(pendingId), 5000);
          else this.settle(pendingId);
        }
        this.cdr.markForCheck();
      }),
      catchError((err: unknown) => {
        if (this.closed) return EMPTY;   // niemand sieht den Raum mehr
        if (pendingId) this.state.resolvePending(pendingId);
        this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.opFailed'));
        return this.resync();
      }),
    );
  }

  private settle(pendingId: string): void {
    const before = this.current;
    this.state.resolvePending(pendingId);
    if (this.current !== before) this.refresh();
    this.cdr.markForCheck();
  }

  /** Nach einem Fehler den Vollstand neu holen (die eigene, optimistische Änderung fällt dann weg). Der Strom liefert nur, was
   *  der Server kennt, nicht die Rücknahme: scheitert auch das Holen, wird es mit seinem nächsten Ereignis wiederholt. */
  private resync(): Observable<unknown> {
    this.resyncDue = false;
    return this.rooms.get(this.token, this.key).pipe(
      timeout(ROOM_OP_TIMEOUT_MS),
      tap(dto => { this.state.load(dto); this.refresh(); this.cdr.markForCheck(); }),
      catchError((err: unknown) => {
        if ((err as HttpErrorResponse)?.status === 404) this.roomGone(); else this.resyncDue = true;
        return EMPTY;
      }),
    );
  }

  /** Den Raum gibt es nicht mehr: dieselbe Karte wie beim Öffnen eines unbekannten Links. */
  private roomGone(): void {
    if (this.closed) return;
    this.shutDown();
    this.notFound = true;
    this.cdr.markForCheck();
  }

  /**
   * Zug auf dem Brett (1.103.0: jeder darf ziehen). Geteilt wird er nur, wenn man schreiben darf, gerade nicht folgt und nicht
   * schon in einer eigenen Erkundung steht — sonst bleibt er „nur bei dir“ (ohne Schreibrecht, beim Folgen bzw. im
   * gemeinsamen Brett ohne Fahrrecht löst er einen vom Leiter, „Zurück zum Leiter“ holt einen zurück).
   */
  onMove(ev: { orig: Key; dest: Key; promotion?: string }): void {
    const r = boardMove(this.current.fen, ev);
    if (r.kind !== 'ok' || this.heldBack()) { this.refresh(); return; }
    const parent = this.current;
    const known = parent.children.find(c => c.uci === r.move.uci);
    if (known && !this.state.canEdit && this.state.broadcasts) { this.goToNode(known); return; }   // führen ohne zu schreiben
    // Auch, wenn man sich schon gelöst hat (Blättern): bis „Zurück zum Leiter“ bleiben eigene Züge bei einem selbst.
    const following = this.state.followsByMode && !this.state.drives;
    if (!this.state.canEdit || following || this.state.apart || this.state.isLocal(parent)) {
      if (following) this.state.detached = true;
      if (!this.state.playLocal(parent, r.move.uci)) { this.refresh(); return; }
      this.afterNavigate(false);
      return;
    }
    const path = uciPath(parent);
    const node = this.state.playShared(parent, r.move.uci);
    if (!node) { this.refresh(); return; }
    const id = randomId(12);
    if (this.state.drives) this.state.addPending(id);
    this.send({ op: 'addMove', path, uci: node.uci, clientOpId: id }, id);
    this.afterNavigate(false);
  }

  /** Eigene Navigation (Zugliste, Pfeile, Knöpfe). Wer folgt und nicht fährt, löst sich damit vom Leiter (1.103.0). */
  goToNode(node: AnalysisNode): void {
    if (node === this.current || this.heldBack()) return;
    if (this.state.follows && !this.state.drives) this.state.detached = true;
    this.state.model.goToNode(node);
    this.afterNavigate(true);
  }

  /** „Ja, immer“ folgen: eigene Züge und Sprünge gehen nicht — sagen, warum. */
  private heldBack(): boolean {
    if (this.state.mustFollow) this.snackbar.info(this.translate.instant('analysisRoom.rules.mustFollow'));
    return this.state.mustFollow;
  }

  goTo(ply: number): void {
    const line = this.state.model.line;
    const p = Math.max(0, Math.min(ply, line.length));
    this.goToNode(p === 0 ? this.root : line[p - 1]);
  }
  prev(): void { this.goTo(this.ply - 1); }
  next(): void { this.goTo(this.ply + 1); }

  /** Nach jeder eigenen Bewegung: Brett, und — je nach Rolle — gemeinsame Stellung (gesammelt) bzw. eigene Stelle melden. */
  private afterNavigate(gotoNeeded: boolean): void {
    this.refresh();
    if (gotoNeeded && this.state.broadcasts && !this.state.isLocal(this.current)) this.scheduleGoto();
    this.scheduleCursor();
    this.cdr.markForCheck();
  }

  private scheduleGoto(): void {
    if (!this.gotoPendingId) {
      this.gotoPendingId = randomId(12);
      this.state.addPending(this.gotoPendingId);
    }
    clearTimeout(this.gotoTimer);
    this.gotoTimer = setTimeout(() => this.sendGoto(), ROOM_GOTO_MS);
  }

  /** Den gesammelten Sprung jetzt schicken: zur eigenen Stelle bzw. zum letzten gemeinsamen Zug davor. */
  private sendGoto(): void {
    clearTimeout(this.gotoTimer);
    const id = this.gotoPendingId;
    if (!id) return;
    this.gotoPendingId = null;
    this.send({ op: 'goto', path: uciPath(this.state.sharedAncestor(this.current)), clientOpId: id }, id);
  }

  /** Eigene Stelle melden (nur im freien Modus, höchstens alle {@link ROOM_CURSOR_MS}). */
  private scheduleCursor(): void {
    if (this.closed || !this.joined || this.state.shared || this.state.privateTry) return;
    clearTimeout(this.cursorTimer);
    const wait = Math.max(0, this.cursorSentAt + ROOM_CURSOR_MS - Date.now());
    this.cursorTimer = setTimeout(() => {
      const path = uciPath(this.state.sharedAncestor(this.current));
      const k = path.join(' ');
      if (k === this.lastCursor) return;
      this.lastCursor = k;
      this.cursorSentAt = Date.now();
      this.rooms.op(this.token, this.key, { op: 'cursor', path }, this.displayName).subscribe({ error: () => { /* nur Anzeige */ } });
    }, wait);
  }

  onTreeAction(e: { kind: MoveTreeAction; node: AnalysisNode }): void {
    if (e.kind === 'star') return;
    let locked = this.state.apart;
    if (this.state.isLocal(e.node)) {
      // Eigene Züge kennt der Server nicht: alles geschieht nur hier.
      if (e.kind === 'delete') { this.state.removeLocal(e.node); locked = false; }
      else locked = !this.state.arrangeLocal(e.node, e.kind);
      this.refresh();
      if (!locked) return;
    }
    if (!this.state.canEdit) { this.snackbar.info(this.translate.instant('analysisRoom.viewOnly')); return; }
    if (locked) { this.snackbar.info(this.translate.instant('analysisRoom.local.treeLocked')); return; }
    const op = e.kind === 'delete' ? 'remove' : e.kind;
    this.send({ op, path: uciPath(e.node) });
  }

  /** „Zurück zum Leiter“ (bzw. zur gemeinsamen Stellung): eigene Züge weg, wieder mitgehen. */
  rejoin(): void {
    this.state.rejoin();
    this.refresh();
    this.scheduleCursor();
  }

  /** Steht man gerade auf einem Zug, den nur dieser Browser kennt? */
  get onLocal(): boolean { return this.state.isLocal(this.current); }

  /** Weg zurück anbieten: wer sich gelöst hat, und wer teilen darf, aber noch auf eigenen Zügen steht (von dort die Leitung
   *  übernommen oder auf „Frei“ gestellt). */
  get canRejoin(): boolean { return this.state.detached || (this.onLocal && this.state.canEdit); }
  get rejoinLabel(): string {
    if (this.state.shared) return 'analysisRoom.local.backShared';
    return this.state.isLeader ? 'analysisRoom.private.back' : 'analysisRoom.local.backLeader';
  }

  setFollow(on: boolean): void {
    if (on && this.state.detached) { this.state.follow = true; this.rejoin(); return; }
    this.state.follow = on;
    // „Frei“ heißt: im gemeinsamen Baum weiterarbeiten. Nur hier stehende Züge bleiben trotzdem örtlich (isLocal).
    if (!on && this.state.canEdit) this.state.detached = false;
    if (this.state.syncPosition()) this.refresh();
    this.scheduleCursor();
    this.cdr.markForCheck();
  }

  // ── Privat ausprobieren (1.104.0) ───────────────────────────────────────────────────────────────────────────────

  /** Läuft gerade „Diese Linie teilen“? */
  sharingLine = false;

  /** Umschalter „Privat ausprobieren“ (Kürzel P). Ausschalten mit privaten Zügen fragt nach (sie gingen verloren). */
  setPrivate(on: boolean, toggle?: { checked: boolean }): void {
    if (on) {
      if (!this.state.startPrivate()) { if (toggle) toggle.checked = false; return; }
      this.sendGoto();   // was schon geblättert ist, gehört noch zur geteilten Stellung
      // Geteilte Engine-Linien pausieren: sie trügen die private Stellung samt Linien an alle.
      if (this.sharing) this.pauseSharedLines();
      clearTimeout(this.cursorTimer);
      this.sendPrivateFlag();
      this.cdr.markForCheck();
      return;
    }
    this.backToShared(toggle);
  }

  /** „Zurück zur geteilten Stellung“: private Züge verwerfen (mit Rückfrage, wenn es welche gibt). */
  backToShared(toggle?: { checked: boolean }): void {
    if (!this.state.privateTry) return;
    if (!this.state.hasLocal) { this.finishPrivate(); return; }
    this.confirm.ask('analysisRoom.private.discardConfirm', undefined,
      { confirm: this.translate.instant('analysisRoom.private.discard') }).subscribe(ok => {
      if (ok) this.finishPrivate();
      else if (toggle) toggle.checked = true;
      this.cdr.markForCheck();
    });
  }

  private finishPrivate(): void {
    this.state.endPrivate();
    this.privateEnded();
    this.refresh();
  }

  /** Nach dem Ende von „privat“ (gleich wie): Flag an den Server, geteilte Engine wieder aufnehmen. */
  private privateEnded(): void {
    this.sendPrivateFlag();
    if (this.sharing) { this.linesSentKey = ''; this.linesSentAt = 0; if (this.lastLines) this.scheduleLines(); }
    this.lastCursor = '';
    this.scheduleCursor();
    this.cdr.markForCheck();
  }

  /**
   * „Diese Linie teilen“ (bzw. „Von hier weiterführen“): die privaten Züge bis zur eigenen Stelle Zug für Zug als `addMove` in
   * den gemeinsamen Baum, danach dorthin führen; andere private Züge fallen weg.
   */
  sharePrivateLine(): void {
    if (!this.state.privateTry || this.sharingLine) return;
    const target = this.current;
    const ops = this.state.privateLine(target);
    const path = uciPath(target);
    this.sharingLine = true;
    // Die eigene Stelle steht während des Teilens fest (sonst spränge sie mit jedem Echo auf die gemeinsame Stellung).
    const holdId = randomId(12);
    this.state.addPending(holdId);
    this.state.privateTry = false;
    this.outbox.next(() => from(ops).pipe(
      concatMap(o => this.rooms.op(this.token, this.key, { op: 'addMove', path: o.path, uci: o.uci, clientOpId: randomId(12) }, this.displayName)
        .pipe(timeout(ROOM_OP_TIMEOUT_MS))),
      tap({
      next: evt => { if (evt && this.state.apply(evt) === 'gap') this.join(); },
      error: (err: HttpErrorResponse) => {
        if (this.closed) return;
        this.sharingLine = false;
        this.state.privateTry = true;
        this.state.resolvePending(holdId);
        this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.private.shareFailed'));
        this.refresh();
      },
      complete: () => {
        this.sharingLine = false;
        // Was der Server bestätigt hat, ist schon gemeinsam; übrig bleiben private Seitenwege (und Züge, deren Echo der Strom
        // noch nachliefert — er hängt sie gleich wieder ein).
        this.state.discardLocal();
        this.state.model.goToNode(deepestOnPath(this.root, path));
        this.send({ op: 'goto', path, clientOpId: holdId }, holdId);
        this.privateEnded();
        this.refresh();
      },
    }), catchError(() => EMPTY)));
  }

  /** Kann man die eigene Stelle teilen? (privat und nicht schon auf der gemeinsamen Stellung) */
  get canSharePrivate(): boolean {
    return this.state.privateTry && (this.onLocal || uciPath(this.current).join(' ') !== this.state.roomPos.join(' '));
  }

  private sendPrivateFlag(): void {
    if (this.closed || !this.joined) return;
    this.rooms.op(this.token, this.key, { op: 'cursor', path: [...this.state.roomPos], private: this.state.privateTry }, this.displayName)
      .subscribe({ error: () => { /* nur Anzeige; die nächste Anwesenheit gleicht ab */ } });
  }

  private pauseSharedLines(): void {
    clearTimeout(this.linesTimer);
    this.linesTimer = undefined;
    this.rooms.shareLines(this.token, this.key, null).subscribe({ error: () => { /* der Server räumt beim Gehen selbst */ } });
  }

  takeLead(): void {
    this.rooms.op(this.token, this.key, { op: 'lead' }, this.displayName).subscribe({
      next: evt => {
        if (evt) this.state.apply(evt);
        // Wer übernimmt, nimmt seine Stellung mit: die anderen (mit „Folgen“) springen dorthin — von einer eigenen Linie aus
        // zum letzten gemeinsamen Zug (die eigenen Züge bleiben beim Übernehmenden).
        this.state.detached = false;
        const id = randomId(12);
        this.state.addPending(id);
        this.send({ op: 'goto', path: uciPath(this.state.sharedAncestor(this.current)), clientOpId: id }, id);
        this.cdr.markForCheck();
      },
      error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.opFailed')),
    });
  }

  // ── Regeln und Ende ─────────────────────────────────────────────────────────────────────────────────────────────

  get roomSettings(): RoomSettings { return settingsOf(this.state); }

  changeRules(): void {
    const s = this.state;
    const data: RoomRulesDialogData = { settings: this.roomSettings, people: s.leadCandidates, leader: s.leader, maySetPassOn: s.isOwner || !s.owned };
    this.dialog.open(RoomRulesDialogComponent, { data, autoFocus: 'dialog', width: '480px', maxWidth: '94vw' })
      .afterClosed().subscribe((r?: RoomRulesResult) => {
        if (!r) return;
        this.applyRules(r.settings);
        if (r.person && r.person !== s.leader) this.giveLead(r.person);
        else if (r.settings.lead === 'me' && !s.isLeader) this.takeLead();
      });
  }

  /** Ändert sich die Engine-Stufe, beendet der Server geteiltes Rechnen — wer trotzdem zeigen will, schaltet es wieder ein. */
  private applyRules(settings: RoomSettings): void {
    if (this.sharing && settings.engine !== this.state.engine) this.stopSharing(false);
    this.send({ op: 'rules', ...rulesRequest(settings) });
  }

  giveLead(to: string): void { this.send({ op: 'giveLead', to }); }

  /** „Raum beenden“ (Besitzer): Ausgewähltes übernehmen, danach schreibt nur noch der Besitzer; der Raum bleibt unter „Meine Räume“. */
  end(): void {
    this.ending.end(this.state, this.pgnShapes).subscribe(done => {
      if (!done) return;
      if (!this.state.isLeader) this.send({ op: 'lead' });   // „nur die Leitung schreibt“ sperrt sonst die Falschen
      this.applyRules({ ...this.roomSettings, lead: 'me', passOn: false, follow: 'free', write: 'leader' });
      void this.router.navigateByUrl(this.cameFrom ? roomReturnUrl(this.cameFrom, this.state) : '/analysis/rooms');   // die Reihe läuft auch danach zu Ende
    });
  }

  // ── Engine teilen (Phase 3) ─────────────────────────────────────────────────────────────────────────────────────

  setSharing(on: boolean): void {
    if (on) {
      if (!this.state.canShareEngine || !this.engineActive) return;
      this.sharing = true;
      this.linesSentKey = '';
      this.linesSentAt = 0;
      if (this.lastLines) this.scheduleLines();
    } else {
      this.stopSharing(true);
    }
    this.cdr.markForCheck();
  }

  private stopSharing(tellServer: boolean): void {
    const was = this.sharing;
    this.sharing = false;
    clearTimeout(this.linesTimer);
    this.linesTimer = undefined;
    if (was && tellServer) this.rooms.shareLines(this.token, this.key, null).subscribe({ error: () => { /* der Server räumt beim Gehen selbst */ } });
  }

  /**
   * Eigene Ausgabe gedrosselt an alle: höchstens alle {@link ROOM_LINES_MS} und nur, wenn sich Tiefe oder bester Zug geändert
   * hat (oder die Stellung). Die Linien tragen den Weg der Stellung — Empfänger anderswo zeigen sie nicht.
   */
  private scheduleLines(): void {
    if (this.closed || !this.sharing || this.linesTimer || this.state.privateTry) return;
    const wait = Math.max(0, this.linesSentAt + ROOM_LINES_MS - Date.now());
    this.linesTimer = setTimeout(() => {
      this.linesTimer = undefined;
      const l = this.lastLines;
      if (!this.sharing || this.state.privateTry || !l || l.lines.length === 0) return;
      if (!this.state.canShareEngine) { this.stopSharing(false); this.cdr.markForCheck(); return; }
      const k = `${l.path.join(' ')}|${l.depth}|${l.lines[0]?.pvUci[0] ?? ''}`;
      if (k === this.linesSentKey) return;
      this.linesSentKey = k;
      this.linesSentAt = Date.now();
      this.rooms.shareLines(this.token, this.key, { path: l.path, depth: l.depth, lines: toSharedLines(l.lines) })
        .subscribe({ error: () => { /* gedrosselt oder Leitung weg: das nächste Update versucht es wieder */ } });
    }, wait);
  }

  /** „Zu X springen“: zur Stelle eines Teilnehmers (der Leiter steht auf der gemeinsamen Stellung). */
  jumpTo(p: RoomParticipant): void {
    const path = p.id === this.state.leader ? this.state.roomPos : p.cursor;
    this.goToNode(deepestOnPath(this.root, path));
  }

  /** Klick auf eine Marke im Zugbaum. */
  jumpToId(id: string): void {
    const p = this.state.participants.find(x => x.id === id);
    if (p) this.jumpTo(p);
  }

  color(id: string): string { return roomColor(this.state.colorOf(id)); }

  // ── Anmerkungen (Phase 2) ───────────────────────────────────────────────────────────────────────────────────────

  get currentPath(): string[] { return uciPath(this.current); }
  get currentLabel(): string { return this.current.parent ? numberedSan(this.current) : ''; }
  get currentComments(): RoomComment[] { return this.state.commentsAt(this.currentPath); }
  get hasMyShapes(): boolean { return this.userShapes.length > 0; }
  get hasShapesHere(): boolean { return this.state.shapesAt(this.currentPath).length > 0; }

  setGlyph(glyph: string): void { this.send({ op: 'glyph', path: this.currentPath, glyph }); }
  addComment(text: string): void { this.send({ op: 'comment', path: this.currentPath, text }); }
  editComment(e: { id: string; text: string }): void { this.send({ op: 'editComment', commentId: e.id, text: e.text }); }
  deleteComment(id: string): void { this.send({ op: 'deleteComment', commentId: id }); }
  clearAllShapes(): void { this.send({ op: 'clearShapes', path: this.currentPath }); }

  /** Eigene Zeichnung geändert (Rechtsklick-Ziehen am Brett): sofort zeigen und an alle schicken. */
  onUserShapes(drawn: DrawShape[]): void {
    if (!this.state.canEdit) return;
    const list: RoomShape[] = [];
    for (const d of drawn) {
      const dest = d.dest && d.dest !== d.orig ? d.dest : null;
      if (!list.some(x => x.o === d.orig && (x.d ?? null) === dest)) list.push(dest ? { o: d.orig, d: dest } : { o: d.orig });
    }
    const id = randomId(12);
    const path = this.currentPath;
    this.state.setMyShapes(path, list, id);
    this.send({ op: 'shapes', path, shapes: list, clientOpId: id });
    this.updateRoomView();
    this.cdr.markForCheck();
  }

  clearMyShapes(): void { this.onUserShapes([]); }

  /** Abgeleitete Ansicht aus dem Raumzustand: Formen auf dem Brett, Marken im Baum, Kurzzeichen, PGN-Formen. */
  private updateRoomView(): void {
    const path = this.currentPath;
    const me = this.state.me;
    const sets = this.state.shapesAt(path);
    this.userShapes = (sets.find(x => x.by === me)?.shapes ?? [])
      .map(x => x.d ? { orig: x.o as Key, dest: x.d as Key, brush: 'green' } : { orig: x.o as Key, brush: 'green' });
    const others: DrawShape[] = [];
    for (const set of sets) {
      if (set.by === me) continue;
      const brush = `p${((this.state.colorOf(set.by) % ROOM_PALETTE.length) + ROOM_PALETTE.length) % ROOM_PALETTE.length}`;
      for (const x of set.shapes) others.push(x.d ? { orig: x.o as Key, dest: x.d as Key, brush } : { orig: x.o as Key, brush });
    }
    // Geteilte Linien des Leiters als Pfeile — nur, wenn die eigene Engine nicht selbst zeichnet (sonst doppelt).
    const shared = this.state.sharedLinesAt(path);
    const engineShapes = this.engineShapes.length > 0 || !shared ? this.engineShapes : engineArrows(sharedToAnalysisLines(shared), arrowBrush);
    this.shapes = [...others, ...engineShapes.map(x => ({ ...x, brush: x.brush ? `eng-${x.brush}` : x.brush }))];

    this.labels = participantLabels(this.state.participants);
    const markers = new Map<AnalysisNode, MoveTreeMarker[]>();
    if (!this.state.shared) {
      for (const p of this.state.participants) {
        if (p.id === me) continue;
        const node = deepestOnPath(this.root, p.id === this.state.leader ? this.state.roomPos : p.cursor);
        const list = markers.get(node) ?? [];
        list.push({ id: p.id, name: p.name, label: this.labels.get(p.id) ?? '?', color: this.color(p.id) });
        markers.set(node, list);
      }
    }
    this.markers = markers;

    const pgn = new Map<AnalysisNode, PgnShape[]>();
    for (const set of this.state.shapeSets) {
      const node = nodeAtUciPath(this.root, set.path);
      if (!node) continue;
      const color = ROOM_PGN_COLORS[this.state.colorOf(set.by) % ROOM_PGN_COLORS.length] ?? 'G';
      pgn.set(node, [...(pgn.get(node) ?? []), ...set.shapes.map(x => ({ o: x.o, d: x.d ?? null, color }))]);
    }
    this.pgnShapes = pgn;
  }

  share(): void {
    this.dialog.open(RoomShareDialogComponent, {
      data: { token: this.token, editKey: this.state.takesPart ? this.key : null, canEdit: this.state.takesPart, title: this.state.title },
      autoFocus: false, maxWidth: '94vw',
    });
  }

  /** Umbenennen (nur Besitzer-Konto) — alle im Raum sehen den neuen Namen über das Ereignis `title`. */
  rename(): void {
    this.prompt.ask({
      title: this.translate.instant('analysisRoom.rename.title'),
      fields: [{ key: 'title', label: this.translate.instant('analysisRoom.titleLabel'), value: this.state.title ?? '' }],
    }).subscribe(v => {
      if (!v) return;
      this.rooms.rename(this.token, v['title'] ?? '').subscribe({
        error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.rename.failed')),
      });
    });
  }

  flip(): void { this.orientation = this.orientation === 'white' ? 'black' : 'white'; }

  /** „Als Analyse speichern“: der gemeinsame Baum als eigener Eintrag im Analyse-Verlauf (mit Konto). */
  saveAsAnalysis(): void {
    if (this.saving) return;
    this.saving = true;
    // Formen als [%cal]/[%csl] vor den Kommentar (der Verlauf kennt nur EINEN Text je Zug), auch an der Ausgangsstellung.
    const tree = treeWithShapes(this.root, this.pgnShapes);
    const { current } = toDto(this.root, this.current);
    this.history.save({ id: null, startFen: this.root.fen, title: this.state.title || this.translate.instant('analysisRoom.savedTitle'), tree, current })
      .subscribe({
        next: entry => {
          this.saving = false;
          this.snackbar.success(this.translate.instant('analysisRoom.saved'), { action: 'analysisRoom.openSaved', duration: 6000 })
            .onAction().subscribe(() => void this.router.navigate(['/analysis'], { queryParams: { history: entry.id } }));
          this.cdr.markForCheck();
        },
        error: (err: HttpErrorResponse) => {
          this.saving = false;
          this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.saveFailed'));
          this.cdr.markForCheck();
        },
      });
  }

  // ── Engine ──────────────────────────────────────────────────────────────────────────────────────────────────────

  onEngineToggle(on: boolean): void {
    this.engineOn = on;
    this.settings.saveEngineOn(on);
    if (!on && this.sharing) this.stopSharing(true);
    this.refresh();
  }

  onDepthChange(d: number): void {
    this.depthSetting = d;
    this.settings.saveDepth(d);
    this.engine.setDepth(d);
    this.refresh();
  }

  onLinesChange(n: number): void {
    this.linesCount = n;
    this.settings.saveLines(n);
    this.engine.setMultiPv(n);
    this.refresh();
  }

  private onEngine(fen: string, depth: number, lines: AnalysisLine[]): void {
    if (!this.engineActive || fen !== this.current.fen) return;
    if (lines.length > 0) this.engineFailed = false;
    this.lastLines = { path: this.currentPath, depth, lines };
    if (this.sharing) this.scheduleLines();
    this.depth = depth;
    this.displayLines = toDisplayLines(fen, lines, 12);
    const bar = evalBar(lines[0] ?? null, this.terminal);
    this.evalKnown = !!lines[0] || !!this.terminal;
    this.evalText = bar.evalText;
    this.whiteHeight = bar.whiteHeight;
    this.engineShapes = engineArrows(lines, arrowBrush);
    this.updateRoomView();
    this.cdr.markForCheck();
  }

  // ── Brett ───────────────────────────────────────────────────────────────────────────────────────────────────────

  private refresh(): void {
    if (this.closed) return;
    const fen = this.current.fen;
    let c: Chess;
    try { c = new Chess(fen); } catch { return; }
    this.boardFen = fen;
    this.turnColor = c.turn() === 'w' ? 'white' : 'black';
    this.isCheck = c.isCheck();
    // Jeder darf ziehen (1.103.0) — ohne Schreibrecht bzw. beim Folgen nur bei sich (onMove entscheidet).
    this.dests = legalDests(c);
    const lm = this.current.uci;
    this.lastMove = lm ? [lm.substring(0, 2) as Key, lm.substring(2, 4) as Key] : undefined;
    this.terminal = c.moves().length > 0 ? null : terminalStateOf(c);
    this.syncEngine();
    this.updateRoomView();
    this.cdr.markForCheck();
  }

  /**
   * Eigene Engine dem Brett nachziehen. Neu gerechnet wird nur, wenn sich etwas ändert, das die Suche betrifft: Stellung,
   * Erlaubnis (an/aus, Engine-Stufe, Leitung) oder Tiefe/Linienzahl. Alles andere im Raum (Kommentare, Formen, Symbole, Züge
   * anderswo im Baum, Neuverbinden) lässt Suche, Linien und Balken stehen — sonst käme sie in einem lebhaften Raum nie in die Tiefe.
   */
  private syncEngine(): void {
    if (this.closed) return;
    // Engine-Sperre (Phase 3): ein Nicht-Leiter rechnet dann gar nicht (keine Karte, keine Pfeile, kein Balken).
    if (this.sharing && !this.state.canShareEngine) this.stopSharing(false);
    const run = this.engineActive && !this.terminal;
    const key = `${this.boardFen}|${run ? `${this.depthSetting}|${this.linesCount}` : 'aus'}`;
    if (key === this.engineKey) {
      // Dieselbe Stellung über einen anderen Weg (Zugumstellung): geteilte Linien tragen den Weg.
      if (this.lastLines) this.lastLines = { ...this.lastLines, path: this.currentPath };
      return;
    }
    this.engineKey = key;
    this.engineRetried = false;
    this.clearEngineOutput();
    if (run) this.startEngine(); else { this.clearEngineFailure(); this.engine.stop(); }
  }

  private clearEngineOutput(): void {
    this.engineShapes = [];
    this.lastLines = null;
    this.displayLines = [];
    this.depth = 0;
    const bar = evalBar(null, this.terminal);
    this.evalKnown = !!this.terminal;
    this.evalText = bar.evalText;
    this.whiteHeight = bar.whiteHeight;
  }

  private clearEngineFailure(): void {
    clearTimeout(this.engineRetryTimer);
    this.engineRetryTimer = undefined;
    this.engineFailed = false;
  }

  private startEngine(): void {
    this.clearEngineFailure();
    // Ein Fehlschlag kommt über engineFatalError$ (onEngineFailed), nicht über das Promise.
    this.engine.analyze(this.boardFen).catch(() => { /* gemeldet über engineFatalError$ */ });
  }

  /**
   * Die Engine startet nicht oder hat nach einem Absturz aufgegeben: sagen statt „Berechne…“ stehen zu lassen und nach
   * {@link ROOM_ENGINE_RETRY_MS} genau einmal je Stellung und Einstellung neu versuchen. Danach geht es mit dem Knopf, einer
   * anderen Stellung oder anderen Einstellungen weiter.
   */
  private onEngineFailed(): void {
    // Ohne Schlüssel lief hier noch nichts: der Dienst meldet beim Anmelden auch einen alten Fehler einer anderen Seite.
    if (this.engineKey === null || !this.engineActive || this.terminal) return;
    this.clearEngineOutput();
    this.engineFailed = true;
    if (!this.engineRetried && !this.engineRetryTimer) {
      this.engineRetryTimer = setTimeout(() => {
        this.engineRetried = true;
        this.startEngine();
        this.cdr.markForCheck();
      }, ROOM_ENGINE_RETRY_MS);
    }
    this.updateRoomView();
    this.cdr.markForCheck();
  }

  /** „Erneut versuchen“ am Hinweis. */
  retryEngine(): void {
    if (this.engineActive && !this.terminal) this.startEngine();
    this.cdr.markForCheck();
  }

  presentView(): PresentView | null {
    if (!this.loaded) return null;
    // Farben der Teilnehmer (`p0` …) kennt nur der Raum: fürs Publikum die nächste gewöhnliche.
    const plain = (brush?: string) => brush?.startsWith('p') ? { B: 'blue', R: 'red', G: 'green', Y: 'yellow' }[ROOM_PGN_COLORS[Number(brush.slice(1))]] : brush;
    const engine = (s: DrawShape) => !!s.brush?.startsWith('eng-');
    const own = this.engineActive, shared = own ? null : this.sharedHere, lines = own ? this.displayLines : this.sharedLinesView;
    return treePresentView(this.root, this.current, {
      fen: this.boardFen, flipped: this.orientation === 'black', title: this.state.title, move: this.currentLabel, lastMove: this.lastMove,
      comment: this.currentComments.map(c => c.text).join('\n'), evaluation: own ? this.evalKnown ? this.evalText : null : lines[0]?.evalText,
      lines, depth: own ? this.depth : shared?.depth,
    }, [...this.shapes.filter(s => !engine(s)), ...this.userShapes].map(s => ({ ...s, brush: plain(s.brush) })),
    this.shapes.filter(engine).map(s => ({ ...s, brush: s.brush!.slice(4) })));
  }

  shortcuts(): ShortcutId[] { return available([this.loaded, 'previous', 'next', 'tabMoves', 'tabReview'], [this.loaded && this.state.ownEngineAllowed, 'engine'], [this.loaded && (this.state.mayTryPrivate || this.state.privateTry), 'privateTry']); }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e) || !this.loaded) return;
    const id = shortcutOf(e);
    if (id === 'previous') { e.preventDefault(); this.prev(); }
    else if (id === 'next') { e.preventDefault(); this.next(); }
    else if ((id === 'tabMoves' || id === 'tabReview') && this.tabs.selectByKey(id)) e.preventDefault();
    else if (id === 'engine' && this.state.ownEngineAllowed) { e.preventDefault(); if (!e.repeat) this.onEngineToggle(!this.engineOn); }
    else if (isShortcut(e, 'privateTry') && (this.state.mayTryPrivate || this.state.privateTry)) {
      e.preventDefault();
      this.setPrivate(!this.state.privateTry);
    }
  }

  ngOnDestroy(): void { this.shutDown(); }

  private shutDown(): void {
    this.closed = true;
    this.streamSub?.unsubscribe();
    this.engineSub?.unsubscribe();
    this.engineErrorSub?.unsubscribe();
    clearTimeout(this.engineRetryTimer);
    clearTimeout(this.cursorTimer);
    clearTimeout(this.gotoTimer);
    clearTimeout(this.linesTimer);
    this.engine.stop();
  }
}
