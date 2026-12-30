import type { MergedTreeMark, MergedTreeMove, MergedTreeRepertoire } from '../../../core/repertoire.service';
import { moveMarks } from './move-mark.util';

describe('moveMarks', () => {
  const repertoires = ['A', 'B', 'C'].map((name, i) => ({ id: i + 1, name })) as MergedTreeRepertoire[];
  const of = (san: string, marks?: MergedTreeMark[]) => moveMarks({ moves: [{ san, marks } as MergedTreeMove], repertoires });

  it('ein gemeinsames Urteil steht am Zug', () => {
    expect(of('Qc2', [{ sign: '!', evaluation: '±', repertoireIds: [1, 2] }]).get('Qc2')).toEqual({ sign: '!', evaluation: '±', split: [] });
  });

  it('Zugzeichen und Bewertung verschiedener Repertoires ergänzen sich', () => {
    expect(of('Qc2', [{ sign: '!', repertoireIds: [1] }, { evaluation: '=', repertoireIds: [2] }]).get('Qc2'))
      .toEqual({ sign: '!', evaluation: '=', split: [] });
  });

  it('verschiedene Urteile: kein Zeichen, dafür wer was schreibt', () => {
    expect(of('Qc2', [{ sign: '!', evaluation: '±', repertoireIds: [1, 3] }, { sign: '?!', repertoireIds: [2] }]).get('Qc2'))
      .toEqual({ sign: null, evaluation: null, split: [{ text: '! ±', repertoires: 'A, C' }, { text: '?!', repertoires: 'B' }] });
  });

  it('findet Züge ohne Schachzeichen; ohne Zeichen kein Eintrag', () => {
    expect([...of('Bb5+', [{ sign: '?', repertoireIds: [1] }]).keys()]).toEqual(['Bb5']);
    expect(of('Qc2').size + of('Qc2', []).size + moveMarks(null).size).toBe(0);
  });
});
