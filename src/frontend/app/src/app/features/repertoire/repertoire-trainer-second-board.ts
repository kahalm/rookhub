import { mediaSignal } from '../../shared/layout/wide-media';
import type { SecondBoard } from '../../shared/reading/reading-view.component';
import { SECOND_BOARD_BESIDE, SECOND_BOARD_WIDTHS } from './repertoire-learn-settings';

/** Passt das zweite Brett in dieses Fenster, und wohin? Die Einstellung ist eine Fensterbreite (`LearnSettings.secondBoard`). In einer Komponente anlegen. */
export class TrainerSecondBoard {
  private readonly wideFor = new Map(SECOND_BOARD_WIDTHS.map(w => [w, mediaSignal(`(min-width: ${w}px)`)]));

  constructor(private readonly setting: () => number) {}

  get on(): boolean { return !!this.wideFor.get(this.setting())?.(); }
  /** Neben dem Text, auf schmalen Fenstern neben dem großen Brett. */
  get place(): SecondBoard { return !this.on ? null : this.wideFor.get(SECOND_BOARD_BESIDE)!() ? 'beside' : 'pair'; }

  /** Einstellung für den Knopf unter dem Brett: aus, sonst die größte Breite, die hier noch passt. Auf breiteren Geräten bleibt es damit an. */
  get toggled(): number { return this.on ? 0 : [...this.wideFor].filter(([, wide]) => wide()).at(-1)?.[0] ?? 0; }
}
