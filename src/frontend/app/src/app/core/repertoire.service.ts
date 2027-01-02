import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map, tap } from 'rxjs/operators';
import { DetectedColors, Repertoire, RepertoireWriteTarget } from './models';
import { SessionStore } from './session-store';
import { UserListSnapshot } from './user-list-snapshot';

/**
 * Kapselt die Repertoire-CRUD-HTTP-Calls (`/api/repertoires`), damit die Komponenten nicht direkt
 * den `HttpClient` ansprechen (Service-Layer, vgl. Audit-Fund „14 Komponenten rufen HttpClient direkt").
 */
/** Ergebnis eines Teilen-Vorgangs (Batch). */
export interface RepertoireShareResult {
  shared: number;
  skipped: { userId: number; reason: string }[];
}

/** Ein Nutzer, mit dem ein Repertoire aktuell geteilt ist. */
export interface RepertoireShareRecipient {
  userId: number;
  username: string;
  displayName: string | null;
  sharedAt: string;
}

/** Eine gefundene Repertoire-Linie, in der eine gesuchte Stellung vorkommt. */
export interface RepertoireLineMatch {
  chapter: string;
  lineName: string;
  gameIndex: number;
  /** Halbzüge bis zur Stellung auf der Hauptlinie (0 = Start); -1 = nur in einer Variante. */
  ply: number;
}

/** Ein Repertoire mit allen Linien, in denen die gesuchte Stellung vorkommt. */
export interface RepertoirePositionMatch {
  repertoireId: number;
  repertoireName: string;
  kind: string;
  /** true = mit dem Nutzer geteiltes (fremdes) Repertoire, nicht sein eigenes. */
  shared: boolean;
  /** Alle Linien mit der Stellung (1.138.3). `lines` trägt davon nur eine Scheibe: in der Übersicht die ersten 20,
   * beim Nachladen eine Seite — fehlt das Feld (ältere API), gilt `lines.length`. */
  lineCount?: number;
  lines: RepertoireLineMatch[];
}

export interface PositionLookupResult {
  repertoires: RepertoirePositionMatch[];
  /** Lesbare Repertoires, deren Stellungsindex der Server noch aufbaut (1.106.0) — noch nicht durchsucht. */
  pendingRepertoires?: number;
  /** So viele Repertoires darf der Nutzer lesen — für „in allen N Repertoires". */
  readableRepertoires?: number;
  /** Alle Fundstellen über alle Repertoires (nicht nur die gelieferten Linien). */
  totalLines?: number;
}

/** Welche Linien zählen: Trainingsfarbe und Auswahl der Repertoires (Gesamtbaum, `POST /api/repertoires/merged-tree`). */
export interface RepertoireScope {
  /** Trainierte Seite der Linien, nicht die Seite am Zug. */
  color: 'w' | 'b';
  /** Zusätzlich gewählte geteilte und „Prep: …“-Repertoires (anfangs abgewählt). */
  include: readonly number[];
  /** Abgewählte eigene Repertoires. */
  exclude: readonly number[];
  /** Genau diese Repertoires, unabhängig von den beiden Listen: der Baum eines einzelnen Repertoires, das als erstes steht. */
  only?: readonly number[];
}

/** Ein Repertoire der Auswahlliste — alle lesbaren, auch die abgewählten. */
export interface MergedTreeRepertoire {
  id: number;
  name: string;
  shared: boolean;
  /** Vorbereitung auf einen Gegner („Prep: …“). */
  prep: boolean;
  selected: boolean;
  /** Gewählt, aber noch nicht durchsucht: der Stellungsindex wird erst aufgebaut. */
  pending: boolean;
  /** Linien, deren HAUPTLINIE die angefragte Stellung enthält — eine Obergrenze: pausierte und Info-Linien zählen mit. */
  mainlineCount: number;
  /** Schreibziel für diese Farbe(n); nur bei eigenen. */
  writeTarget?: RepertoireWriteTarget;
}

/** Antwort auf `POST /api/repertoires/{id}/convert-to-course`. `repertoireKept`: das Repertoire hat eigene Züge und wurde
 *  deshalb nicht gelöscht; diese stehen nicht im Kurs. */
export interface ConvertedCourse { bookId: number; displayName: string; repertoireKept?: boolean; }

/** Antwort auf `POST /api/repertoires/{id}/own-lines`. */
export interface OwnLineResult { result: 'added' | 'extended' | 'unchanged'; lineKey: string; }

/** Zeichen und Kommentar an einem eigenen Zug; Zeichen wie in `MergedTreeMark`. */
export interface MoveNote { sign?: string | null; evaluation?: string | null; comment?: string | null; }

/** Antwort beim Lesen: `path` = Notizen an allen Zügen bis hierher. */
export interface OwnLineNote extends MoveNote { path?: OwnLineNoteAt[]; }

/** `ply` = der wievielte Halbzug der Linie, ab 1. */
export interface OwnLineNoteAt extends MoveNote { ply: number; }

/** So stellt `POST …/own-lines/restore` die eigene Datei wieder her; geht unverändert an den Server zurück. */
export interface OwnLinesUndo { pgn: string; updatedAt: string; supplement?: boolean; }

/** `supplement`: in die Ergänzung genau dieses Repertoires, auch wenn es nicht das Schreibziel ist. */
export interface OwnLine { moves: readonly string[]; color: 'w' | 'b'; supplement?: boolean; }

export interface MergedTreeMove {
  /** SAN mit Schach- und Mattzeichen. */
  san: string;
  uci: string;
  /** Linien mit der Stellung NACH dem Zug, egal über welche Zugfolge — kann nach einem Zug größer sein als davor. */
  lineCount: number;
  transposition: boolean;
  variationOnly: boolean;
  /** Der Zug steht im Schreibziel der Farbe (bei einem Kurs: in dessen eigener Datei). Verdrängt die anderen Züge. */
  own: boolean;
  /** Der Zug steht in der eigenen Datei des Schreibziels: nur dann lässt er sich entfernen. */
  ownFile: boolean;
  /** `ownLineCount`: davon aus den Ergänzungen dieses Repertoires. */
  repertoires: { id: number; lineCount: number; transposition: boolean; ownLineCount?: number }[];
  /** Zeichen an diesem Zug, je Urteil ein Eintrag; fehlt = keine. */
  marks?: MergedTreeMark[];
}

/** Ein Urteil über einen Zug („!“, „±“) und die Repertoires, die es so schreiben. */
export interface MergedTreeMark { sign?: string | null; evaluation?: string | null; repertoireIds: number[]; }

export interface MergedTreeResult {
  /** Kommt die Stellung selbst in der Auswahl vor? Für die Grundstellung immer `true`. */
  known: boolean;
  moves: MergedTreeMove[];
  repertoires: MergedTreeRepertoire[];
}

/** Reihenfolge der Anzeige: Kapitel, Einleitung, Nebenvariante. */
export type PositionCommentKind = 'chapter' | 'info' | 'variation';

export interface PositionCommentPlace {
  repertoireId: number;
  repertoireName: string;
  shared: boolean;
  /** Selbst geschrieben, steht in den Ergänzungen. */
  own?: boolean;
  chapter: string;
  /** Die erste Linie des Kapitels mit diesem Text, `gameIndex`/`ply` wie bei `RepertoireLineMatch`. */
  lineName: string;
  gameIndex: number;
  ply: number;
  /** So viele Linien des Kapitels tragen ihn. */
  lineCount: number;
  kind: PositionCommentKind;
}

export interface PositionComment {
  /** Text aus dem PGN, nie als HTML einsetzen. */
  text: string;
  /** Züge, um die der Satz herum geschrieben ist, englisch mit Nummer; nur bei einem Text, der mitten im Satz beginnt oder endet. */
  moveBefore?: string | null;
  moveAfter?: string | null;
  kind: PositionCommentKind;
  places: PositionCommentPlace[];
}

export interface PositionCommentsResult {
  pendingRepertoires: number;
  /** Nicht alle Linien gelesen. */
  truncated: boolean;
  comments: PositionComment[];
}

/** Ein Zug im Baummodus; `children` sind die im Repertoire folgenden Antworten. */
export interface PositionTreeNode {
  /** SAN ohne Schach-/Bewertungszeichen (der Server-PGN-Tokenizer strippt `+#!?`). */
  san: string;
  /** Wie viele Linien-Pfade durch diesen Zug laufen. */
  count: number;
  /** Hier endet mindestens eine Linie. */
  isEnd: boolean;
  /** Nur gesetzt, wenn ab hier GENAU EINE Linie durchläuft (dann sind Trainieren/Ansehen eindeutig). */
  chapter?: string | null;
  lineName?: string | null;
  gameIndex?: number | null;
  children: PositionTreeNode[];
}

/** Ein Repertoire mit dem ab der Stellung zusammengeführten Zugbaum. */
export interface RepertoirePositionTree {
  repertoireId: number;
  repertoireName: string;
  kind: string;
  shared: boolean;
  moves: PositionTreeNode[];
  /** Anzahl Linien-Vorkommen (Hauptlinie + Varianten) der Stellung. */
  occurrences: number;
  /** Baum wurde an der Knoten-Obergrenze gekappt. */
  truncated: boolean;
}

export interface PositionTreeResult {
  repertoires: RepertoirePositionTree[];
  /** Zeitbudget der Anfrage aufgebraucht, bevor alle Linien durchsucht waren: das zuletzt gelieferte
   * Repertoire ist womöglich nur zum Teil durchsucht, die übrigen fehlen (unabhängig vom
   * `truncated` je Repertoire = Knoten-Obergrenze). Fehlt bei älteren Servern. */
  truncated?: boolean;
  /** Wege in den Gesamtbaum: je Farbe die kürzeste Zugfolge aus der Grundstellung. */
  paths?: { color: 'w' | 'b'; moves: string[] }[];
}

/**
 * Gewichtungs-Voreinstellung der Ähnlichkeitssuche. Die Werte sind BEWUSST die Wire-Werte des
 * Servers (nicht übersetzt/umbenannt) — Gewichte Bauern/Material/Figuren/König:
 * `struktur` 0.75/0.10/0.10/0.05 · `ausgewogen` 0.50/0.20/0.20/0.10 (Default) ·
 * `stellungsbild` 0.30/0.15/0.45/0.10.
 */
export type SimilarityPreset = 'struktur' | 'ausgewogen' | 'stellungsbild';

/** Umwandlungsfigur eines Zuges (chess.js-Schreibweise). */
export type SimilarMovePromotion = 'q' | 'r' | 'b' | 'n';

/**
 * Der Zug, den der Nutzer erwägt — BEWUSST als from→to (+ Umwandlungsfigur), nicht als SAN.
 * `Nbd2` und `Nd2` sind derselbe Zug, nur anders disambiguiert; ein Textvergleich verfehlt
 * solche Paare still. Die SAN-Eingabe wird im Frontend auf der Ankerstellung aufgelöst
 * (siehe `parseMoveInput`), über die Leitung gehen nur Felder.
 */
export interface SimilarMoveInput {
  from: string;
  to: string;
  promotion?: SimilarMovePromotion;
}

/**
 * Trefferstufe des mitgegebenen Zuges an der gefundenen Stellung:
 * - `exact` — dort geht die Linie tatsächlich mit genau diesem Zug weiter (Hauptzug ODER eine
 *   Variante an dieser Stelle); nicht bloße Legalität.
 * - `sameTarget` — dieselbe Figurenart zieht dort aufs gleiche Zielfeld, aber von woanders.
 */
export type SimilarMoveMatch = 'exact' | 'sameTarget';

/** Lücken-Schluss-Bonus je Trefferstufe (siehe `applyMoveBonus`). */
export const SIMILAR_MOVE_BONUS: Record<SimilarMoveMatch, number> = { exact: 0.5, sameTarget: 0.25 };

/**
 * Verrechnet den Zug-Treffer als LÜCKEN-SCHLUSS, nicht als fünfte gewichtete Komponente:
 * `score' = score + bonus * (100 - score)`. Das ordnet richtig (ein Zug-Treffer hebt jeden
 * Stellungswert an, ohne die Reihenfolge innerhalb einer Stufe zu drehen) und kann per
 * Konstruktion nie über 100 laufen. Ohne Trefferstufe bleibt der Wert unverändert.
 */
export function applyMoveBonus(score: number, level: SimilarMoveMatch | null): number {
  if (!level || !Number.isFinite(score)) return Number.isFinite(score) ? score : 0;
  const clamped = Math.max(0, Math.min(100, score));
  return clamped + SIMILAR_MOVE_BONUS[level] * (100 - clamped);
}

/** Anfrage an `POST /api/repertoires/similar-positions`. */
export interface SimilarPositionsRequest {
  fen: string;
  /** Leere Liste = alle (der Server filtert dann nicht). */
  repertoireIds: number[];
  preset: SimilarityPreset;
  /** Auch farbgetauscht+gespiegelt vergleichen und den besseren Wert werten. */
  includeMirrored: boolean;
  /** Nur Stellungen mit derselben Seite am Zug (Server-Default: aus). */
  sameSideToMove: boolean;
  /**
   * Optionaler Zug, den der Nutzer erwägt („wo geht 12.Nd5 noch?"). Fehlt er, ist die Suche
   * exakt die bisherige.
   */
  move?: SimilarMoveInput;
  /** Nur Treffer, an denen dieser Zug tatsächlich der Repertoirezug ist. Nur mit `move` sinnvoll. */
  onlyWithMove?: boolean;
  limit: number;
  // KEIN minScore: die Schwelle gehört dem Server. Schickte das Frontend eine eigene mit, würden
  // die beiden Defaults auseinanderdriften (genau das war hier der Fall: 55 hier vs. 60 dort).
}

/**
 * Eine ähnliche Stellung in einer Repertoire-Linie. `score` ist der ENDWERT 0–100 (Stellung plus
 * Zug-Bonus), `positionScore` der reine Stellungswert davor — beide bleiben sichtbar, sonst wäre
 * nicht erkennbar, warum ein Treffer oben steht. Die vier Teilwerte sind die Komponenten derselben
 * Skala (Bauerngerüst, Material, Figurenplatzierung, König); sie werden in der Trefferliste offen
 * ausgewiesen, nicht hinter einem Tooltip versteckt.
 */
export interface SimilarPositionMatch {
  repertoireId: number;
  repertoireName: string;
  chapter: string;
  lineName: string;
  gameIndex: number;
  /** Halbzüge vom Linienanfang bis zur Stellung. */
  ply: number;
  fen: string;
  /** Endwert: Stellungswert nach Verrechnung des Zug-Treffers (ohne Zug identisch zu `positionScore`). */
  score: number;
  /** Reiner Stellungswert vor dem Zug-Bonus. */
  positionScore: number;
  /** Treffer entstand über den Farbtausch (Brett gespiegelt, Farben getauscht). */
  mirrored: boolean;
  pawnScore: number;
  materialScore: number;
  pieceScore: number;
  kingScore: number;
  /** SAN des Zuges, mit dem die Linie an dieser Stellung weitergeht ('' = keiner gemeldet). */
  moveSan: string;
  /** Dessen Ausgangsfeld ('' = keines gemeldet). */
  moveFrom: string;
  /** Dessen Zielfeld ('' = keines gemeldet). */
  moveTo: string;
  /** Trefferstufe des mitgegebenen Zuges; `null` = kein Zug mitgegeben oder kein Treffer. */
  moveMatch: SimilarMoveMatch | null;
}

export interface SimilarPositionsResult {
  matches: SimilarPositionMatch[];
  /** Zeitbudget der Anfrage aufgebraucht: die Treffer stammen nur aus dem schon verglichenen Teil. */
  truncated?: boolean;
}

/** Rohform eines Treffers, wie er über die Leitung kommt (siehe `normalizeSimilarMatch`). */
type SimilarPositionWireMatch = Partial<Omit<SimilarPositionMatch, 'moveMatch'>> & {
  breakdown?: { pawns?: number; material?: number; pieces?: number; king?: number };
  moveMatch?: string | null;
  /** Verschachtelte Alternativform der Fortsetzung. */
  move?: { san?: string; from?: string; to?: string; match?: string | null } | null;
};

function num(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }
function str(v: unknown): string { return typeof v === 'string' ? v : ''; }

/** Trefferstufe aus der Leitung lesen; alles Unbekannte wird `null` (= kein Zug-Treffer). */
function moveMatchOf(v: unknown): SimilarMoveMatch | null {
  const s = str(v).trim().toLowerCase().replace(/[_-]/g, '');
  if (s === 'exact') return 'exact';
  if (s === 'sametarget') return 'sameTarget';
  return null;
}

/**
 * Bringt einen Treffer auf die flache Vertragsform. Der Vertrag nennt die vier Teilwerte flach
 * (`pawnScore`/`materialScore`/`pieceScore`/`kingScore`); liefert der Server sie stattdessen
 * verschachtelt (`breakdown: { pawns, material, pieces, king }`), wird das hier — an EINER Stelle,
 * nicht in der Ansicht — übersetzt. Dasselbe für die Fortsetzung (`moveSan`/`moveFrom`/`moveTo`/
 * `moveMatch` bzw. `move: { san, from, to, match }`). Fehlende Werte werden 0 bzw. '', damit die
 * Aufschlüsselung nie `undefined` in die Balken schreibt.
 *
 * Zu den beiden Zahlen: nennt der Server `positionScore`, hat er den Lücken-Schluss selbst
 * gerechnet und `score` IST der Endwert. Fehlt `positionScore`, ist `score` der reine
 * Stellungswert und der Endwert wird hier aus der Trefferstufe abgeleitet — so wird der Bonus
 * nie doppelt verrechnet und ein Server ohne Zug-Kenntnis (Trefferstufe `null`) liefert
 * unverändert Endwert = Stellungswert.
 */
export function normalizeSimilarMatch(m: SimilarPositionWireMatch): SimilarPositionMatch {
  const b = m.breakdown;
  const mv = m.move ?? undefined;
  const moveMatch = moveMatchOf(m.moveMatch ?? mv?.match);
  const serverClosedGap = typeof m.positionScore === 'number' && Number.isFinite(m.positionScore);
  const positionScore = serverClosedGap ? num(m.positionScore) : num(m.score);
  const score = serverClosedGap ? num(m.score) : applyMoveBonus(positionScore, moveMatch);
  return {
    repertoireId: num(m.repertoireId),
    repertoireName: m.repertoireName ?? '',
    chapter: m.chapter ?? '',
    lineName: m.lineName ?? '',
    gameIndex: num(m.gameIndex),
    ply: num(m.ply),
    fen: m.fen ?? '',
    score,
    positionScore,
    mirrored: m.mirrored === true,
    pawnScore: num(m.pawnScore ?? b?.pawns),
    materialScore: num(m.materialScore ?? b?.material),
    pieceScore: num(m.pieceScore ?? b?.pieces),
    kingScore: num(m.kingScore ?? b?.king),
    moveSan: str(m.moveSan ?? mv?.san),
    moveFrom: str(m.moveFrom ?? mv?.from),
    moveTo: str(m.moveTo ?? mv?.to),
    moveMatch,
  };
}

/** Öffentliche Sicht einer geteilten Einzel-Linie (Nur-Ansehen-Link `/l/{token}`). */
export interface SharedLine {
  shareToken: string;
  title: string | null;
  repertoireName: string | null;
  pgn: string;
  createdAt: string;
  /** Ablauf (UTC, ISO); null = läuft nie ab (Links von vor 0.915.0). */
  expiresAt: string | null;
  /** Ganzes Kapitel: das PGN enthält je Linie eine Partie. */
  isChapter: boolean;
}

/** Eigener Linien-Link in „Meine Teilen-Links" (Profil, A2-006). `repertoireId` null = aus der RepCheck-Extension. */
export interface OwnSharedLine {
  id: number;
  shareToken: string;
  title: string | null;
  repertoireName: string | null;
  repertoireId: number | null;
  createdAt: string;
  expiresAt: string | null;
  isChapter: boolean;
}

@Injectable({ providedIn: 'root' })
export class RepertoireService {
  private readonly apiUrl = '/api/repertoires';
  /** Zuletzt geladene Übersicht je Nutzer (Stale-while-revalidate beim Zurück, siehe {@link UserListSnapshot}). */
  private readonly listSnapshot = new UserListSnapshot<Repertoire>(inject(SessionStore));

  constructor(private http: HttpClient) {}

  /** Zuletzt geladene Übersicht des angemeldeten Nutzers, sonst null (erstes Öffnen, anderer Nutzer). */
  cachedList(): Repertoire[] | null {
    return this.listSnapshot.get();
  }

  /** Teilt ein eigenes Repertoire mit ausgewählten (befreundeten) Nutzern. */
  share(id: number, recipientUserIds: number[]): Observable<RepertoireShareResult> {
    return this.http.post<RepertoireShareResult>(`${this.apiUrl}/${id}/share`, { recipientUserIds });
  }

  /** Mit welchen Nutzern ist dieses eigene Repertoire aktuell geteilt? */
  getShareRecipients(id: number): Observable<RepertoireShareRecipient[]> {
    return this.http.get<RepertoireShareRecipient[]>(`${this.apiUrl}/${id}/shares`);
  }

  /** Nimmt die Freigabe des eigenen Repertoires für einen Empfänger zurück. */
  unshare(id: number, recipientId: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}/share/${recipientId}`);
  }

  /** Erzeugt einen öffentlichen Nur-Ansehen-Link für eine einzelne Linie (liefert das Token). */
  shareLine(id: number, body: { pgn: string; title?: string; chapter?: boolean }): Observable<{ shareToken: string; expiresAt: string | null }> {
    return this.http.post<{ shareToken: string; expiresAt: string | null }>(`${this.apiUrl}/${id}/share-line`, body);
  }

  /** Alle eigenen Linien-Links (neueste zuerst). */
  listSharedLines(): Observable<OwnSharedLine[]> {
    return this.http.get<OwnSharedLine[]>(`${this.apiUrl}/shared-lines`);
  }

  /** Widerruft einen eigenen Linien-Link — danach liefert `/l/{token}` 404. */
  deleteSharedLine(lineId: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/shared-lines/${lineId}`);
  }

  /** Öffentliche Sicht einer geteilten Linie über ihr Token (kein Login). */
  getSharedLine(token: string): Observable<SharedLine> {
    return this.http.get<SharedLine>(`${this.apiUrl}/shared-line/${token}`);
  }

  list(): Observable<Repertoire[]> {
    const uid = this.listSnapshot.currentUserId();
    return this.http.get<Repertoire[]>(this.apiUrl).pipe(tap(items => this.listSnapshot.set(uid, items)));
  }

  create(dto: unknown): Observable<unknown> {
    return this.http.post(this.apiUrl, dto);
  }

  update(id: number, dto: unknown): Observable<unknown> {
    return this.http.put(`${this.apiUrl}/${id}`, dto);
  }

  remove(id: number): Observable<unknown> {
    return this.http.delete(`${this.apiUrl}/${id}`);
  }

  /** Wandelt ein Repertoire in einen persönlichen Kurs um (nur Puzzle-PGN im Chessable-Stil). */
  convertToCourse(id: number): Observable<ConvertedCourse> {
    return this.http.post<ConvertedCourse>(`${this.apiUrl}/${id}/convert-to-course`, {});
  }

  /** Repertoire-Detail (inkl. Dateien); Form feature-lokal → generisch. */
  getDetail<T>(id: number): Observable<T> {
    return this.http.get<T>(`${this.apiUrl}/${id}`);
  }

  /** Kombinierter PGN-Text (zum Anzeigen, nicht als Blob-Download). */
  getPgnText(id: number, format: 'lines' | 'tree' = 'lines', scope: 'course' | 'chapter' = 'course', part: 'course' | 'own' | null = null): Observable<string> {
    // format=tree (1.172.0): alle Linien als EIN Zugbaum je Startstellung, serverseitig zusammengeführt;
    // scope=chapter (1.175.0): je Kapitel ein eigener Baum. part: nur das Original oder nur die Ergänzungen.
    const query = format === 'tree' ? (scope === 'chapter' ? '?format=tree&scope=chapter' : '?format=tree') : part ? `?part=${part}` : '';
    return this.http.get(`${this.apiUrl}/${id}/pgn${query}`, { responseType: 'text' });
  }

  /** „In welchen eigenen Repertoire-Linien kommt diese Stellung vor?" (Repertoire → Kapitel → Linie). */
  lookupPosition(fen: string, page?: { repertoireId?: number; skip?: number; take?: number } & Partial<RepertoireScope>): Observable<PositionLookupResult> {
    // Ohne `page`: Übersicht (je Repertoire die ersten Linien + Gesamtzahl). Mit `page`: nur dieses Repertoire,
    // Linien ab `skip`, `take` = Seitengröße (0 = alle). Mit `RepertoireScope`: nur Linien dieser Farbe und Auswahl — die Auswahl
    // gilt am Server erst, sobald eine der beiden Listen gesetzt ist, deshalb immer beide mitschicken, auch leer.
    return this.http.post<PositionLookupResult>(`${this.apiUrl}/position-lookup`, { fen, ...(page ?? {}) });
  }

  /** Gesamtbaum: alle Fortsetzungen einer Stellung über die gewählten Repertoires einer Farbe, mit Herkunft je Zug. */
  mergedTree(fen: string, scope: RepertoireScope): Observable<MergedTreeResult> {
    return this.http.post<MergedTreeResult>(`${this.apiUrl}/merged-tree`, { fen, ...scope });
  }

  /** Kapitel je erkannter Farbe, für den Hinweis beim Festlegen der Farbe des Repertoires. */
  detectedColors(id: number): Observable<DetectedColors> {
    return this.http.get<DetectedColors>(`${this.apiUrl}/${id}/detected-colors`);
  }

  /** Gesamtbaum: was die gewählten Repertoires einer Farbe zu dieser Stellung schreiben, samt Zeichen an ihren Zügen. */
  positionComments(fen: string, scope: RepertoireScope): Observable<PositionCommentsResult> {
    return this.http.post<PositionCommentsResult>(`${this.apiUrl}/position-comments`, { fen, ...scope });
  }

  /** Schreibziel im Gesamtbaum: die Farbe(n), für die neue Züge hierhin gehen. */
  setWriteTarget(id: number, color: RepertoireWriteTarget): Observable<unknown> {
    return this.http.put(`${this.apiUrl}/${id}/write-target`, { color });
  }

  /** Speichert eine eigene Linie ab der Grundstellung. */
  saveOwnLine(id: number, body: OwnLine & { chapter?: string; notes?: readonly OwnLineNoteAt[]; direct?: boolean }): Observable<OwnLineResult> {
    return this.http.post<OwnLineResult>(`${this.apiUrl}/${id}/own-lines`, body);
  }

  /** Entfernt den letzten Zug von `moves` und alles dahinter aus der eigenen Datei. `dryRun` zählt nur die Linien,
   *  `whole` nimmt genau die Linie mit diesen Zügen ganz heraus. */
  removeOwnLine(id: number, body: OwnLine, { dryRun = false, whole = false } = {}): Observable<{ removedLines: number; undo: OwnLinesUndo }> {
    return this.http.delete<{ removedLines: number; undo: OwnLinesUndo }>(`${this.apiUrl}/${id}/own-lines`,
      { body, ...((dryRun || whole) && { params: dryRun ? { dryRun } : { whole } }) });
  }

  /** Zeichen und Kommentar am letzten Zug von `moves`; nur an Zügen der eigenen Datei. */
  ownLineNote(id: number, moves: readonly string[], color: 'w' | 'b', supplement = false): Observable<OwnLineNote> {
    return this.http.get<OwnLineNote>(`${this.apiUrl}/${id}/own-lines/note`, { params: { moves: moves.join(','), color, ...(supplement && { supplement }) } });
  }

  /** Mit `supplement` auch an Zügen des Kurses. */
  setOwnLineNote(id: number, body: OwnLine & { note: MoveNote }): Observable<MoveNote> {
    return this.http.put<MoveNote>(`${this.apiUrl}/${id}/own-lines/note`, body);
  }

  restoreOwnLines(id: number, undo: OwnLinesUndo): Observable<unknown> {
    return this.http.post(`${this.apiUrl}/${id}/own-lines/restore`, undo);
  }

  /** Baummodus derselben Suche: „wie geht mein Repertoire ab dieser Stellung weiter?"
   * Der Baum kommt bewusst vom Server — er führt auch VARIANTEN zusammen, die der
   * Client-PGN-Parser (`parsePgnText`) wegwirft. `maxDepth` = Halbzüge (0 = Server-Default). */
  lookupPositionTree(fen: string, maxDepth = 0): Observable<PositionTreeResult> {
    return this.http.post<PositionTreeResult>(`${this.apiUrl}/position-tree`, { fen, maxDepth });
  }

  /** „Wo in meinen Repertoires steht etwas ÄHNLICHES?" — dieselbe Frage wie `lookupPosition`,
   * nur unscharf: der Server verdichtet jede Stellung zu Bitmasken und gewichtet Bauerngerüst,
   * Material, Figurenplatzierung und Königsstellung (Voreinstellung `preset`). Sortiert nach Score. */
  findSimilarPositions(req: SimilarPositionsRequest): Observable<SimilarPositionsResult> {
    return this.http.post<{ matches?: SimilarPositionWireMatch[]; truncated?: boolean }>(`${this.apiUrl}/similar-positions`, req).pipe(
      map(res => ({ matches: (res?.matches ?? []).map(normalizeSimilarMatch), truncated: res?.truncated === true })),
    );
  }

  /** PGN-Datei hochladen (multipart). `splitLines` (1.174.0): Partien mit Varianten serverseitig in einzelne Linien
   * zerlegen — die Antwort trägt dann `lines`/`splitGames`/`droppedLines`. */
  uploadFile(id: number, form: FormData, splitLines = false): Observable<unknown> {
    return this.http.post(`${this.apiUrl}/${id}/files`, form, splitLines ? { params: { splitLines: 'true' } } : {});
  }

  /** Einzelne PGN-Datei herunterladen (Blob). */
  downloadFile(id: number, fileId: number): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/${id}/files/${fileId}`, { responseType: 'blob' });
  }

  /** Einzelne PGN-Datei löschen. */
  deleteFile(id: number, fileId: number): Observable<unknown> {
    return this.http.delete(`${this.apiUrl}/${id}/files/${fileId}`);
  }
}
