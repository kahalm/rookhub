import { injectBoardLook } from '../../shared/board-look/inject-board-look';
import { Component, OnInit, HostListener, inject, ChangeDetectionStrategy, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ChessBoardComponent, UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { PositionSetupComponent, START_FEN } from '../analysis/position-setup.component';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { GapResult, PartKind, PartInput, Reconstruction, ReconstructionPart, ReconstructService } from './reconstruct.service';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, shortcutOf, LaterShortcuts } from '../../shared/shortcuts/shortcuts';
import { FlashcardBoardComponent } from '../courses/flashcards/flashcard-board.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { GapProposalsComponent } from './gap-proposals.component';
import { PartEditorComponent } from './part-editor.component';
import { ReconstructHead, ReconstructHeadFormComponent } from './reconstruct-head-form.component';
import { ReconstructShareMenuComponent } from './reconstruct-share-menu.component';
import { ReconstructMovesDraft } from './reconstruct-moves-draft';
import {
  canCloseGap, firstGap, gapMessageKey, gapTargetAt, hasProposalsBefore, moveNo, partState, partSummary,
  plyCountOf, positionOrientation, previewFen, recordedEndBefore, recordedParts, targetAfter,
  withSideToMove, fenMoveNumber,
} from './reconstruct-moves.util';
import { whiteToMove } from '../../shared/chess/fen-side';
import { Observable } from 'rxjs';
import { copyText } from '../../shared/clipboard.util';
import { publicOrigin } from '../../core/partner-site';

/**
 * Der Arbeitsplatz für EINE zu rekonstruierende Partie: Bruchstücke aufzeichnen, ordnen, ergänzen.
 *
 * <p><b>Warum Teile und nicht ein PGN:</b> von einer am Brett gespielten Partie weiß man die ersten
 * Züge meist vollständig, danach nur noch einzelne Stellungen und Zugfolgen. Ein PGN kann eine
 * Stellung ohne den Weg dorthin nicht ausdrücken — hier ist genau das die Eingabe.</p>
 *
 * <p>Die Prüfung macht der SERVER (er kennt die Schachregeln ohnehin für die Analyse) und schickt
 * mit jeder Antwort die ganze Kette zurück: was verankert ist, welcher Zug nicht geht, wie viele
 * Halbzüge ab der Grundstellung schon stehen. Hier wird nur angezeigt und eingegeben — mit einer
 * Ausnahme: das Brett spielt die eingetippten Züge lokal mit (chess.js), damit man beim Klicken
 * sofort sieht, wo man ist, ohne für jeden Zug einen Server-Aufruf zu machen.</p>
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-reconstruct-detail',
  standalone: true,
  imports: [IconLabelDirective, CommonModule, FormsModule, RouterLink, MatButtonModule, MatCardModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatCheckboxModule, MatTooltipModule, MatMenuModule,
    TranslatePipe, ChessBoardComponent, PositionSetupComponent, FlashcardBoardComponent, SanPipe,
    GapProposalsComponent, PartEditorComponent, ReconstructHeadFormComponent, ReconstructShareMenuComponent],
  templateUrl: './reconstruct-detail.component.html',
  styleUrl: './reconstruct-detail.component.scss',
})
export class ReconstructDetailComponent implements OnInit {
  /** Figurensatz der Nutzer-Einstellung für die SVG-Vorschau der Stellungen (das Brett folgt ihr selbst). */
  readonly look = injectBoardLook();
  private service = inject(ReconstructService);
  private route = inject(ActivatedRoute);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private confirm = inject(ConfirmService);

  readonly Kind = PartKind;
  readonly data = signal<Reconstruction | null>(null);
  readonly loading = signal(true);
  /** Laden mit 404 beendet: nicht vorhanden oder nicht die eigene (Rekonstruktionen sind privat). */
  readonly notFound = signal(false);
  /** Wie ein Teilen-Link aussieht, für den 404-Hinweis — „rookhub…/r/…“ statt eines erfundenen Tokens. */
  readonly shareLinkShape = `${new URL(publicOrigin()).host}/r/…`;
  readonly busy = signal(false);
  /** Id des Teils, das gerade bearbeitet wird; 0 = ein neues, noch nicht gespeichertes. */
  readonly editingId = signal<number | null>(null);
  readonly editKind = signal<PartKind>(PartKind.Moves);
  /** Die bearbeitete Zugfolge (Text, Ausgangsstellung, Blätter-Stand) — siehe {@link ReconstructMovesDraft}. */
  readonly draft = new ReconstructMovesDraft(() => this.translate.currentLang());
  /** Die bearbeitete Stellung (Stellungs-Teil). */
  editFen = START_FEN;
  editNote = '';
  editFromPly: number | null = null;
  /** „Schließt direkt an das vorige Teil an" — ohne den Haken liegt dazwischen eine Lücke. */
  editContinues = false;
  /** „Da bin ich mir sicher" — der Haken ist gesetzt, solange nichts anderes gesagt wird. */
  editCertain = true;
  /** Kopfdaten-Formular (eingeklappt, bis jemand es aufmacht). */
  showHead = false;
  head: ReconstructHead = { title: '', white: '', black: '', event: '', playedOn: '', result: '', note: '' };

  /** Lückensuche: für welches Teil läuft/lief sie, was kam heraus, wie weit darf sie suchen. */
  readonly gapFor = signal<number | null>(null);
  readonly gapResult = signal<GapResult | null>(null);
  readonly gapSearching = signal(false);
  /** Suchtiefe in HALBZÜGEN — die Auswahl steht im Formular, weil der Baum mit jedem Halbzug wächst. */
  gapPlies = 4;
  /** Wählbare Suchtiefen in Halbzügen — bis 12; wie weit sie wirklich kommt, sagt die Antwort. */
  readonly gapPlyChoices = [2, 4, 6, 8, 10, 12];
  /** Vorschläge der Suche mit anzeigen? (Sie stehen in der Liste, zählen aber nicht zur Partie.) */
  showGenerated = true;
  /** Gesetzt, solange der Stellungs-Editor eine Stellung AUS einem Vorschlag bestätigt/korrigiert. */
  readonly waypointFor = signal<number | null>(null);

  /**
   * Der Zug-Editor — sein Brett-Kasten bekommt den Fokus, damit die Pfeiltasten sofort blättern.
   * Bewusst die Dekorator-Abfrage: der Fokus kommt per `setTimeout` und darf nach dem Verlassen
   * der Seite nicht werfen (eine Signal-Abfrage wirft dann NG0205).
   */
  @ViewChild(PartEditorComponent) private movesEditor?: PartEditorComponent;

  private id = 0;


  /**
   * Blättern: `delta` Halbzüge vor oder zurück; `null` → ans Ende.
   *
   * <p>Am ENDE eines Teils geht es mit dem nächsten weiter, am Anfang mit dem vorigen (dort ans
   * Ende) — die Liste links ist eine Folge, und beim Durchsehen will man nicht an jeder Grenze
   * zur Maus greifen. Ein noch nicht gespeichertes Teil bleibt stehen: ein Tastendruck darf keine
   * Eingabe verwerfen.</p>
   */
  goPly(delta: number | 'start' | 'end'): void {
    const draft = this.draft;
    const total = draft.plyTotal();
    if (delta === 'end') { draft.ply.set(null); return; }
    if (delta === 'start') { draft.ply.set(0); return; }
    if (delta > 0 && draft.atEnd()) { this.jumpPart(1); return; }
    if (delta < 0 && draft.plyShown() === 0) { this.jumpPart(-1); return; }
    const next = Math.max(0, Math.min(draft.plyShown() + delta, total));
    draft.ply.set(next >= total ? null : next);
  }

  /** Zum nächsten/vorigen Teil der Liste springen (Vorschläge zählen mit, wenn sie sichtbar sind). */
  private jumpPart(dir: 1 | -1): void {
    const id = this.editingId();
    if (!id) return;
    const parts = this.visibleParts();
    const index = parts.findIndex(p => p.id === id);
    const next = index < 0 ? undefined : parts[index + dir];
    if (!next) return;
    this.edit(next);
    this.draft.ply.set(dir === 1 ? 0 : null);
  }

  shortcuts(): ShortcutId[] { return this.editingId() === null ? [] : ['previous', 'next', 'first', 'last']; }
  laterShortcuts(): LaterShortcuts { return { when: 'editing', keys: ['previous', 'next', 'first', 'last'] }; }

  /** Pfeiltasten am PC: blättern, solange der Fokus nicht in einem Textfeld oder offenen Menü/Dialog steht. */
  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (!isBoardHotkey(e)) return;
    if (this.editingId() === null) return;
    const id = shortcutOf(e);
    if (id === 'previous') { e.preventDefault(); this.goPly(-1); }
    else if (id === 'next') { e.preventDefault(); this.goPly(1); }
    else if (id === 'first') { e.preventDefault(); this.goPly('start'); }
    else if (id === 'last') { e.preventDefault(); this.goPly('end'); }
  }

  // ----- Wer ist am Zug -----

  /**
   * Die Seite am Zug umstellen — jederzeit, auch mitten im Aufzeichnen („und dann schlug ER auf f7").
   *
   * <p>Hängt das Teil an der Stellung davor, steht die Seite dort fest; wer sie hier ändert, sagt
   * damit, dass das Bruchstück NICHT daran anschließt. Genau das passiert dann auch, statt eine
   * Angabe stehen zu lassen, die der Kette widerspricht.</p>
   */
  setSideBlack(black: boolean): void {
    if (this.draft.sideBlack() === black) return;
    if (this.editContinues) this.editContinues = false;
    this.draft.setSideBlack(black);
  }

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.service.get(this.id).subscribe({
      next: data => {
        this.apply(data);
        this.loading.set(false);
        // Eine leere Rekonstruktion hat genau einen sinnvollen nächsten Schritt: die ersten Züge.
        // Dafür erst einen Knopf suchen zu müssen ist ein Umweg ohne Entscheidung.
        if (data.parts.length === 0) this.startNew(PartKind.Moves);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        // 404 heißt: gibt es nicht ODER gehört jemand anderem (der Server unterscheidet das absichtlich nicht,
        // sonst verriete er über fortlaufende Ids, welche Rekonstruktionen es gibt). Meist hat jemand die Adresse
        // aus seiner Browserzeile weitergegeben — dann hilft nur der Teilen-Link, und das steht im Seiteninhalt.
        if ((err as { status?: number } | null)?.status === 404) { this.notFound.set(true); return; }
        this.snackbar.warn(this.translate.instant('reconstruct.loadFailed'));
      },
    });
  }

  /**
   * Eine Änderung an den Server schicken: währenddessen `busy`, die Antwort (die ganze Kette) übernehmen, dann
   * `after`. Bei einem Fehler sagt `errorKey` anhand von `error.reason` der Antwort, welcher Text erscheint.
   */
  private mutate(call: Observable<Reconstruction>, after?: () => void,
                 errorKey: (reason: string | undefined) => string = () => 'reconstruct.saveFailed'): void {
    this.busy.set(true);
    call.subscribe({
      next: data => {
        this.busy.set(false);
        this.apply(data);
        // Das Ergebnis der letzten Suche galt für den Stand davor (z. B. „Stellung vor der Lücke unbekannt“ nach der Korrektur).
        if (!this.gapSearching()) this.hideGap();
        after?.();
      },
      error: err => {
        this.busy.set(false);
        this.snackbar.warn(this.translate.instant(errorKey(err?.error?.reason)));
      },
    });
  }

  private apply(data: Reconstruction): void {
    this.data.set(data);
    this.head = {
      title: data.title, white: data.white ?? '', black: data.black ?? '', event: data.event ?? '',
      playedOn: data.playedOn ?? '', result: data.result ?? '', note: data.note ?? '',
    };
  }

  // ----- Kopfdaten -----

  saveHead(): void {
    if (this.busy()) return;
    this.mutate(this.service.updateHead(this.id, {
      title: this.head.title.trim() || '?',
      white: this.head.white.trim() || null,
      black: this.head.black.trim() || null,
      event: this.head.event.trim() || null,
      playedOn: this.head.playedOn || null,
      result: this.head.result.trim() || null,
      note: this.head.note.trim() || null,
    }), () => { this.showHead = false; });
  }

  // ----- Teile -----

  /** Neues Teil anlegen: Zugfolge hängt an der letzten bekannten Stellung, Stellung am Editor. */
  startNew(kind: PartKind): void {
    this.waypointFor.set(null);
    // Angehängt wird an das letzte AUFGEZEICHNETE Teil; ein Vorschlag ist keine Stellung, an der
    // man weiterschreibt.
    const parts = recordedParts(this.data()?.parts ?? []);
    const last = parts.length ? parts[parts.length - 1] : null;
    this.editingId.set(0);
    this.editKind.set(kind);
    this.draft.setText('');
    this.editNote = '';
    this.editFromPly = null;
    this.editCertain = true;
    // Nach einer STELLUNG ist die Fortsetzung der Normalfall („in dieser Stellung ging es so weiter"),
    // nach einer Zugfolge das Bruchstück von anderswo — hingen sie aneinander, wären sie ein Teil.
    this.editContinues = !!last && last.kind === PartKind.Position && kind === PartKind.Moves;
    this.editFen = last?.endFen || START_FEN;
    this.draft.startFen.set(kind === PartKind.Moves ? (last?.endFen || START_FEN) : START_FEN);
    this.draft.ply.set(null);
    if (kind === PartKind.Moves) this.focusBoard();
    // Ein neues Teil hängt an der letzten bekannten Stellung — ist keine da, beginnt das Brett in
    // der Grundstellung, und die Züge stehen dann für eine Stelle, die nicht die gemeinte ist.
    this.draft.anchored.set(kind !== PartKind.Moves || !!last?.endFen || parts.length === 0);
  }

  edit(part: ReconstructionPart): void {
    this.waypointFor.set(null);
    this.editingId.set(part.id);
    this.editKind.set(part.kind);
    this.editNote = part.note ?? '';
    this.editFromPly = part.fromPly ?? null;
    this.editContinues = part.continuesPrevious;
    this.editCertain = part.certain;
    this.editFen = part.fen || START_FEN;
    // ZUERST die Ausgangsstellung, DANN die Züge: `setText` prüft gegen `startFen`, und mit der
    // Stellung des zuvor bearbeiteten Teils meldete es Züge als unmöglich, die hier stimmen.
    // Ohne Anker gibt es keine Stellung davor — dann sagt der gespeicherte Haken, wer am Zug war.
    // Ein VORSCHLAG hat keinen Ketten-Eintrag (er zählt nicht zur Partie), hängt aber sehr wohl an
    // der letzten aufgezeichneten Stellung — ohne sie zeigte das Brett die Grundstellung.
    const anchor = part.generated ? this.recordedEndBefore(part) : part.startFen;
    this.draft.anchored.set(part.kind !== PartKind.Moves || !!anchor);
    this.draft.startFen.set(anchor || withSideToMove(START_FEN, part.blackToMove));
    // Das Brett steht am ANFANG des Teils, nicht am Ende: man klickt es an, um zu sehen, wo es
    // losgeht, und blättert dann mit den Pfeiltasten durch.
    this.draft.ply.set(0);
    this.draft.load(part.moves ?? '');
    if (part.kind === PartKind.Moves) this.focusBoard();
  }

  cancelEdit(): void { this.editingId.set(null); this.waypointFor.set(null); }

  /**
   * Den Brett-Kasten fokussieren. Die Pfeiltasten dürfen dem TEXTFELD nicht weggenommen werden —
   * dort bewegen sie den Schreibcursor. Also bekommt das Brett den Fokus, sobald der Editor
   * aufgeht; danach blättern die Pfeiltasten. Wer ins Zugfeld klickt, tippt dort weiter, und ein
   * Klick aufs Brett holt das Blättern zurück.
   */
  private focusBoard(): void {
    setTimeout(() => this.movesEditor?.focusBoard(), 0);
  }

  /** Der Zugtext hat sich geändert (Tippen oder Einfügen) — Brett und Fehlerhinweis nachziehen. */
  onMovesInput(value: string): void {
    this.draft.setText(value);
  }

  /** Ein Zug auf dem Brett: hinten an die Zugfolge anhängen (gespielt wird nur am Ende, s. o.). */
  onBoardMove(move: UserBoardMove): void {
    if (this.editKind() !== PartKind.Moves || !this.draft.atEnd()) return;
    this.draft.append(move.san);
  }

  /**
   * Speichert das Teil im Editor. Mit <paramref name="then"/> geht es DIREKT mit dem nächsten Teil
   * weiter, statt den Editor zu schließen — so, wie man sich erinnert: Züge, bis es nicht mehr
   * weitergeht, dann die nächste Stellung, dann wieder Züge.
   */
  savePart(then: PartKind | null = null): void {
    if (this.busy()) return;
    const kind = this.editKind();
    const input: PartInput = {
      kind,
      moves: kind === PartKind.Moves ? this.draft.english() : null,
      fen: kind === PartKind.Position ? this.editFen : null,
      fromPly: this.editFromPly ?? null,
      continuesPrevious: this.editContinues,
      certain: this.editCertain,
      // Nur wenn das Teil NICHT anschließt, ist die Seite eine eigene Aussage — sonst steht sie in
      // der Stellung davor, und zwei Quellen für dieselbe Angabe widersprechen sich irgendwann.
      blackToMove: kind === PartKind.Moves && !this.editContinues && this.draft.sideBlack(),
      note: this.editNote.trim() || null,
    };
    const editingId = this.editingId();
    if (editingId === null) return;
    const call = editingId === 0
      ? this.service.addPart(this.id, input)
      : this.service.updatePart(this.id, editingId, input);

    this.mutate(call, () => {
      if (then === null) this.editingId.set(null);
      else this.startNew(then);   // hängt am jetzt LETZTEN Teil, also am gerade gespeicherten
    }, reason => reason === 'invalid-fen' ? 'reconstruct.invalidFen'
      : reason === 'no-moves' ? 'reconstruct.noMoves'
      : reason === 'too-many-parts' ? 'reconstruct.tooManyParts'
      : 'reconstruct.saveFailed');
  }

  removePart(part: ReconstructionPart): void {
    if (this.busy()) return;
    // Bewusst KEIN window.confirm: im Vollbild rendert der Browser nur den Teilbaum des
    // Vollbild-Elements, und die native Rückfrage lag dahinter — unsichtbar, aber blockierend.
    this.confirm.ask('reconstruct.deletePartConfirm').subscribe(ok => {
      if (!ok) return;
      this.mutate(this.service.removePart(this.id, part.id), () => {
        if (this.editingId() === part.id) this.editingId.set(null);
      });
    });
  }

  /** Teil eine Stelle nach oben/unten schieben. */
  move(part: ReconstructionPart, delta: number): void {
    const parts = [...(this.data()?.parts ?? [])];
    const from = parts.findIndex(p => p.id === part.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= parts.length || this.busy()) return;
    parts.splice(to, 0, ...parts.splice(from, 1));
    this.mutate(this.service.reorder(this.id, parts.map(p => p.id)));
  }

  /**
   * Vom Zug-Editor zur Stellung wechseln („hier komme ich mit Zügen nicht weiter"). Getipptes wird
   * vorher gespeichert; ein leerer Editor wechselt nur die Art und legt nichts an.
   */
  toPosition(): void {
    if (this.busy()) return;
    if (this.draft.tokens().length > 0) this.savePart(PartKind.Position);
    else this.startNew(PartKind.Position);
  }

  /**
   * Stellung aus dem Editor übernehmen (Knopf „Übernehmen" im Stellungs-Editor) — und gleich mit
   * Zügen ab dieser Stellung weitermachen. Wer stattdessen die NÄCHSTE Stellung festhalten will,
   * klickt dort „Stellung eingeben"; der leere Zug-Editor legt dabei nichts an.
   */
  onPositionApplied(fen: string): void {
    this.editFen = fen;
    const waypoint = this.waypointFor();
    if (waypoint !== null) { this.saveWaypoint(waypoint, fen, this.editCertain); return; }
    this.savePart(this.editingId() === 0 ? PartKind.Moves : null);
  }

  /**
   * „Sicher"-Haken eines gespeicherten Teils umlegen, ohne den Editor zu öffnen — beim Aufzeichnen
   * fällt einem oft erst später ein, dass man sich bei etwas doch nicht sicher ist.
   */
  toggleCertain(part: ReconstructionPart): void {
    if (this.busy()) return;
    this.mutate(this.service.updatePart(this.id, part.id, {
      kind: part.kind,
      moves: part.kind === PartKind.Moves ? part.moves ?? '' : null,
      fen: part.kind === PartKind.Position ? part.fen ?? '' : null,
      fromPly: part.fromPly ?? null,
      continuesPrevious: part.continuesPrevious,
      certain: !part.certain,
      blackToMove: part.blackToMove,
      note: part.note ?? null,
    }));
  }

  // ----- Lücke schließen -----

  /**
   * Lässt sich vor diesem Teil überhaupt suchen? Nur wenn eine Lücke davor liegt UND das Teil eine
   * STELLUNG ist: eine Zugfolge nach einer Lücke hat selbst keine bekannte Ausgangsstellung, und
   * genau die wäre das Ziel der Suche.
   */
  canCloseGap(part: ReconstructionPart, index: number): boolean { return canCloseGap(part, index); }

  /**
   * „Lücke schließen": sucht die Wege und setzt sie als VORSCHLÄGE in die Liste — dort lassen sie
   * sich durchklicken. Übernommen wird nichts von selbst; die Lücke bleibt offen, bis ein Mensch
   * eine Stellung bestätigt oder eine ganze Linie übernimmt.
   */
  closeGap(part: ReconstructionPart): void {
    if (this.gapSearching()) return;
    this.gapFor.set(part.id);
    this.gapResult.set(null);
    this.gapSearching.set(true);
    this.service.proposeGap(this.id, part.id, this.gapPlies).subscribe({
      next: result => {
        this.gapSearching.set(false);
        this.gapResult.set({
          partId: result.partId, maxPlies: result.maxPlies, nodes: result.nodes,
          budgetExhausted: result.budgetExhausted, deepestSearched: result.deepestSearched,
          reason: result.reason, solutions: [],
        });
        this.apply(result.detail);
        if (result.inserted > 0) {
          this.showGenerated = true;
          const first = result.detail.parts.find(p => p.generated);
          if (first) this.edit(first);   // gleich ansehen können, darum geht es
        }
      },
      error: () => {
        this.gapSearching.set(false);
        this.gapFor.set(null);
        this.snackbar.warn(this.translate.instant('reconstruct.gap.failed'));
      },
    });
  }

  /** Alle Vorschläge dieser Lücke verwerfen. */
  discardProposals(part: ReconstructionPart): void {
    if (this.busy()) return;
    this.mutate(this.service.discardProposals(this.id, part.id), () => { this.editingId.set(null); this.hideGap(); });
  }

  /**
   * Lässt sich die gezeigte Stellung als Wegpunkt übernehmen? Nur MITTEN im Vorschlag: der Anfang
   * ist die Stellung davor und das Ende die Zielstellung — beide stehen schon in der Liste.
   */
  canAcceptWaypoint(): boolean {
    return this.editingGenerated() && this.draft.plyShown() > 0 && !this.draft.atEnd();
  }

  /** „Diese Stellung stimmt": die gerade gezeigte Stellung des Vorschlags wird ein eigenes Teil. */
  acceptWaypoint(): void {
    const proposal = this.editingPart();
    const target = proposal ? this.targetAfter(proposal) : null;
    if (!proposal || !target || this.busy()) return;
    // Bestätigt heißt SICHER — der Vorschlag selbst ist unsicher, der Mensch sagt hier das Gegenteil.
    this.saveWaypoint(target.id, this.draft.boardFen(), true);
  }

  /** „Diese Stellung korrigieren": dieselbe Stellung im Stellungs-Editor öffnen. */
  correctWaypoint(): void {
    const proposal = this.editingPart();
    const target = proposal ? this.targetAfter(proposal) : null;
    if (!proposal || !target) return;
    this.waypointFor.set(target.id);
    this.editKind.set(PartKind.Position);
    this.editFen = this.draft.boardFen();
    this.editCertain = true;
  }

  /** Die ganze vorgeschlagene Linie übernehmen — damit ist die Lücke zu. */
  acceptProposal(): void {
    const proposal = this.editingPart();
    const target = proposal ? this.targetAfter(proposal) : null;
    if (!proposal || !target || this.busy()) return;
    this.mutate(this.service.applyGap(this.id, target.id, proposal.moves ?? ''), () => {
      this.editingId.set(null);
      this.hideGap();
      this.snackbar.info(this.translate.instant('reconstruct.gap.applied'));
    }, reason => reason === 'does-not-fit' ? 'reconstruct.gap.doesNotFit' : 'reconstruct.saveFailed');
  }

  private saveWaypoint(targetId: number, fen: string, certain: boolean): void {
    this.mutate(this.service.addWaypoint(this.id, targetId, fen, certain), () => {
      this.waypointFor.set(null);
      this.editingId.set(null);
      this.hideGap();
    }, reason => reason === 'invalid-fen' ? 'reconstruct.invalidFen' : 'reconstruct.saveFailed');
  }

  hideGap(): void { this.gapFor.set(null); this.gapResult.set(null); }

  /**
   * Der Satz zum leeren Ergebnis. „Nicht gefunden" und „gibt es nicht" sind verschiedene Aussagen,
   * und die Antwort trennt sie — deshalb hat jeder Grund einen eigenen Text statt eines
   * gemeinsamen „keine Lösung".
   */
  gapMessageKey(): string | null { return gapMessageKey(this.gapResult()); }

  // ----- Teilen -----

  /**
   * „Ganze Partie teilen": schaltet den öffentlichen Link ein und legt ihn in die Zwischenablage.
   *
   * <p>Geteilt wird die REKONSTRUKTION, nicht eine Kopie davon — wer den Link öffnet, sieht den
   * Stand von jetzt, samt der Lücken, die noch offen sind. Genau darum geht es beim Weitergeben:
   * „so weit habe ich die Partie, erkennst du den Rest wieder?". Ein schon vergebenes Token bleibt
   * dasselbe, damit ein bereits verschickter Link gültig bleibt.</p>
   */
  shareGame(): void {
    const data = this.data();
    if (!data || this.busy()) return;
    if (data.shareToken) { this.copyShareUrl(data.shareToken); return; }

    this.busy.set(true);
    this.service.share(this.id).subscribe({
      next: token => {
        this.busy.set(false);
        this.data.set({ ...data, shareToken: token });
        // Frisch vom Server: mit Knopf „Kopieren“ anbieten statt ungefragt schreiben (shared/clipboard.util.ts).
        this.snackbar.offerCopy(this.service.shareUrl(token), this.translate.instant('reconstruct.share.copied'));
      },
      error: () => {
        this.busy.set(false);
        this.snackbar.warn(this.translate.instant('reconstruct.share.failed'));
      },
    });
  }

  /** Den Link abschalten — er läuft danach ins Leere, deshalb wird gefragt. */
  stopSharing(): void {
    const data = this.data();
    if (!data?.shareToken || this.busy()) return;
    this.confirm.ask('reconstruct.share.stopConfirm', undefined, { confirm: this.translate.instant('reconstruct.share.stop') }).subscribe(ok => {
      if (!ok) return;
      this.busy.set(true);
      this.service.unshare(this.id).subscribe({
        next: () => {
          this.busy.set(false);
          this.data.set({ ...data, shareToken: null });
          this.snackbar.quick(this.translate.instant('reconstruct.share.stopped'));
        },
        error: () => {
          this.busy.set(false);
          this.snackbar.warn(this.translate.instant('reconstruct.share.failed'));
        },
      });
    });
  }

  /** Die Adresse hinter dem Link; leer, solange nicht geteilt ist. */
  shareUrl(): string {
    const token = this.data()?.shareToken;
    return token ? this.service.shareUrl(token) : '';
  }

  private copyShareUrl(token: string): void {
    const url = this.service.shareUrl(token);
    void copyText(url).then(ok => ok
      ? this.snackbar.copy(this.translate.instant('reconstruct.share.copied'))
      : this.snackbar.warn(this.translate.instant('reconstruct.copyFailed')));
  }

  copyPrefix(): void {
    const san = this.data()?.prefixSan ?? '';
    if (!san) return;
    void copyText(san).then(ok => ok
      ? this.snackbar.info(this.translate.instant('reconstruct.copied'))
      : this.snackbar.warn(this.translate.instant('reconstruct.copyFailed')));
  }

  /** UI-Sweep 2026-10-11 (r2-rg-recon-fen): die FEN eines Stellungs-Teils kopieren (statt sie roh anzuzeigen). */
  copyFen(part: ReconstructionPart): void {
    const fen = part.fen ?? '';
    if (!fen) return;
    void copyText(fen).then(ok => ok
      ? this.snackbar.info(this.translate.instant('reconstruct.copied'))
      : this.snackbar.warn(this.translate.instant('reconstruct.copyFailed')));
  }

  /**
   * UI-Sweep 2026-10-11 (r2-rg-recon-fen): „Weiß am Zug · Zug 5" zu einer Stellung — aus der Seite am Zug und
   * der Zugnummer der FEN; die FEN selbst steht nur noch eingeklappt darunter. Ohne Zugnummer, wenn der Kopf des Teils
   * sie schon nennt (aus der Zugfolge gerechnet) oder die FEN nur die Vorgabe 1 trägt: „Zug 21“ und „Zug 1“ widersprachen sich.
   */
  positionLine(part: ReconstructionPart): string {
    const white = whiteToMove(part.fen);
    const move = fenMoveNumber(part.fen);
    if (part.startPly != null || move <= 1) return this.translate.instant(white ? 'common.whiteToMove' : 'common.blackToMove');
    const side = this.translate.instant(white ? 'reconstruct.sideWhite' : 'reconstruct.sideBlack');
    return this.translate.instant('reconstruct.posToMove', { side, move });
  }

  /** Ausrichtung der Mini-Vorschau: aus Sicht der Seite am Zug. */
  positionOrientation(part: ReconstructionPart): 'white' | 'black' { return positionOrientation(part); }

  // ----- Anzeige-Helfer -----

  /** Zugnummer aus dem Halbzug (0 → Zug 1). */
  moveNo(ply: number): number { return moveNo(ply); }

  /** Gibt es überhaupt ein Teil davor, an das man anschließen könnte? */
  hasPrevious(): boolean {
    const parts = recordedParts(this.data()?.parts ?? []);
    const editingId = this.editingId();
    if (editingId === 0) return parts.length > 0;
    return parts.findIndex(p => p.id === editingId) > 0;
  }

  /** Die Teile, wie sie links stehen — Vorschläge lassen sich ausblenden. */
  visibleParts(): ReconstructionPart[] {
    const parts = this.data()?.parts ?? [];
    return this.showGenerated ? parts : parts.filter(p => !p.generated);
  }

  /** Vorschau ohne gewähltes Teil (d3): die Stellung am Ende des letzten aufgezeichneten Teils; ohne Teile keine. */
  previewFen(): string | null { return previewFen(this.data()?.parts ?? []); }

  /** Die erste Lücke, die sich schließen lässt (Ziel ist eine Stellung) — für „Lücke schließen" in der Vorschau. */
  firstGap(): ReconstructionPart | null { return firstGap(this.visibleParts(), this.data()?.parts ?? []); }

  /** Wie viele Vorschläge liegen gerade in der Liste? (Für den Schalter oben.) */
  generatedCount(): number { return (this.data()?.parts ?? []).filter(p => p.generated).length; }

  /** Das gerade bearbeitete Teil (null bei einem neuen). */
  editingPart(): ReconstructionPart | null {
    const id = this.editingId();
    return id ? (this.data()?.parts.find(p => p.id === id) ?? null) : null;
  }

  /** Überschrift des Editors: ein neues Teil nennt seine Art, ein vorhandenes seine Nummer. */
  editorHeadKey(): string {
    if (this.editingId() !== 0) return 'reconstruct.editPart';
    return this.editKind() === PartKind.Position ? 'reconstruct.addPosition' : 'reconstruct.addMoves';
  }

  /** Nummer des bearbeiteten Teils, wie sie links steht (ein ausgeblendeter Vorschlag zählt in der ganzen Liste). */
  editingNumber(): number {
    const id = this.editingId();
    const shown = this.visibleParts().findIndex(p => p.id === id);
    return (shown >= 0 ? shown : (this.data()?.parts ?? []).findIndex(p => p.id === id)) + 1;
  }

  /** Wird gerade ein VORSCHLAG angesehen? Dann gibt es „stimmt" / „korrigieren" / „übernehmen". */
  editingGenerated(): boolean { return !!this.editingPart()?.generated; }

  /**
   * Zu welchem Teil gehört die Lücke VOR der Zeile <paramref name="index"/> — oder null, wenn dort
   * keine ist? Die Zeile steht vor dem ERSTEN Eintrag der Lücke, und das ist bei vorhandenen
   * Vorschlägen der erste Vorschlag: sie liegen ja IN der Lücke, nicht davor.
   */
  gapTargetAt(index: number): ReconstructionPart | null {
    return gapTargetAt(this.visibleParts(), this.data()?.parts ?? [], index);
  }

  /** Die Stellung, an der ein Vorschlag hängt: das Ende des letzten AUFGEZEICHNETEN Teils davor. */
  private recordedEndBefore(part: ReconstructionPart): string | null {
    return recordedEndBefore(this.data()?.parts ?? [], part);
  }

  /** Halbzüge eines Teils — bei Vorschlägen rechnet sie der Server nicht mit (sie zählen nicht zur Partie). */
  plyCountOf(part: ReconstructionPart): number { return plyCountOf(part); }

  /** Stehen vor diesem Teil Vorschläge? (Dann gibt es an der Lücke ein „Verwerfen".) */
  hasProposalsBefore(part: ReconstructionPart): boolean { return hasProposalsBefore(this.data()?.parts ?? [], part); }

  /** Das aufgezeichnete Teil NACH diesem Vorschlag — darauf beziehen sich Übernehmen und Verwerfen. */
  targetAfter(part: ReconstructionPart): ReconstructionPart | null { return targetAfter(this.data()?.parts ?? [], part); }

  /** Kurzfassung eines Teils für die Liste. */
  summary(part: ReconstructionPart): string { return partSummary(part); }

  /** Der Zustand eines Teils als Schlüssel für Text und Farbe. */
  state(part: ReconstructionPart): 'ok' | 'floating' | 'broken' | 'mismatch' { return partState(part); }
}
