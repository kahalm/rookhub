import { DestroyRef, Injectable, inject } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { isBoardHotkey } from '../keyboard.util';
import { HasShortcuts, ShortcutId, shortcutOf } from './shortcuts';

interface Offer { host: Element; keys: () => readonly ShortcutId[] }

/** Übersicht der Tasten (#89): weiß, welche Seite offen ist, und zeigt, was dort gerade geht. */
@Injectable({ providedIn: 'root' })
export class ShortcutService {
  private readonly dialog = inject(MatDialog);
  private readonly offers = new Set<Offer>();
  private open_: MatDialogRef<unknown> | null = null;
  private opening = false;

  /** Die Seite im `router-outlet`; setzt die App-Hülle. */
  page: unknown = null;

  /** Tasten, die auf jeder Seite gelten (Präsentation); setzt die App-Hülle. */
  global: () => readonly ShortcutId[] = () => [];

  /** Ein Baustein mit eigenen Tasten (Leseansicht), egal auf welcher Seite oder in welchem Fenster er steht. */
  offer(host: Element, keys: () => readonly ShortcutId[], destroyRef: DestroyRef): void {
    const offer = { host, keys };
    this.offers.add(offer);
    destroyRef.onDestroy(() => this.offers.delete(offer));
  }

  /** Was gerade geht; `null` = die Seite sagt es nicht. Unter einem offenen Fenster zählt nur, was darin steht. */
  here(): ReadonlySet<ShortcutId> | null {
    const inDialog = this.dialog.openDialogs.length > 0;
    const offers = [...this.offers].filter(o => !inDialog || !!o.host.closest('.cdk-overlay-container'));
    const page = inDialog ? null : this.page as Partial<HasShortcuts> | null;
    if (!offers.length && !page?.shortcuts) return null;
    return new Set([...page?.shortcuts?.() ?? [], ...offers.flatMap(o => o.keys()), ...inDialog ? [] : this.global()]);
  }

  onKey(e: KeyboardEvent): void {
    if (shortcutOf(e) !== 'help') return;
    // Anders als die Brett-Tasten gilt `?` auch in einem Fenster, nur nicht beim Tippen und nicht in Menüs.
    const target = e.target instanceof Element ? e.target : null;
    if (!isBoardHotkey(e, target) || target?.closest('[role=menu], [role=listbox]')) return;
    e.preventDefault();
    if (this.open_) this.open_.close(); else void this.open();
  }

  async open(): Promise<void> {
    if (this.open_ || this.opening) return;
    this.opening = true;
    try {
      const { ShortcutOverviewComponent } = await import('./shortcut-overview.component');
      this.open_ = this.dialog.open(ShortcutOverviewComponent, { data: this.here(), width: '720px', maxWidth: '94vw', autoFocus: 'dialog' });
      this.open_.afterClosed().subscribe(() => this.open_ = null);
    } finally { this.opening = false; }
  }
}
