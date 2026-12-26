import { moveMarks } from './move-mark.util';

describe('moveMarks', () => {
  it('ein Urteil steht am Zug, auch wenn andere Repertoires nichts dazu schreiben', () => {
    expect(moveMarks([{ san: 'Qc2', sign: '!', evaluation: '±', repertoires: ['A', 'B'] }]).get('Qc2'))
      .toEqual({ sign: '!', evaluation: '±', split: [] });
  });

  it('Zugzeichen und Bewertung ergänzen sich', () => {
    expect(moveMarks([{ san: 'Qc2', sign: '!', repertoires: ['A'] }, { san: 'Qc2', evaluation: '=', repertoires: ['B'] }]).get('Qc2'))
      .toEqual({ sign: '!', evaluation: '=', split: [] });
  });

  it('verschiedene Urteile: kein Zeichen, dafür wer was schreibt', () => {
    expect(moveMarks([{ san: 'Qc2', sign: '!', evaluation: '±', repertoires: ['A', 'C'] }, { san: 'Qc2', sign: '?!', repertoires: ['B'] }]).get('Qc2'))
      .toEqual({ sign: null, evaluation: null, split: [{ text: '! ±', repertoires: 'A, C' }, { text: '?!', repertoires: 'B' }] });
  });

  it('Rochade und Schach in jeder Schreibweise', () => {
    expect([...moveMarks([{ san: '0-0', sign: '!', repertoires: ['A'] }, { san: 'Bb5+', sign: '?', repertoires: ['A'] }]).keys()]).toEqual(['O-O', 'Bb5']);
  });
});
