/** Gruppen der Übersicht, in dieser Reihenfolge. */
export const SHORTCUT_GROUPS = ['moves', 'variants', 'training', 'board', 'other'] as const;

/**
 * DIE Liste der Tasten der RookHub-Oberfläche (#89): dieselbe Taste tut überall dasselbe. Seiten fragen {@link shortcutOf} nach der
 * Aktion, nie selbst nach der Taste. Die erste Taste ist die Vorgabe, weitere gelten zusätzlich.
 * `own` = gibt es nur auf einer einzigen Seite, die ihre Taste noch selbst liest.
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
  { id: 'advance', group: 'training', keys: [' ', 'Enter'] },
  { id: 'hint', group: 'training', keys: ['h'] },
  { id: 'solution', group: 'training', keys: ['l'] },
  { id: 'mouseslip', group: 'training', keys: ['m'] },
  { id: 'skip', group: 'training', keys: ['s'] },
  { id: 'pause', group: 'training', keys: ['p'] },
  { id: 'comments', group: 'training', keys: ['k'] },
  { id: 'engine', group: 'board', keys: ['e'] },
  { id: 'analysis', group: 'board', keys: ['a'] },
  { id: 'tree', group: 'board', keys: ['b'] },
  { id: 'reading', group: 'board', keys: ['r'] },
  { id: 'star', group: 'board', keys: ['*'] },
  { id: 'privateTry', group: 'other', keys: ['p'], own: true },
  { id: 'photo', group: 'other', keys: ['f'], own: true },
  { id: 'help', group: 'other', keys: ['?'] },
] as const satisfies readonly { id: string; group: typeof SHORTCUT_GROUPS[number]; keys: readonly string[]; own?: boolean }[];

export type ShortcutId = typeof SHORTCUTS[number]['id'];

/** Eine Seite, die sagt, welche Aktionen gerade gehen. Die Übersicht fragt sie beim Öffnen. */
export interface HasShortcuts { shortcuts(): readonly ShortcutId[] }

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

const BY_KEY = new Map<string, ShortcutId>(SHORTCUTS.flatMap(s => 'own' in s ? [] : s.keys.map(k => [k, s.id] as const)));

/** Die Aktion zu einem Tastendruck; `null` = keine unserer Tasten. Ob die Taste dem Brett gehört, sagt `isBoardHotkey`. */
export function shortcutOf(e: KeyPress): ShortcutId | null {
  return e.ctrlKey || e.metaKey || e.altKey ? null : BY_KEY.get(keyOf(e)) ?? null;
}

/** Bausteine für {@link HasShortcuts.shortcuts}: nur, was gerade geht. */
export function available(...entries: readonly (readonly [boolean, ...ShortcutId[]])[]): ShortcutId[] {
  return entries.flatMap(([can, ...ids]) => can ? ids : []);
}
