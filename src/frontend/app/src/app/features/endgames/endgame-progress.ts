import { localStore, readJson, writeJson } from '../../core/local-json-store';
import { EndgameStage, EndgameTheme } from './endgame-themes';

/** Je Konto-Id (0 = ohne Konto) ein Eintrag, nur auf diesem Gerät; bleibt beim Abmelden, weil es keine Serverkopie gibt. */
const KEY_PREFIX = 'rookhub_endgames_';

export interface ThemeProgress {
  /** So oft matt gesetzt. */
  solved: number;
  /** Kleinster Abstand zum kürzesten Matt in Zügen, nur aus Partien ohne zurückgenommenen Zug. */
  best: number | null;
}

interface Stored { hard?: unknown; covered?: unknown; tip?: unknown; stages?: Record<string, unknown>; themes?: Record<string, { solved?: unknown; best?: unknown } | undefined>; }

export const NO_PROGRESS: ThemeProgress = { solved: 0, best: null };

const count = (v: unknown): number | null => typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

/** Fortschritt des Endspieltrainers im Browser. Schreibwege melden `false`, wenn nichts gespeichert wurde. */
export class EndgameProgress {
  private readonly key: string;

  constructor(userId: number | undefined) { this.key = `${KEY_PREFIX}${userId ?? 0}`; }

  of(theme: string): ThemeProgress {
    const t = this.read().themes?.[theme];
    const solved = count(t?.solved) ?? 0;
    return solved ? { solved, best: count(t?.best) } : NO_PROGRESS;
  }

  get hard(): boolean { return this.read().hard === true; }
  setHard(hard: boolean): boolean { return this.write({ ...this.read(), hard }); }

  /** Gesperrte Felder auf dem Brett zeigen. */
  get covered(): boolean { return this.read().covered === true; }
  setCovered(covered: boolean): boolean { return this.write({ ...this.read(), covered }); }

  get tip(): boolean { return this.read().tip === true; }
  setTip(tip: boolean): boolean { return this.write({ ...this.read(), tip }); }

  /** Zuletzt geübte Etappe eines Themas, sonst die erste. */
  stage(theme: EndgameTheme): EndgameStage | null { return theme.stages ? this.choice(theme.id, theme.stages) : null; }
  setStage(theme: EndgameTheme, stage: EndgameStage): boolean { return this.setChoice(theme.id, stage); }

  /** Zuletzt gewählte Möglichkeit unter einem Schlüssel, sonst die erste. */
  choice<T extends string>(key: string, options: readonly T[]): T {
    const last = this.read().stages?.[key];
    return options.find(o => o === last) ?? options[0];
  }
  setChoice(key: string, value: string): boolean {
    const all = this.read();
    return this.write({ ...all, stages: { ...all.stages, [key]: value } });
  }

  /** Übung geschafft: `over` = Züge über dem kürzesten Matt (beim Durchhalten: unter der besten Verteidigung), `null` = ohne Zahl. Mit Zurücknehmen zählt es als gelöst, nicht als Bestwert. */
  recordMate(theme: string, over: number | null, clean: boolean): { saved: boolean; newBest: boolean } {
    const before = this.of(theme);
    const newBest = clean && over !== null && (before.best === null || over < before.best);
    const all = this.read();
    const themes = { ...all.themes, [theme]: { solved: before.solved + 1, best: newBest ? over : before.best } };
    return { saved: this.write({ ...all, themes }), newBest };
  }

  private read(): Stored {
    const v = readJson<Stored>(localStore(), this.key);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  private write(v: Stored): boolean { return writeJson(localStore(), this.key, v); }
}
