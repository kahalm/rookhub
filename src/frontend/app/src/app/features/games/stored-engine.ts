import { ANALYSIS_DEPTH_KEY, ANALYSIS_PROVIDER_KEY } from '../analysis/analysis-settings';
import type { ExternalEngineService } from '../analysis/external-engine.service';
import type { LiveEngineSession } from './live-engine-session';

/** Dieselbe Tiefe wie am Analysebrett (dort gewählt und gemerkt), sonst 22. */
export function storedEngineDepth(): number {
  try {
    const d = parseInt(localStorage.getItem(ANALYSIS_DEPTH_KEY) || '', 10);
    return d >= 6 && d <= 50 ? d : 22;
  } catch { return 22; }
}

/**
 * Hat man am Analysebrett eine externe Engine gewählt (Lichess-Anbindung, z. B. die eigene Cloud-Engine), rechnet
 * auch hier sie — sonst Stockfish im Browser. Hintergrund-Engines bleiben außen vor (sie gehören den Aufträgen).
 * `active`: läuft die Sitzung noch, wenn die Liste der Engines da ist?
 */
export function useStoredEngine(session: LiveEngineSession, engines: ExternalEngineService, active: () => boolean): void {
  let stored: string | null = null;
  try { stored = localStorage.getItem(ANALYSIS_PROVIDER_KEY); } catch { /* kein Speicher → Browser */ }
  if (!stored || stored === 'wasm') return;
  engines.listEngines().subscribe({
    next: r => {
      const background = r.backgroundEngineIds ?? [];
      const info = r.engines.find(e => e.id === stored && !background.includes(e.id));
      if (info && active()) session.useRemote(info, (id, work) => engines.analyse(id, work));
    },
    error: () => { /* bleibt beim Browser */ },
  });
}
