import { DestroyRef, ElementRef, Injectable, afterEveryRender, inject, signal } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { isBoardHotkey } from '../keyboard.util';
import { HasShortcuts, ShortcutId, ShortcutsHere, shortcutOf } from './shortcuts';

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

  /** Hat die Seite überhaupt eigene Tasten? Dann hält die Leiste den Platz fürs Tastatur-Symbol frei. */
  private readonly hasKeys_ = signal(false);
  readonly hasKeys = this.hasKeys_.asReadonly();
  /** Wirkt auf der Seite gerade eine Taste? Nur dann ist das Symbol zu sehen. */
  private readonly active_ = signal(false);
  readonly active = this.active_.asReadonly();

  constructor() {
    // Die Seiten halten ihren Zustand teils in einfachen Feldern: nach jedem Bild nachfragen statt auf Signale zu bauen.
    afterEveryRender({ read: () => this.refresh() });
  }

  /** Fenster zählen hier nicht: die Seite darunter bleibt dieselbe, und der Fokus soll aus der Übersicht aufs Symbol zurückfinden. */
  private refresh(): void {
    const page = this.page as Partial<HasShortcuts> | null;
    const offers = [...this.offers].filter(o => !o.host.closest('.cdk-overlay-container'));
    this.hasKeys_.set(!!page?.shortcuts || offers.length > 0);
    this.active_.set(!!page?.shortcuts?.().length || offers.some(o => o.keys().length > 0));
  }

  /** Ein Baustein mit eigenen Tasten (Leseansicht), egal auf welcher Seite oder in welchem Fenster er steht. */
  offer(host: Element, keys: () => readonly ShortcutId[], destroyRef: DestroyRef): void {
    const offer = { host, keys };
    this.offers.add(offer);
    destroyRef.onDestroy(() => this.offers.delete(offer));
  }

  /** Was gerade geht; `null` = die Seite sagt es nicht. Unter einem offenen Fenster zählt nur, was darin steht. */
  here(): ShortcutsHere | null {
    const inDialog = this.dialog.openDialogs.length > 0;
    const offers = [...this.offers].filter(o => !inDialog || !!o.host.closest('.cdk-overlay-container'));
    const page = inDialog ? null : this.page as Partial<HasShortcuts> | null;
    if (!offers.length && !page?.shortcuts) return null;
    const own = [...page?.shortcuts?.() ?? [], ...offers.flatMap(o => o.keys())];
    return { now: new Set([...own, ...inDialog ? [] : this.global()]), later: own.length ? null : page?.laterShortcuts?.() ?? null };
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

/** Im Konstruktor eines Bausteins, der selbst auf Tasten hört, aber nicht die Seite ist: seine Tasten melden. */
export function offerShortcuts(keys: () => readonly ShortcutId[]): void {
  inject(ShortcutService).offer(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, keys, inject(DestroyRef));
}
