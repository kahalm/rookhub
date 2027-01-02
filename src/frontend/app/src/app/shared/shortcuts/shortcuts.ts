import { computed, signal } from '@angular/core';

/** Gruppen der Übersicht, in dieser Reihenfolge. */
export const SHORTCUT_GROUPS = ['moves', 'variants', 'training', 'board', 'other'] as const;

/**
 * DIE Liste der Tasten der RookHub-Oberfläche (#89): dieselbe Taste tut überall dasselbe. Seiten fragen {@link shortcutOf} nach der
 * Aktion, nie selbst nach der Taste. Die erste Taste ist die Vorgabe und lässt sich ändern, weitere gelten zusätzlich.
 * `own` = gibt es nur auf einer einzigen Seite; ihre Taste darf im Training etwas anderes tun ({@link isShortcut}).
 */
export const SHORTCUTS = [
  { id: 'previous', group: 'moves', keys: ['ArrowLeft'] },
  { id: 'next', group: 'moves', keys: ['ArrowRight'] },
  { id: 'first', group: 'moves', keys: ['Shift+ArrowLeft', 'Home'] },
  { id: 'last', group: 'moves', keys: ['Shift+ArrowRight', 'End'] },
  { id: 'nextLine', group: 'moves', keys: ['Shift+ArrowDown', 'PageDown'] },
  { id: 'previousLine', group: 'moves', keys: ['Shift+ArrowUp', 'PageUp'] },
  { id: 'variantDown', group: 'variants', keys: ['ArrowDown'] },
  { id: 'variantUp', group: 'variants', keys: ['ArrowUp'] },
  { id: 'out', group: 'variants', keys: ['Escape'] },
  { id: 'removeLine', group: 'variants', keys: ['Delete'] },
  { id: 'advance', group: 'training', keys: [' ', 'Enter'] },
  { id: 'hint', group: 'training', keys: ['h'] },
  { id: 'solution', group: 'training', keys: ['l'] },
  { id: 'mouseslip', group: 'training', keys: ['m'] },
  { id: 'skip', group: 'training', keys: ['s'] },
  { id: 'pause', group: 'training', keys: ['p'] },
  { id: 'comments', group: 'training', keys: ['k'] },
  { id: 'engine', group: 'board', keys: ['e'] },
  { id: 'evals', group: 'board', keys: ['w'] },
  { id: 'split', group: 'board', keys: ['z'] },
  { id: 'pin', group: 'board', keys: ['x'] },
  { id: 'tabMoves', group: 'board', keys: ['1'] },
  { id: 'tabReview', group: 'board', keys: ['2'] },
  { id: 'tabLookup', group: 'board', keys: ['3'] },
  { id: 'customize', group: 'board', keys: ['o'] },
  { id: 'analysis', group: 'board', keys: ['a'] },
  { id: 'tree', group: 'board', keys: ['b'] },
  { id: 'reading', group: 'board', keys: ['r'] },
  { id: 'note', group: 'board', keys: ['n'] },
  { id: 'star', group: 'board', keys: ['*'] },
  { id: 'present', group: 'other', keys: ['d'] },
  { id: 'room', group: 'other', keys: ['g'] },
  { id: 'freeze', group: 'other', keys: ['i'] },
  { id: 'privateTry', group: 'other', keys: ['p'], own: true },
  { id: 'photo', group: 'other', keys: ['f'], own: true },
  { id: 'help', group: 'other', keys: ['?'] },
] as const satisfies readonly { id: string; group: typeof SHORTCUT_GROUPS[number]; keys: readonly string[]; own?: boolean }[];

export type ShortcutId = typeof SHORTCUTS[number]['id'];

/** Eine Seite, die sagt, welche Aktionen gerade gehen. Die Übersicht fragt sie beim Öffnen. */
export interface HasShortcuts {
  shortcuts(): readonly ShortcutId[];
  /** Solange {@link shortcuts} leer ist: was später geht und wann. `null` = nichts zu sagen. */
  laterShortcuts?(): LaterShortcuts | null;
}

/** Wann die Tasten einer Seite zu wirken beginnen; Text unter `shortcuts.later.*`. */
export type LaterWhen = 'solved' | 'firstMove' | 'editing' | 'line' | 'digital' | 'tree';
export interface LaterShortcuts { when: LaterWhen; keys: readonly ShortcutId[] }

/** Was die Übersicht über die offene Seite weiß. */
export interface ShortcutsHere { now: ReadonlySet<ShortcutId>; later: LaterShortcuts | null }

type KeyPress = Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'code'>>;

/**
 * Es zählt das Zeichen, nicht die Lage der Taste; nur bei nichtlateinischer Tastatur hilft die Lage. Umschalt zählt nur bei den
 * Pfeilen: `*` und `?` brauchen es je nach Tastatur ohnehin.
 */
function keyOf(e: KeyPress): string {
  if (e.key === 'Spacebar') return ' ';
  if (e.key.length === 1) return /[^\x20-\x7e]/.test(e.key) && e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  return e.shiftKey && e.key.startsWith('Arrow') ? 'Shift+' + e.key : e.key;
}

/** Selbst gewählte Tasten: je Aktion eine, sie ersetzt die Vorgabe. */
export type ChosenKeys = Partial<Record<ShortcutId, string>>;
type Entry = { id: ShortcutId; group: string; keys: readonly string[]; own?: boolean };
const ENTRIES: readonly Entry[] = SHORTCUTS;

/** Aktionen mit `own` begegnen sich nie, und keine davon gibt es im Training. */
const apart = (a: Entry, b: Entry) => !!a.own && (!!b.own || b.group === 'training');
/** Dürfen zwei Aktionen nicht auf derselben Taste liegen? */
const clash = (a: Entry, b: Entry) => a !== b && !apart(a, b) && !apart(b, a);

/** Welche Tasten je Aktion gelten: erst die gewählten, dann die Vorgaben, zuletzt die zusätzlichen, jeweils soweit frei. */
function layoutOf(chosen: ChosenKeys): ReadonlyMap<ShortcutId, readonly string[]> {
  const out = new Map<ShortcutId, string[]>(ENTRIES.map(e => [e.id, []]));
  const take = (e: Entry, key: string) => {
    if (!ENTRIES.some(o => (o === e || clash(o, e)) && out.get(o.id)!.includes(key))) out.get(e.id)!.push(key);
  };
  for (const e of ENTRIES) if (chosen[e.id]) take(e, chosen[e.id]!);
  for (const e of ENTRIES) if (!chosen[e.id]) take(e, e.keys[0]);
  for (const e of ENTRIES) for (const key of e.keys.slice(1)) take(e, key);
  return out;
}

const chosenState = signal<ChosenKeys>({});
const layout = computed(() => layoutOf(chosenState()));
const byKey = computed(() => new Map(ENTRIES.flatMap(e => e.own ? [] : layout().get(e.id)!.map(k => [k, e.id] as const))));

/** Die selbst gewählten Tasten. Gespeichert werden sie in `shortcut-storage.ts`. */
export const chosenKeys = chosenState.asReadonly();
export function applyChosenKeys(chosen: ChosenKeys): void { chosenState.set(chosen); }

/** Die geltenden Tasten einer Aktion, die wichtigste zuerst; leer = sie hat gerade keine. */
export function keysOf(id: ShortcutId): readonly string[] { return layout().get(id)!; }
export function defaultKey(id: ShortcutId): string { return ENTRIES.find(e => e.id === id)!.keys[0]; }

/** Die Aktion zu einem Tastendruck; `null` = keine unserer Tasten. Ob die Taste dem Brett gehört, sagt `isBoardHotkey`. */
export function shortcutOf(e: KeyPress): ShortcutId | null {
  return e.ctrlKey || e.metaKey || e.altKey ? null : byKey().get(keyOf(e)) ?? null;
}

/** Ist das die Taste dieser Aktion? Nötig für Aktionen mit `own`. */
export function isShortcut(e: KeyPress, id: ShortcutId): boolean {
  return !e.ctrlKey && !e.metaKey && !e.altKey && keysOf(id).includes(keyOf(e));
}

/** Nur die erste Taste: wo Enter den Knöpfen gehört und bloß die Leertaste weiterschaltet. */
export function isFirstKey(e: KeyPress, id: ShortcutId): boolean {
  return isShortcut(e, id) && keysOf(id)[0] === keyOf(e);
}

/** Tasten mit Namen, die man wählen kann. Esc gehört den Fenstern, Tab dem Fokus. */
const NAMED_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', 'Delete']);
function usable(key: string): boolean { return [...key].length === 1 || NAMED_KEYS.has(key.replace(/^Shift\+(?=Arrow)/, '')); }

/** Die gedrückte Taste beim Einstellen: `null` = noch keine (nur Umschalt o. Ä.), `'unusable'` = die geht nicht. */
export function pressedKey(e: KeyboardEvent): { key: string } | 'unusable' | null {
  if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'].includes(e.key)) return null;
  const key = keyOf(e);
  return e.ctrlKey || e.metaKey || e.altKey || !usable(key) ? 'unusable' : { key };
}

/** Gespeichertes lesen: Unbekanntes und Unbrauchbares bleibt außen vor. */
export function parseChosenKeys(raw: unknown): ChosenKeys {
  const out: ChosenKeys = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const e of ENTRIES) {
    const key = (raw as Record<string, unknown>)[e.id];
    if (typeof key === 'string' && key !== e.keys[0] && usable(key)) out[e.id] = key;
  }
  return out;
}

/**
 * Was passiert, wenn `id` die Taste `key` bekommt? `free` = nichts weiter; `swap` = `other` bekommt dafür `gets`; `extra` = `other`
 * verliert nur eine zusätzliche Taste und behält `gets`; `blocked` = `other` braucht zuerst selbst eine andere.
 */
export type KeyChange =
  | { kind: 'free'; next: ChosenKeys }
  | { kind: 'swap' | 'extra'; next: ChosenKeys; other: ShortcutId; gets: string }
  | { kind: 'blocked'; other: ShortcutId };

export function changeKey(id: ShortcutId, key: string): KeyChange {
  const self = ENTRIES.find(e => e.id === id)!, chosen = chosenState(), before = layout();
  const owners = ENTRIES.filter(e => clash(e, self) && before.get(e.id)!.includes(key));
  const next = parseChosenKeys({ ...chosen, [id]: key });
  if (!owners.length) return { kind: 'free', next };
  const other = owners[0].id, kept = before.get(other)![0], mine = before.get(id)![0];
  if (owners.length === 1 && kept !== key) return { kind: 'extra', next, other, gets: kept };
  if (owners.length > 1 || !mine) return { kind: 'blocked', other };
  const swapped = parseChosenKeys({ ...next, [other]: mine }), after = layoutOf(swapped);
  const others = ENTRIES.every(e => e.id === id || e.id === other || after.get(e.id)![0] === before.get(e.id)![0]);
  if (!others || after.get(id)![0] !== key || after.get(other)![0] !== mine) return { kind: 'blocked', other };
  return { kind: 'swap', next: swapped, other, gets: mine };
}

/** Bausteine für {@link HasShortcuts.shortcuts}: nur, was gerade geht. */
export function available(...entries: readonly (readonly [boolean, ...ShortcutId[]])[]): ShortcutId[] {
  return entries.flatMap(([can, ...ids]) => can ? ids : []);
}
