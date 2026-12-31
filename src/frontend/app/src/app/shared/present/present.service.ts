import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Observable, map, tap } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { isBoardHotkey } from '../keyboard.util';
import { ShortcutId, shortcutOf } from '../shortcuts/shortcuts';
import { HasPresentation, PRESENT_SHOW_DEFAULT, PresentFrame, PresentShow, buildFrame } from './present-frame';
import { setPresentScores } from './present-scores';
import { PresentLink, ScreenLink, WindowLink } from './present-link';

/** Kopplung je Browser-Reiter, damit sie ein Neuladen übersteht. */
const LINK_KEY = 'rookhub_present';
/** Zuletzt gewählte Schalter „Publikum sieht“. */
const SHOW_KEY = 'rookhub_present_show';
interface SavedLink { window?: string; screen?: string; scoring?: boolean }

/** Seite fürs Publikum; das zweite Fenster bekommt seine Kennung im Anker. */
export const PRESENT_PATH = '/present';

/**
 * Präsentation: zeigt dem Publikum das Brett der offenen Seite. Die Seite im `router-outlet` sagt über
 * {@link HasPresentation}, was auf ihrem Brett steht; der Dienst fragt sie ab und schickt nur Änderungen.
 */
@Injectable({ providedIn: 'root' })
export class PresentService {
  static readonly TickMs = 150;
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly zone = inject(NgZone);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Die Seite im `router-outlet`; setzt die App-Hülle. */
  page: unknown = null;

  readonly link = signal<PresentLink | null>(null);
  readonly frozen = signal(false);
  readonly show = signal<PresentShow>({ ...PRESENT_SHOW_DEFAULT, ...read<Partial<PresentShow>>(localStorage, SHOW_KEY) });
  /** Aufgaben trotz Präsentation werten? */
  readonly scoring = signal(false);
  /** Das Bild, das das Publikum gerade sieht. */
  readonly frame = signal<PresentFrame | null>(null);
  /** Aufgabe, deren Lösung das Publikum noch nicht sieht. */
  readonly hidden = signal<string | null>(null);
  /** Steht auf der Seite eine Aufgabe, ob aufgelöst oder nicht? */
  readonly inTask = signal(false);
  /** Zählt diese Aufgabe in jedem Fall? */
  readonly counted = signal(false);
  /** Zeigt die offene Seite ein Brett, das sich präsentieren lässt? */
  readonly hasBoard = signal(false);
  private released: string | null = null;
  private timer?: ReturnType<typeof setInterval>;

  constructor() { inject(DestroyRef).onDestroy(() => clearInterval(this.timer)); }

  /** Nach dem Neuladen weitermachen. */
  resume(): void {
    const saved = read<SavedLink>(sessionStorage, LINK_KEY);
    if (!saved || this.link()) return;
    this.scoring.set(!!saved.scoring);
    if (saved.window) this.begin(new WindowLink(saved.window, () => this.lost('present.windowGone')));
    else if (saved.screen) this.begin(new ScreenLink(saved.screen, this.http, () => this.lost('present.screenGone')));
  }

  /** Zweites Fenster öffnen; `false` = der Browser hat es verhindert. */
  openWindow(): boolean {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    if (!window.open(`${PRESENT_PATH}#w=${id}`, 'rookhub-present', 'popup,width=960,height=720')) return false;
    this.start({ window: id }, new WindowLink(id, () => this.lost('present.windowGone'), WindowLink.OpenMs));
    return true;
  }

  /** Einen anderen Bildschirm über seinen Code verbinden. */
  pair(code: string): Observable<void> {
    return this.http.post<{ key: string }>('/api/presentations/pair', { code: code.replace(/\s/g, '') }).pipe(
      tap(({ key }) => this.start({ screen: key }, new ScreenLink(key, this.http, () => this.lost('present.screenGone')))),
      map(() => undefined));
  }

  stop(): void {
    this.link()?.close();
    this.end();
  }

  setShow(patch: Partial<PresentShow>): void {
    this.show.update(s => ({ ...s, ...patch }));
    write(localStorage, SHOW_KEY, this.show());
    this.tick();
  }

  setScoring(on: boolean): void {
    this.scoring.set(on);
    setPresentScores(!this.link() || on);
    const saved = read<SavedLink>(sessionStorage, LINK_KEY);
    if (saved) write(sessionStorage, LINK_KEY, { ...saved, scoring: on });
  }

  toggleFrozen(): void { this.frozen.update(f => !f); this.tick(); }

  /** Dem Publikum die Lösung der offenen Aufgabe zeigen. Bei der nächsten Aufgabe ist sie wieder verdeckt. */
  release(): void { this.released = this.hidden(); this.tick(); }

  async open(): Promise<void> {
    if (this.link() || this.dialog.openDialogs.length) return;
    const { PresentDialogComponent } = await import('./present-dialog.component');
    this.dialog.open(PresentDialogComponent, { width: '440px', maxWidth: '94vw', autoFocus: 'dialog' });
  }

  shortcuts(): ShortcutId[] { return this.link() ? ['freeze'] : ['present']; }

  onKey(e: KeyboardEvent): void {
    const id = shortcutOf(e);
    if ((id !== 'present' && id !== 'freeze') || !this.shortcuts().includes(id) || e.repeat || !isBoardHotkey(e)) return;
    e.preventDefault();
    if (id === 'present') void this.open(); else this.toggleFrozen();
  }

  private start(saved: SavedLink, link: PresentLink): void {
    this.link()?.close();
    this.scoring.set(false);
    write(sessionStorage, LINK_KEY, saved);
    this.begin(link);
  }

  private begin(link: PresentLink): void {
    this.link.set(link);
    setPresentScores(this.scoring());
    this.frozen.set(false);
    this.frame.set(null);
    this.released = null;
    this.tick();
    clearInterval(this.timer);
    this.zone.runOutsideAngular(() => this.timer = setInterval(() => this.tick(), PresentService.TickMs));
  }

  private tick(): void {
    const link = this.link();
    if (!link) return;
    const view = (this.page as Partial<HasPresentation> | null)?.presentView?.() ?? null;
    this.hasBoard.set(!!view);
    this.inTask.set(!!view?.task);
    this.counted.set(!!view?.task?.counted);
    this.hidden.set(view?.task && view.task.key !== this.released ? view.task.key : null);
    if (!view || this.frozen()) return;
    const frame = buildFrame(view, this.show(), this.released, white => this.translate.instant(white ? 'common.whiteToMove' : 'common.blackToMove'));
    if (!frame || JSON.stringify(frame) === JSON.stringify(this.frame())) return;
    this.frame.set(frame);
    link.send(frame);
  }

  private lost(message: string): void {
    this.end();
    this.snackbar.warn(this.translate.instant(message));
  }

  private end(): void {
    clearInterval(this.timer);
    this.link.set(null);
    setPresentScores(true);
    this.frame.set(null);
    this.frozen.set(false);
    this.hidden.set(null);
    this.inTask.set(false);
    try { sessionStorage.removeItem(LINK_KEY); } catch { /* gesperrt */ }
  }
}

function read<T>(store: Storage, key: string): T | null {
  try { return JSON.parse(store.getItem(key) ?? 'null') as T | null; } catch { return null; }
}

function write(store: Storage, key: string, value: unknown): void {
  try { store.setItem(key, JSON.stringify(value)); } catch { /* gesperrt: gilt bis zum Neuladen */ }
}
