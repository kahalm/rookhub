import { Injectable, inject, signal } from '@angular/core';
import { Repertoire } from '../../core/models';
import { ViewStateService } from '../../core/view-state.service';

/** Spalten, nach denen die Übersicht sortiert; `recent` = Vorgabe (zuletzt Benutztes zuerst), keine eigene Spalte. */
export const SORTS = ['recent', 'name', 'type', 'color', 'trained', 'due'] as const;
export type RepertoireSort = typeof SORTS[number];
/** Art der Zeile, genau eine je Repertoire. */
export const TYPES = ['own', 'course', 'prep', 'shared'] as const;
export type RepertoireType = typeof TYPES[number];
export const USES = ['all', 'review', 'repCheck', 'preparation', 'none'] as const;
export type RepertoireUse = typeof USES[number];

/** Was die Übersicht sich je Konto merkt. */
export interface RepertoireTableView {
  sort: RepertoireSort;
  desc: boolean;
  /** Abgewählte Arten. */
  without: RepertoireType[];
  use: RepertoireUse;
  /** Einzeln ausgeblendete Repertoires (Ids). */
  hidden: number[];
}

export const DEFAULT_VIEW: RepertoireTableView = { sort: 'recent', desc: true, without: [], use: 'all', hidden: [] };

export function parseView(raw: unknown): RepertoireTableView {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof RepertoireTableView, unknown>>;
  const list = (x: unknown): unknown[] => Array.isArray(x) ? x : [];
  return {
    sort: SORTS.find(s => s === v.sort) ?? DEFAULT_VIEW.sort,
    desc: typeof v.desc === 'boolean' ? v.desc : DEFAULT_VIEW.desc,
    without: TYPES.filter(t => list(v.without).includes(t)),
    use: USES.find(u => u === v.use) ?? 'all',
    hidden: list(v.hidden).filter((id): id is number => Number.isInteger(id)),
  };
}

export function typeOf(r: Repertoire): RepertoireType {
  return r.isShared ? 'shared' : r.isPreparation ? 'prep' : r.chessableCourseId ? 'course' : 'own';
}

export function hasUse(r: Repertoire, use: RepertoireUse): boolean {
  const review = r.useForReview !== false;
  switch (use) {
    case 'all': return true;
    case 'review': return review;
    case 'repCheck': return !!r.useForExtension;
    case 'preparation': return !!r.useForPreparation;
    case 'none': return !review && !r.useForExtension && !r.useForPreparation;
  }
}

const time = (s: string | null | undefined): number => (s ? Date.parse(s) || 0 : 0);

/** Letzte Aktivität eines Repertoires: jüngeres von letztem Training und Anlegen (ms), 0 = unbekannt. */
export function lastActivity(r: Repertoire): number { return Math.max(time(r.lastTrainedAt), time(r.createdAt)); }

/** Zuletzt Benutztes zuerst. */
export function byLastActivity(list: readonly Repertoire[]): Repertoire[] {
  return [...list].sort((a, b) => lastActivity(b) - lastActivity(a));
}

const COLOR_RANK = { w: 0, both: 1, b: 2 } as const;
const VALUE: Record<Exclude<RepertoireSort, 'name'>, (r: Repertoire) => number | null> = {
  recent: lastActivity,
  type: r => TYPES.indexOf(typeOf(r)),
  color: r => (r.lineColor ? COLOR_RANK[r.lineColor] : null),
  trained: r => time(r.lastTrainedAt) || null,
  due: r => r.dueCount ?? null,
};

/** Was nichts zu vergleichen hat, steht in beiden Richtungen unten; bei Gleichstand zählt die letzte Aktivität. */
export function sortRepertoires(list: readonly Repertoire[], sort: RepertoireSort, desc: boolean): Repertoire[] {
  const sign = desc ? -1 : 1, recent = byLastActivity(list);
  if (sort === 'name') return recent.sort((a, b) => sign * (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' }));
  return recent.sort((a, b) => {
    const x = VALUE[sort](a), y = VALUE[sort](b);
    return x === null || y === null ? +(x === null) - +(y === null) : sign * (x - y);
  });
}

/** Zahlen und Zeiten beginnen mit dem Größten, Wörter mit A. */
export const startsDesc = (sort: RepertoireSort): boolean => sort === 'recent' || sort === 'trained' || sort === 'due';

/** Klick auf einen Spaltenkopf: sortieren, umdrehen, zurück zur Vorgabe. */
export function nextSort(view: RepertoireTableView, sort: RepertoireSort): RepertoireTableView {
  if (view.sort !== sort) return { ...view, sort, desc: startsDesc(sort) };
  if (view.desc === startsDesc(sort)) return { ...view, desc: !view.desc };
  return { ...view, sort: DEFAULT_VIEW.sort, desc: DEFAULT_VIEW.desc };
}

const VIEW_KEY = 'repertoire.list';
const LOCAL_KEY = 'rh.repertoire.listView';

/**
 * Sortierung, Filter und Ausgeblendetes der Übersicht je NUTZER (`/api/view-state/repertoire.list`). Die Kopie am Gerät gilt sofort, damit
 * Ausgeblendetes nicht aufblitzt, und trägt ohne Netz. War der Stand am Server nicht lesbar, wird dort nichts überschrieben.
 */
@Injectable()
export class RepertoireTableViewService {
  private readonly viewState = inject(ViewStateService);
  readonly view = signal(this.local());
  private answer: 'open' | 'read' | 'failed' = 'open';
  private changed = false;
  private saving = false;
  private again = false;

  load(): void {
    this.viewState.get<unknown>(VIEW_KEY).subscribe(saved => {
      this.answer = saved === undefined ? 'failed' : 'read';
      if (saved === undefined) return;
      if (this.changed) { this.save(); return; }   // schneller geklickt als geladen: die jüngere Wahl gilt
      if (saved) this.keep(parseView(saved));
    });
  }

  set(change: Partial<RepertoireTableView>): void {
    this.keep({ ...this.view(), ...change });
    this.changed = true;
    if (this.answer === 'read') this.save();
  }

  private keep(view: RepertoireTableView): void {
    this.view.set(view);
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(view)); } catch { /* voll oder gesperrt */ }
  }

  private local(): RepertoireTableView {
    try { return parseView(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null')); } catch { return DEFAULT_VIEW; }
  }

  /** Nie zwei zugleich, sonst könnten sie sich überholen; danach folgt nur der jüngste Stand. */
  private save(): void {
    if (this.saving) { this.again = true; return; }
    this.saving = true;
    this.viewState.save(VIEW_KEY, this.view()).subscribe(() => {
      this.saving = false;
      if (this.again) { this.again = false; this.save(); }
    });
  }
}
