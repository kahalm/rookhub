import { Injectable, InjectionToken, OnDestroy, inject, signal } from '@angular/core';
import { ExternalEngineService } from '../../analysis/external-engine.service';
import { LiveEngineSession } from '../../games/live-engine-session';
import { storedEngineDepth, useStoredEngine } from '../../games/stored-engine';

/** Eigene Engine-Instanz der Seite; in Tests ersetzbar. */
export const TREE_ENGINE_SESSION = new InjectionToken<() => LiveEngineSession>('TREE_ENGINE_SESSION', {
  providedIn: 'root', factory: () => () => new LiveEngineSession(undefined, storedEngineDepth()),
});

/**
 * Engine-Ansicht des Gesamtbaums: dieselbe Live-Engine wie auf der Partieseite, für die Stellung auf dem Brett. Eigene Züge
 * gehören hier dem Baum, die Nebenvariante der Sitzung bleibt leer. Sie rechnet nur, solange man sie sieht.
 */
@Injectable()
export class TreeEngineService implements OnDestroy {
  private readonly create = inject(TREE_ENGINE_SESSION);
  private readonly engines = inject(ExternalEngineService);
  private visible = false;
  private fen = '';
  private readonly onVisibility = () => this.apply();

  /** `null` = ausgeschaltet oder noch nie gezeigt. */
  readonly session = signal<LiveEngineSession | null>(null);

  constructor() { document.addEventListener('visibilitychange', this.onVisibility); }

  /** `visible` = die Leiste steht auf dem Bildschirm (am Handy nur in einem der Reiter). */
  show(fen: string, visible: boolean): void {
    this.fen = fen;
    this.visible = visible;
    this.apply();
  }

  /** Ausgeschaltet: der Kern gibt seinen Speicher frei. */
  release(): void {
    this.visible = false;
    this.session()?.destroy();
    this.session.set(null);
  }

  private apply(): void {
    const run = this.visible && !document.hidden;
    let session = this.session();
    if (!session) {
      if (!run) return;
      const created = session = this.create();
      this.session.set(created);
      useStoredEngine(created, this.engines, () => this.session() === created);
    }
    // Erst anhalten, dann die Stellung merken; beim Fortsetzen umgekehrt, sonst rechnete die alte kurz an.
    if (!run) session.setPaused(true);
    session.sync(-1, this.fen);
    if (run) session.setPaused(false);
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.release();
  }
}
