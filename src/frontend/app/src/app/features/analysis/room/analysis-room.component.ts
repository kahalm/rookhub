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
import { Subscription } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { apiErrorText } from '../../../core/api-error';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { AnalysisBoardComponent } from '../analysis-board.component';
import { AnalysisEngineCardComponent, arrowBrush } from '../analysis-engine-card.component';
import { AnalysisEngineService, AnalysisLine } from '../analysis-engine.service';
import { AnalysisGameActionsComponent } from '../analysis-game-actions.component';
import { AnalysisHistoryService } from '../analysis-history.service';
import { AnalysisMoveTreeComponent, MoveTreeAction } from '../analysis-move-tree.component';
import { engineArrows, evalBar, legalDests, TerminalState, terminalStateOf } from '../analysis-readout';
import { AnalysisSettings, DEPTH_OPTIONS } from '../analysis-settings';
import { AnalysisNode, playUci, toDto } from '../analysis-tree';
import { boardMove } from '../analysis-line-model';
import { EngineDisplayLine, toDisplayLines } from '../engine-lines.util';
import { EvalPeekComponent } from '../eval-peek.component';
import { AnalysisRoomState, deepestOnPath, uciPath } from './analysis-room-state';
import { AnalysisRoomService, randomId } from './analysis-room.service';
import { RoomMode, RoomOpRequest, RoomParticipant, RoomStreamEvent } from './analysis-room.models';
import { RoomShareDialogComponent } from './room-share-dialog.component';

/** So oft meldet der Browser seine Stelle (freier Modus) höchstens. */
export const ROOM_CURSOR_MS = 1500;
/** Sprünge in der Navigation werden so lange gesammelt, bevor die gemeinsame Stellung umgestellt wird (Pfeiltasten). */
export const ROOM_GOTO_MS = 250;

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
    MatSlideToggleModule, TranslatePipe, IconLabelDirective, HelpHintComponent, LoadErrorComponent, AnalysisBoardComponent,
    AnalysisEngineCardComponent, AnalysisMoveTreeComponent, AnalysisGameActionsComponent, EvalPeekComponent,
  ],
  templateUrl: './analysis-room.component.html',
  styleUrl: './analysis-room.component.scss',
})
export class AnalysisRoomComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rooms = inject(AnalysisRoomService);
  readonly auth = inject(AuthService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly engine = inject(AnalysisEngineService);
  private readonly history = inject(AnalysisHistoryService);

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
  shapes: DrawShape[] = [];
  terminal: TerminalState = null;

  // Engine (lokal, wie am Analysebrett)
  engineOn = false;
  depthSetting = 22;
  linesCount = 3;
  readonly depthOptions = DEPTH_OPTIONS;
  depth = 0;
  displayLines: EngineDisplayLine[] = [];
  evalText = '0.00';
  whiteHeight = 50;
  private readonly settings = new AnalysisSettings();

  private streamSub?: Subscription;
  private engineSub?: Subscription;
  private cursorTimer?: ReturnType<typeof setTimeout>;
  private cursorSentAt = 0;
  private lastCursor = '';
  private gotoTimer?: ReturnType<typeof setTimeout>;
  private gotoPendingId: string | null = null;

  constructor() {
    this.state = new AnalysisRoomState(this.rooms.participantId());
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
  /** Modus umstellen dürfen Leiter und Besitzer-Konto. */
  get canSetMode(): boolean { return this.state.canEdit && (this.state.isLeader || this.state.isOwner); }

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    this.takeKeyFromFragment();
    this.key = this.rooms.storedKey(this.token);
    this.engine.setDepth(this.depthSetting);
    this.engine.setMultiPv(this.linesCount);
    this.engineSub = this.engine.analysis$.subscribe(s => this.onEngine(s.fen, s.depth, s.lines));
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
        this.state.load(dto);
        this.loaded = true;
        this.refresh();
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

  private join(): void {
    this.joined = true;
    this.streamSub?.unsubscribe();
    this.streamSub = this.rooms.stream(this.token, this.displayName, () => this.state.version >= 0 ? this.state.version : null)
      .subscribe(e => this.onEvent(e));
  }

  private onEvent(e: RoomStreamEvent): void {
    switch (e.type) {
      case 'snapshot':
        this.state.load(e.snapshot);
        this.refresh();
        break;
      case 'op': {
        const r = this.state.apply(e.op);
        if (r === 'gap') { this.join(); return; }   // Lücke: mit since = eigener Version neu verbinden
        if (r === 'applied') this.refresh();
        break;
      }
      case 'presence':
        this.state.setParticipants(e.participants, e.leader);
        break;
      case 'cursor':
        this.state.setCursor(e.id, e.path);
        break;
      case 'state':
        this.connection = e.state === 'live' ? 'live' : e.state === 'offline' ? 'offline' : 'reconnecting';
        break;
    }
    this.cdr.markForCheck();
  }

  // ── Operationen ─────────────────────────────────────────────────────────────────────────────────────────────────

  private send(req: RoomOpRequest, pendingId?: string): void {
    this.rooms.op(this.token, this.key, req, this.displayName).subscribe({
      next: evt => {
        const r = evt ? this.state.apply(evt) : null;
        if (r === 'applied') this.refresh();
        if (pendingId) {
          // Liegt der Strom noch hinter der Antwort (Lücke), bestätigt erst sein Ereignis — sonst spränge das Brett kurz zurück.
          // Kommt es nicht (Strom gestört), gilt nach 5 s trotzdem wieder der Stand des Servers.
          if (r === 'gap') setTimeout(() => this.settle(pendingId), 5000);
          else this.settle(pendingId);
        }
        this.cdr.markForCheck();
      },
      error: (err: HttpErrorResponse) => {
        if (pendingId) this.state.resolvePending(pendingId);
        this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.opFailed'));
        this.resync();
      },
    });
  }

  private settle(pendingId: string): void {
    const before = this.current;
    this.state.resolvePending(pendingId);
    if (this.current !== before) this.refresh();
    this.cdr.markForCheck();
  }

  /** Nach einem Fehler den Vollstand neu holen (die eigene, optimistische Änderung fällt dann weg). */
  private resync(): void {
    this.rooms.get(this.token, this.key).subscribe({
      next: dto => { this.state.load(dto); this.refresh(); this.cdr.markForCheck(); },
      error: () => { /* der Strom holt es nach */ },
    });
  }

  onMove(ev: { orig: Key; dest: Key; promotion?: string }): void {
    if (!this.state.canEdit) { this.refresh(); this.snackbar.info(this.translate.instant('analysisRoom.viewOnly')); return; }
    const r = boardMove(this.current.fen, ev);
    if (r.kind !== 'ok') { this.refresh(); return; }
    const parent = this.current;
    const path = uciPath(parent);
    const node = playUci(parent, r.move.uci);
    if (!node) { this.refresh(); return; }
    this.state.model.treeVersion++;
    if (this.state.follows && !this.state.drives) this.state.follow = false;
    this.state.model.goToNode(node);
    const id = randomId(12);
    if (this.state.drives) this.state.addPending(id);
    this.send({ op: 'addMove', path, uci: node.uci, clientOpId: id }, id);
    this.afterNavigate(false);
  }

  /** Eigene Navigation (Zugliste, Pfeile, Knöpfe). Im gemeinsamen Brett fahren Zuschauer nie; wer folgt, hört damit auf. */
  goToNode(node: AnalysisNode): void {
    if (!this.state.canNavigate) { this.snackbar.info(this.translate.instant('analysisRoom.viewOnly')); return; }
    if (node === this.current) return;
    if (this.state.follows && !this.state.drives) this.state.follow = false;
    this.state.model.goToNode(node);
    this.afterNavigate(true);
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
    if (gotoNeeded && this.state.drives) this.scheduleGoto();
    this.scheduleCursor();
    this.cdr.markForCheck();
  }

  private scheduleGoto(): void {
    if (!this.gotoPendingId) {
      this.gotoPendingId = randomId(12);
      this.state.addPending(this.gotoPendingId);
    }
    clearTimeout(this.gotoTimer);
    this.gotoTimer = setTimeout(() => {
      const id = this.gotoPendingId!;
      this.gotoPendingId = null;
      this.send({ op: 'goto', path: uciPath(this.current), clientOpId: id }, id);
    }, ROOM_GOTO_MS);
  }

  /** Eigene Stelle melden (nur im freien Modus, höchstens alle {@link ROOM_CURSOR_MS}). */
  private scheduleCursor(): void {
    if (!this.joined || this.state.shared) return;
    clearTimeout(this.cursorTimer);
    const wait = Math.max(0, this.cursorSentAt + ROOM_CURSOR_MS - Date.now());
    this.cursorTimer = setTimeout(() => {
      const path = uciPath(this.current);
      const k = path.join(' ');
      if (k === this.lastCursor) return;
      this.lastCursor = k;
      this.cursorSentAt = Date.now();
      this.rooms.op(this.token, this.key, { op: 'cursor', path }, this.displayName).subscribe({ error: () => { /* nur Anzeige */ } });
    }, wait);
  }

  onTreeAction(e: { kind: MoveTreeAction; node: AnalysisNode }): void {
    if (e.kind === 'star') return;
    if (!this.state.canEdit) { this.snackbar.info(this.translate.instant('analysisRoom.viewOnly')); return; }
    const op = e.kind === 'delete' ? 'remove' : e.kind;
    this.send({ op, path: uciPath(e.node) });
  }

  setFollow(on: boolean): void {
    this.state.follow = on;
    if (this.state.syncPosition()) this.refresh();
    this.scheduleCursor();
    this.cdr.markForCheck();
  }

  takeLead(): void {
    this.rooms.op(this.token, this.key, { op: 'lead' }, this.displayName).subscribe({
      next: evt => {
        if (evt) this.state.apply(evt);
        // Wer übernimmt, nimmt seine Stellung mit: die anderen (mit „Folgen“) springen dorthin.
        this.send({ op: 'goto', path: uciPath(this.current) });
        this.cdr.markForCheck();
      },
      error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.opFailed')),
    });
  }

  setMode(mode: RoomMode): void {
    if (mode === this.state.mode) return;
    this.send({ op: 'mode', mode });
  }

  /** „Zu X springen“: zur Stelle eines Teilnehmers (der Leiter steht auf der gemeinsamen Stellung). */
  jumpTo(p: RoomParticipant): void {
    const path = p.id === this.state.leader ? this.state.roomPos : p.cursor;
    this.goToNode(deepestOnPath(this.root, path));
  }

  share(): void {
    this.dialog.open(RoomShareDialogComponent, {
      data: { token: this.token, editKey: this.state.canEdit ? this.key : null }, autoFocus: false, maxWidth: '95vw',
    });
  }

  flip(): void { this.orientation = this.orientation === 'white' ? 'black' : 'white'; }

  /** „Als Analyse speichern“: der gemeinsame Baum als eigener Eintrag im Analyse-Verlauf (mit Konto). */
  saveAsAnalysis(): void {
    if (this.saving) return;
    this.saving = true;
    const { tree, current } = toDto(this.root, this.current);
    this.history.save({ id: null, startFen: this.root.fen, title: this.translate.instant('analysisRoom.savedTitle'), tree, current })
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
    if (!this.engineOn || fen !== this.current.fen) return;
    this.depth = depth;
    this.displayLines = toDisplayLines(fen, lines, 12);
    const bar = evalBar(lines[0] ?? null, this.terminal);
    this.evalText = bar.evalText;
    this.whiteHeight = bar.whiteHeight;
    this.shapes = engineArrows(lines, arrowBrush);
    this.cdr.markForCheck();
  }

  // ── Brett ───────────────────────────────────────────────────────────────────────────────────────────────────────

  private refresh(): void {
    const fen = this.current.fen;
    let c: Chess;
    try { c = new Chess(fen); } catch { return; }
    this.boardFen = fen;
    this.turnColor = c.turn() === 'w' ? 'white' : 'black';
    this.isCheck = c.isCheck();
    // Zuschauer und wer im gemeinsamen Brett nicht fahren darf, bekommen keine Zugziele.
    this.dests = this.state.canEdit ? legalDests(c) : new Map();
    const lm = this.current.uci;
    this.lastMove = lm ? [lm.substring(0, 2) as Key, lm.substring(2, 4) as Key] : undefined;
    this.terminal = c.moves().length > 0 ? null : terminalStateOf(c);
    this.shapes = [];
    this.displayLines = [];
    this.depth = 0;
    const bar = evalBar(null, this.terminal);
    this.evalText = bar.evalText;
    this.whiteHeight = bar.whiteHeight;
    if (this.engineOn && !this.terminal) void this.engine.analyze(fen);
    else this.engine.stop();
    this.cdr.markForCheck();
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e) || !this.loaded) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); this.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); this.next(); }
  }

  ngOnDestroy(): void {
    this.streamSub?.unsubscribe();
    this.engineSub?.unsubscribe();
    clearTimeout(this.cursorTimer);
    clearTimeout(this.gotoTimer);
    this.engine.stop();
  }
}
