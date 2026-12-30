import { Injectable, inject } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { isBoardHotkey } from '../keyboard.util';
import { HasShortcuts, ShortcutId, shortcutOf } from './shortcuts';

/** Übersicht der Tasten (#89): weiß, welche Seite offen ist, und zeigt, was dort gerade geht. */
@Injectable({ providedIn: 'root' })
export class ShortcutService {
  private readonly dialog = inject(MatDialog);
  private open_: MatDialogRef<unknown> | null = null;
  private opening = false;

  /** Die Seite im `router-outlet`; setzt die App-Hülle. */
  page: unknown = null;

  /** Was gerade geht; `null` = die Seite sagt es nicht. Unter einem offenen Fenster gelten ihre Tasten nicht. */
  here(): ReadonlySet<ShortcutId> | null {
    const page = this.dialog.openDialogs.length ? null : this.page as Partial<HasShortcuts> | null;
    return page?.shortcuts ? new Set(page.shortcuts()) : null;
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
