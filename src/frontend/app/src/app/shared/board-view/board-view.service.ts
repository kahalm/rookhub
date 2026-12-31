import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, Subject, concatMap, map, of, switchMap, tap } from 'rxjs';
import { localStore, readJson, writeJson } from '../../core/local-json-store';
import { AuthService } from '../../core/auth.service';
import { ViewStateService } from '../../core/view-state.service';
import { mediaSignal } from '../layout/wide-media';

/** Bereiche mit eigener Ansicht. Ein neuer Bereich ist nur eine weitere Kennung. */
export type BoardArea = 'ownGames' | 'otherGames' | 'positions' | 'repertoires' | 'courses';
export type BoardDevice = 'pc' | 'phone';

/** Eigene Züge im eigenen Repertoire: gleich in die Ergänzungen (Vorgabe) oder erst auf Knopfdruck. */
export const OWN_MOVES_TO = ['supplement', 'direct', 'ask'] as const;
export type OwnMovesTo = typeof OWN_MOVES_TO[number];

/** Was man an der Ansicht eines Bereichs einstellen kann; fehlt ein Wert, gilt die Vorgabe der Seite. */
export interface BoardViewSettings {
  /** Bewertungen beim Öffnen zeigen. */
  evals?: boolean;
  /** Zweites Brett beim Öffnen. */
  split?: boolean;
  /** Reiter beim Öffnen. */
  tab?: string;
  /** Gezogene Brettbreite in px: ein Brett bzw. jedes von zweien. */
  size?: number;
  splitSize?: number;
  /** Wohin eigene Züge gehen, nur in Repertoires. */
  save?: OwnMovesTo;
}
type Stored = Partial<Record<BoardArea, Partial<Record<BoardDevice, BoardViewSettings>>>>;

const VIEW_KEY = 'board.view';
const LOCAL_KEY = 'rookhub_board_view';
const AREAS: readonly BoardArea[] = ['ownGames', 'otherGames', 'positions', 'repertoires', 'courses'];

function parseSettings(raw: unknown): BoardViewSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, out: BoardViewSettings = {};
  for (const k of ['evals', 'split'] as const) if (typeof r[k] === 'boolean') out[k] = r[k];
  for (const k of ['size', 'splitSize'] as const) if (typeof r[k] === 'number' && r[k] > 0) out[k] = r[k];
  if (typeof r['tab'] === 'string') out.tab = r['tab'];
  const save = OWN_MOVES_TO.find(t => t === r['save']);
  if (save) out.save = save;
  return out;
}

function parse(raw: unknown): Stored {
  const out: Stored = {};
  for (const area of AREAS) {
    const a = (raw as Record<string, Record<string, unknown>> | null | undefined)?.[area];
    if (a && typeof a === 'object') out[area] = { pc: parseSettings(a['pc']), phone: parseSettings(a['phone']) };
  }
  return out;
}

/**
 * Eigene Einstellungen der Brettansicht, je Bereich und getrennt für Handy und PC, am Konto (`/api/view-state/board.view`). Die lokale
 * Kopie gilt sofort, der Serverstand danach. Gespeichert wird nur der eigene Teil: vorher wird der jüngste Stand gelesen, damit
 * Handy und PC sich nicht überschreiben.
 */
@Injectable({ providedIn: 'root' })
export class BoardViewService {
  private readonly api = inject(ViewStateService);
  private readonly auth = inject(AuthService);
  private readonly phone = mediaSignal('(max-width: 768px)');
  private readonly all = signal<Stored>(parse(readJson(localStore(), LOCAL_KEY)));
  private readonly changes = new Subject<{ area: BoardArea; device: BoardDevice }>();
  private changed = false;

  readonly device = computed<BoardDevice>(() => this.phone() ? 'phone' : 'pc');
  /** Ohne Konto bleiben die Einstellungen auf diesem Gerät. */
  get deviceOnly(): boolean { return !this.auth.isLoggedIn; }
  /** Die letzte Änderung gilt nur auf diesem Gerät: der Server war nicht erreichbar. */
  readonly notSaved = signal(false);

  constructor() {
    this.changes.pipe(concatMap(c => this.push(c.area, c.device))).subscribe(ok => this.notSaved.set(!ok));
  }

  settings(area: BoardArea): BoardViewSettings { return this.all()[area]?.[this.device()] ?? {}; }

  /** Serverstand holen; ohne Antwort bleibt die lokale Kopie. Wer inzwischen etwas geändert hat, behält es. */
  load(): Observable<void> {
    if (this.deviceOnly) return of(undefined);
    return this.api.get<unknown>(VIEW_KEY).pipe(
      tap(s => { if (s !== undefined && !this.changed) this.keep(parse(s)); }),
      map(() => undefined),
    );
  }

  /** `undefined` nimmt einen Wert zurück auf die Vorgabe. */
  set(area: BoardArea, patch: BoardViewSettings): void {
    this.write(area, parseSettings({ ...this.settings(area), ...patch }));
  }

  reset(area: BoardArea): void { this.write(area, {}); }

  private write(area: BoardArea, settings: BoardViewSettings): void {
    const device = this.device();
    this.changed = true;
    this.keep({ ...this.all(), [area]: { ...this.all()[area], [device]: settings } });
    this.changes.next({ area, device });
  }

  private keep(all: Stored): void {
    this.all.set(all);
    writeJson(localStore(), LOCAL_KEY, all);
  }

  private push(area: BoardArea, device: BoardDevice): Observable<boolean> {
    if (this.deviceOnly) return of(true);
    return this.api.get<unknown>(VIEW_KEY).pipe(switchMap(server => {
      if (server === undefined) return of(false);
      // Bereiche, die diese Fassung nicht kennt, bleiben stehen.
      const base = (server ?? {}) as Record<string, object | undefined>;
      return this.api.save(VIEW_KEY, { ...base, [area]: { ...base[area], [device]: this.all()[area]?.[device] ?? {} } });
    }));
  }
}
