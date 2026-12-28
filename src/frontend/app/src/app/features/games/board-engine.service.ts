import { Injectable, InjectionToken, OnDestroy, inject, signal } from '@angular/core';
import { ExternalEngineService } from '../analysis/external-engine.service';
import { LiveEngineSession } from './live-engine-session';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { storedEngineDepth, useStoredEngine } from './stored-engine';

/** „Engine an“, je Nutzer gemerkt (`SYNCED_UI_PREF_KEYS`), für alle Bretter mit diesem Baustein; Vorgabe aus. */
const ENGINE_KEY = 'rh.repertoire.treeEngine';

/** Der eine Schalter „Engine an“ für alle Bretter: aus dem Gesamtbaum in eine Linie gesprungen, bleibt sie, wie sie war. */
@Injectable({ providedIn: 'root' })
export class BoardEngineSwitch {
  readonly on = signal(readRaw(localStore(), ENGINE_KEY) === '1');
  toggle(): void {
    this.on.update(on => !on);
    writeRaw(localStore(), ENGINE_KEY, this.on() ? '1' : '0');
  }
}

/** Eigene Engine-Instanz der Seite; in Tests ersetzbar. */
export const BOARD_ENGINE_SESSION = new InjectionToken<() => LiveEngineSession>('BOARD_ENGINE_SESSION', {
  providedIn: 'root', factory: () => () => new LiveEngineSession(undefined, storedEngineDepth()),
});

/**
 * Engine zu einem Brett (Gesamtbaum, Leseansicht): dieselbe Live-Engine wie auf der Partieseite, für die Stellung auf dem Brett.
 * Züge gehören der Seite, die Nebenvariante der Sitzung bleibt leer. Sie rechnet nur, solange man sie sieht.
 */
@Injectable()
export class BoardEngineService implements OnDestroy {
  private readonly power = inject(BoardEngineSwitch);
  private readonly create = inject(BOARD_ENGINE_SESSION);
  private readonly engines = inject(ExternalEngineService);
  private visible = false;
  private fen = '';
  private readonly onVisibility = () => this.apply();

  readonly on = this.power.on.asReadonly();
  /** `null` = ausgeschaltet oder noch nie gezeigt. */
  readonly session = signal<LiveEngineSession | null>(null);

  constructor() { document.addEventListener('visibilitychange', this.onVisibility); }

  toggle(): void { this.power.toggle(); }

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
