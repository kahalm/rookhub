import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgClass } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { EvalGraphComponent } from '../../../shared/pgn-viewer/eval-graph.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { isShortcut, shortcutOf } from '../../../shared/shortcuts/shortcuts';
import { offerShortcuts } from '../../../shared/shortcuts/shortcut.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { GameEvals } from '../game-review.util';
import { SheetEditSession } from '../sheet-edit-session';
import { correctionCurve } from './correction-curve';
import { ScanPhotos } from './scan-photos';
import { secondsOf, shortClock } from '../../../shared/pgn-viewer/clock.util';
import { SheetEngineComponent } from './sheet-engine.component';
import { cropView, CropView } from '../game-edit.util';
import { frameView, roughBox, viewBoxFor } from './view-boxes';
import { localizeSan } from '../../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../../shared/chess/san-notation';
import { SpokenMovesDirective } from '../../../shared/chess/spoken-moves.directive';
import { ShortcutKeyPipe } from '../../../shared/shortcuts/shortcut-key.pipe';
import { ConfirmJumpDirective } from '../../../shared/move-nav/confirm-jump.directive';

/** Der Ausschnitt im Prüfteil: aus welchem Foto, und woher die Markierung stammt (1.146.0). */
export interface CheckCrop {
  view: CropView;
  url: string;
  uncertain: boolean;
  /** `main` = Hauptfoto, `read` = Kasten des weiteren Fotos gelesen, `mapped` = übertragen, `rough` = ungefähr, ohne Markierung. */
  kind: 'main' | 'read' | 'mapped' | 'rough';
}

/**
 * Die Formular-Werkbank (0.816.0, Wunsch 2026-10-21: „die beiden sollten ident sein und nicht doppelt programmiert"): EIN
 * Bauteil für die Korrektur eines eingelesenen Partieformulars in RookHub (`/games/:id/edit`) und LeagueHub (Formular prüfen,
 * Vereinspartie korrigieren). Aufteilung wie bisher in LeagueHub, die der Nutzer besser fand:
 *
 * - **Foto**: Seiten- und Fotowahl („Foto 1 / Foto 2" für das zweite Exemplar), das ganze Foto mit der markierten Zeile des
 *   gewählten Zugs, „Größer"; am Handy eingeklappt (der Ausschnitt steht schon im Prüfteil).
 * - **Brett**: Navigation, Ersetzen/Davor einfügen, nächste unsichere Stelle, Bewertungskurve der gespeicherten Partie
 *   (`evals` + `savedSans`, ein Zickzack zeigt einen falsch gelesenen Zug), zuschaltbare Engine.
 * - **Prüfen**: Ausschnitt der Formularzeile, der Zug mit Hinweisen, „Stimmt so" / „Zug löschen" / „Partie hier beenden"
 *   (ab dem gewählten Zug alles streichen, mit Rückfrage, 2026-11-22), Lesarten; darunter die
 *   Zugliste. Am Handy steht dieser Teil OBEN (Wunsch 2026-09-28).
 *
 * Der Zustand liegt in der `SheetEditSession` der Seite (Speichern, Laden und Kopfdaten bleiben dort); die Seite kann über
 * Inhaltsplätze ergänzen: `[sheetPhotoTools]` (Knöpfe in der Fotoleiste), `[sheetPlyExtra]` (unter dem gewählten Zug, z. B. der
 * Kommentar in RookHub), `[sheetEnd]` (am Ende der Partie, z. B. „Weiter zu den Namen").
 */
@Component({
  selector: 'app-sheet-workbench',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpokenMovesDirective, ConfirmJumpDirective, NgClass, TranslatePipe, ShortcutKeyPipe, SanPipe, ChessBoardComponent, EvalGraphComponent, SheetEngineComponent, MatIconModule],
  templateUrl: './sheet-workbench.component.html',
  styleUrl: './sheet-workbench.component.scss',
})
export class SheetWorkbenchComponent {
  /** Der Arbeitsstand der Seite. */
  readonly s = input.required<SheetEditSession>({ alias: 'session' });
  /** Die Fotos des Formulars (Seiten, weitere Fotos je Seite). */
  readonly ph = input.required<ScanPhotos>({ alias: 'photos' });
  /** Brett gedreht (Schwarz unten) — die Seite setzt die Vorgabe, der Knopf unter dem Brett dreht. */
  readonly flipped = model(false);
  /** Analyse der GESPEICHERTEN Partie und deren Züge — daraus die Bewertungskurve (`null` = keine). */
  readonly evals = input<GameEvals | null>(null);
  readonly savedSans = input<string[]>([]);
  /** Engine-Häkchen und -Auswahl als Material-Felder (RookHub, d5-rk-edit-native-engine-select); LeagueHub bleibt nativ. */
  readonly materialControls = input(false);

  private readonly confirm = inject(ConfirmService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly zoom = signal(false);
  /** Am Handy ist das ganze Foto eingeklappt (UX-036), am PC steht es immer da. */
  readonly photoOpen = signal(false);
  /** Bester Zug der zugeschalteten Engine (blau) — zum gelben Pfeil des bisherigen Zugs dazu (0.722.0). */
  readonly engineArrows = signal<BoardArrow[]>([]);
  readonly boardArrows = computed<BoardArrow[]>(() => [...this.s().arrows(), ...this.engineArrows()]);
  readonly curve = computed(() => {
    const s = this.s();
    return correctionCurve(this.evals(), this.savedSans(), s.plies(), s.fens());
  });

  /**
   * Ausschnitt im Prüfteil — aus dem Foto, das gerade gewählt ist (1.146.0, Wunsch 2026-12-12: zwei Formulare derselben
   * Partie auch im Ausschnitt umschalten). Das weitere Foto nimmt seinen eigenen Kasten, sonst den übertragenen, sonst die
   * ungefähre Gegend ohne Markierung. `null` = keiner (kein Kasten, Foto lädt noch).
   */
  readonly checkCrop = computed<CheckCrop | null>(() => {
    const s = this.s(), ph = this.ph();
    const view = ph.viewNumbers().length > 1 ? ph.shownView() : 0;
    if (view === 0) {
      const c = s.crop();
      const url = c ? ph.pageUrl(c.page) ?? ph.photoUrl() : null;
      return c && url ? { view: c.view, url, uncertain: c.uncertain, kind: 'main' } : null;
    }
    const w = s.entryIndex();
    if (w === null) return null;
    const page = s.pageOf(w);
    if (page !== ph.shownPage()) return null;
    const url = ph.viewUrl(page, view), size = ph.viewSize(page, view);
    if (!url || !size) return null;
    const p = s.current();
    const uncertain = p ? p.uncertain && !p.confirmed : true;
    const vb = viewBoxFor(w, s.boxes(), s.viewBoxes()[view], s.entryPages());
    if (vb) {
      const v = cropView(vb.box, size.w, size.h);
      return v ? { view: v, url, uncertain, kind: vb.source } : null;
    }
    const rough = roughBox(s.boxes()[w]);
    const v = rough ? frameView(rough, size.w, size.h) : null;
    return v ? { view: v, url, uncertain, kind: 'rough' } : null;
  });

  /** Markierung im großen Foto: auf dem Hauptfoto wie bisher, auf einem weiteren Foto nur mit gelesenem/übertragenem Kasten. */
  readonly photoMark = computed(() => {
    const s = this.s(), ph = this.ph();
    const view = ph.shownView();
    if (view === 0) {
      const m = s.mark();
      return m && m.page === ph.shownPage() ? m : null;
    }
    const w = s.entryIndex();
    if (w === null || s.pageOf(w) !== ph.shownPage()) return null;
    const vb = viewBoxFor(w, s.boxes(), s.viewBoxes()[view], s.entryPages());
    if (!vb) return null;
    const [x0, y0, x1, y1] = vb.box.map(v => v / 10);
    const p = s.current();
    return { left: x0, top: y0, width: x1 - x0, height: y1 - y0, page: ph.shownPage(), uncertain: p ? p.uncertain && !p.confirmed : true };
  });

  constructor() {
    offerShortcuts(() => ['previous', 'next', 'photo']);
    effect(() => { this.s().cursor(); untracked(() => this.clockError.set(false)); });
    // Der gewählte Zug steht auf einer anderen Seite des Formulars: dorthin blättern (von Hand blättern bleibt, bis er wechselt).
    effect(() => {
      const page = this.s().currentPage();
      if (!page) return;
      untracked(() => {
        const ph = this.ph();
        const p = Math.min(page, ph.pageCount());
        if (p !== ph.shownPage()) ph.showPage(p);
      });
    });
  }

  onPhotoLoad(e: Event): void {
    const ph = this.ph();
    const img = e.target as HTMLImageElement;
    if (ph.shownView() > 0) { ph.setViewSize(ph.shownPage(), ph.shownView(), img.naturalWidth, img.naturalHeight); return; }
    if (ph.shownPage() === 1) this.s().onPhotoLoad(e);
    else this.s().setPageSize(ph.shownPage(), img.naturalWidth, img.naturalHeight);
  }

  /** Eine eingegebene Restzeit ließ sich nicht lesen (bleibt bis zur nächsten Eingabe oder zum nächsten Zug stehen). */
  readonly clockError = signal(false);

  /** Keine einzige Uhrzeit und kein Foto, von dem eine abzuschreiben wäre: schmal steht die Uhrzeile hinter „Uhr …". */
  readonly clockFoldable = computed(() => !this.ph().photoUrl() && !this.s().plies().some(p => !!p.clock));
  /** „Uhr …" aufgeklappt — bleibt beim Blättern offen. */
  readonly clockOpen = signal(false);

  /** Restzeit eines Halbzugs in Kurzform („1:12"), leer = keine. */
  clockText(clock: string | null | undefined): string {
    const s = secondsOf(clock);
    return s == null ? '' : shortClock(s);
  }

  /** Restzeit nach dem gewählten Zug übernehmen (1.015.0); unlesbar → Fehlerzeile, der alte Wert bleibt. */
  onClock(e: Event): void {
    const input = e.target as HTMLInputElement;
    const ok = this.s().setClock(input.value);
    this.clockError.set(!ok);
    if (ok) input.value = this.clockText(this.s().current()?.clock);
  }

  onBoardMove(m: UserBoardMove): void {
    this.s().play(m.san);
  }

  /** Klick auf die Kurve: der Zug NACH der Stellung wird der gewählte. */
  onCurveClick(ply: number): void {
    this.s().go(ply < 0 ? 0 : ply);
  }

  /** „Partie hier beenden“: nach Rückfrage (ab welchem Zug, wie viele Halbzüge) den gewählten und alle folgenden streichen. */
  askTruncate(): void {
    const s = this.s();
    const info = s.truncateInfo();
    if (!info || s.busy()) return;
    const key = info.count === 1 ? 'sheetEdit.truncateConfirmOne' : 'sheetEdit.truncateConfirm';
    this.confirm.ask(key, { ply: info.ply, san: localizeSan(info.san, this.translate.currentLang(), spokenNotation()), count: info.count },
      { confirm: this.translate.instant(info.count === 1 ? 'sheetEdit.truncateConfirmBtnOne' : 'sheetEdit.truncateConfirmBtn') })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(ok => {
        // Zwischen Frage und Antwort kann der Cursor nicht wandern (der Dialog ist modal) — sicherheitshalber derselbe Zug.
        if (ok && s.truncateInfo()?.ply === info.ply) s.truncate();
      });
  }

  /** „Partie hier beenden“ am Ende der Zugliste: nach Rückfrage den Rest des Formulars verwerfen (keine Züge weg). */
  askEndHere(): void {
    const s = this.s();
    const info = s.restInfo();
    if (!info || s.busy()) return;
    this.confirm.ask('sheetEdit.restConfirm', { count: info.count }, { confirm: this.translate.instant('sheetEdit.restConfirmBtn') })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(ok => { if (ok) s.endHere(); });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e)) return;
    const s = this.s();
    const id = shortcutOf(e);
    if (id === 'previous') { s.go(s.cursor() - 1); e.preventDefault(); }
    if (id === 'next') { s.go(s.cursor() + 1); e.preventDefault(); }
    // F = anderes Foto derselben Seite (1.146.0) — Ausschnitt und großes Foto wechseln gemeinsam, der Zug bleibt.
    if (isShortcut(e, 'photo') && this.ph().cycleView()) e.preventDefault();
  }
}
