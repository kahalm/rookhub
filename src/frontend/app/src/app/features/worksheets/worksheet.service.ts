import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { map, Observable, of, tap } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { ShareBatchResult, ShareRecipient } from '../../shared/share-with-friends/share-with-friends-dialog.base';
import { publicOrigin } from '../../core/partner-site';

/** Wählbare Dichten (Diagramme je A4-Seite) — Backend `WorksheetService.AllowedPerPage` muss passen. */
export const WORKSHEET_PER_PAGE = [1, 2, 4, 6, 8, 9, 12, 16] as const;

/**
 * Wählbare Brett-Themen des Blatts — Backend `WorksheetService.AllowedBoardThemes` muss passen.
 * `bw` (Schraffur) und `bwgray` sind die Druck-Schwarzweiß-Varianten, der Rest sind die flachen
 * App-Themen (Textur-Themen nicht: deren Bilder druckt kein Browser zuverlässig).
 */
export const WORKSHEET_BOARD_THEMES = ['bw', 'bwgray', 'brown', 'blue', 'green', 'gray', 'wood'] as const;
/** Ohne gespeichertes Thema (`null`, auch alle Blätter von vor dem Wunsch) wird schwarzweiß gedruckt. */
export const DEFAULT_WORKSHEET_BOARD_THEME = 'bw';

/** Gespeichertes Thema → tatsächlich verwendetes (unbekannt/leer = Standard). */
export function worksheetBoardTheme(theme: string | null | undefined): string {
  return theme && (WORKSHEET_BOARD_THEMES as readonly string[]).includes(theme) ? theme : DEFAULT_WORKSHEET_BOARD_THEME;
}

/** Ein Aufgabenblatt in der Übersicht (ohne Stellungen). */
export interface WorksheetSummary {
  id: number;
  name: string;
  isClipboard: boolean;
  /** Diagramme je A4-Seite (2/4/6). */
  perPage: number;
  /** Brett-Thema für Druck und geteiltes Blatt; `null` = Standard ({@link DEFAULT_WORKSHEET_BOARD_THEME}). */
  boardTheme?: string | null;
  /** Notiz NUR für den Besitzer (Herkunft „aus Kurs …, Kapitel …“ u. Ä.) — steht nie auf dem Blatt. */
  description?: string | null;
  itemCount: number;
  /** Themen des Blatts (Filter der Übersicht). */
  themes: string[];
  /** Token des öffentlichen Links (`/w/{token}`); `null` = nicht geteilt. */
  shareToken: string | null;
  /** „Alle Stellungen: Weiß am Zug“: Schwarz-am-Zug-Stellungen werden farbgespiegelt gezeigt (Original bleibt gespeichert). */
  allWhiteToMove?: boolean;
  createdAt: string;
  updatedAt: string;
  /** Gehört das Blatt mir? `false` = mit mir zum Mitbearbeiten geteilt (1.144.0). Fehlt = eigenes. */
  isOwner?: boolean;
  /** Besitzer — nur bei geteilten Blättern gesetzt. */
  ownerName?: string | null;
  /** Anzahl der Mitbearbeiter. */
  collaboratorCount?: number;
  /** Änderungsstand; geht als `baseVersion` mit, damit nichts still überschrieben wird. */
  version?: number;
}

/** Fehlercode der API, wenn ein Mitbearbeiter dazwischen geändert hat (409). */
export const WORKSHEET_CONFLICT = 'worksheet_conflict';

/** Ist das ein „jemand anderes hat inzwischen geändert“-Fehler? */
export function isWorksheetConflict(err: unknown): boolean {
  const e = err as { status?: number; error?: { code?: string } } | null;
  return e?.status === 409 && e.error?.code === WORKSHEET_CONFLICT;
}

/** Eine Aufgabe des Blatts: die Stellung selbst plus die Worte, die der Ersteller dazu schreibt. */
export interface WorksheetItem {
  id: number;
  sortOrder: number;
  fen: string;
  orientation: 'white' | 'black';
  heading: string;
  text: string;
  /** Lösung ab dieser Stellung (UCI-Halbzüge); leer = nur zum Rechnen. */
  solutionMoves: string;
  /** Themen des Quell-Puzzles — woraus der Editor die Themen des Blatts vorschlägt. */
  sourceThemes: string;
  source: 'Manual' | 'Standard' | 'Book';
  sourceId: number | null;
  bookId: number | null;
  /** Aus einer Info-Linie des Kurses (Erklärdiagramm, keine Frage). */
  isInfoLine?: boolean;
  /** Ausgeschaltet: nur in der Bearbeitung (ausgegraut), nicht im Druck, nicht auf der geteilten Seite. */
  isDisabled?: boolean;
}

export interface Worksheet extends WorksheetSummary {
  items: WorksheetItem[];
}

/** Eine zu sendende Stellung. Sie wird ausgeschrieben, nicht verlinkt (siehe `WorksheetItem` im Backend). */
export interface NewWorksheetItem {
  fen: string;
  orientation: 'white' | 'black';
  heading?: string;
  text?: string;
  solutionMoves?: string;
  sourceThemes?: string;
  source?: 'Manual' | 'Standard' | 'Book';
  sourceId?: number | null;
  bookId?: number | null;
  /** Info-Linie des Kurses — das Backend legt sie ausgeschaltet an. */
  isInfoLine?: boolean;
}

/** Ein geteiltes Aufgabenblatt, wie es OHNE Anmeldung hinter dem Link steht. */
export interface SharedWorksheet {
  name: string;
  boardTheme?: string | null;
  /** Wie am Blatt eingestellt: Schwarz-am-Zug-Stellungen farbgespiegelt (wie auf dem Ausdruck). */
  allWhiteToMove?: boolean;
  items: SharedWorksheetItem[];
}

export interface SharedWorksheetItem {
  fen: string;
  orientation: 'white' | 'black';
  heading: string;
  text: string;
  solutionMoves: string;
}

/** Antwort des Sendens — sagt, wohin es ging und was ankam. */
export interface AddItemsResult {
  worksheetId: number;
  name: string;
  isClipboard: boolean;
  added: number;
  skipped: number;
  total: number;
  full: boolean;
  /** Stand des Blatts nach dem Senden. */
  version?: number;
}

/**
 * Aufgabenblätter: die Zwischenablage (der Sammelkorb, in dem standardmäßig alles landet, was man
 * „an ein Aufgabenblatt schickt") und die benannten Blätter.
 *
 * <p>Neben den HTTP-Aufrufen hält der Service die ZIELLISTE für das „An Aufgabenblatt senden"-Menü
 * vor (ein Menü darf nicht bei jedem Aufklappen nachladen) und erledigt das Senden samt Rückmeldung
 * ({@link sendAndNotify}) — dieselbe Snackbar in Kurs, Kapitel und Puzzle-Menü statt dreimal
 * nachgebaut.</p>
 */
@Injectable({ providedIn: 'root' })
export class WorksheetService {
  private readonly apiUrl = '/api/worksheets';
  private targets: WorksheetSummary[] | null = null;

  private http = inject(HttpClient);
  private router = inject(Router);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);

  list(): Observable<WorksheetSummary[]> {
    return this.http.get<WorksheetSummary[]>(this.apiUrl).pipe(tap(l => (this.targets = l)));
  }

  /** Zielliste fürs Sende-Menü; beim ersten Aufklappen geladen, danach aus dem Gedächtnis. */
  targetList(): Observable<WorksheetSummary[]> {
    return this.targets ? of(this.targets) : this.list();
  }

  /** Nach jeder Änderung, die Namen/Anzahl betrifft: Zielliste beim nächsten Aufklappen neu holen. */
  invalidateTargets(): void { this.targets = null; }

  clipboard(): Observable<Worksheet> {
    return this.http.get<Worksheet>(`${this.apiUrl}/clipboard`);
  }

  get(id: number): Observable<Worksheet> {
    return this.http.get<Worksheet>(`${this.apiUrl}/${id}`);
  }

  create(name: string, perPage?: number, description?: string): Observable<Worksheet> {
    const body = description ? { name, perPage, description } : { name, perPage };
    return this.http.post<Worksheet>(this.apiUrl, body).pipe(tap(() => this.invalidateTargets()));
  }

  /** Zwischenablage unter einem Namen sichern — die Stellungen wandern mit, die Ablage bleibt leer zurück. */
  saveClipboardAs(name: string, perPage?: number): Observable<Worksheet> {
    return this.http.post<Worksheet>(`${this.apiUrl}/clipboard/save`, { name, perPage })
      .pipe(tap(() => this.invalidateTargets()));
  }

  update(id: number, patch: {
    name?: string; perPage?: number; themes?: string[]; boardTheme?: string; description?: string;
    /** Alle Info-Linien ein-/ausschalten. */
    infoLinesEnabled?: boolean;
    /** „Alle Stellungen: Weiß am Zug“ ein-/ausschalten. */
    allWhiteToMove?: boolean;
    /** Stand, auf dem geändert wurde (abweichend → 409 `worksheet_conflict`). */
    baseVersion?: number;
  }): Observable<Worksheet> {
    return this.http.put<Worksheet>(`${this.apiUrl}/${id}`, patch).pipe(tap(() => this.invalidateTargets()));
  }

  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`).pipe(tap(() => this.invalidateTargets()));
  }

  /** Alle Stellungen eines Blatts entfernen (das Blatt bleibt). */
  clear(id: number, baseVersion?: number): Observable<Worksheet> {
    const query = baseVersion === undefined ? '' : `?baseVersion=${baseVersion}`;
    return this.http.delete<Worksheet>(`${this.apiUrl}/${id}/items${query}`).pipe(tap(() => this.invalidateTargets()));
  }

  /** Stellungen anhängen; `worksheetId` `null` = Zwischenablage. */
  addItems(worksheetId: number | null, items: NewWorksheetItem[]): Observable<AddItemsResult> {
    return this.http.post<AddItemsResult>(`${this.apiUrl}/items`, { worksheetId, items })
      .pipe(tap(() => this.invalidateTargets()));
  }

  updateItem(
    id: number, itemId: number,
    patch: Partial<Pick<WorksheetItem, 'heading' | 'text' | 'orientation' | 'isDisabled'>> & { baseVersion?: number },
  ): Observable<WorksheetItem & { sheetVersion?: number }> {
    return this.http.put<WorksheetItem & { sheetVersion?: number }>(`${this.apiUrl}/${id}/items/${itemId}`, patch);
  }

  removeItem(id: number, itemId: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}/items/${itemId}`).pipe(tap(() => this.invalidateTargets()));
  }

  /** Öffentlichen Link einschalten (idempotent) — gibt das Token zurück. */
  share(id: number): Observable<string | null> {
    return this.http.post<{ shareToken: string | null }>(`${this.apiUrl}/${id}/share`, {})
      .pipe(map(r => r.shareToken), tap(() => this.invalidateTargets()));
  }

  /** Öffentlichen Link abschalten (ein späteres Teilen erzeugt ein NEUES Token). */
  unshare(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}/share`).pipe(tap(() => this.invalidateTargets()));
  }

  /** Das geteilte Blatt hinter dem Link — ohne Anmeldung abrufbar. */
  getShared(token: string): Observable<SharedWorksheet> {
    return this.http.get<SharedWorksheet>(`${this.apiUrl}/shared/${encodeURIComponent(token)}`);
  }

  /** Die Adresse, die auf dem Ausdruck als QR-Code steht. */
  shareUrl(token: string): string {
    return `${publicOrigin()}/w/${token}`;
  }

  /** Reihenfolge setzen (Item-IDs in Wunsch-Abfolge). */
  reorder(id: number, itemIds: number[], baseVersion?: number): Observable<Worksheet> {
    return this.http.put<Worksheet>(`${this.apiUrl}/${id}/order`, baseVersion === undefined ? { itemIds } : { itemIds, baseVersion });
  }

  // ===== Mitbearbeiter (1.144.0) =====

  collaborators(id: number): Observable<ShareRecipient[]> {
    return this.http.get<ShareRecipient[]>(`${this.apiUrl}/${id}/collaborators`);
  }

  /** Beliebige Nutzer als Mitbearbeiter hinzufügen (nur Besitzer). */
  addCollaborators(id: number, userIds: number[]): Observable<ShareBatchResult> {
    return this.http.post<ShareBatchResult>(`${this.apiUrl}/${id}/collaborators`, { userIds })
      .pipe(tap(() => this.invalidateTargets()));
  }

  /** Als Mitbearbeiter das Blatt verlassen (beim Besitzer bleibt es). */
  leave(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}/collaborators/me`).pipe(tap(() => this.invalidateTargets()));
  }

  /** Mitbearbeiter entfernen (Besitzer). */
  removeCollaborator(id: number, userId: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}/collaborators/${userId}`).pipe(tap(() => this.invalidateTargets()));
  }

  /**
   * „An Aufgabenblatt senden" samt Rückmeldung: Snackbar mit Ziel + Anzahl und einem „Öffnen", das
   * direkt ins Blatt führt. Ohne Stellungen (nichts Druckbares in der Auswahl) gibt es nur den
   * Hinweis, keinen Serveraufruf.
   */
  sendAndNotify(worksheetId: number | null, items: NewWorksheetItem[]): void {
    if (items.length === 0) {
      this.snackbar.info(this.translate.instant('worksheets.send.nothing'));
      return;
    }
    this.addItems(worksheetId, items).subscribe({
      next: res => {
        const target = res.isClipboard ? this.translate.instant('worksheets.clipboard') : res.name;
        const msg = res.full
          ? this.translate.instant('worksheets.send.full', { target, n: res.total })
          : res.added === 0
            ? this.translate.instant('worksheets.send.allKnown', { target })
            : this.translate.instant(res.added === 1 ? 'worksheets.send.doneOne' : 'worksheets.send.done', { n: res.added, target });
        const ref = this.snackbar.show(msg, { action: 'worksheets.send.open', duration: 6000 });
        ref.onAction().subscribe(() => this.router.navigate(['/worksheets', res.worksheetId]));
      },
      error: () => this.snackbar.warn(this.translate.instant('worksheets.send.error')),
    });
  }
}
