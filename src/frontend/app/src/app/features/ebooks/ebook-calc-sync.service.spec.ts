import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth.service';
import { flushBeforeLogout } from '../../core/logout-flush';
import { OfflineService } from '../../core/offline.service';
import { EBOOK_CALC_DEBOUNCE_MS, EBOOK_CALC_META_KEY, EBOOK_CALC_PREFIX, EbookCalcSyncService } from './ebook-calc-sync.service';

/** E-Book-Kalkulation im Konto (1.019.0): vorher nur lokal und beim Abmelden weg. */
describe('EbookCalcSyncService', () => {
  let auth: { isLoggedIn: boolean; currentUser?: { userId: number } };
  let http: HttpTestingController;
  let svc: EbookCalcSyncService;

  function setup(loggedIn: boolean): void {
    auth = { isLoggedIn: loggedIn };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }],
    });
    http = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(EbookCalcSyncService);
  }

  const clear = () => { localStorage.removeItem(EBOOK_CALC_PREFIX + 11); localStorage.removeItem(EBOOK_CALC_META_KEY); };
  beforeEach(clear);
  afterEach(() => { http.verify(); clear(); });

  it('Kontostand gilt beim Öffnen, wenn hier nichts Ungesichertes liegt', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, 'LOKAL');
    localStorage.setItem(EBOOK_CALC_META_KEY, JSON.stringify({ 11: { at: 10, ebookId: 3, dirty: false } }));   // im Konto gesichert
    setup(true);
    let got: string | null = 'x';
    svc.fetch(3, 11).subscribe(t => got = t);
    http.expectOne('/api/ebooks/3/diagrams/11/calc').flush({ tree: 'SERVER', at: 50 });
    expect(got).toBe('SERVER');
    expect(svc.local(11)).toBe('SERVER');
  });

  it('jüngerer ungesicherter Gerätestand geht hoch statt überschrieben zu werden', fakeAsync(() => {
    setup(true);
    svc.save(3, 11, 'NEU');                  // Upload erst nach der Pause
    let got: string | null = 'x';
    svc.fetch(3, 11).subscribe(t => got = t);
    http.expectOne(r => r.method === 'GET').flush({ tree: 'ALT', at: 1 });
    expect(got).toBeNull();
    expect(svc.local(11)).toBe('NEU');
    const put = http.expectOne(r => r.method === 'PUT' && r.url === '/api/ebooks/3/diagrams/11/calc');
    expect(put.request.body.tree).toBe('NEU');
    put.flush({ tree: 'NEU', at: put.request.body.at });
    tick(EBOOK_CALC_DEBOUNCE_MS);   // der gesammelte Upload hat nichts mehr zu tun
  }));

  it('speichert gesammelt nach der Pause; danach nichts mehr ungesichert', fakeAsync(() => {
    setup(true);
    svc.fetch(3, 11).subscribe();
    http.expectOne(r => r.method === 'GET').flush(null, { status: 204, statusText: 'No Content' });
    svc.save(3, 11, 'A');
    svc.save(3, 11, 'B');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    const put = http.expectOne(r => r.method === 'PUT');
    expect(put.request.body.tree).toBe('B');
    put.flush({ tree: 'B', at: put.request.body.at });
    expect(JSON.parse(localStorage.getItem(EBOOK_CALC_META_KEY)!)['11'].dirty).toBeFalse();
  }));

  it('vor dem Abmelden: Ungesichertes mit dem Token der endenden Sitzung, danach ist das Gerät geräumt', () => {
    setup(true);
    svc.save(3, 11, 'ARBEIT');
    flushBeforeLogout('tok-alt');
    const post = http.expectOne('/api/ebooks/calc/bulk');
    expect(post.request.headers.get('Authorization')).toBe('Bearer tok-alt');
    expect(post.request.body).toEqual([{ diagramId: 11, tree: 'ARBEIT', at: jasmine.any(Number), base: -1 }]);
    post.flush({ saved: 1 });
    TestBed.inject(OfflineService).clearOnLogout();
    expect(svc.local(11)).toBeNull();
    expect(localStorage.getItem(EBOOK_CALC_META_KEY)).toBeNull();
  });

  it('lokaler Stand ohne Vermerk (z. B. als Gast entstanden) geht hoch statt überschrieben zu werden', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, 'GAST');
    setup(true);
    svc.fetch(3, 11).subscribe(t => expect(t).toBeNull());
    http.expectOne(r => r.method === 'GET').flush({ tree: 'KONTO', at: 9 });
    const put = http.expectOne(r => r.method === 'PUT');
    expect(put.request.body).toEqual({ tree: 'GAST', at: jasmine.any(Number), base: -1 });
    put.flush({ tree: 'BEIDE', at: 10, merged: true });
    expect(svc.local(11)).toBe('BEIDE');
  });

  it('Antwort nach einem Kontowechsel wird nicht übernommen', () => {
    setup(true);
    auth.currentUser = { userId: 1 };
    svc.fetch(3, 11).subscribe(t => expect(t).toBeNull());
    auth.currentUser = { userId: 2 };
    http.expectOne(r => r.method === 'GET').flush({ tree: 'VON 1', at: 9 });
    expect(svc.local(11)).toBeNull();
  });

  it('Gast: nur lokal', fakeAsync(() => {
    setup(false);
    expect(svc.save(3, 11, 'G')).toBeTrue();
    svc.fetch(3, 11).subscribe();
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectNone(() => true);
    expect(svc.local(11)).toBe('G');
  }));
});
