import { localStore, readJson, writeJson } from '../../core/local-json-store';

/** Wie der Lern-Modus eine neue Linie beibringt (#88). Wandert mit dem Konto (`ui-prefs-sync`). */
export interface LearnSettings {
  /** Eigene Züge je Portion; 1 = Zug für Zug, wie es immer war. */
  size: number;
  /** Portionen möglichst gleich groß (9 bei 7 → 5 + 4) statt aufgefüllt (7 + 2). */
  even: boolean;
  /** So oft spielt man eine Portion (bei `size` 1 die Linie) selbst. */
  passes: number;
  /** Nach mehreren Portionen alles einmal am Stück. */
  whole: boolean;
  /** Erst dort beginnen, wo die Linie von schon gelernten abzweigt. */
  onlyNew: boolean;
  /** Gelesen wird im eigenen Tempo: eine Portion steht als Text da, bis man sie spielt; aus = der Trainer führt sie Zug für Zug vor. */
  read: boolean;
  /** Zweites Brett für Varianten ab dieser Fensterbreite in px; 0 = aus. Als Breite, weil die Einstellung am Konto hängt und für Handy und PC gilt. */
  secondBoard: number;
}

/** Zur Wahl: immer, Tablet hochkant, Tablet quer und PC, nur breite Bildschirme. */
export const SECOND_BOARD_WIDTHS: readonly number[] = [1, 600, 1100, 1600];
/** Ab hier steht das zweite Brett neben dem Text, darunter neben dem großen Brett. */
export const SECOND_BOARD_BESIDE = 1100;

export const LEARN_SETTINGS_KEY = 'rookhub_rep_train_learn';
export const LEARN_SIZE_MAX = 20;
export const LEARN_PASSES_MAX = 10;
export const DEFAULT_LEARN_SETTINGS: Readonly<LearnSettings> = { size: 1, even: true, passes: 3, whole: true, onlyNew: false, read: true, secondBoard: SECOND_BOARD_BESIDE };

function clampInt(v: unknown, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(1, Math.round(v))) : fallback;
}

export function readLearnSettings(): LearnSettings {
  const s = readJson<Partial<LearnSettings>>(localStore(), LEARN_SETTINGS_KEY);
  const d = DEFAULT_LEARN_SETTINGS;
  return {
    size: clampInt(s?.size, LEARN_SIZE_MAX, d.size),
    even: typeof s?.even === 'boolean' ? s.even : d.even,
    passes: clampInt(s?.passes, LEARN_PASSES_MAX, d.passes),
    whole: typeof s?.whole === 'boolean' ? s.whole : d.whole,
    onlyNew: typeof s?.onlyNew === 'boolean' ? s.onlyNew : d.onlyNew,
    read: typeof s?.read === 'boolean' ? s.read : d.read,
    secondBoard: s?.secondBoard === 0 || SECOND_BOARD_WIDTHS.includes(s?.secondBoard as number) ? s!.secondBoard! : d.secondBoard,
  };
}

export function saveLearnSettings(s: LearnSettings): void {
  writeJson(localStore(), LEARN_SETTINGS_KEY, s);
}

/** Ändert die Einstellung den Ablauf? Dann beginnt die laufende Linie von vorn. */
export function changesLearning(a: LearnSettings, b: LearnSettings): boolean {
  return JSON.stringify({ ...a, secondBoard: 0 }) !== JSON.stringify({ ...b, secondBoard: 0 });
}

/** `moves` eigene Züge auf Portionen von höchstens `size` verteilen; gleichmäßig unterscheiden sie sich um höchstens einen Zug. */
export function learnPortions(moves: number, size: number, even: boolean): number[] {
  if (moves <= 0) return [];
  const count = Math.ceil(moves / size);
  return Array.from({ length: count }, (_, i) => even
    ? Math.floor(moves / count) + (i < moves % count ? 1 : 0)
    : Math.min(size, moves - i * size));
}
