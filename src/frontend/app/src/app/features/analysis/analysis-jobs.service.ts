import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export type AnalysisJobStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed';

/** Hintergrund-Analyseauftrag (Server: AnalysisJobs). `resultJson` = letzte Broker-Zeile, opak —
 *  wird mit `mapBrokerLine` genauso abgebildet wie der Live-Stream. */
export interface AnalysisJob {
  id: number;
  fen: string;
  title: string | null;
  engineId: string;
  targetDepth: number;
  /** Knotenziel statt Tiefe (Lc0); fehlt bei Tiefenaufträgen. */
  targetNodes?: number | null;
  multiPv: number;
  status: AnalysisJobStatus;
  reachedDepth: number;
  resultJson: string | null;
  /** Bewertung der Hauptvariante („+0.35"), serverseitig aus der Ergebniszeile abgeleitet. */
  evalText?: string | null;
  /** Tiefe der zuletzt empfangenen Zeile des LAUFENDEN Laufs (0 = rechnet gerade nicht). Nach einer
   *  Fortsetzung liegt sie unter `reachedDepth`, bis die Engine wieder aufgeholt hat. */
  currentDepth?: number;
  /** Suchtempo des laufenden Laufs in Knoten/Sekunde (0 = kein Messwert). */
  currentNps?: number;
  /** Rechnet auf fremder Rechenzeit (Haus-Engine: Punktepartie, „Partie analysieren", Vertiefung) —
   *  Tiefe, Linien und Engine ändert dort nur ein Admin (Server antwortet sonst 400). */
  houseEngine?: boolean;
  /** Nur an Aufträgen, die die Liste sonst ausblendet (`includeHidden`, 1.108.0): Art und Bezug. */
  hidden?: AnalysisJobHidden | null;
  secondsSpent: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  finishedAt: string | null;
}

/** Art eines sonst versteckten Auftrags: Zugvergleich, erster Durchgang/Vertiefung einer Stapel-Analyse (Meister-,
 *  Vereins-, Ligapartie), Taktik-Ernte, Vorausanalyse laufender Ligapartien. */
export type AnalysisJobHiddenKind = 'comparison' | 'analysis' | 'refine' | 'tactic' | 'prep';

export interface AnalysisJobHidden {
  kind: AnalysisJobHiddenKind;
  /** Zugvergleich → `/analysis/compare/:id`. */
  comparisonId?: number | null;
  /** Partie-Analyse → `/analysis/games/:id`. */
  gameAnalysisId?: number | null;
  /** Halbzug der Partie (0 = vor dem ersten Zug). */
  ply?: number | null;
  origin?: 'master' | 'club' | 'league' | null;
  /** Zugvergleich: welche Zeile (candidate/reply/defence/…) und ihr Zug (UCI). */
  lineKind?: string | null;
  move?: string | null;
}

/** Laufender Stand EINES rechnenden Auftrags. Kommt aus dem Arbeitsspeicher der API (keine DB), damit
 *  die Liste ihn im Sekundentakt holen kann: `seconds` wächst aus der Startzeit des Laufs — also auch
 *  dann, wenn die Engine gerade schweigt und keine neue Zeile liefert. */
export interface AnalysisJobLive {
  id: number;
  depth: number;
  nps: number;
  seconds: number;
  /** Knoten der zuletzt empfangenen Zeile (0.686.0). */
  nodes?: number;
  /** Lebendigkeit (1.147.0, `livenessHint`): höchste Tiefe dieses Laufs, seit wann sie steht, Lebenszeichen, Alter des
   *  letzten Bytes. */
  topDepth?: number;
  topDepthSeconds?: number;
  heartbeats?: number;
  signalAgeSeconds?: number | null;
}

/** „Tiefe Analyse" (0.686.0): Stockfish bis Tiefe 40, Lc0 bis 500 000 Knoten. */
export interface DeepAnalysis {
  stockfish: AnalysisJob | null;
  lc0: AnalysisJob | null;
  stockfishDepth: number;
  lc0Nodes: number;
}

export interface CreateAnalysisJobRequest {
  fen: string;
  targetDepth: number;
  multiPv: number;
  title?: string | null;
  engineId?: string | null;
}

export interface CreateAnalysisJobsBatchRequest {
  fens: string[];
  targetDepth: number;
  multiPv: number;
  engineId?: string | null;
}

/** Batch-Ergebnis: angelegte Aufträge + übersprungene Stellungen (invalid / duplicate / limit). */
export interface AnalysisJobBatchResult {
  created: AnalysisJob[];
  skipped: { fen: string; reason: 'invalid' | 'duplicate' | 'limit' }[];
}

export interface UpdateAnalysisJobRequest {
  targetDepth?: number;
  multiPv?: number;
  title?: string | null;
  /** Andere Engine — bricht den laufenden Lauf ab und reiht neu ein (Ergebnis bleibt). */
  engineId?: string;
}

@Injectable({ providedIn: 'root' })
export class AnalysisJobsService {
  constructor(private http: HttpClient) {}

  /** Eigene Aufträge; `includeHidden` blendet die sonst versteckten offenen dazu (Zugvergleiche, Stapel, Vorausanalysen). */
  list(includeHidden = false): Observable<AnalysisJob[]> {
    return this.http.get<AnalysisJob[]>(includeHidden ? '/api/analysis-jobs?includeHidden=true' : '/api/analysis-jobs');
  }

  /** Nur die offenen Aufträge EINER Partie-Analyse (1.138.0), versteckte eingeschlossen — Link „Fehleranalyse läuft“. */
  listForAnalysis(analysisId: number): Observable<AnalysisJob[]> {
    return this.http.get<AnalysisJob[]>(`/api/analysis-jobs?analysis=${analysisId}`);
  }

  /** EIN eigener Auftrag (Ansicht „Brett + aktueller Stand"); 404, wenn es ihn nicht mehr gibt. */
  get(id: number): Observable<AnalysisJob> {
    return this.http.get<AnalysisJob>(`/api/analysis-jobs/${id}`);
  }

  /** Nur Tiefe/Tempo/Zeit der gerade rechnenden Aufträge (winzige Antwort, für den Sekundentakt). */
  live(): Observable<AnalysisJobLive[]> {
    return this.http.get<AnalysisJobLive[]>('/api/analysis-jobs/live');
  }

  /** „Tiefe Analyse" der Stellung starten (nur Vereinsmitglieder) — dieselbe Stellung noch einmal = dieselben Aufträge. */
  /** Die eigenen tiefen Analysen (0.690.0) — die Partieseite zeigt sie unter der Partie. */
  listDeep(): Observable<AnalysisJob[]> {
    return this.http.get<AnalysisJob[]>('/api/deep-analysis');
  }

  startDeep(fen: string): Observable<DeepAnalysis> {
    return this.http.post<DeepAnalysis>('/api/deep-analysis', { fen });
  }

  create(req: CreateAnalysisJobRequest): Observable<AnalysisJob> {
    return this.http.post<AnalysisJob>('/api/analysis-jobs', req);
  }

  createMany(req: CreateAnalysisJobsBatchRequest): Observable<AnalysisJobBatchResult> {
    return this.http.post<AnalysisJobBatchResult>('/api/analysis-jobs/batch', req);
  }

  update(id: number, req: UpdateAnalysisJobRequest): Observable<AnalysisJob> {
    return this.http.put<AnalysisJob>(`/api/analysis-jobs/${id}`, req);
  }

  /** Wieder einreihen (nach „gescheitert" oder gefühltem Stillstand); das Ergebnis bleibt erhalten. */
  restart(id: number): Observable<AnalysisJob> {
    return this.http.post<AnalysisJob>(`/api/analysis-jobs/${id}/restart`, {});
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`/api/analysis-jobs/${id}`);
  }
}
