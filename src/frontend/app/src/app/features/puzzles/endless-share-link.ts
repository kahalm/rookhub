import { EndlessConfig } from './endless-storage.service';
import { clampTimeIncrement, clampTimeLimit, normalizeIncrementMode } from './endless-prefetch.util';

/**
 * Endless-Lauf per Link teilen (1.087.0): der Link trägt die Einstellungen des Laufs als Query-Parameter, der Empfänger
 * landet im Start-Bildschirm mit genau diesen Werten (ein Klick startet). Kein Server-Objekt — die Kette selbst würfelt
 * der Server je Lauf neu, beide bekommen also dieselben Bedingungen, nicht dieselben Puzzles.
 *
 * Format (Version 1, `ev=1`), Beispiel: `/puzzles/endless?ev=1&elo=1200&themes=fork,pin&depth=16`
 *  - `elo`      Start-Rating (klassisch: `startElo`; auf Zeit: `timedStartElo`)
 *  - `themes`   Themenfilter, kommagetrennt; fehlt = alle Themen (die eigenen gespeicherten gelten dann NICHT)
 *  - `time`     Lauf auf Zeit: Zeitlimit in Sekunden; fehlt = klassischer Lauf
 *  - `inc`      Lauf auf Zeit: Gutschrift je gelöstem Puzzle (Sekunden)
 *  - `incmode`  Lauf auf Zeit: `delay` = Bronstein-Delay (1.092.0); fehlt = feste Gutschrift
 *  - `depth`    Stockfish-Tiefe
 *  - `t1`/`t2`  klassisch: von Hand gesetzte Ketten-Schwellen; fehlt = automatisch (aus dem eigenen Verlauf)
 *  - `visualmode` Visualisierung (nur gesetzt, wenn nicht 0; liest `parseShareViewParams`)
 *
 * Ohne `ev` gilt das ältere Teil-Format (`?themes=`/`?tags=`, `?elo=`): nur das Genannte wird überschrieben.
 * Ungültige Werte fallen still weg (dann gilt der eigene gespeicherte Wert), nie ein Fehler.
 */
export const ENDLESS_SHARE_VERSION = 1;

const MAX_THEMES = 30;
const THEME_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_ELO = 4000;

/** Query-Parameter eines Teilen-Links für diese Konfiguration (Reihenfolge stabil, für Tests und lesbare Links). */
export function endlessShareParams(config: EndlessConfig, visualization = 0): Record<string, string> {
  const p: Record<string, string> = { ev: String(ENDLESS_SHARE_VERSION) };
  const timed = !!config.timed;
  const elo = timed ? config.timedStartElo : config.startElo;
  if (elo != null && Number.isFinite(elo) && elo > 0) p['elo'] = String(Math.round(elo));
  // „Schwächste Themen“ sind die des Absenders — der Link trägt die gerade eingetragenen Themen (die stehen dann im Feld).
  const themes = sanitizeThemes(config.themes);
  if (themes.length) p['themes'] = themes.join(',');
  if (timed) {
    p['time'] = String(clampTimeLimit(config.timeLimitSeconds));
    const inc = clampTimeIncrement(config.timeIncrementSeconds);
    p['inc'] = String(inc);
    if (normalizeIncrementMode(config.timeIncrementMode, inc) === 'delay') p['incmode'] = 'delay';
  }
  const depth = clampDepth(config.stockfishDepth);
  if (depth != null) p['depth'] = String(depth);
  if (!timed) {
    const t1 = positiveElo(config.fasttrackThreshold1), t2 = positiveElo(config.fasttrackThreshold2);
    if (t1 != null) p['t1'] = String(t1);
    if (t2 != null) p['t2'] = String(t2);
  }
  if (Number.isInteger(visualization) && visualization > 0 && visualization <= 4) p['visualmode'] = String(visualization);
  return p;
}

/** Vollständiger Teilen-Link (`origin` = z. B. `window.location.origin`). */
export function endlessShareUrl(origin: string, config: EndlessConfig, visualization = 0): string {
  const qs = Object.entries(endlessShareParams(config, visualization))
    // Kommas zwischen Themen bleiben lesbar (Angular liest sie wie %2C).
    .map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',')}`)
    .join('&');
  return `${origin}/puzzles/endless?${qs}`;
}

/** Ist das ein Teilen-Link im vollen Format (`ev=1`)? Unbekannte künftige Versionen werden wie Version 1 gelesen. */
export function isEndlessShareLink(get: (key: string) => string | null): boolean {
  const v = parseInt(get('ev') ?? '', 10);
  return Number.isFinite(v) && v >= 1;
}

/**
 * Konfiguration aus einem Teilen-Link (`ev=1`, Format siehe Dateikopf). Der Link beschreibt den Lauf VOLLSTÄNDIG: was
 * fehlt, wird auf „aus“/„automatisch“ gesetzt (keine Themen, klassisch, Schwellen automatisch, „schwächste Themen“ aus).
 * Ungültige Einzelwerte fehlen im Ergebnis (der eigene Wert bleibt).
 */
export function sharedConfigFromQuery(get: (key: string) => string | null): Partial<EndlessConfig> {
  const out: Partial<EndlessConfig> = {
    worstTags: false,
    themes: sanitizeThemes(get('themes') ?? get('tags')).join(' '),
    fasttrackThreshold1: undefined,
    fasttrackThreshold2: undefined,
  };
  const timeRaw = get('time');
  const time = timeRaw != null ? parseInt(timeRaw, 10) : NaN;
  out.timed = Number.isFinite(time) && time > 0;
  const elo = positiveElo(parseInt(get('elo') ?? '', 10));
  if (out.timed) {
    out.timeLimitSeconds = clampTimeLimit(time);
    const inc = get('inc');
    if (inc != null && inc !== '' && Number.isFinite(parseInt(inc, 10))) out.timeIncrementSeconds = clampTimeIncrement(parseInt(inc, 10));
    // Art der Gutschrift (1.092.0): fehlt im Link = feste Gutschrift (auch beim Empfänger, der Link beschreibt den Lauf).
    out.timeIncrementMode = get('incmode') === 'delay' ? 'delay' : 'bonus';
    if (elo != null) out.timedStartElo = elo;
  } else {
    if (elo != null) out.startElo = elo;
    const t1 = positiveElo(parseInt(get('t1') ?? '', 10)), t2 = positiveElo(parseInt(get('t2') ?? '', 10));
    if (t1 != null) out.fasttrackThreshold1 = t1;
    if (t2 != null) out.fasttrackThreshold2 = t2;
  }
  const depth = clampDepth(parseInt(get('depth') ?? '', 10));
  if (depth != null) out.stockfishDepth = depth;
  return out;
}

/** Themen-Schlüssel aus Text (Leerzeichen/Komma), nur gültige Zeichen, ohne Dopplung, höchstens {@link MAX_THEMES}. */
export function sanitizeThemes(raw: string | null | undefined): string[] {
  const list = (raw ?? '').split(/[,\s]+/).map(t => t.trim()).filter(t => THEME_KEY.test(t));
  return [...new Set(list)].slice(0, MAX_THEMES);
}

function positiveElo(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v <= 0) return null;
  return Math.min(MAX_ELO, Math.round(v));
}

function clampDepth(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.min(24, Math.max(1, Math.round(v)));
}

/** Rückmeldung fürs Teilen (Snackbar), als schmale Schnittstelle — testbar ohne Material. */
export interface EndlessShareFeedback {
  copied(): void;
  /** Kopieren gescheitert: der Link selbst steht in der Meldung (zum Abschreiben/Markieren). */
  failed(url: string): void;
}

/**
 * Link teilen wie die übrigen Teilen-Knöpfe (`GameActionsService.shareLink`): am Handy (grobes Zeigegerät UND
 * Teilen-Blatt vorhanden) über das Teilen-Blatt, sonst in die Zwischenablage. Abbruch des Blatts = nichts;
 * scheitert es anders, wird kopiert.
 */
export function shareEndlessLink(url: string, title: string, feedback: EndlessShareFeedback,
  nav: Navigator = navigator, win: Window = window): Promise<void> {
  const copy = () => (nav.clipboard?.writeText(url) ?? Promise.reject(new Error('no clipboard')))
    .then(() => feedback.copied(), () => feedback.failed(url));
  if (typeof nav.share !== 'function' || !win.matchMedia?.('(pointer: coarse)').matches) return copy();
  return nav.share({ title, url }).catch((e: unknown) => {
    if ((e as { name?: string } | null)?.name !== 'AbortError') return copy();
    return undefined;
  });
}
