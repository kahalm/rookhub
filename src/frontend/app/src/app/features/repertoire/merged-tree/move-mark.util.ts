import type { PositionMark } from '../../../core/repertoire.service';
import { canonSan } from '../repertoire-tree-arrows.util';

/** Zeichen an einem Zug der Liste. */
export interface MoveMark {
  /** „!“, „?!“ …, wenn alle Repertoires mit einem Zugzeichen dasselbe schreiben. */
  sign: string | null;
  /** „±“, „=“ …; auch sie fehlt, sobald die Urteile auseinandergehen. */
  evaluation: string | null;
  /** Gehen die Urteile auseinander: wer was schreibt. Sonst leer. */
  split: readonly { text: string; repertoires: string }[];
}

/** Je Zug (`canonSan`) sein Zeichen. Zugzeichen und Bewertung ergänzen sich; ein Repertoire ohne Zeichen urteilt nicht. */
export function moveMarks(marks: readonly PositionMark[]): ReadonlyMap<string, MoveMark> {
  const bySan = new Map<string, PositionMark[]>();
  for (const m of marks) bySan.set(canonSan(m.san), [...(bySan.get(canonSan(m.san)) ?? []), m]);
  return new Map([...bySan].map(([san, list]) => {
    const signs = distinct(list.map(m => m.sign)), evaluations = distinct(list.map(m => m.evaluation));
    const divided = signs.length > 1 || evaluations.length > 1;
    return [san, {
      sign: divided ? null : signs[0] ?? null,
      evaluation: divided ? null : evaluations[0] ?? null,
      split: divided ? list.map(m => ({ text: [m.sign, m.evaluation].filter(Boolean).join(' '), repertoires: m.repertoires.join(', ') })) : [],
    }];
  }));
}

function distinct(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => !!v))];
}
