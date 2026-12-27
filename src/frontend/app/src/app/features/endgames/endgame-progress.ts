import { localStore, readJson, writeJson } from '../../core/local-json-store';
import { EndgameStage, EndgameTheme } from './endgame-themes';

/** Je Konto-Id (0 = ohne Konto) ein Eintrag. Er bleibt beim Abmelden: für ein Konto ist er zugleich die Warteschlange zum Server. */
export const KEY_PREFIX = 'rookhub_endgames_';

export interface ThemeProgress {
  /** So oft matt gesetzt. */
  solved: number;
  /** Kleinster Abstand zum kürzesten Matt in Zügen, nur aus Partien ohne zurückgenommenen Zug. */
  best: number | null;
}

type Counts = Record<string, { solved?: unknown; best?: unknown } | undefined>;

export interface Stored {
  hard?: unknown; covered?: unknown; tip?: unknown; stages?: Record<string, unknown>;
  /** Zähler dieses Geräts. */
  themes?: Counts;
  /** Kennung dieses Geräts für dieses Konto. */
  device?: unknown;
  /** Letzter bekannter Stand aller anderen Geräte des Kontos. */
  others?: Counts;
  /** Hier geänderte Einstellungen, die das Konto noch nicht bestätigt hat → Nummer der Änderung. */
  pending?: unknown;
  /** Nummer der letzten Änderung einer Einstellung an diesem Gerät. */
  seq?: unknown;
  /** Höchste vom Konto bestätigte Nummer. */
  done?: unknown;
  /** Das Konto nimmt keine weiteren Geräte auf: die Zähler dieses Geräts stehen nur hier. */
  full?: unknown;
  /** Je Einstellung: so oft hat das Konto sie hier geändert ({@link EndgameProgress.takeArrived}). */
  arrived?: Record<string, number>;
}

/** Wo der Eintrag liegt. */
export interface EndgameArea { read(): Stored; write(v: Stored): boolean; }

export const NO_PROGRESS: ThemeProgress = { solved: 0, best: null };

const count = (v: unknown): number | null => typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
const progress = (all: Counts | undefined, key: string): ThemeProgress => {
  const solved = count(all?.[key]?.solved) ?? 0;
  return solved ? { solved, best: count(all![key]!.best) } : NO_PROGRESS;
};
const lower = (a: number | null, b: number | null): number | null => a === null ? b : b === null ? a : Math.min(a, b);

/** Eigene Felder des Eintrags; im Konto stehen sie neben den Auswahlen als `on`/`off`. */
const FLAGS = ['hard', 'covered', 'tip'] as const;
const isFlag = (key: string): key is typeof FLAGS[number] => (FLAGS as readonly string[]).includes(key);
const withSetting = (s: Stored, key: string, value: string): Stored =>
  isFlag(key) ? { ...s, [key]: value === 'on' } : { ...s, stages: { ...s.stages, [key]: value } };

function settingsOf(s: Stored): Record<string, string> {
  const out: Record<string, string> = {};
  // Ein Schalter unter den Auswahlen kam an, als diese Fassung ihn noch nicht kannte: er zählt als noch nicht übernommen.
  for (const [k, v] of Object.entries(s.stages ?? {})) if (typeof v === 'string' && !isFlag(k)) out[k] = v;
  for (const k of FLAGS) if (typeof s[k] === 'boolean') out[k] = s[k] ? 'on' : 'off';
  return out;
}
const pendingOf = (s: Stored, after = 0): Record<string, number> =>
  Object.fromEntries(Object.entries(s.pending ?? {}).filter(([, seq]) => (count(seq) ?? 0) > after)) as Record<string, number>;

export function storedArea(userId: number | undefined): EndgameArea {
  const key = `${KEY_PREFIX}${userId ?? 0}`;
  return {
    read: () => {
      const v = readJson<Stored>(localStore(), key);
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    },
    write: v => writeJson(localStore(), key, v),
  };
}

/** Fortschritt und Einstellungen des Endspieltrainers. Schreibwege melden `false`, wenn nichts gespeichert wurde. */
export class EndgameProgress {
  private seen: Record<string, number> | null = null;

  /** @param readOnly Angesehenes fremdes Konto: gelöste Übungen zählen nicht. */
  constructor(readonly userId: number | undefined, private readonly area: EndgameArea = storedArea(userId),
    private readonly changed: () => void = () => undefined, private readonly readOnly = false) {}

  of(theme: string): ThemeProgress {
    const all = this.area.read(), own = progress(all.themes, theme), others = progress(all.others, theme);
    const solved = own.solved + others.solved;
    return solved ? { solved, best: lower(own.best, others.best) } : NO_PROGRESS;
  }

  /** Kein Platz mehr für dieses Gerät im Konto ({@link Stored.full}). */
  get full(): boolean { return this.area.read().full === true; }

  get hard(): boolean { return this.area.read().hard === true; }
  setHard(hard: boolean): boolean { return this.set('hard', hard ? 'on' : 'off'); }

  /** Gesperrte Felder auf dem Brett zeigen. */
  get covered(): boolean { return this.area.read().covered === true; }
  setCovered(covered: boolean): boolean { return this.set('covered', covered ? 'on' : 'off'); }

  get tip(): boolean { return this.area.read().tip === true; }
  setTip(tip: boolean): boolean { return this.set('tip', tip ? 'on' : 'off'); }

  /** Zuletzt geübte Etappe eines Themas, sonst die erste. */
  stage(theme: EndgameTheme): EndgameStage | null { return theme.stages ? this.choice(theme.id, theme.stages) : null; }
  setStage(theme: EndgameTheme, stage: EndgameStage): boolean { return this.setChoice(theme.id, stage); }

  /** Zuletzt gewählte Möglichkeit unter einem Schlüssel, sonst die erste. */
  choice<T extends string>(key: string, options: readonly T[]): T {
    const last = this.area.read().stages?.[key];
    return options.find(o => o === last) ?? options[0];
  }
  setChoice(key: string, value: string): boolean { return this.set(key, value); }

  /**
   * Welche Einstellungen hat das Konto seit dem letzten Aufruf geändert? Nur die übernimmt eine offene Übung; was ein zweiter
   * Tab auf demselben Gerät wählt, soll ihr nicht dazwischenkommen. Beim ersten Aufruf gilt alles als neu.
   */
  takeArrived(): (key: string) => boolean {
    const before = this.seen, now = this.area.read().arrived ?? {};
    this.seen = now;
    return key => !before || before[key] !== now[key];
  }

  /** Übung geschafft: `over` = Züge über dem kürzesten Matt (beim Durchhalten: unter der besten Verteidigung), `null` = ohne Zahl. Mit Zurücknehmen zählt es als gelöst, nicht als Bestwert. */
  recordMate(theme: string, over: number | null, clean: boolean): { saved: boolean; newBest: boolean } {
    if (this.readOnly) return { saved: false, newBest: false };
    const all = this.area.read(), own = progress(all.themes, theme), before = this.of(theme).best;
    const counts = clean && over !== null;
    const next: ThemeProgress = { solved: own.solved + 1, best: counts ? lower(own.best, over) : own.best };
    const saved = this.area.write({ ...all, themes: { ...all.themes, [theme]: { ...next } } });
    this.changed();
    return { saved, newBest: counts && (before === null || over < before) };
  }

  private set(key: string, value: string): boolean {
    const all = withSetting(this.area.read(), key, value);
    if (this.userId) {
      const seq = (count(all.seq) ?? 0) + 1;
      all.seq = seq;
      all.pending = { ...pendingOf(all), [key]: seq };
    }
    const saved = this.area.write(all);
    this.changed();
    return saved;
  }
}

/** Antwort von `/api/endgames/progress`. */
export interface AccountState {
  own: Record<string, ThemeProgress>;
  others: Record<string, ThemeProgress>;
  settings: Record<string, string>;
  /** Höchste Änderungsnummer dieses Geräts, die das Konto verarbeitet hat. */
  seq: number;
  full: boolean;
}

export interface AccountUpload {
  deviceId: string;
  progress: Record<string, ThemeProgress>;
  /** Hier geändert, überschreibt das Konto; jede Nummer gilt dort nur einmal. */
  changed: Record<string, { value: string; seq: number }>;
  /** Hier vorhanden, füllt nur eine Lücke im Konto. */
  initial: Record<string, string>;
}

// Grenzen des Servers (EndgameProgressService): ein einziger ungültiger Eintrag wiese sonst den ganzen Abgleich ab.
const KEY_OK = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/, VALUE_OK = /^[ -~]{1,64}$/;
const MAX_SOLVED = 1_000_000, MAX_BEST = 1000;

/** Was dieses Gerät dem Konto meldet: Gesamtstände, kein Zuwachs, deshalb beliebig oft wiederholbar. `null` = noch ohne Gerätekennung. */
export function uploadOf(s: Stored): AccountUpload | null {
  if (typeof s.device !== 'string') return null;
  const out: AccountUpload = { deviceId: s.device, progress: {}, changed: {}, initial: {} }, pending = pendingOf(s);
  for (const key of Object.keys(s.themes ?? {})) {
    const { solved, best } = progress(s.themes, key);
    if (solved && KEY_OK.test(key)) out.progress[key] = { solved: Math.min(solved, MAX_SOLVED), best: best !== null && best <= MAX_BEST ? best : null };
  }
  for (const [key, value] of Object.entries(settingsOf(s))) {
    if (!KEY_OK.test(key) || !VALUE_OK.test(value)) continue;
    if (pending[key]) out.changed[key] = { value, seq: pending[key] }; else out.initial[key] = value;
  }
  return out;
}

/** Höchste Nummer, die das Konto diesem Gerät bestätigt hat. */
export const confirmedOf = (s: Stored): number => count(s.done) ?? 0;

/**
 * Antwort des Kontos einarbeiten. Was hier seit dem Absenden geändert wurde, bleibt und geht mit dem nächsten Abgleich hinaus.
 * @param before {@link confirmedOf} beim Absenden. Ist seither mehr bestätigt worden (zweiter Tab), als diese Antwort kennt, ist sie überholt: dann
 *   gelten nur ihre Zähler. Ohne den Vergleich bliebe ein Gerät stehen, dessen Nummer das Konto vergessen hat.
 */
export function mergeAccount(s: Stored, state: AccountState, before = confirmedOf(s)): Stored {
  const local = settingsOf(s), themes: Counts = { ...s.themes }, arrived = { ...s.arrived };
  const done = count(state.seq) ?? 0, pending = pendingOf(s, done);
  for (const key of Object.keys(state.own)) {
    const mine = progress(themes, key), known = progress(state.own, key);
    themes[key] = { solved: Math.max(mine.solved, known.solved), best: lower(mine.best, known.best) };
  }
  if (confirmedOf(s) > before && done < confirmedOf(s)) return { ...s, themes };
  let out: Stored = { ...s, themes, others: state.others, pending, done, seq: Math.max(count(s.seq) ?? 0, done), full: state.full === true };
  for (const [key, value] of Object.entries(state.settings)) {
    if (pending[key] || local[key] === value) continue;
    out = withSetting(out, key, value);
    arrived[key] = (arrived[key] ?? 0) + 1;
  }
  return { ...out, arrived };
}
