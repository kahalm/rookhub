import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LineStudyService, lineStudyKey } from './line-study.service';

describe('LineStudyService: Laden wartet auf ein laufendes Speichern derselben Partie', () => {
  let api: LineStudyService, http: HttpTestingController;
  const req = (gameKey: string) => ({ gameKey, startFen: '', title: null, tree: {}, current: -1 });
  const puts = () => http.match(r => r.method === 'PUT');
  const gets = () => http.match(r => r.method === 'GET');
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(LineStudyService);
    http = TestBed.inject(HttpTestingController);
  });

  it('auch auf ein zweites Speichern, das direkt auf das erste folgt; andere Partien warten nicht', () => {
    let read = false;
    api.save(req('g:a')).subscribe(() => api.save(req('g:a')).subscribe());
    api.get('g:a').subscribe(() => { read = true; });
    api.get('g:b').subscribe();
    expect(gets().map(r => r.request.params.get('key'))).toEqual(['g:b']);
    expect(api.saving('g:a')).toBeTrue();
    puts()[0].flush({});
    expect(gets().length).toBe(0);
    puts()[0].flush({});
    expect(api.saving('g:a')).toBeFalse();
    gets()[0].flush({});
    expect(read).toBeTrue();
  });

  it('ein gescheitertes Speichern hält das Laden nicht auf', () => {
    api.save(req('g:a')).subscribe({ error: () => undefined });
    api.get('g:a').subscribe();
    puts()[0].flush(null, { status: 500, statusText: 'x' });
    expect(gets().length).toBe(1);
  });
});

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
