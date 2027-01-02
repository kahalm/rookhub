import type { RoomRulesRequest } from './room-rules';
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Observable, Subscription, map } from 'rxjs';
import { EVENT_SOURCE_FACTORY } from '../../../core/event-source';
import { AnalysisTreeDto } from '../analysis-tree';
import {
  AnalysisRoomDto, AnalysisRoomListItem, RoomOpEvent, RoomOpRequest, RoomParticipant, RoomSnapshot, RoomStreamEvent, SharedEngineLine, SharedEngineLines,
} from './analysis-room.models';

/** Wartezeiten bis zum nächsten eigenen Versuch, wenn der Browser die SSE-Verbindung aufgibt (404/429/Server weg). */
export const ROOM_RETRY_MS = [3000, 10000, 30000];

/** Gerätespeicher: Bearbeitungsschlüssel je Raum, eigene Teilnehmer-Kennung und Gastname (Präfix `rookhub_analysis_`). */
export const ROOM_KEYS_KEY = 'rookhub_analysis_room_keys';
export const ROOM_PID_KEY = 'rookhub_analysis_room_pid';
/** Geheimes Teilnehmer-Token (Phase 3): nur dieser Browser kennt es, der Server bindet die öffentliche Kennung daran. */
export const ROOM_SECRET_KEY = 'rookhub_analysis_room_secret';
export const ROOM_PARTICIPANT_HEADER = 'X-Analysis-Room-Participant';
export const ROOM_NAME_KEY = 'rookhub_analysis_room_name';
/** Höchstens so viele Schlüssel merkt sich das Gerät (älteste fallen heraus). */
const MAX_KEYS = 50;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* kein Speicher: nur diese Sitzung */ }
}

/** Zufällige Kennung aus [A-Za-z0-9] (Teilnehmer, eigene Operationen). */
export function randomId(length = 16): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => abc[b % abc.length]).join('');
}

/**
 * „Gemeinsam analysieren“: Räume anlegen/lesen, Operationen schicken und der Strom (`/api/analysis-rooms/{token}/stream`,
 * Server-Sent Events) — Muster der geteilten Live-Ansichten (`live-boards.service.ts`). Die EventSource verbindet nach einem
 * Abriss selbst neu und schickt dabei `Last-Event-ID` (der Server liefert nur die fehlenden Züge nach); gibt sie auf, öffnet
 * der Dienst nach {@link ROOM_RETRY_MS} eine neue mit `since=` = zuletzt gesehener Version. Gibt es den Raum nicht mehr
 * (Ereignis `gone` bzw. 404 auf die Nachfrage nach dem Abbruch), meldet er `gone` und versucht es nicht weiter.
 */
@Injectable({ providedIn: 'root' })
export class AnalysisRoomService {
  private readonly http = inject(HttpClient);
  private readonly makeSource = inject(EVENT_SOURCE_FACTORY);

  // ── Gerätespeicher ──────────────────────────────────────────────────────────────────────────────────────────────

  /** Eigene Teilnehmer-Kennung (einmal je Gerät erzeugt). */
  participantId(): string {
    let id = read(ROOM_PID_KEY);
    if (!id || !/^[A-Za-z0-9]{8,32}$/.test(id)) {
      id = randomId();
      write(ROOM_PID_KEY, id);
    }
    return id;
  }

  /** Geheimes Teilnehmer-Token (einmal je Gerät erzeugt, geht nur als Header an den Server, nie an andere Teilnehmer). */
  participantSecret(): string {
    let s = read(ROOM_SECRET_KEY);
    if (!s || !/^[A-Za-z0-9]{16,64}$/.test(s)) {
      s = randomId(32);
      write(ROOM_SECRET_KEY, s);
    }
    return s;
  }

  guestName(): string { return read(ROOM_NAME_KEY) ?? ''; }
  setGuestName(name: string): void { write(ROOM_NAME_KEY, name.trim().slice(0, 32)); }

  private keys(): Record<string, string> {
    try {
      const v = JSON.parse(read(ROOM_KEYS_KEY) ?? '{}') as unknown;
      return v && typeof v === 'object' ? v as Record<string, string> : {};
    } catch { return {}; }
  }

  storedKey(token: string): string | null { return this.keys()[token] ?? null; }

  rememberKey(token: string, key: string): void {
    const all = this.keys();
    delete all[token];
    all[token] = key;
    const entries = Object.entries(all).slice(-MAX_KEYS);
    write(ROOM_KEYS_KEY, JSON.stringify(Object.fromEntries(entries)));
  }

  // ── HTTP ────────────────────────────────────────────────────────────────────────────────────────────────────────

  private headers(key: string | null): { headers?: HttpHeaders } {
    return key ? { headers: new HttpHeaders({ 'X-Analysis-Room-Key': key }) } : {};
  }

  /** Header einer Operation: Bearbeitungsschlüssel (falls vorhanden) + geheimes Teilnehmer-Token. */
  private opHeaders(key: string | null): { headers: HttpHeaders } {
    let h = new HttpHeaders({ [ROOM_PARTICIPANT_HEADER]: this.participantSecret() });
    if (key) h = h.set('X-Analysis-Room-Key', key);
    return { headers: h };
  }

  create(startFen: string, tree: AnalysisTreeDto, current: string[], name: string | null, title: string | null = null,
    rules?: RoomRulesRequest & { study: boolean }):
    Observable<AnalysisRoomDto> {
    return this.http.post<AnalysisRoomDto>('/api/analysis-rooms', {
      startFen, tree, current, participantId: this.participantId(), participantSecret: this.participantSecret(), name,
      title: title?.trim() || null, ...rules,
    });
  }

  /** „Meine Analyseräume“ (1.103.0, Konto): eigene und beigetretene Räume, zuletzt aktive zuerst. */
  mine(): Observable<AnalysisRoomListItem[]> {
    return this.http.get<AnalysisRoomListItem[]>('/api/analysis-rooms/mine');
  }

  /** Umbenennen — nur das Besitzer-Konto. */
  rename(token: string, title: string): Observable<unknown> {
    return this.http.put(`/api/analysis-rooms/${encodeURIComponent(token)}/title`, { title: title.trim() || null });
  }

  /** Löschen (Besitzer) bzw. aus der eigenen Liste nehmen (beigetreten). */
  remove(token: string): Observable<unknown> {
    return this.http.delete(`/api/analysis-rooms/${encodeURIComponent(token)}`);
  }

  get(token: string, key: string | null): Observable<AnalysisRoomDto> {
    return this.http.get<AnalysisRoomDto>(`/api/analysis-rooms/${encodeURIComponent(token)}`, this.headers(key));
  }

  op(token: string, key: string | null, req: RoomOpRequest, name: string | null): Observable<RoomOpEvent | null> {
    return this.http.post<RoomOpEvent | null>(`/api/analysis-rooms/${encodeURIComponent(token)}/ops`,
      { ...req, participantId: this.participantId(), name }, this.opHeaders(key));
  }

  /**
   * Teilnehmer-Token im Raum anmelden (Phase 3) — VOR dem Strom, damit niemand die dann sichtbare Kennung vorher an sich
   * binden kann. Mit Bearbeitungsschlüssel wird man eingetragen, sonst sieht man nur zu. Antwort = Nachweis für den Strom
   * (EventSource schickt keine Header).
   */
  claim(token: string, key: string | null = null): Observable<string> {
    return this.http.post<{ proof: string }>(`/api/analysis-rooms/${encodeURIComponent(token)}/ops`,
      { op: 'join', participantId: this.participantId() }, this.opHeaders(key)).pipe(map(r => r.proof));
  }

  /** Eigene Engine-Ausgabe an alle (nur der Leiter; `null` = Teilen beenden). Der Aufrufer drosselt selbst. */
  shareLines(token: string, key: string | null, lines: { path: string[]; depth: number; lines: SharedEngineLine[] } | null):
    Observable<unknown> {
    return this.http.post(`/api/analysis-rooms/${encodeURIComponent(token)}/ops`,
      { op: 'lines', participantId: this.participantId(), ...(lines ? { lines } : {}) }, this.opHeaders(key));
  }

  // ── Strom ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Strom eines Raums. `since()` liefert die zuletzt angewandte Version — für einen eigenen Neuversuch nach Aufgabe. */
  stream(token: string, name: string | null, since: () => number | null, proof: string | null = null): Observable<RoomStreamEvent> {
    return new Observable<RoomStreamEvent>(sub => {
      let source: EventSource | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let attempt = 0;
      let closed = false;
      let probe: Subscription | null = null;
      const gone = () => {
        if (closed) return;
        closed = true;
        if (timer) clearTimeout(timer);
        source?.close();
        sub.next({ type: 'state', state: 'gone' });
      };
      const parse = (e: Event): unknown => {
        try { return JSON.parse((e as MessageEvent).data as string); } catch { return null; }
      };
      const open = () => {
        if (closed) return;
        const s = since();
        // `ngsw-bypass`: sonst hält der Service Worker den Strom und Chrome beendet ihn nach ~30 s (wie die Live-Bretter).
        const q = [`pid=${encodeURIComponent(this.participantId())}`, name ? `name=${encodeURIComponent(name)}` : '',
          s != null ? `since=${s}` : '', proof ? `proof=${encodeURIComponent(proof)}` : '', 'ngsw-bypass=1'].filter(Boolean).join('&');
        const es = source = this.makeSource(`/api/analysis-rooms/${encodeURIComponent(token)}/stream?${q}`);
        es.addEventListener('snapshot', e => {
          const d = parse(e) as RoomSnapshot | null;
          attempt = 0;
          if (d) { sub.next({ type: 'state', state: 'live' }); sub.next({ type: 'snapshot', snapshot: d }); }
        });
        es.addEventListener('op', e => {
          const d = parse(e) as RoomOpEvent | null;
          attempt = 0;
          if (d && typeof d.v === 'number') sub.next({ type: 'op', op: d });
        });
        es.addEventListener('presence', e => {
          const d = parse(e) as { participants?: RoomParticipant[]; leader?: string | null } | null;
          attempt = 0;
          if (d?.participants) { sub.next({ type: 'state', state: 'live' }); sub.next({ type: 'presence', participants: d.participants, leader: d.leader ?? null }); }
        });
        es.addEventListener('cursor', e => {
          const d = parse(e) as { id?: string; path?: string[]; private?: boolean } | null;
          if (d?.id && Array.isArray(d.path)) sub.next({ type: 'cursor', id: d.id, path: d.path, private: typeof d.private === 'boolean' ? d.private : undefined });
        });
        es.addEventListener('lines', e => {
          const d = parse(e) as (Partial<SharedEngineLines> & { stopped?: boolean }) | null;
          if (!d) return;
          if (d.stopped || !Array.isArray(d.lines) || !Array.isArray(d.path)) sub.next({ type: 'lines', lines: null });
          else sub.next({ type: 'lines', lines: { by: d.by ?? '', name: d.name ?? null, path: d.path, depth: d.depth ?? 0, lines: d.lines } });
        });
        es.addEventListener('gone', gone);
        es.onerror = () => {
          if (closed) return;
          if (es.readyState === 2) {
            es.close();
            sub.next({ type: 'state', state: 'offline' });
            const wait = ROOM_RETRY_MS[Math.min(attempt++, ROOM_RETRY_MS.length - 1)];
            timer = setTimeout(open, wait);
            // EventSource nennt keinen Status: einmal nachsehen, ob es den Raum noch gibt.
            probe?.unsubscribe();
            probe = this.get(token, null).subscribe({ error: (err: HttpErrorResponse) => { if (err.status === 404) gone(); } });
          } else {
            sub.next({ type: 'state', state: 'reconnecting' });
          }
        };
      };
      open();
      return () => {
        closed = true;
        if (timer) clearTimeout(timer);
        probe?.unsubscribe();
        source?.close();
      };
    });
  }
}
