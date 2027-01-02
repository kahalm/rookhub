import { lineStudyKey } from './line-study.service';

/** Dieselben festen Werte wie `LineStudyKeyTests` am Server: rechnen beide verschieden, findet die Partie ihre Analyse nicht mehr. */
describe('lineStudyKey', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  for (const [fen, ucis, key] of [
    [start, '', 'g:feb322200a003713:0'],
    [start, 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1', 'g:d1f777c1c19e73e4:7'],
    ['  4k3/P7/8/8/8/8/8/4K3 w - - 5 40 ', 'a7a8q', 'g:9cbe56a876b5760e:1'],
  ]) {
    it(`${ucis.split(' ').filter(Boolean).length} Züge: ${key}`, () => expect(lineStudyKey(fen, ucis.split(' ').filter(Boolean))).toBe(key));
  }
});
