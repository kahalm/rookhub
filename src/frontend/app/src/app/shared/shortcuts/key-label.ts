import { TranslateService } from '@ngx-translate/core';
import { ShortcutId, keysOf } from './shortcuts';

const SYMBOLS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
const NAMED = new Set(['Shift', 'Home', 'End', 'PageUp', 'PageDown', 'Escape', 'Enter', 'Delete', ' ', ...Object.keys(SYMBOLS)]);

/** Eine Taste auf dem Schild: Zeichen oder (übersetzter) Name. */
export interface KeyCap { text: string | null; name: string | null }

const cap = (key: string): KeyCap => ({ text: SYMBOLS[key] ?? (NAMED.has(key) ? null : key.toUpperCase()), name: NAMED.has(key) ? (key === ' ' ? 'Space' : key) : null });

/** `Shift+ArrowLeft` → zwei Schilder. */
export function keyCaps(key: string): KeyCap[] { return key.split(/(?<=Shift)\+/).map(cap); }

/** Eine Taste in Worten: „Umschalt+←“. */
export function keyText(key: string, translate: TranslateService): string {
  return keyCaps(key).map(c => c.text ?? translate.instant('shortcuts.key.' + c.name) as string).join('+');
}

/** Die Tasten einer Aktion in Worten: die erste oder mit `all` jede („Leertaste oder Enter“). */
export function shortcutText(id: ShortcutId, translate: TranslateService, all = false): string {
  const keys = keysOf(id), or = ` ${translate.instant('shortcuts.or')} `;
  return (all ? keys : keys.slice(0, 1)).map(k => keyText(k, translate)).join(or) || translate.instant('shortcuts.noKey');
}
