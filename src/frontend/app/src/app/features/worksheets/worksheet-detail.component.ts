import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { TextFieldModule } from '@angular/cdk/text-field';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggle, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { FlashcardBoardComponent } from '../courses/flashcards/flashcard-board.component';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import {
  WORKSHEET_BOARD_THEMES, WORKSHEET_PER_PAGE, Worksheet, WorksheetItem, WorksheetService, isWorksheetConflict,
  worksheetBoardTheme,
} from './worksheet.service';
import { WorksheetCollaboratorsDialogComponent, WorksheetCollaboratorsDialogData } from './worksheet-collaborators-dialog.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { whiteToMove as fenWhiteToMove } from '../../shared/chess/fen-side';
import { whiteToMoveView } from '../../shared/chess/color-mirror';
import { copyText } from '../../shared/clipboard.util';

/**
 * Das AUFGABENBLATT in Arbeit (`/worksheets/:id`) — Zwischenablage wie benanntes Blatt.
 *
 * <p>Hier steht zwischen „Stellung geschickt" und „PDF": alle Aufgaben in einer Liste, einzeln
 * wegwerfbar, per Ziehen umsortierbar, jede mit Überschrift und Begleittext. Dazu die Dichte des
 * Ausdrucks (1 bis 16 Diagramme je Seite), das Brett-Thema (Standard schwarzweiß) und, bei der
 * Zwischenablage, der Weg zum benannten Blatt.</p>
 *
 * <p>Geschrieben wird kleinteilig und sofort (ein Feld verlässt den Fokus → PUT): ein Blatt ist
 * Bastelarbeit, und ein vergessener „Speichern"-Knopf kostet die halbe Stunde Tipparbeit.</p>
 */
@Component({
  // Default + markForCheck: Angular 22 refresht nach HTTP-Antworten keine unmarkierte View.
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-worksheet-detail',
  standalone: true,
  imports: [IconLabelDirective,
    CommonModule, FormsModule, RouterLink, DragDropModule, MatButtonModule, MatButtonToggleModule,
    MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule,
    MatProgressSpinnerModule, MatSlideToggleModule, MatTooltipModule, TranslatePipe, TextFieldModule,
    FlashcardBoardComponent, QrCodeComponent, HelpHintComponent,
  ],
  templateUrl: './worksheet-detail.component.html',
  styleUrls: ['./worksheet-detail.component.scss'],
})
export class WorksheetDetailComponent implements OnInit {
  id!: number;
  sheet: Worksheet | null = null;
  loading = true;
  error = false;
  busy = false;

  /** Entwürfe der Bedienleiste: neuer Name (Zwischenablage sichern / umbenennen) und FEN-Eingabe. */
  saveName = '';
  /** Eingabe für ein eigenes Thema (was nicht aus den Aufgaben kommt). */
  newTheme = '';
  /** Themen-Eingabe + Vorschläge aufgeklappt (d2-rk-ws-detail-lead). */
  readonly themesOpen = signal(false);
  /** Blatt-Einstellungen (Beschreibung, Dichte, Brett, „Weiß am Zug“) aufgeklappt — Vorgabe zu (d13). */
  readonly settingsOpen = signal(false);
  /** QR-Code + Erklärtext zum Teilen aufgeklappt. */
  readonly qrOpen = signal(false);
  renaming = false;
  renameDraft = '';
  newFen = '';
  /** Entwurf der Beschreibung (Besitzer-Notiz); gespeichert beim Verlassen des Felds. */
  descriptionDraft = '';

  /** Figurensatz der Vorschau = der des Ausdrucks, damit die Liste zeigt, was auf dem Papier steht. */
  readonly pieceSet = 'merida';
  readonly perPageChoices = WORKSHEET_PER_PAGE;
  readonly boardThemeChoices = WORKSHEET_BOARD_THEMES;

  /** Tatsächlich verwendetes Brett-Thema (ohne gespeichertes = schwarzweiß). */
  get boardTheme(): string { return worksheetBoardTheme(this.sheet?.boardTheme); }

  /** Anzeigename: die beiden Druck-Varianten haben eigene Texte, der Rest sind die App-Themen. */
  boardThemeLabelKey(key: string): string {
    return key.startsWith('bw') ? `worksheets.boardTheme.${key}` : `puzzles.theme.board.${key}`;
  }

  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private router = inject(Router);
  private worksheets = inject(WorksheetService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private cdr = inject(ChangeDetectorRef);
  private confirm = inject(ConfirmService);
  private dialog = inject(MatDialog);

  ngOnInit(): void {
    // Die Adresse wechselt auch INNERHALB dieser Komponente: „Als Aufgabenblatt speichern" führt von
    // der Zwischenablage auf das frisch angelegte Blatt. Angular baut dieselbe Komponente dabei NICHT
    // neu auf — mit `snapshot` stand danach weiter die (jetzt leere) Ablage da, während die Adresse
    // schon das neue Blatt nannte (gemeldet 2026-09-28).
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.id = Number(params.get('id'));
      this.resetDrafts();
      this.load();
    });
  }

  /** Beim Blattwechsel darf nichts vom vorigen stehen bleiben — Name, Thema, FEN, Umbenennen. */
  private resetDrafts(): void {
    this.sheet = null;
    this.settingsOpen.set(false);
    this.saveName = '';
    this.newTheme = '';
    this.newFen = '';
    this.renaming = false;
    this.renameDraft = '';
    this.busy = false;
  }

  private load(): void {
    this.loading = true;
    this.worksheets.get(this.id).subscribe({
      next: sheet => {
        this.sheet = sheet;
        this.descriptionDraft = sheet.description ?? '';
        this.loading = false;
        this.error = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading = false; this.error = true; this.cdr.markForCheck(); },
    });
  }

  /** Überschrift der Seite: die Zwischenablage heißt übersetzt, ein Blatt nach seinem Namen. */
  get title(): string {
    if (!this.sheet) return '';
    return this.sheet.isClipboard ? this.translate.instant('worksheets.clipboard') : this.sheet.name;
  }

  /** Eigenes Blatt? Mit mir geteilte (Mitbearbeiter, 1.144.0) dürfen nicht löschen, öffentlich teilen, Notiz sehen. */
  get isOwner(): boolean { return this.sheet?.isOwner !== false; }

  // ===== Schutz vor stillem Überschreiben (1.144.0) =====
  //
  // Jede Änderung zählt `version` am Server um eins hoch. Wer überschreiben würde (Texte, Name, Themen, Reihenfolge,
  // Leeren), schickt den Stand mit, auf dem er gearbeitet hat; hat ein Mitbearbeiter dazwischen geändert, kommt 409
  // `worksheet_conflict`, die Seite sagt es und lädt neu. Lokal wird schon beim Absenden hochgezählt, damit zwei
  // schnell hintereinander verlassene Felder sich nicht gegenseitig als „fremde Änderung“ melden.

  /** Stand für die nächste Änderung reservieren: gibt den mitzuschickenden Stand zurück und zählt lokal weiter. */
  private claim(): number | undefined {
    if (!this.sheet || this.sheet.version === undefined) return undefined;
    return this.sheet.version++;
  }

  /** Patch samt reserviertem Stand (ohne bekannten Stand bleibt der Rumpf wie bisher). */
  private withBase<T extends object>(patch: T): T & { baseVersion?: number } {
    const baseVersion = this.claim();
    return baseVersion === undefined ? patch : { ...patch, baseVersion };
  }

  /** Antwort des Servers übernehmen (nie zurück: lokal kann schon weiter reserviert sein). */
  private settle(version: number | undefined): void {
    if (this.sheet && version !== undefined) this.sheet.version = Math.max(this.sheet.version ?? 0, version);
  }

  /** Wer ist am Zug? Steht in der FEN — auf dem Blatt (und hier in der Vorschau) die halbe Aufgabe. */
  whiteToMove(item: WorksheetItem): boolean {
    return fenWhiteToMove(this.view(item).fen);
  }

  /** Wie die Aufgabe gezeigt wird: bei „Alle Stellungen: Weiß am Zug“ farbgespiegelt, sonst wie gespeichert. */
  view(item: WorksheetItem): WorksheetItem {
    return whiteToMoveView(item, !!this.sheet?.allWhiteToMove);
  }

  /** Schalter „Alle Stellungen: Weiß am Zug“ — nur Darstellung (Ansicht, Druck, Löseseite), die FENs bleiben. */
  setAllWhiteToMove(on: boolean): void {
    if (!this.sheet || !!this.sheet.allWhiteToMove === on) return;
    const before = !!this.sheet.allWhiteToMove;
    this.sheet.allWhiteToMove = on;   // optimistisch
    this.claim();
    this.worksheets.update(this.sheet.id, { allWhiteToMove: on }).subscribe({
      next: sheet => this.settle(sheet.version),
      error: err => { if (this.sheet) this.sheet.allWhiteToMove = before; this.failed(err); this.cdr.markForCheck(); },
    });
  }

  // ===== Reihenfolge =====

  /** Umsortieren per Ziehen: erst die Liste, dann der Server — bei Fehler zurück auf den Serverstand. */
  drop(event: CdkDragDrop<WorksheetItem[]>): void {
    if (!this.sheet || event.previousIndex === event.currentIndex) return;
    moveItemInArray(this.sheet.items, event.previousIndex, event.currentIndex);
    this.persistOrder();
  }

  /** Dieselbe Bewegung ohne Maus (Handy, Tastatur): eine Stufe hoch/runter. */
  move(index: number, delta: number): void {
    if (!this.sheet) return;
    const target = index + delta;
    if (target < 0 || target >= this.sheet.items.length) return;
    moveItemInArray(this.sheet.items, index, target);
    this.persistOrder();
  }

  private persistOrder(): void {
    if (!this.sheet) return;
    this.worksheets.reorder(this.sheet.id, this.sheet.items.map(i => i.id), this.claim()).subscribe({
      next: sheet => { this.sheet = sheet; this.cdr.markForCheck(); },
      error: err => { this.failed(err); this.load(); },
    });
  }

  // ===== Einzelne Aufgabe =====

  /** Überschrift/Begleittext sichern, sobald das Feld den Fokus verlässt (kein „Speichern"-Knopf). */
  saveItem(item: WorksheetItem): void {
    if (!this.sheet) return;
    this.worksheets.updateItem(this.sheet.id, item.id, this.withBase({ heading: item.heading, text: item.text }))
      .subscribe({ next: res => this.settle(res.sheetVersion), error: err => this.failed(err) });
  }

  /** Brett drehen — die Aufgabe steht oft für die andere Seite („Schwarz am Zug, was nun?"). */
  flip(item: WorksheetItem): void {
    if (!this.sheet) return;
    const orientation = item.orientation === 'white' ? 'black' : 'white';
    const before = item.orientation;
    item.orientation = orientation;   // optimistisch
    this.claim();
    this.worksheets.updateItem(this.sheet.id, item.id, { orientation }).subscribe({
      next: res => this.settle(res.sheetVersion),
      error: err => { item.orientation = before; this.failed(err); },
    });
  }

  /** Aufgabe aus-/einschalten: ausgeschaltet bleibt sie hier (ausgegraut), fehlt aber im Druck und am Link. */
  toggleItem(item: WorksheetItem): void {
    if (!this.sheet) return;
    const isDisabled = !item.isDisabled;
    const before = !!item.isDisabled;
    item.isDisabled = isDisabled;   // optimistisch
    this.claim();
    this.worksheets.updateItem(this.sheet.id, item.id, { isDisabled }).subscribe({
      next: res => this.settle(res.sheetVersion),
      error: err => { item.isDisabled = before; this.failed(err); },
    });
  }

  /** Hat das Blatt Info-Linien (aus dem Kurs)? Nur dann steht der Sammelschalter. */
  get hasInfoLines(): boolean { return !!this.sheet?.items.some(i => i.isInfoLine); }

  /** Sammelschalter „Info-Linien einblenden“: an, wenn ALLE Info-Linien eingeschaltet sind. */
  get infoLinesOn(): boolean {
    const info = this.sheet?.items.filter(i => i.isInfoLine) ?? [];
    return info.length > 0 && info.every(i => !i.isDisabled);
  }

  setInfoLines(on: boolean): void {
    if (!this.sheet) return;
    const info = this.sheet.items.filter(i => i.isInfoLine);
    const before = info.map(i => !!i.isDisabled);
    info.forEach(i => (i.isDisabled = !on));   // optimistisch
    this.claim();
    this.worksheets.update(this.sheet.id, { infoLinesEnabled: on }).subscribe({
      next: sheet => this.settle(sheet.version),
      error: err => { info.forEach((i, k) => (i.isDisabled = before[k])); this.failed(err); },
    });
  }

  removeItem(item: WorksheetItem): void {
    if (!this.sheet) return;
    const sheetId = this.sheet.id;
    this.claim();
    this.worksheets.removeItem(sheetId, item.id).subscribe({
      next: () => {
        if (!this.sheet) return;
        this.sheet.items = this.sheet.items.filter(i => i.id !== item.id);
        this.sheet.itemCount = this.sheet.items.length;
        this.cdr.markForCheck();
      },
      error: err => this.failed(err),
    });
  }

  /** Stellung von Hand ergänzen (FEN aus Analyse, Datenbank, Buch — was man gerade in der Hand hat). */
  addFen(): void {
    const fen = this.newFen.trim();
    if (!fen || !this.sheet || this.busy) return;
    this.busy = true;
    const orientation = fenWhiteToMove(fen) ? 'white' : 'black';
    this.worksheets.addItems(this.sheet.id, [{ fen, orientation }]).subscribe({
      next: res => {
        this.busy = false;
        this.newFen = '';
        if (res.added === 0) this.snackbar.info(this.translate.instant('worksheets.detail.addRejected'));
        this.load();
      },
      error: () => { this.busy = false; this.failed(); },
    });
  }

  // ===== Blatt =====

  setPerPage(perPage: number): void {
    if (!this.sheet || this.sheet.perPage === perPage) return;
    const before = this.sheet.perPage;
    this.sheet.perPage = perPage;   // optimistisch
    this.claim();
    this.worksheets.update(this.sheet.id, { perPage }).subscribe({
      next: sheet => this.settle(sheet.version),
      error: err => { if (this.sheet) this.sheet.perPage = before; this.failed(err); },
    });
  }

  /** Beschreibung speichern, wenn sie sich geändert hat (leer = löschen). */
  saveDescription(): void {
    if (!this.sheet || this.sheet.isClipboard) return;
    const next = this.descriptionDraft.trim();
    const before = this.sheet.description ?? null;
    if (next === (before ?? '')) return;
    this.sheet.description = next || null;   // optimistisch
    this.worksheets.update(this.sheet.id, this.withBase({ description: next })).subscribe({
      next: sheet => this.settle(sheet.version),
      error: err => {
        if (this.sheet) this.sheet.description = before;
        this.descriptionDraft = before ?? '';
        this.failed(err);
      },
    });
  }

  setBoardTheme(boardTheme: string): void {
    if (!this.sheet || this.boardTheme === boardTheme) return;
    const before = this.sheet.boardTheme ?? null;
    this.sheet.boardTheme = boardTheme;   // optimistisch
    this.claim();
    this.worksheets.update(this.sheet.id, { boardTheme }).subscribe({
      next: sheet => this.settle(sheet.version),
      error: err => { if (this.sheet) this.sheet.boardTheme = before; this.failed(err); },
    });
  }

  startRename(): void {
    if (!this.sheet || this.sheet.isClipboard) return;
    this.renameDraft = this.sheet.name;
    this.renaming = true;
  }

  applyRename(): void {
    const name = this.renameDraft.trim();
    if (!this.sheet || !name) { this.renaming = false; return; }
    this.worksheets.update(this.sheet.id, this.withBase({ name })).subscribe({
      next: sheet => {
        // Nur die Blattfelder übernehmen; Aufgaben und ein lokal schon weiter reservierter Stand bleiben.
        const version = Math.max(this.sheet?.version ?? 0, sheet.version ?? 0);
        this.sheet = { ...sheet, items: this.sheet?.items ?? [], version };
        this.renaming = false;
        this.cdr.markForCheck();
      },
      error: err => { this.renaming = false; this.failed(err); },
    });
  }

  /** Zwischenablage → benanntes Blatt: die Stellungen wandern mit, die Ablage bleibt leer zurück. */
  saveAsSheet(): void {
    const name = this.saveName.trim();
    if (!name || this.busy || !this.sheet?.isClipboard || this.sheet.items.length === 0) return;
    this.busy = true;
    this.worksheets.saveClipboardAs(name, this.sheet.perPage).subscribe({
      next: sheet => { this.busy = false; this.saveName = ''; this.router.navigate(['/worksheets', sheet.id]); },
      error: () => { this.busy = false; this.failed(); },
    });
  }

  clearSheet(): void {
    if (!this.sheet || this.sheet.items.length === 0) return;
    this.confirm.ask(this.sheet.items.length === 1 ? 'worksheets.list.clearConfirmOne' : 'worksheets.list.clearConfirm', { n: this.sheet.items.length }).subscribe(ok => {
      if (!ok || !this.sheet) return;
      this.worksheets.clear(this.sheet.id, this.claim()).subscribe({
        next: sheet => { this.sheet = sheet; this.cdr.markForCheck(); },
        error: err => this.failed(err),
      });
    });
  }

  deleteSheet(): void {
    if (!this.sheet || this.sheet.isClipboard) return;
    this.confirm.ask('worksheets.list.deleteConfirm', { name: this.sheet.name }).subscribe(ok => {
      if (!ok || !this.sheet) return;
      this.worksheets.remove(this.sheet.id).subscribe({
        next: () => this.router.navigate(['/worksheets']),
        error: () => this.failed(),
      });
    });
  }

  /** Zurück in den Kurs, aus dem die Stellung stammt (Herkunftsvermerk der Aufgabe). */
  openSource(item: WorksheetItem): void {
    if (item.bookId) this.router.navigate(['/courses', item.bookId]);
  }

  // ===== Themen =====

  get themes(): string[] { return this.sheet?.themes ?? []; }

  /**
   * Themen-Vorschläge aus den AUFGABEN des Blatts, häufigste zuerst: Wer zwölf Stellungen aus
   * einem Kurs schickt, soll nicht abtippen müssen, wovon sie handeln. Schon gesetzte Themen
   * fallen raus.
   */
  get themeSuggestions(): { theme: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const item of this.sheet?.items ?? []) {
      for (const raw of (item.sourceThemes || '').split(' ')) {
        const theme = raw.trim();
        if (!theme) continue;
        counts.set(theme, (counts.get(theme) ?? 0) + 1);
      }
    }
    for (const set of this.themes) counts.delete(set);
    return [...counts.entries()]
      .map(([theme, count]) => ({ theme, count }))
      .sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme))
      .slice(0, 12);
  }

  addTheme(theme: string): void {
    const cleaned = (theme || '').replace(',', ' ').trim();
    if (!this.sheet || !cleaned) return;
    if (this.themes.some(t => t.toLowerCase() === cleaned.toLowerCase())) { this.newTheme = ''; return; }
    this.saveThemes([...this.themes, cleaned]);
    this.newTheme = '';
  }

  removeTheme(theme: string): void {
    this.saveThemes(this.themes.filter(t => t !== theme));
  }

  private saveThemes(themes: string[]): void {
    if (!this.sheet) return;
    const before = this.sheet.themes;
    this.sheet.themes = themes;   // optimistisch
    this.worksheets.update(this.sheet.id, this.withBase({ themes })).subscribe({
      next: sheet => { if (this.sheet) this.sheet.themes = sheet.themes; this.settle(sheet.version); this.cdr.markForCheck(); },
      error: err => { if (this.sheet) this.sheet.themes = before; this.failed(err); },
    });
  }

  // ===== Teilen =====

  /** Die Adresse hinter dem QR-Code; leer, solange das Blatt nicht geteilt ist. */
  get shareUrl(): string {
    return this.sheet?.shareToken ? this.worksheets.shareUrl(this.sheet.shareToken) : '';
  }

  /**
   * Teilen ein-/ausschalten. Ein einmal erzeugter Link bleibt beim erneuten Einschalten NICHT
   * erhalten — Abschalten ist der Widerruf, und ein gedruckter QR-Code soll danach ins Leere
   * laufen. Deshalb fragt das Abschalten nach.
   *
   * FALLE: `mat-slide-toggle` mit `[checked]` + `(change)` ist NICHT kontrolliert — der Schalter
   * kippt beim Klick selbst um. Bleibt `!!sheet.shareToken` danach gleich (Abbruch, Fehler), schreibt
   * Angular die Eingabe nicht neu, und der Schalter zeigte „aus", obwohl der Link noch öffentlich
   * ist. Deshalb wird `toggle` (die `$event.source`) in diesen Zweigen ausdrücklich zurückgestellt.
   */
  toggleShare(share: boolean, toggle?: Pick<MatSlideToggle, 'checked'>): void {
    if (!this.sheet || this.busy) return;
    const revert = () => { if (toggle) toggle.checked = !share; };
    if (share) {
      this.busy = true;
      if (!this.sheet.shareToken) this.claim();   // erzeugt der Server ein Token, zählt er den Stand weiter
      this.worksheets.share(this.sheet.id).subscribe({
        next: token => {
          this.busy = false;
          if (this.sheet) this.sheet.shareToken = token;
          this.cdr.markForCheck();
        },
        error: () => { this.busy = false; revert(); this.failed(); },
      });
      return;
    }

    this.confirm.ask('worksheets.share.stopConfirm').subscribe(ok => {
      if (!ok) { revert(); this.cdr.markForCheck(); return; }
      if (!this.sheet) return;
      this.busy = true;
      this.claim();
      this.worksheets.unshare(this.sheet.id).subscribe({
        next: () => {
          this.busy = false;
          if (this.sheet) this.sheet.shareToken = null;
          this.cdr.markForCheck();
        },
        error: () => { this.busy = false; revert(); this.failed(); },
      });
    });
  }

  copyShareUrl(): void {
    const url = this.shareUrl;
    if (!url) return;
    // Ohne Zwischenablage-Recht bleibt der Link zum Markieren im Feld stehen.
    void copyText(url).then(ok => { if (ok) this.snackbar.copy(this.translate.instant('worksheets.share.copied')); });
  }

  // ===== Mitbearbeiter (1.144.0) =====

  /** Dialog „Mitbearbeiter“ (nur Besitzer): Freunde ankreuzen oder beliebige Nutzer suchen. */
  openCollaborators(): void {
    if (!this.sheet || this.sheet.isClipboard || !this.isOwner) return;
    const sheetId = this.sheet.id;
    this.dialog.open<WorksheetCollaboratorsDialogComponent, WorksheetCollaboratorsDialogData>(
      WorksheetCollaboratorsDialogComponent, {
        width: '440px', maxWidth: '95vw',
        data: { worksheetId: sheetId, worksheetName: this.sheet.name },
      }).afterClosed().subscribe(() => {
      // Zähler am Knopf auffrischen (der Dialog kann hinzugefügt UND entfernt haben).
      this.worksheets.collaborators(sheetId).subscribe({
        next: list => { if (this.sheet?.id === sheetId) { this.sheet.collaboratorCount = list.length; this.cdr.markForCheck(); } },
        error: () => { /* nur der Zähler — nächster Seitenaufruf holt ihn */ },
      });
    });
  }

  /** Mitbearbeiter verlässt das Blatt — es verschwindet aus seiner Liste, beim Besitzer bleibt es. */
  leaveSheet(): void {
    if (!this.sheet || this.isOwner) return;
    this.confirm.ask('worksheets.collab.leaveConfirm', { name: this.sheet.name }).subscribe(ok => {
      if (!ok || !this.sheet) return;
      this.worksheets.leave(this.sheet.id).subscribe({
        next: () => this.router.navigate(['/worksheets']),
        error: err => this.failed(err),
      });
    });
  }

  /** Fehler beim Speichern; hat ein Mitbearbeiter dazwischen geändert (409), sagt das die Meldung und die Seite lädt neu. */
  private failed(err?: unknown): void {
    if (isWorksheetConflict(err)) {
      this.snackbar.warn(apiErrorText(err, this.translate, 'worksheets.detail.saveError'));
      this.load();
    } else {
      this.snackbar.warn(this.translate.instant('worksheets.detail.saveError'));
    }
    this.cdr.markForCheck();
  }
}
