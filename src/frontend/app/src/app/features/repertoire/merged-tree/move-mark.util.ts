import type { MergedTreeResult } from '../../../core/repertoire.service';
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
export function moveMarks(result: Pick<MergedTreeResult, 'moves' | 'repertoires'> | null | undefined): ReadonlyMap<string, MoveMark> {
  const names = new Map(result?.repertoires.map(r => [r.id, r.name]));
  return new Map((result?.moves ?? []).filter(m => m.marks?.length).map(({ san, marks }) => {
    const signs = distinct(marks!.map(m => m.sign)), evaluations = distinct(marks!.map(m => m.evaluation));
    const divided = signs.length > 1 || evaluations.length > 1;
    return [canonSan(san), {
      sign: divided ? null : signs[0] ?? null,
      evaluation: divided ? null : evaluations[0] ?? null,
      split: divided ? marks!.map(m => ({
        text: [m.sign, m.evaluation].filter(Boolean).join(' '), repertoires: m.repertoireIds.map(id => names.get(id) ?? '').join(', '),
      })) : [],
    }];
  }));
}

function distinct(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => !!v))];
}
