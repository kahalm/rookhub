import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { shortcutText } from './key-label';
import { ShortcutId, chosenKeys, keysOf } from './shortcuts';

/** Die geltende Taste einer Aktion für Hinweise: `'…hintTip' | translate: { key: 'hint' | shortcutKey }`. */
@Pipe({ name: 'shortcutKey', pure: false })
export class ShortcutKeyPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  /** `aria` = unübersetzt, wie `aria-keyshortcuts` es will. */
  transform(id: ShortcutId, aria = false): string { return aria ? (keysOf(id)[0] ?? '').replace(' ', 'Space') : shortcutText(id, this.translate); }
}

/**
 * Ein Satz, der Tasten beim Namen nennt („Leertaste oder Enter zum Fortfahren“). Solange die genannten Aktionen ihre Vorgabe haben, gilt
 * der Text unter `key`, sonst der unter `key + 'Keys'` mit den Tasten als Platzhaltern (`{{advance}}`).
 */
@Pipe({ name: 'keyHint', pure: false })
export class KeyHintPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  transform(key: string, ...ids: ShortcutId[]): string {
    const changed = chosenKeys();
    if (ids.every(id => !changed[id] && keysOf(id).length)) return this.translate.instant(key);
    return this.translate.instant(key + 'Keys', Object.fromEntries(ids.map(id => [id, shortcutText(id, this.translate, id === 'advance')])));
  }
}
