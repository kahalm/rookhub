import { Worksheet, WorksheetItem } from './worksheet.service';

/** Zuletzt vom Server bestätigte Texte einer Aufgabe — was davon abweicht, ist eigener, noch nicht gespeicherter Text. */
export interface ItemTexts { heading: string; text: string; }

/** Andere Fassung einer Aufgabe, die dem eigenen ungespeicherten Text im Weg steht. */
export interface ItemConflict {
  /** Überschrift bzw. Begleittext der anderen Fassung (nur die Felder, an denen beide etwas geändert haben). */
  heading?: string;
  text?: string;
  /** Die Aufgabe steht auf dem gespeicherten Blatt nicht mehr. */
  removed?: true;
}

export interface WorksheetMerge {
  /** Die Aufgaben in der Reihenfolge des Servers; schon gezeigte bleiben DIESELBEN Objekte (die Felder hängen daran). */
  items: WorksheetItem[];
  /** Neuer bestätigter Stand je Aufgabe. */
  confirmed: Map<number, ItemTexts>;
  /** Eigener ungespeicherter Text, der ohne Überschneidung gespeichert werden kann. */
  unsaved: WorksheetItem[];
  conflicts: Map<number, ItemConflict>;
}

const FIELDS = ['heading', 'text'] as const;
/** Der Server kürzt Ränder — ein Leerzeichen am Ende ist keine Änderung. */
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim();

export function textsOf(item: WorksheetItem): ItemTexts {
  return { heading: item.heading ?? '', text: item.text ?? '' };
}

/** Zwei Themen, die der Server als dasselbe behandelt. */
export const sameTheme = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Ein Feld abgleichen: `own` steht in der Eingabe, `before` ist der zuletzt bestätigte Stand, `theirs` der frische. `sent` sind
 * eigene Fassungen, die hinausgingen, ohne dass eine Antwort kam — steht eine davon auf dem Server, ist sie dort angekommen und
 * keine fremde Änderung.
 */
export function mergeField(own: string | null | undefined, before: string | null | undefined, theirs: string | null | undefined,
                           sent: readonly string[] = []): 'theirs' | 'own' | 'conflict' {
  if (same(own, theirs)) return 'theirs';
  const arrived = sent.some(s => same(s, theirs));
  if (same(own, before) && !arrived) return 'theirs';
  return arrived || same(theirs, before) ? 'own' : 'conflict';
}

/** Was beim Nachfragen zu sehen war: je Aufgabe alle eigenen und bestätigten Fassungen ihrer Texte. */
export type SeenItems = ReadonlyMap<number, readonly ItemTexts[]>;

/** Steht auf dem Blatt etwas, das beim Nachfragen noch nicht da war (neue Aufgabe, fremd geänderter Text)? */
export function hasUnseen(items: readonly WorksheetItem[], confirmed: ReadonlyMap<number, ItemTexts>, seen: SeenItems): boolean {
  return items.some(item => {
    const known = seen.get(item.id);
    const now = confirmed.get(item.id);
    return !known || (!!now && FIELDS.some(f => !known.some(k => same(k[f], now[f]))));
  });
}

/** Hat die Aufgabe Text, der noch nicht gespeichert ist? */
export function hasUnsavedText(item: WorksheetItem, confirmed: ItemTexts | undefined): boolean {
  return FIELDS.some(f => !same(item[f], confirmed?.[f]));
}

/**
 * Frisch geladenes Blatt in das gezeigte einarbeiten, ohne eigenen Text zu verlieren: je Feld gilt der Server, außer es
 * steht dort ungespeicherter eigener Text. Hat auch die andere Seite dasselbe Feld geändert, bleibt der eigene Text
 * stehen und die andere Fassung kommt in `conflicts`. Noch offene Konflikte (`open`) bleiben offen. `sent`: abgeschickte Texte
 * ohne Antwort (siehe `mergeField`).
 */
export function mergeWorksheet(shown: readonly WorksheetItem[], confirmed: ReadonlyMap<number, ItemTexts>,
                               open: ReadonlyMap<number, ItemConflict>, fresh: Worksheet,
                               sent: ReadonlyMap<number, readonly ItemTexts[]> = new Map()): WorksheetMerge {
  const byId = new Map(shown.map(i => [i.id, i]));
  const out: WorksheetMerge = { items: [], confirmed: new Map(), unsaved: [], conflicts: new Map() };
  for (const server of fresh.items) {
    const theirs = textsOf(server);
    out.confirmed.set(server.id, theirs);
    const item = byId.get(server.id);
    if (!item) { out.items.push(server); continue; }
    byId.delete(server.id);
    const own = textsOf(item);
    const before = confirmed.get(server.id) ?? theirs;
    const conflict: ItemConflict = {};
    const keep: Partial<ItemTexts> = {};
    for (const f of FIELDS) {
      const result = mergeField(own[f], before[f], theirs[f], sent.get(server.id)?.map(t => t[f]));
      if (result === 'theirs') continue;
      keep[f] = own[f];
      if (result === 'conflict' || open.get(server.id)?.[f] !== undefined) conflict[f] = theirs[f];
    }
    Object.assign(item, server, keep);
    out.items.push(item);
    if (Object.keys(conflict).length) out.conflicts.set(item.id, conflict);
    else if (Object.keys(keep).length) out.unsaved.push(item);
  }
  // Inzwischen vom Blatt genommen: nur mit eigenem ungespeichertem Text bleibt die Aufgabe hier stehen.
  for (const item of byId.values()) {
    const before = confirmed.get(item.id);
    if (!before || !hasUnsavedText(item, before)) continue;
    out.items.push(item);
    out.confirmed.set(item.id, before);
    out.conflicts.set(item.id, { removed: true });
  }
  return out;
}
