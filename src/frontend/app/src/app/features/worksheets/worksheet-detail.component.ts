import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable } from 'rxjs';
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
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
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
  WORKSHEET_BOARD_THEMES, WORKSHEET_CONFLICT, WORKSHEET_PER_PAGE, Worksheet, WorksheetItem, WorksheetService, isWorksheetConflict,
  worksheetBoardTheme,
} from './worksheet.service';
import { ItemConflict, ItemTexts, hasUnsavedText, hasUnseen, mergeField, mergeWorksheet, sameTheme, textsOf } from './worksheet-merge';
import { WorksheetCollaboratorsDialogComponent, WorksheetCollaboratorsDialogData } from './worksheet-collaborators-dialog.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { whiteToMove as fenWhiteToMove } from '../../shared/chess/fen-side';
import { whiteToMoveView } from '../../shared/chess/color-mirror';
import { copyText } from '../../shared/clipboard.util';

/** Eine Änderung am Blatt (siehe `WorksheetDetailComponent.write`). */
interface SheetWrite<T> {
  /** Gilt die Änderung nach einem Abgleich noch? Ein Text = nein, sie geht nicht hinaus und dieser Hinweis erscheint. */
  refuse?: (sheet: Worksheet) => string | null;
  request: (sheet: Worksheet, base: number | undefined) => Observable<T>;
  done?: (res: T) => void;
  fail?: (err?: unknown) => void;
  version?: (res: T) => number | undefined;
  /** Überschrift/Begleittext: scheitert es, bleibt der Text stehen und geht beim nächsten Abgleich erneut hinaus. */
  texts?: boolean;
  /** Selbsttätig wiederholter Text: scheitert auch der, wartet er auf die nächste Eingabe. */
  retry?: boolean;
}

/** Einzelne Textfelder des Blatts selbst. */
type SheetField = 'name' | 'description';

/** Der Server hat die Änderung sicher NICHT übernommen (Ablehnung); bei Status 0 und 5xx ist das offen. */
const rejected = (err: unknown) => { const s = (err as { status?: number } | null)?.status ?? 0; return s >= 400 && s < 500; };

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
  imports: [GoldIconComponent, IconLabelDirective,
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
    this.confirmed = new Map();
    this.conflicts = new Map();
    this.sentTexts = new Map();
    this.sentFields = { name: [], description: [] };
    this.fieldConflicts = {};
    this.inFlight = 0;
    this.ordersInFlight = 0;
    this.stale = false;
    this.syncing = false;
    this.waiting = [];
    this.resyncWanted = false;
    this.visit++;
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
        this.confirmed = new Map(sheet.items.map(i => [i.id, textsOf(i)]));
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
  // `worksheet_conflict`. Lokal wird schon beim Absenden hochgezählt, damit zwei schnell hintereinander verlassene Felder
  // sich nicht gegenseitig als „fremde Änderung“ melden.
  //
  // Stimmt der mitgezählte Stand nicht mehr sicher (Speichern gescheitert, Konflikt, Sprung in der Antwort), ist die Seite
  // `stale`: vor der nächsten Änderung holt sie das Blatt und arbeitet es ein (`worksheet-merge.ts`). Eigener Text, der
  // noch nicht gespeichert ist, bleibt dabei IMMER stehen und geht danach hinaus; haben beide Seiten dasselbe Feld
  // geändert, steht die andere Fassung daneben (`conflicts`, für Name und Beschreibung `fieldConflicts`), und erst die Wahl
  // speichert. Was auf den Abgleich gewartet hat, setzt danach auf dem frischen Blatt auf: Themen als einzelnes Hinzufügen
  // oder Entfernen, Leeren nur, wenn nichts dazukam, das bei der Rückfrage nicht zu sehen war (`refuse`).

  /** Zuletzt bestätigte Texte je Aufgabe. */
  private confirmed = new Map<number, ItemTexts>();
  /** Aufgaben, bei denen die eigene und die gespeicherte Fassung auseinandergehen — wartet auf die Wahl. */
  conflicts = new Map<number, ItemConflict>();
  /** Abgeschickte Texte, zu denen (noch) keine Antwort kam — ihr Speichern kann trotzdem gelungen sein. */
  private sentTexts = new Map<number, ItemTexts[]>();
  private sentFields: Record<SheetField, string[]> = { name: [], description: [] };
  /** Name bzw. Beschreibung, wenn beide Seiten sie geändert haben: die andere Fassung, wartet auf die Wahl. */
  fieldConflicts: Partial<Record<SheetField, string>> = {};
  private inFlight = 0;
  private stale = false;
  private syncing = false;
  /** Änderungen, die auf den Abgleich warten. */
  private waiting: { run: () => void; fail: () => void }[] = [];
  private resyncWanted = false;
  /** Zählt die geöffneten Blätter dieser Seite — Antworten zum vorigen verfallen. */
  private visit = 0;

  /** Stand für die nächste Änderung reservieren: gibt den mitzuschickenden Stand zurück und zählt lokal weiter. */
  private claim(): number | undefined {
    if (!this.sheet || this.sheet.version === undefined) return undefined;
    return this.sheet.version++;
  }

  /**
   * Eine Änderung schicken — der EINE Weg für alles, was den Stand hochzählt. `request` bekommt den Stand, auf dem die
   * Änderung aufsetzt, und läuft erst, wenn die Seite abgeglichen ist; optimistische Anzeigen gehören deshalb hinein.
   * `fail` nimmt die Anzeige zurück (Eingaben bleiben). `version` liest den neuen Stand aus der Antwort.
   */
  private write<T>(o: SheetWrite<T>): void {
    if (!this.sheet) return;
    if (this.stale || this.syncing) {
      this.waiting.push({ run: () => this.dispatch(o), fail: () => o.fail?.() });
      this.resync();
      return;
    }
    this.dispatch(o);
  }

  private dispatch<T>(o: SheetWrite<T>): void {
    if (!this.sheet) return;
    const refused = o.refuse?.(this.sheet);
    if (refused) { this.snackbar.warn(refused); o.fail?.(); this.cdr.markForCheck(); return; }
    const visit = this.visit;
    const base = this.claim();
    this.inFlight++;
    o.request(this.sheet, base).subscribe({
      next: res => {
        if (visit !== this.visit) return;
        this.inFlight--;
        const version = o.version?.(res);
        // Der Server ist weiter, als hier gezählt wurde: es kam etwas dazu, das diese Seite noch nicht zeigt.
        if (version !== undefined && base !== undefined && version !== base + 1) this.stale = true;
        o.done?.(res);
        this.runWaiting();
        this.cdr.markForCheck();
      },
      error: err => {
        if (visit !== this.visit) return;
        this.inFlight--;
        const known = this.stale;   // schon als unsicher bekannt: eine Ablehnung ist die Folge davon, kein Mitbearbeiter
        this.stale = true;
        o.fail?.(err);
        if (!isWorksheetConflict(err)) this.failed();
        else {
          if (!known) this.conflictNotice(err);
          else if (!o.texts) this.failed();   // Texte bleiben stehen und gehen gleich erneut hinaus, anderes nicht
          if (!o.retry) this.resync();
        }
        this.runWaiting();
        this.cdr.markForCheck();
      },
    });
  }

  private runWaiting(): void {
    if (this.waiting.length || this.resyncWanted) this.resync();
  }

  /** Blatt neu holen und einarbeiten, sobald nichts mehr unterwegs ist; danach gehen die wartenden Änderungen hinaus. */
  private resync(): void {
    this.resyncWanted = true;
    if (this.syncing || this.inFlight > 0) return;
    this.resyncWanted = false;
    this.syncing = true;
    const visit = this.visit;
    this.worksheets.get(this.id).subscribe({
      next: fresh => {
        if (visit !== this.visit) return;
        this.syncing = false;
        this.stale = false;
        const unsaved = this.adopt(fresh);
        const waiting = this.waiting;
        this.waiting = [];
        for (const item of unsaved) this.sendTexts(item, true);
        for (const w of waiting) w.run();
        this.cdr.markForCheck();
      },
      error: () => {
        if (visit !== this.visit) return;
        this.syncing = false;
        const waiting = this.waiting;
        this.waiting = [];
        for (const w of waiting) w.fail();
        if (this.sheet) this.failed(); else this.error = true;
        this.cdr.markForCheck();
      },
    });
  }

  /** Einen Serverstand übernehmen, ohne eigene Eingaben zu verlieren. Gibt die Aufgaben zurück, deren Text noch hinausmuss. */
  private adopt(fresh: Worksheet): WorksheetItem[] {
    const shown = this.sheet;
    if (!shown) return [];
    const merge = mergeWorksheet(shown.items, this.confirmed, this.conflicts, fresh, this.sentTexts);
    this.descriptionDraft = this.adoptField('description', this.descriptionDraft, shown.description, fresh.description);
    if (this.renaming) this.renameDraft = this.adoptField('name', this.renameDraft, shown.name, fresh.name);
    this.confirmed = merge.confirmed;
    this.conflicts = merge.conflicts;
    this.sheet = { ...fresh, items: merge.items, itemCount: merge.items.length };
    return merge.unsaved;
  }

  /** Name/Beschreibung abgleichen: gibt zurück, was in der Eingabe steht, und merkt eine abweichende andere Fassung. */
  private adoptField(field: SheetField, draft: string, before: string | null | undefined, theirs: string | null | undefined): string {
    const result = mergeField(draft, before, theirs, this.sentFields[field]);
    if (result === 'conflict' || (result === 'own' && this.fieldConflicts[field] !== undefined)) this.fieldConflicts[field] = theirs ?? '';
    else delete this.fieldConflicts[field];
    return result === 'theirs' ? theirs ?? '' : draft;
  }

  /** Name/Beschreibung, bei denen zwei Fassungen zur Wahl stehen. */
  get openFields(): { field: SheetField; label: string; other: string }[] {
    const out: { field: SheetField; label: string; other: string }[] = [];
    if (this.renaming && this.fieldConflicts.name !== undefined)
      out.push({ field: 'name', label: 'worksheets.list.nameLabel', other: this.fieldConflicts.name });
    if (this.fieldConflicts.description !== undefined)
      out.push({ field: 'description', label: 'worksheets.description.label', other: this.fieldConflicts.description });
    return out;
  }

  keepField(field: SheetField): void {
    delete this.fieldConflicts[field];
    if (field === 'name') this.applyRename(); else this.saveDescription();
  }

  takeField(field: SheetField): void {
    delete this.fieldConflicts[field];
    if (field === 'name') this.renaming = false; else this.descriptionDraft = this.sheet?.description ?? '';
  }

  /** Name oder Beschreibung speichern — nur, solange auf dem Server nicht inzwischen etwas anderes steht. */
  private saveField(field: SheetField, value: string, done: (sheet: Worksheet) => void): void {
    const sent = this.sentFields[field];
    this.write({
      refuse: () => (this.fieldConflicts[field] === undefined ? null : this.translate.instant('worksheets.detail.conflictKept')),
      request: (sheet, base) => {
        sent.push(value);
        return this.worksheets.update(sheet.id, base === undefined ? { [field]: value } : { [field]: value, baseVersion: base });
      },
      done: sheet => { sent.length = 0; done(sheet); },
      fail: err => { if (rejected(err)) sent.pop(); },   // sonst kann er trotzdem angekommen sein
      version: sheet => sheet.version,
    });
  }

  /** Eigene Fassung behalten und speichern; eine inzwischen entfernte Aufgabe kommt neu aufs Blatt. */
  keepMine(item: WorksheetItem): void {
    const conflict = this.conflicts.get(item.id);
    if (!conflict || !this.sheet) return;
    if (!conflict.removed) {
      this.conflicts.delete(item.id);
      this.sendTexts(item);
      return;
    }
    this.write({
      request: sheet => this.worksheets.addItems(sheet.id, [{
        fen: item.fen, orientation: item.orientation, heading: item.heading, text: item.text, solutionMoves: item.solutionMoves,
        sourceThemes: item.sourceThemes, source: item.source, sourceId: item.sourceId, bookId: item.bookId, isInfoLine: item.isInfoLine,
      }]),
      done: res => {
        if (res.added === 0) this.snackbar.info(this.translate.instant('worksheets.detail.addRejected'));
        else this.dropItem(item);
        this.resync();
      },
    });
  }

  /** Die gespeicherte Fassung nehmen — der eigene Text dieser Felder fällt weg. */
  takeOther(item: WorksheetItem): void {
    const conflict = this.conflicts.get(item.id);
    if (!conflict) return;
    this.conflicts.delete(item.id);
    if (conflict.removed) { this.dropItem(item); return; }
    if (conflict.heading !== undefined) item.heading = conflict.heading;
    if (conflict.text !== undefined) item.text = conflict.text;
    // Das andere Feld kann noch eigenen Text tragen, an dem niemand sonst etwas geändert hat.
    if (hasUnsavedText(item, this.confirmed.get(item.id))) this.sendTexts(item);
  }

  private dropItem(item: WorksheetItem): void {
    this.conflicts.delete(item.id);
    this.confirmed.delete(item.id);
    if (!this.sheet) return;
    this.sheet.items = this.sheet.items.filter(i => i.id !== item.id);
    this.sheet.itemCount = this.sheet.items.length;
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
    this.patchSheet('allWhiteToMove', on, !!this.sheet.allWhiteToMove);
  }

  /** Eine Blatt-Einstellung sofort zeigen und speichern; scheitert es, steht wieder der vorige Wert da. */
  private patchSheet<K extends 'allWhiteToMove' | 'perPage' | 'boardTheme'>(key: K, value: Worksheet[K], before: Worksheet[K]): void {
    this.write({
      request: sheet => { sheet[key] = value; return this.worksheets.update(sheet.id, { [key]: value } as Partial<Record<K, never>>); },
      fail: () => { if (this.sheet) this.sheet[key] = before; },
      version: sheet => sheet.version,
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

  /** Noch nicht beantwortete Umsortierungen (auch wartende): solange eine jüngere aussteht, gilt die gezeigte Reihenfolge. */
  private ordersInFlight = 0;

  private persistOrder(): void {
    if (!this.sheet) return;
    const wanted = this.sheet.items.map(i => i.id);
    const place = (i: WorksheetItem) => { const at = wanted.indexOf(i.id); return at < 0 ? wanted.length : at; };
    this.ordersInFlight++;
    this.write({
      request: (sheet, base) => {
        sheet.items.sort((a, b) => place(a) - place(b));   // nach einem Abgleich steht wieder die Reihenfolge des Servers da
        return this.worksheets.reorder(sheet.id, sheet.items.filter(i => !this.conflicts.get(i.id)?.removed).map(i => i.id), base);
      },
      done: sheet => {
        const shown = --this.ordersInFlight > 0 ? new Map(this.sheet?.items.map((i, at) => [i.id, at])) : null;
        this.adoptKeepingUnsaved(sheet);
        if (shown) this.sheet?.items.sort((a, b) => (shown.get(a.id) ?? shown.size) - (shown.get(b.id) ?? shown.size));
      },
      fail: () => { this.ordersInFlight--; this.resync(); },
      version: sheet => sheet.version,
    });
  }

  /** Antwort mit dem ganzen Blatt übernehmen; gerade getippter Text bleibt stehen (er geht beim Verlassen des Felds hinaus),
   *  ein lokal schon weiter gezählter Stand ebenso. */
  private adoptKeepingUnsaved(sheet: Worksheet): void {
    const version = Math.max(this.sheet?.version ?? 0, sheet.version ?? 0);
    this.adopt({ ...sheet, version: sheet.version === undefined ? undefined : version });
  }

  // ===== Einzelne Aufgabe =====

  /** Überschrift/Begleittext sichern, sobald das Feld den Fokus verlässt (kein „Speichern"-Knopf). */
  saveItem(item: WorksheetItem): void {
    if (!this.sheet || this.conflicts.has(item.id)) return;   // zwei Fassungen: erst wählen, dann speichern
    if (this.stale || this.syncing) { this.resync(); return; }   // der Abgleich schickt alles Ungespeicherte mit
    this.sendTexts(item);
  }

  private sendTexts(item: WorksheetItem, retry = false): void {
    const sent = textsOf(item);
    this.sentTexts.set(item.id, [...(this.sentTexts.get(item.id) ?? []), sent]);
    this.dispatch({
      retry, texts: true,
      request: (sheet, base) => this.worksheets.updateItem(sheet.id, item.id, base === undefined ? sent : { ...sent, baseVersion: base }),
      done: () => { this.confirmed.set(item.id, sent); this.sentTexts.delete(item.id); },
      fail: err => { if (rejected(err)) this.sentTexts.set(item.id, (this.sentTexts.get(item.id) ?? []).filter(t => t !== sent)); },
      version: res => res.sheetVersion,
    });
  }

  /** Brett drehen — die Aufgabe steht oft für die andere Seite („Schwarz am Zug, was nun?"). */
  flip(item: WorksheetItem): void {
    this.patchItem(item, 'orientation', item.orientation === 'white' ? 'black' : 'white', item.orientation);
  }

  /** Aufgabe aus-/einschalten: ausgeschaltet bleibt sie hier (ausgegraut), fehlt aber im Druck und am Link. */
  toggleItem(item: WorksheetItem): void {
    this.patchItem(item, 'isDisabled', !item.isDisabled, !!item.isDisabled);
  }

  private patchItem<K extends 'orientation' | 'isDisabled'>(item: WorksheetItem, key: K, value: WorksheetItem[K], before: WorksheetItem[K]): void {
    this.write({
      request: sheet => { item[key] = value; return this.worksheets.updateItem(sheet.id, item.id, { [key]: value } as Partial<Record<K, never>>); },
      fail: () => { item[key] = before; },
      version: res => res.sheetVersion,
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
    const infoLines = () => this.sheet?.items.filter(i => i.isInfoLine) ?? [];
    const before = new Map(infoLines().map(i => [i.id, !!i.isDisabled]));
    this.write({
      request: sheet => {
        infoLines().forEach(i => (i.isDisabled = !on));
        return this.worksheets.update(sheet.id, { infoLinesEnabled: on });
      },
      fail: () => infoLines().forEach(i => (i.isDisabled = before.get(i.id) ?? i.isDisabled)),
      version: sheet => sheet.version,
    });
  }

  removeItem(item: WorksheetItem): void {
    if (this.conflicts.get(item.id)?.removed) { this.dropItem(item); return; }
    this.write({
      request: sheet => this.worksheets.removeItem(sheet.id, item.id),
      done: () => this.dropItem(item),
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
        // Abgelehnt: die Eingabe bleibt zum Verbessern stehen.
        if (res.added === 0) this.snackbar.info(this.translate.instant('worksheets.detail.addRejected'));
        else this.newFen = '';
        this.resync();
        this.cdr.markForCheck();
      },
      error: () => { this.busy = false; this.stale = true; this.failed(); },
    });
  }

  // ===== Blatt =====

  setPerPage(perPage: number): void {
    if (!this.sheet || this.sheet.perPage === perPage) return;
    this.patchSheet('perPage', perPage, this.sheet.perPage);
  }

  /** Beschreibung speichern, wenn sie sich geändert hat (leer = löschen). Scheitert es, bleibt die Eingabe stehen. */
  saveDescription(): void {
    if (!this.sheet || this.sheet.isClipboard) return;
    const next = this.descriptionDraft.trim();
    if (next === (this.sheet.description ?? '') || this.fieldConflicts.description !== undefined) return;   // erst wählen
    this.saveField('description', next, () => { if (this.sheet) this.sheet.description = next || null; });
  }

  setBoardTheme(boardTheme: string): void {
    if (!this.sheet || this.boardTheme === boardTheme) return;
    this.patchSheet('boardTheme', boardTheme, this.sheet.boardTheme ?? null);
  }

  startRename(): void {
    if (!this.sheet || this.sheet.isClipboard) return;
    this.renameDraft = this.sheet.name;
    delete this.fieldConflicts.name;
    this.renaming = true;
  }

  applyRename(): void {
    const name = this.renameDraft.trim();
    if (!this.sheet || !name) { this.renaming = false; return; }
    if (this.fieldConflicts.name !== undefined) return;   // erst wählen
    // Scheitert es, bleibt das Feld mit dem neuen Namen offen.
    this.saveField('name', name, sheet => { if (this.sheet) this.sheet.name = sheet.name; this.renaming = false; });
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
    // Bestätigt wird, was JETZT dasteht. Kommt bis zum Leeren etwas dazu, bleibt das Blatt stehen und es ist neu zu fragen.
    const seen = new Map(this.sheet.items.map(i => [i.id, [textsOf(i), ...(this.sentTexts.get(i.id) ?? []),
      ...(this.confirmed.has(i.id) ? [this.confirmed.get(i.id)!] : [])]]));
    this.confirm.ask(this.sheet.items.length === 1 ? 'worksheets.list.clearConfirmOne' : 'worksheets.list.clearConfirm', { n: this.sheet.items.length }, { confirm: this.translate.instant('worksheets.list.clear') }).subscribe(ok => {
      if (!ok || !this.sheet) return;
      this.write({
        refuse: sheet => (hasUnseen(sheet.items, this.confirmed, seen) ? this.translate.instant('apiErrors.' + WORKSHEET_CONFLICT) : null),
        request: (sheet, base) => this.worksheets.clear(sheet.id, base),
        done: sheet => { this.sheet = sheet; this.confirmed = new Map(); this.conflicts = new Map(); },
        version: sheet => sheet.version,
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
    if (this.themes.some(t => sameTheme(t, cleaned))) { this.newTheme = ''; return; }
    this.newTheme = '';
    const added = (themes: string[]) => (themes.some(t => sameTheme(t, cleaned)) ? themes : [...themes, cleaned]);
    this.saveThemes(added, themes => themes.filter(t => t !== cleaned), () => { if (!this.newTheme) this.newTheme = cleaned; });
  }

  removeTheme(theme: string): void {
    const at = this.themes.indexOf(theme);
    if (at < 0) return;
    this.saveThemes(themes => themes.filter(t => t !== theme),
      themes => (themes.includes(theme) ? themes : [...themes.slice(0, at), theme, ...themes.slice(at)]));
  }

  /** EIN Thema ändern: `apply` auf die Liste, die beim Absenden gilt (nach einem Abgleich die frische), `undo` nach einem Fehler. */
  private saveThemes(apply: (themes: string[]) => string[], undo: (themes: string[]) => string[], undoInput?: () => void): void {
    let shown = false;
    this.write({
      request: (sheet, base) => {
        const themes = apply(sheet.themes);
        sheet.themes = themes;   // optimistisch
        shown = true;
        return this.worksheets.update(sheet.id, base === undefined ? { themes } : { themes, baseVersion: base });
      },
      done: sheet => { if (this.sheet) this.sheet.themes = sheet.themes; },
      fail: () => { if (shown && this.sheet) this.sheet.themes = undo(this.sheet.themes); undoInput?.(); },
      version: sheet => sheet.version,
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
        error: () => { this.busy = false; this.stale = true; revert(); this.failed(); },
      });
      return;
    }

    this.confirm.ask('worksheets.share.stopConfirm', undefined, { confirm: this.translate.instant('reconstruct.share.stop') }).subscribe(ok => {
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
        error: () => { this.busy = false; this.stale = true; revert(); this.failed(); },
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
        width: '440px', maxWidth: '94vw',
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
    this.confirm.ask('worksheets.collab.leaveConfirm', { name: this.sheet.name }, { confirm: this.translate.instant('worksheets.collab.leave') }).subscribe(ok => {
      if (!ok || !this.sheet) return;
      this.worksheets.leave(this.sheet.id).subscribe({
        next: () => this.router.navigate(['/worksheets']),
        error: () => this.failed(),
      });
    });
  }

  /** Speichern gescheitert: Eingaben bleiben stehen und gehen mit der nächsten Änderung erneut hinaus. */
  private failed(): void {
    this.snackbar.warn(this.translate.instant('worksheets.detail.saveError'));
    this.cdr.markForCheck();
  }

  /** Ein Mitbearbeiter hat dazwischen geändert (409); steht hier noch eigener Text, sagt die Meldung, dass er bleibt. */
  private conflictNotice(err: unknown): void {
    const own = this.sheet?.items.some(i => hasUnsavedText(i, this.confirmed.get(i.id)));
    this.snackbar.warn(own ? this.translate.instant('worksheets.detail.conflictKept') : apiErrorText(err, this.translate, 'worksheets.detail.saveError'));
  }
}
