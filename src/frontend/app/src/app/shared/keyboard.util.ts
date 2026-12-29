/**
 * Gehoert ein Tastendruck dem Brett der Seite? Die eine Regel fuer alle `window:keydown`-/`document:keydown`-
 * Kuerzel (Pfeile blaettern, Pos1/Ende, Leertaste/Enter = weiter) — vorher schrieb jede Seite ihre eigene, und die
 * meisten liessen offene Menues und Dialoge durch.
 *
 * <p>NEIN, wenn
 * <ul>
 *   <li>schon jemand die Taste verarbeitet hat (`defaultPrevented` — z. B. `mat-select`, `mat-menu`: sie bewegen
 *       ihre Auswahl mit `preventDefault`, ohne die Ausbreitung zu stoppen);</li>
 *   <li>Alt/Strg/Cmd mitgedrueckt ist (Alt+← ist „Seite zurueck" des Browsers, nicht „Zug zurueck");</li>
 *   <li>der Fokus in einem Eingabefeld steht (dort gehoeren die Tasten dem Cursor);</li>
 *   <li>der Fokus in einem offenen Menue/Dialog liegt (`.cdk-overlay-container`) — sonst verschob ein Tastendruck
 *       im Einstellungsdialog die Auswahl UND blaetterte das Brett dahinter, Enter lud das naechste Puzzle.</li>
 * </ul>
 * Shift bleibt erlaubt (Seiten mit eigener Shift-Regel pruefen sie selbst).</p>
 *
 * <p>`host`: das eigene Element einer Komponente, die SELBST in einem Dialog lebt (Partie-Betrachter). Ihre Tasten
 * im eigenen Overlay-Fenster gehoeren ihr; ein darueber geoeffnetes Menue (eigenes Fenster) bleibt aussen vor.</p>
 */
export function isBoardHotkey(event: KeyboardEvent, host?: Element | null): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return false;
  const target = event.target as Partial<HTMLElement> | null;
  if (!target || typeof target !== 'object') return true;
  if (target.isContentEditable) return false;
  if (typeof target.tagName === 'string' && /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName)) return false;
  if (typeof target.closest !== 'function' || !target.closest('.cdk-overlay-container')) return true;
  const pane = target.closest('.cdk-overlay-pane');
  return !!host && !!pane && pane.contains(host);
}

const SHIFTED: Record<string, string> = { ArrowLeft: 'Home', ArrowRight: 'End', ArrowUp: 'PageUp', ArrowDown: 'PageDown' };

/**
 * Die Taste, wie das Brett sie versteht: Umschalt+←/→ ist Pos1/Ende, Umschalt+↑/↓ ist Bild↑/Bild↓ — vielen Tastaturen fehlen
 * diese vier (Wunsch 2026-12-29). Strg+Pfeil gehört auf dem Mac dem System.
 */
export function boardKey(e: Pick<KeyboardEvent, 'key' | 'shiftKey'>): string { return (e.shiftKey && SHIFTED[e.key]) || e.key; }

/** Leertaste im LEEREN Feld „Zug eingeben“ des Bretts: kein Text, den sie trennen könnte — sie darf weiterschalten. */
export function isSpaceInEmptyMoveInput(e: KeyboardEvent): boolean {
  const t = e.target;
  return isSpaceKey(e) && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey
    && t instanceof HTMLInputElement && t.classList.contains('kbd-input') && t.value === '';
}

export function isSpaceKey(e: KeyboardEvent): boolean { return e.key === ' ' || e.key === 'Spacebar'; }

/**
 * „Weiter“ per Leertaste/Enter, einmal je Tastendruck: eine gehaltene Taste schaltet nicht weiter (und scrollt nach dem
 * Sprung auch die Seite nicht), hinter einem offenen Dialog/Menü passiert nichts — auch wenn der Fokus nicht darin liegt.
 */
export class AdvanceKey {
  private held = false;

  /** Tastenwiederholung? Dann ist das Ereignis erledigt. Vor der Zustandsprüfung rufen: nach dem Sprung ist er schon anders. */
  isRepeat(e: KeyboardEvent): boolean {
    if (!e.repeat) { this.held = false; return false; }
    if (this.held) e.preventDefault();
    return true;
  }

  press(e: KeyboardEvent, advance: () => boolean): void {
    if (document.querySelector('.cdk-overlay-backdrop-showing') || !advance()) return;
    e.preventDefault();
    this.held = true;
    // Knopf mit Fokus: manche Browser klicken ihn erst beim Loslassen der Leertaste — das wäre ein zweiter Sprung.
    if (e.target instanceof HTMLButtonElement) e.target.blur();
  }
}
