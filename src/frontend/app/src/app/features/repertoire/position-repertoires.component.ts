import { ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, ChangeDetectionStrategy, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, TimeoutError, timeout } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import {
  RepertoireService, RepertoirePositionMatch, RepertoireLineMatch,
  RepertoirePositionTree, PositionTreeNode, PositionTreeResult, RepertoireScope,
  SimilarPositionMatch,
} from '../../core/repertoire.service';
import { ChapterGroup, LineKeyResolver, chapterGroups, treeAsMatch, treeNodeAsLine } from './repertoire-line-link';
import { movesParam } from './merged-tree/merged-tree.util';
import type { PositionLinesData, PositionLinesResult } from './position-lines-dialog.component';
import { PositionTreeComponent } from './position-tree.component';
import { SimilarPositionsPanelComponent } from './similar-positions-panel.component';
import { SimilarPositionsSearch } from './similar-positions-search';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { whiteToMove } from '../../shared/chess/fen-side';
import { SanPipe } from '../../shared/chess/san.pipe';
import { pgnHeaderText } from '../../shared/pgn-viewer/pgn-header.util';

type PanelMode = 'list' | 'tree' | 'similar';
const MODE_KEY = 'rookhub_position_reps_mode';
/** Die Listen-Suche liest seit 1.106.0 einen Stellungsindex (Antwort in Millisekunden). Kommt nach dieser Zeit nichts,
 * bricht der Client ab und sagt „dauert zu lange" statt einer Minute Ladekreis. */
export const LIST_TIMEOUT_MS = 20_000;
/** Repertoires im Index-Aufbau: so oft und in diesem Abstand fragt die Liste von selbst nach. */
export const PENDING_POLL_MS = 5_000;
export const PENDING_POLL_MAX = 12;
/** Bis zu so vielen Repertoires im Ergebnis ist jedes gleich aufgeklappt; darüber bleiben alle zu (die Grundstellung
 * steht in JEDEM Repertoire — 189 offene Repertoires mit 63 000 Linien legten den Tab 16 s lahm, 1.138.3). */
export const AUTO_OPEN_MAX = 3;
/** Seitengröße beim Nachladen weiterer Linien EINES Repertoires (die Übersicht bringt je Repertoire die ersten 20). */
export const MORE_LINES_PAGE = 100;

/** Zeitüberschreitung statt Fehler: Client-Timeout, 504 vom nginx-Proxy, 408. */
export function isTimeoutError(err: unknown): boolean {
  if (err instanceof TimeoutError) return true;
  const status = (err as { status?: number } | null)?.status;
  return status === 504 || status === 408;
}

/**
 * „In welchen Repertoires kommt diese Stellung vor?" — wiederverwendbarer Knopf + Ergebnis-Panel.
 * Nimmt die aktuelle Brett-Stellung als `fen` und zeigt die Treffer in zwei umschaltbaren Sichten:
 *
 * - **Liste** (`POST /api/repertoires/position-lookup`): Repertoire → Kapitel → Linie, pro Linie
 *   „Trainieren" (Trainer) und „Ansehen" (Detail).
 * - **Baum** (`POST /api/repertoires/position-tree`): „wie geht mein Repertoire ab hier weiter?" —
 *   alle Vorkommen zu einem Zugbaum je Repertoire zusammengeführt, Varianten inklusive. Der Baum
 *   kommt deshalb vom Server: der Client-Parser (`parsePgnText`) wirft Varianten weg.
 * - **Ähnlich** (`POST /api/repertoires/similar-positions`): dieselbe Frage unscharf — „wo steht
 *   etwas, das SO AUSSIEHT?". Gewichtet Bauerngerüst/Material/Figurenplatzierung/König
 *   (Voreinstellung wählbar) und wertet optional auch den Farbtausch. Die Rechnung liegt komplett
 *   beim Server; hier werden nur Filter gestellt und Treffer samt Aufschlüsselung gezeigt.
 *   Optional kommt ein ZUG dazu — Zustand und Zug-Regeln: `SimilarPositionsSearch`.
 *
 * Die gewählte Sicht wird pro Gerät gemerkt. Hört ein Consumer auf `playMoves` (heute die Analyse),
 * spielt ein Klick im Baum die Zugfolge aufs Brett — die Stellung ändert sich, das Panel lädt neu
 * und der Baum wächst mit; so klickt man sich durchs eigene Repertoire.
 *
 * Baum und Ähnlich rechnen je Anfrage über ALLE Linien (Server: Zeitbudget, je Konto ein Fenster und
 * höchstens zwei gleichzeitige Scans). Deshalb bestellt jede neue Stellung die noch laufende Anfrage
 * ab — HttpClient bricht sie ab, der Server beendet den Durchlauf —, statt beim Durchklicken eine
 * Schlange veralteter Scans aufzubauen. Ein abgelaufenes Zeitbudget (`truncated`) und eine Absage
 * wegen zu vieler Anfragen (429) bekommen je einen eigenen Hinweis.
 *
 * Mit `scope` (Gesamtbaum, „Linien dieser Stellung“) zählen nur Linien dieser Farbe und Auswahl; dann gibt es nur die Liste,
 * weil Baum und Ähnlich beides nicht kennen.
 *
 * Der Ziel-`lineKey` kommt aus dem CLIENT-Parse des Repertoire-PGN (`repertoire-line-link.ts`).
 * Eingebunden in Analyse, PGN-Viewer (Recap-Dialog) und die geteilte-Partie-Seite; blendet sich für
 * nicht eingeloggte Besucher komplett aus (Repertoires sind pro-Nutzer).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-position-repertoires',
  standalone: true,
  imports: [IconLabelDirective, CommonModule, MatButtonModule, MatIconModule, MatTooltipModule, MatProgressSpinnerModule, TranslatePipe, SanPipe,
            PositionTreeComponent, SimilarPositionsPanelComponent, LoadErrorComponent],
  template: `
    @if (auth.isLoggedIn) {
      <div class="pos-reps" [class.pr-as-row]="appearance === 'row'">
        @if (embedded()) {
          <!-- Im Reiter der Stellungssuche (Analysebrett, 1.139.0): der Reiter ist der Knopf. -->
        } @else if (appearance === 'row') {
          <!-- Als Zeile (Seitenspalte der Partieseite): gleich wie „Ähnliche Meisterpartien" darunter. -->
          <button type="button" class="pr-toggle pr-row" (click)="toggle()" [disabled]="!fen" [attr.aria-expanded]="open">
            <mat-icon>menu_book</mat-icon>
            <span class="pr-row-label">{{ labelKey() | translate }}</span>
            <mat-icon class="pr-chevron">{{ open ? 'expand_less' : 'expand_more' }}</mat-icon>
          </button>
        } @else {
          <button mat-stroked-button class="pr-toggle" (click)="toggle()" [disabled]="!fen">
            <mat-icon>menu_book</mat-icon>
            {{ labelKey() | translate }}
          </button>
        }

        @if (open) {
          <div class="pr-panel">
            @if (!scope()) {
            <div class="pr-modes">
              <button class="pr-mode" type="button" [class.pr-mode-on]="mode === 'list'" (click)="setMode('list')"
                      [matTooltip]="'positionInReps.mode.list' | translate">
                <mat-icon>format_list_bulleted</mat-icon>
              </button>
              <button class="pr-mode" type="button" [class.pr-mode-on]="mode === 'tree'" (click)="setMode('tree')"
                      [matTooltip]="'positionInReps.mode.tree' | translate">
                <mat-icon>account_tree</mat-icon>
              </button>
              <button class="pr-mode" type="button" [class.pr-mode-on]="mode === 'similar'" (click)="setMode('similar')"
                      [matTooltip]="'positionInReps.mode.similar' | translate">
                <mat-icon>compare</mat-icon>
              </button>
            </div>
            }

            @if (loading) {
              <div class="pr-muted"><mat-spinner diameter="16"></mat-spinner> {{ 'positionInReps.loading' | translate }}</div>
            } @else if (error) {
              <app-load-error [error]="failure" (retry)="retry()"
                [messageKey]="rateLimited ? 'positionInReps.rateLimited' : timedOut ? 'positionInReps.timeout' : 'positionInReps.error'" />
            } @else if (mode === 'similar') {
              <app-similar-positions-panel
                [truncated]="truncated"
                [matches]="sim.matches"
                [options]="sim.options"
                [selected]="sim.selected"
                [preset]="sim.preset"
                [includeMirrored]="sim.mirrored"
                [sameSideToMove]="sim.sameSide"
                [moveText]="sim.moveText"
                [moveSan]="sim.moveSan"
                [moveInvalid]="sim.moveInvalid"
                [onlyWithMove]="sim.onlyWithMove"
                (presetChange)="sim.setPreset($event)"
                (mirroredChange)="sim.setMirrored($event)"
                (sameSideToMoveChange)="sim.setSameSide($event)"
                (moveTextChange)="sim.setMoveText($event)"
                (onlyWithMoveChange)="sim.setOnlyWithMove($event)"
                (selectionChange)="sim.setSelection($event)"
                (openMatch)="openMatch($event)" />
            } @else if (mode === 'tree') {
              @if (truncated) {
                <div class="pr-muted pr-note">{{ 'positionInReps.truncated' | translate }}</div>
              }
              @if (trees.length === 0) {
                <div class="pr-muted">{{ 'positionInReps.none' | translate }}</div>
              } @else {
                <div class="pr-count">{{ (trees.length === 1 ? 'positionInReps.repsCountOne' : 'positionInReps.repsCount') | translate:{ count: trees.length } }} · {{ (totalOccurrences === 1 ? 'positionInReps.tree.occurrencesCountOne' : 'positionInReps.tree.occurrencesCount') | translate:{ count: totalOccurrences } }}</div>
                @for (path of treePaths; track path.color) {
                  <button mat-button type="button" class="pr-overview" (click)="openOverview(path)">
                    <mat-icon>account_tree</mat-icon> {{ (treePaths.length === 1 ? 'positionInReps.tree.overview' : path.color === 'w' ? 'positionInReps.tree.overviewWhite' : 'positionInReps.tree.overviewBlack') | translate }}
                  </button>
                }
                @for (tree of trees; track tree.repertoireId) {
                  <div class="pr-rep">
                    <button class="pr-rep-head" (click)="toggleRep(tree.repertoireId)">
                      <mat-icon>{{ isRepOpen(tree.repertoireId) ? 'expand_more' : 'chevron_right' }}</mat-icon>
                      <span class="pr-rep-name">{{ tree.repertoireName }}</span>
                      @if (tree.shared) { <span class="pr-shared" [matTooltip]="'positionInReps.sharedHint' | translate"><mat-icon>group</mat-icon>{{ 'positionInReps.sharedBadge' | translate }}</span> }
                      <span class="pr-badge">{{ tree.occurrences }}</span>
                    </button>
                    @if (isRepOpen(tree.repertoireId)) {
                      @if (tree.moves.length === 0) {
                        <div class="pr-muted pr-tree-empty">{{ 'positionInReps.tree.noContinuation' | translate }}</div>
                      } @else {
                        <app-position-tree class="pr-tree"
                          [nodes]="tree.moves"
                          [startMoveNumber]="startMoveNumber"
                          [blackToMove]="blackToMove"
                          [canPlay]="canPlay"
                          (playPath)="playMoves.emit($event)"
                          (train)="trainNode(tree, $event)"
                          (view)="viewNode(tree, $event)" />
                      }
                      @if (tree.truncated) {
                        <div class="pr-muted pr-tree-empty">{{ 'positionInReps.tree.truncated' | translate }}</div>
                      }
                    }
                  </div>
                }
              }
            } @else {
              @if (pendingRepertoires > 0) {
                <div class="pr-muted pr-note pr-pending">{{ (pendingRepertoires === 1 ? 'positionInReps.pendingOne' : 'positionInReps.pending') | translate:{ count: pendingRepertoires } }}</div>
              }
              @if (repertoires.length === 0) {
              @if (pendingRepertoires === 0) { <div class="pr-muted">{{ (scope() ? 'repertoire.mergedTree.unknown' : 'positionInReps.none') | translate }}</div> }
              } @else {
              @if (inAll) {
                <div class="pr-count pr-all">{{ 'positionInReps.inAll' | translate:{ count: repertoires.length } }} · {{ (totalLines === 1 ? 'positionInReps.linesCountOne' : 'positionInReps.linesCount') | translate:{ count: totalLines } }}</div>
              } @else if (readableRepertoires > repertoires.length && repertoires.length > 1) {
                <div class="pr-count">{{ 'positionInReps.repsOfTotal' | translate:{ count: repertoires.length, total: readableRepertoires } }} · {{ (totalLines === 1 ? 'positionInReps.linesCountOne' : 'positionInReps.linesCount') | translate:{ count: totalLines } }}</div>
              } @else {
                <div class="pr-count">{{ (repertoires.length === 1 ? 'positionInReps.repsCountOne' : 'positionInReps.repsCount') | translate:{ count: repertoires.length } }} · {{ (totalLines === 1 ? 'positionInReps.linesCountOne' : 'positionInReps.linesCount') | translate:{ count: totalLines } }}</div>
              }
              <button mat-button type="button" class="pr-walk" (click)="walkLines()">
                <mat-icon>auto_stories</mat-icon> {{ 'positionInReps.walk' | translate }}
              </button>
              @if (repertoires.length > autoOpenMax) {
                <div class="pr-muted pr-note">{{ 'positionInReps.collapsedHint' | translate }}</div>
              }
              @for (rep of repertoires; track rep.repertoireId) {
                <div class="pr-rep">
                  <button class="pr-rep-head" (click)="toggleRep(rep.repertoireId)">
                    <mat-icon>{{ isRepOpen(rep.repertoireId) ? 'expand_more' : 'chevron_right' }}</mat-icon>
                    <span class="pr-rep-name">{{ rep.repertoireName }}</span>
                    @if (rep.shared) { <span class="pr-shared" [matTooltip]="'positionInReps.sharedHint' | translate"><mat-icon>group</mat-icon>{{ 'positionInReps.sharedBadge' | translate }}</span> }
                    <span class="pr-badge">{{ lineCount(rep) }}</span>
                  </button>
                  @if (isRepOpen(rep.repertoireId)) {
                    @for (ch of chaptersOf(rep); track ch.name) {
                      <div class="pr-chapter">
                        @if (shownName(ch.name); as name) { <div class="pr-chapter-name">{{ name }}</div> }
                        @for (line of ch.lines; track line.gameIndex) {
                          <div class="pr-line">
                            <span class="pr-line-name">{{ (shownName(line.lineName) | san:'text') || ('positionInReps.unnamedLine' | translate) }}</span>
                            <span class="pr-line-actions">
                              <button mat-icon-button (click)="train(rep, line)" [disabled]="busyLine === line.gameIndex + ':' + rep.repertoireId"
                                      [appIconLabel]="'positionInReps.train' | translate">
                                <mat-icon>fitness_center</mat-icon>
                              </button>
                              <button mat-icon-button (click)="view(rep, line)" [disabled]="busyLine === line.gameIndex + ':' + rep.repertoireId"
                                      [appIconLabel]="'positionInReps.view' | translate">
                                <mat-icon>visibility</mat-icon>
                              </button>
                            </span>
                          </div>
                        }
                      </div>
                    }
                    @if (rep.lines.length < lineCount(rep)) {
                      <button mat-button type="button" class="pr-more" (click)="loadMore(rep)" [disabled]="isLoadingMore(rep.repertoireId)">
                        @if (isLoadingMore(rep.repertoireId)) { <mat-spinner diameter="14"></mat-spinner> } @else { <mat-icon>expand_more</mat-icon> }
                        {{ 'positionInReps.moreLines' | translate:{ shown: rep.lines.length, total: lineCount(rep) } }}
                      </button>
                    }
                  }
                </div>
              }
              }
            }
          </div>
        }
      </div>
    }
  `,
  styleUrls: ['./position-repertoires.component.scss'],
})
export class PositionRepertoiresComponent implements OnChanges, OnDestroy {
  @Input() fen = '';
  /** `button` = umrandeter Knopf (Vorgabe), `row` = Zeile mit Pfeil für eine Seitenspalte mit eigenem Rahmen. */
  @Input() appearance: 'button' | 'row' = 'button';
  /** Ausrichtung des Bretts der Seite, für „Alle durchgehen“. */
  readonly flipped = input(false);
  /** Feuert vor jeder Navigation — z. B. damit ein umschließender Dialog sich schließt. */
  @Output() navigated = new EventEmitter<void>();
  /** Baummodus: SAN-Zugfolge ab der aktuellen Stellung, die aufs Brett gespielt werden soll.
   * Nur Consumer mit eigenem Brett hören darauf (heute die Analyse) — sonst klappt ein Klick
   * den Knoten nur auf/zu. */
  @Output() playMoves = new EventEmitter<string[]>();
  /** Im Reiter „In welchen Repertoires?" des Analysebretts (1.139.0): ohne eigenen Knopf, gleich offen. */
  readonly embedded = input(false);
  /** Nur Linien dieser Farbe und Auswahl (Gesamtbaum); `null` = alle lesbaren Repertoires. */
  readonly scope = input<RepertoireScope | null>(null);
  /** Beschriftung des Knopfs. */
  readonly labelKey = input('positionInReps.button');

  readonly autoOpenMax = AUTO_OPEN_MAX;
  /** PGN-Platzhalter („?“) zählen in der Anzeige als leer; an die Navigation geht der Rohwert. */
  readonly shownName = pgnHeaderText;
  open = false;
  loading = false;
  error = false;
  /** Der Fehler selbst, für die Ursache in der Fehlerkarte. */
  failure: unknown = null;
  /** Der Fehler war eine Absage wegen zu vieler Anfragen (429) — eigener Hinweis statt „fehlgeschlagen". */
  rateLimited = false;
  /** Der Fehler war eine Zeitüberschreitung (Client-Timeout, 504, 408) — eigener Hinweis statt „fehlgeschlagen". */
  timedOut = false;
  /** Liste: so viele lesbare Repertoires baut der Server gerade noch in den Stellungsindex ein (noch nicht durchsucht). */
  pendingRepertoires = 0;
  private pendingPolls = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** Baum/Ähnlich: der Server hat am Zeitbudget aufgehört — das Ergebnis ist unvollständig. */
  truncated = false;
  mode: PanelMode = 'list';
  repertoires: RepertoirePositionMatch[] = [];
  trees: RepertoirePositionTree[] = [];
  /** Wege in den Gesamtbaum, je Farbe einer. */
  treePaths: NonNullable<PositionTreeResult['paths']> = [];
  totalLines = 0;
  /** Lesbare Repertoires des Nutzers (Server) — für „in allen N Repertoires". */
  readableRepertoires = 0;
  totalOccurrences = 0;
  private groups = new Map<number, ChapterGroup[]>();
  private readonly loadingMore = new Set<number>();
  busyLine: string | null = null;

  private openReps = new Set<number>();
  private loadedFen = '';
  private loadedMode: PanelMode | null = null;
  private reqId = 0;
  /** Unter einer OnPush-Seite (Gesamtbaum) zeichnet eine Antwort das Panel sonst nicht neu. */
  private readonly cdr = inject(ChangeDetectorRef, { optional: true });
  private readonly translate = inject(TranslateService, { optional: true });
  private readonly dialog = inject(MatDialog);
  /** Die laufende Anfrage — eine neue Stellung bestellt sie ab (siehe Klassen-Doku). */
  private pending: Subscription | null = null;
  /** lineKey einer gemeldeten Linie aus dem (gecachten) Repertoire-PGN. */
  private readonly lineKeys = new LineKeyResolver(() => this.repertoireService);
  /** Sicht „Ähnlich": Filter, Zug, Treffer (überlebt Zuklappen und Sichtwechsel wie bisher die Felder hier). */
  readonly sim = new SimilarPositionsSearch({
    api: () => this.repertoireService, fen: () => this.fen, reload: () => this.reloadSimilar(),
    lang: () => this.translate?.currentLang() ?? null,
  });

  constructor(public auth: AuthService, private repertoireService: RepertoireService, private router: Router) {
    const saved = readRaw(localStore(), MODE_KEY);
    if (saved === 'tree' || saved === 'list' || saved === 'similar') this.mode = saved;
  }

  /** Nur wo ein Consumer zuhört, ist „Zug aufs Brett spielen" sinnvoll. */
  get canPlay(): boolean { return this.playMoves.observed; }

  /** Zugnummer/Seite am Zug aus der FEN — für die Nummerierung im Baum. */
  get startMoveNumber(): number {
    const n = parseInt((this.fen || '').split(' ')[5], 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }
  get blackToMove(): boolean { return !whiteToMove(this.fen); }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.scope()) this.mode = 'list';   // die gemerkte Sicht der übrigen Seiten bleibt unberührt
    if (changes['scope']) {
      this.loadedMode = null;   // auch zugeklappt: beim nächsten Aufklappen neu fragen
      if (this.open && this.fen) { this.load(true); return; }
    }
    if (this.embedded() && !this.open && this.fen) { this.open = true; this.load(); return; }
    if (!changes['fen']) return;
    // Der eingegebene Zug hängt an der ANKER-Stellung: „Nd5" ist nach dem Durchklicken ein
    // anderer Zug — oder gar keiner mehr. Also VOR dem Laden neu auflösen.
    this.sim.reanchor();
    // Wenn das Panel offen ist und sich die Stellung ändert (Durchklicken), neu laden.
    if (this.open && this.fen !== this.loadedFen) this.load();
  }

  ngOnDestroy(): void {
    this.pending?.unsubscribe();
    this.stopPolling();
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  toggle(): void {
    this.open = !this.open;
    if (this.open) this.load();
  }

  retry(): void { this.load(); }

  setMode(mode: PanelMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    writeRaw(localStore(), MODE_KEY, mode);   // Privatmodus: Auswahl gilt nur für die Sitzung
    if (this.open) this.load();
  }

  /** `force` = die Sicht selbst hat sich geändert (Voreinstellung/Spiegel/Auswahl), nicht die Stellung. */
  /** `quiet` = Nachfrage wegen Repertoires im Index-Aufbau: die bisherigen Treffer bleiben stehen, kein Ladekreis. */
  private load(force = false, quiet = false): void {
    if (!this.fen) return;
    // Alle Sichten hängen an derselben Stellung; nur neu laden, wenn Stellung ODER Sicht wechselt.
    if (!force && this.fen === this.loadedFen && this.mode === this.loadedMode && !this.error) return;
    if (this.loadedFen !== this.fen || this.loadedMode !== this.mode) this.pendingPolls = 0;
    this.stopPolling();
    this.loadedFen = this.fen;
    this.loadedMode = this.mode;
    this.loading = !quiet;
    this.error = false;
    this.failure = null;
    this.rateLimited = false;
    this.timedOut = false;
    this.truncated = false;
    if (!quiet) this.pendingRepertoires = 0;
    // Die vorige Frage ist überholt: abbestellen statt nur ihre Antwort zu verwerfen — sonst rechnet der
    // Server sie zu Ende und belegt dabei einen der zwei Scan-Plätze des Kontos.
    this.pending?.unsubscribe();
    this.pending = null;
    const myReq = ++this.reqId;
    const fail = (err?: unknown) => {
      if (myReq !== this.reqId) return;
      this.error = true;
      this.failure = err;
      this.rateLimited = (err as { status?: number } | null)?.status === 429;
      this.timedOut = isTimeoutError(err);
      this.loading = false;
      this.loadedMode = null;
      this.cdr?.markForCheck();
    };

    if (this.mode === 'similar') {
      // Erst die Repertoire-Liste (einmalig), dann die Suche — EINE Kette, das Abbestellen bricht beides ab.
      this.pending = this.sim.search().subscribe({
        next: (res) => {
          if (myReq !== this.reqId) return; // veraltete Antwort verwerfen
          this.sim.applyResult(res);        // null = nichts ausgewählt → nichts gefragt
          if (res) this.truncated = res.truncated === true;
          this.loading = false;
          this.cdr?.markForCheck();
        },
        error: fail,
      });
      return;
    }

    if (this.mode === 'tree') {
      this.pending = this.repertoireService.lookupPositionTree(this.fen).subscribe({
        next: (res) => {
          if (myReq !== this.reqId) return; // veraltete Antwort verwerfen
          this.trees = res.repertoires ?? [];
          this.treePaths = res.paths ?? [];
          this.truncated = res.truncated === true;
          this.totalOccurrences = this.trees.reduce((s, r) => s + r.occurrences, 0);
          this.openReps = autoOpen(this.trees.map(r => r.repertoireId));
          this.loading = false;
          this.cdr?.markForCheck();
        },
        error: fail,
      });
      return;
    }

    this.pending = this.repertoireService.lookupPosition(this.fen, this.scope() ?? undefined).pipe(timeout(LIST_TIMEOUT_MS)).subscribe({
      next: (res) => {
        if (myReq !== this.reqId) return; // veraltete Antwort verwerfen
        const reps = res.repertoires ?? [];
        if (quiet) this.keepLoadedLines(reps);
        this.repertoires = reps;
        this.totalLines = res.totalLines ?? this.repertoires.reduce((s, r) => s + lineCountOf(r), 0);
        this.readableRepertoires = res.readableRepertoires ?? 0;
        this.groups = new Map(this.repertoires.map(r => [r.repertoireId, chapterGroups(r)]));
        this.loadingMore.clear();
        this.openReps = quiet ? new Set(reps.map(r => r.repertoireId).filter(id => this.openReps.has(id)))
          : autoOpen(reps.map(r => r.repertoireId));
        this.pendingRepertoires = res.pendingRepertoires ?? 0;
        this.loading = false;
        this.cdr?.markForCheck();
        this.askAgain(myReq);
      },
      // Eine stille Nachfrage, die scheitert, nimmt die gültigen Treffer nicht weg.
      error: quiet ? () => { if (myReq === this.reqId) this.askAgain(myReq); } : fail,
    });
  }

  /** Ein Teil der Repertoires steht noch im Index-Aufbau: dieselbe Stellung nach ein paar Sekunden noch einmal fragen. */
  private askAgain(myReq: number): void {
    if (this.pendingRepertoires <= 0 || this.pendingPolls >= PENDING_POLL_MAX) return;
    this.pendingPolls++;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (this.open && this.mode === 'list' && myReq === this.reqId) this.load(true, true);
    }, PENDING_POLL_MS);
  }

  /** Mit „mehr“ nachgeladene Linien in die Antwort einer stillen Nachfrage übernehmen. */
  private keepLoadedLines(reps: RepertoirePositionMatch[]): void {
    for (const rep of reps) {
      const seen = new Set(rep.lines.map(l => l.gameIndex));
      const more = this.repertoires.find(r => r.repertoireId === rep.repertoireId)?.lines.filter(l => !seen.has(l.gameIndex)) ?? [];
      if (more.length) rep.lines = rep.lines.concat(more).slice(0, lineCountOf(rep));
    }
  }

  // ===== Ähnliche Stellungen =====

  /** Ein Treffer öffnet die Stellung genau wie in der Listen-Sicht („Ansehen"). */
  openMatch(match: SimilarPositionMatch): void {
    this.navigateToLine(
      { repertoireId: match.repertoireId, repertoireName: match.repertoireName, kind: '', shared: false, lines: [] },
      { chapter: match.chapter ?? '', lineName: match.lineName ?? '', gameIndex: match.gameIndex, ply: match.ply },
      'view');
  }

  private reloadSimilar(): void {
    if (this.open && this.mode === 'similar') this.load(true);
  }

  toggleRep(id: number): void {
    if (this.openReps.has(id)) this.openReps.delete(id); else this.openReps.add(id);
  }
  isRepOpen(id: number): boolean { return this.openReps.has(id); }

  /** Kapitelgruppen je Repertoire — einmal beim Laden berechnet, nicht in jedem CD-Zyklus. */
  chaptersOf(rep: RepertoirePositionMatch): ChapterGroup[] {
    let g = this.groups.get(rep.repertoireId);
    if (!g) { g = chapterGroups(rep); this.groups.set(rep.repertoireId, g); }
    return g;
  }

  lineCount(rep: RepertoirePositionMatch): number { return lineCountOf(rep); }

  /** Steht die Stellung in JEDEM lesbaren Repertoire (Grundstellung, sehr frühe Stellungen)? Dann sagt der Kopf
   * „in allen N Repertoires" statt einer Liste, die man ohnehin nicht liest. */
  get inAll(): boolean {
    return !this.scope() && this.repertoires.length > 1 && this.pendingRepertoires === 0 && this.repertoires.length >= this.readableRepertoires;
  }

  isLoadingMore(id: number): boolean { return this.loadingMore.has(id); }

  /** Nächste Seite Linien EINES Repertoires — nur dieses wird neu gezeichnet. */
  loadMore(rep: RepertoirePositionMatch): void {
    if (this.loadingMore.has(rep.repertoireId) || rep.lines.length >= lineCountOf(rep)) return;
    const fen = this.loadedFen;
    this.loadingMore.add(rep.repertoireId);
    this.repertoireService.lookupPosition(fen, { repertoireId: rep.repertoireId, skip: rep.lines.length, take: MORE_LINES_PAGE, ...this.scope() })
      .pipe(timeout(LIST_TIMEOUT_MS)).subscribe({
        next: (res) => {
          if (!this.repertoires.includes(rep)) return;   // Liste inzwischen neu geladen (andere Stellung, Farbe, Auswahl)
          this.loadingMore.delete(rep.repertoireId);
          this.cdr?.markForCheck();
          const page = res.repertoires?.find(r => r.repertoireId === rep.repertoireId);
          if (!page) return;
          const seen = new Set(rep.lines.map(l => l.gameIndex));
          rep.lines = rep.lines.concat(page.lines.filter(l => !seen.has(l.gameIndex)));
          if (page.lineCount != null) rep.lineCount = page.lineCount;
          this.groups.set(rep.repertoireId, chapterGroups(rep));
        },
        error: () => {
          if (this.repertoires.includes(rep)) this.loadingMore.delete(rep.repertoireId);
          this.cdr?.markForCheck();
        },
      });
  }

  train(rep: RepertoirePositionMatch, line: RepertoireLineMatch): void {
    this.navigateToLine(rep, line, 'train');
  }
  view(rep: RepertoirePositionMatch, line: RepertoireLineMatch): void {
    this.navigateToLine(rep, line, 'view');
  }

  /** Alle Linien der Liste nacheinander ansehen, ohne die Seite zu verlassen. */
  async walkLines(): Promise<void> {
    const data: PositionLinesData = {
      fen: this.loadedFen, repertoires: this.repertoires, sections: this.lineKeys, scope: this.scope(), flipped: this.flipped(),
    };
    const { PositionLinesDialogComponent } = await import('./position-lines-dialog.component');
    this.dialog.open<unknown, PositionLinesData, PositionLinesResult>(PositionLinesDialogComponent, { data, maxWidth: '96vw', panelClass: 'pgn-viewer-dialog' })
      .afterClosed().subscribe(res => { if (res) this.navigateToLine(res.rep, res.line, res.target); });
  }

  /** Baummodus: Trainieren/Ansehen für einen Knoten, der eindeutig zu EINER Linie gehört. */
  trainNode(tree: RepertoirePositionTree, node: PositionTreeNode): void {
    this.navigateToLine(treeAsMatch(tree), treeNodeAsLine(node), 'train');
  }
  viewNode(tree: RepertoirePositionTree, node: PositionTreeNode): void {
    this.navigateToLine(treeAsMatch(tree), treeNodeAsLine(node), 'view');
  }

  /** Die Stellung im Gesamtbaum, über alle dort gewählten Repertoires dieser Farbe. */
  openOverview(path: { color: string; moves: readonly string[] }): void {
    this.navigated.emit();
    this.router.navigate(['/repertoires/tree'], { queryParams: { moves: movesParam(path.moves) || null, color: path.color } });
  }

  private navigateToLine(rep: RepertoirePositionMatch, line: RepertoireLineMatch, target: 'train' | 'view'): void {
    const busy = line.gameIndex + ':' + rep.repertoireId;
    this.busyLine = busy;
    this.lineKeys.resolve(rep.repertoireId, line).subscribe({
      next: (lineKey) => {
        this.busyLine = null;
        this.cdr?.markForCheck();
        this.navigated.emit();
        if (target === 'train') {
          this.router.navigate(['/repertoires', rep.repertoireId, 'train'],
            { queryParams: { chapter: line.chapter || null, line: lineKey } });
        } else {
          this.router.navigate(['/repertoires', rep.repertoireId],
            { queryParams: { line: lineKey, ply: line.ply >= 0 ? line.ply : null } });
        }
      },
      error: () => { this.busyLine = null; this.cdr?.markForCheck(); },
    });
  }
}

/** Gesamtzahl der Linien eines Treffers (ältere API ohne `lineCount`: die gelieferten). */
function lineCountOf(rep: RepertoirePositionMatch): number {
  return rep.lineCount ?? rep.lines.length;
}

/** Wenige Repertoires gleich aufgeklappt, viele zu — gezeichnet wird nur, was jemand aufklappt. */
function autoOpen(ids: number[]): Set<number> {
  return ids.length <= AUTO_OPEN_MAX ? new Set(ids) : new Set();
}
