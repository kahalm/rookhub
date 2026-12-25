import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth.service';
import { EBOOK_CALC_DEBOUNCE_MS, EBOOK_CALC_META_KEY, EBOOK_CALC_PREFIX, EbookCalcSyncService } from './ebook-calc-sync.service';

/** Ablage der Kalkulation am Gerät: voller Speicher, mehrere Konten, berichtigte Stellung. */
describe('EbookCalcSyncService (Ablage am Gerät)', () => {
  let auth: { isLoggedIn: boolean; isImpersonating?: boolean; currentUser?: { userId: number } };
  let http: HttpTestingController;
  let svc: EbookCalcSyncService;

  function setup(userId?: number): void {
    auth = { isLoggedIn: userId !== undefined, currentUser: userId === undefined ? undefined : { userId } };
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }] });
    http = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(EbookCalcSyncService);
  }
  const clear = () => Object.keys(localStorage).filter(k => k.startsWith(EBOOK_CALC_PREFIX)).forEach(k => localStorage.removeItem(k));
  const raw = (key: string) => localStorage.getItem(EBOOK_CALC_PREFIX + key);
  const meta = (userId: number) => JSON.parse(localStorage.getItem(`${EBOOK_CALC_META_KEY}.${userId}`) ?? '{}')['11'];
  const get = () => http.expectOne(r => r.method === 'GET');
  const put = () => http.expectOne(r => r.method === 'PUT');
  const noContent = { status: 204, statusText: 'No Content' };
  beforeEach(clear);
  afterEach(() => { http.verify(); clear(); });

  /** Ab jetzt passt nichts mehr auf das Gerät. */
  const fill = () => spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');

  it('Speicher voll: der Kontostand und der neue Zug gelten, hinauf geht nie der alte Gerätestand', fakeAsync(() => {
    localStorage.setItem(`${EBOOK_CALC_PREFIX}5.11`, 'ALT');
    localStorage.setItem(`${EBOOK_CALC_META_KEY}.5`, JSON.stringify({ 11: { at: 10, ebookId: 3, dirty: false, base: 10 } }));
    setup(5);
    const full = fill();
    let shown: string | null = null;
    svc.fetch(3, 11).subscribe(t => shown = t);
    get().flush({ tree: 'KONTO', at: 50 });
    expect(shown!).toBe('KONTO');
    expect(svc.local(11)).toBe('KONTO');

    expect(svc.save(3, 11, 'KONTO+1')).toBeFalse();   // der Hinweis bleibt
    tick(EBOOK_CALC_DEBOUNCE_MS);
    const first = put();
    expect(first.request.body).toEqual({ tree: 'KONTO+1', at: jasmine.any(Number), base: 50 });
    first.flush({ tree: 'KONTO+1', at: 60 });
    expect(raw('5.11')).toBe('ALT');                   // Baum und Angaben am Gerät bleiben ein Paar
    expect(meta(5)).toEqual({ at: 10, ebookId: 3, dirty: false, base: 10 });

    full.and.callThrough();
    expect(svc.save(3, 11, 'KONTO+2')).toBeTrue();
    expect(raw('5.11')).toBe('KONTO+2');
    expect(meta(5)).toEqual(jasmine.objectContaining({ dirty: true, base: 60 }));
    tick(EBOOK_CALC_DEBOUNCE_MS);
    put().flush({ tree: 'KONTO+2', at: 70 });
  }));

  it('nur die Angaben passen nicht mehr: auch der Baum bleibt der alte', () => {
    localStorage.setItem(`${EBOOK_CALC_PREFIX}5.11`, 'ALT');
    setup(5);
    const original = Storage.prototype.setItem;
    spyOn(Storage.prototype, 'setItem').and.callFake(function (this: Storage, k: string, v: string) {
      if (k.startsWith(EBOOK_CALC_META_KEY)) throw new Error('QuotaExceededError');
      original.call(this, k, v);
    });
    expect(svc.save(3, 11, 'NEU')).toBeFalse();
    expect(raw('5.11')).toBe('ALT');
    expect(svc.local(11)).toBe('NEU');
  });

  it('Kontowechsel ohne Räumen: fremde Stände werden weder gezeigt noch hochgeladen und gelten nach der Rückkehr wieder', fakeAsync(() => {
    setup(1);
    svc.fetch(3, 11).subscribe();
    get().flush({ tree: 'EINS', at: 50 });
    svc.save(3, 11, 'EINS+');                           // noch nicht hochgeladen

    auth.currentUser = { userId: 2 }; auth.isImpersonating = true;
    expect(svc.local(11)).toBeNull();
    svc.fetch(3, 11).subscribe(t => expect(t).toBeNull());
    get().flush(null, noContent);
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectNone(r => r.method !== 'GET');
    svc.save(3, 11, 'ZWEI');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    const two = put();
    expect(two.request.body).toEqual(jasmine.objectContaining({ tree: 'ZWEI', base: -1 }));
    two.flush({ tree: 'ZWEI', at: 60 });

    auth.currentUser = { userId: 1 }; auth.isImpersonating = false;
    expect(svc.local(11)).toBe('EINS+');
    svc.fetch(3, 11).subscribe();
    get().flush({ tree: 'EINS', at: 50 });
    const one = put();
    expect(one.request.body).toEqual(jasmine.objectContaining({ tree: 'EINS+', base: 50 }));
    one.flush({ tree: 'EINS+', at: 70 });
    expect(raw('2.11')).toBe('ZWEI');
  }));

  it('Gesichertes, zu dem das Konto keinen Stand mehr hat, bleibt sichtbar, geht aber nicht von selbst hoch', () => {
    localStorage.setItem(`${EBOOK_CALC_PREFIX}5.11`, 'GESICHERT');
    localStorage.setItem(`${EBOOK_CALC_META_KEY}.5`, JSON.stringify({ 11: { at: 10, ebookId: 3, dirty: false, base: 10 } }));
    setup(5);
    svc.fetch(3, 11).subscribe(t => expect(t).toBeNull());
    get().flush(null, noContent);
    expect(svc.local(11)).toBe('GESICHERT');
  });

  it('Stand ohne Konto: beim Einsteigen unberührt, nach der eigenen Anmeldung übernommen', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, 'GAST');
    setup(2);
    auth.isImpersonating = true;
    expect(svc.local(11)).toBeNull();
    svc.fetch(3, 11).subscribe();
    get().flush(null, noContent);
    expect(raw('11')).toBe('GAST');

    auth.isImpersonating = false; auth.currentUser = { userId: 1 };
    svc.fetch(3, 11).subscribe();
    get().flush({ tree: 'KONTO', at: 9 });
    const up = put();
    expect(up.request.body).toEqual(jasmine.objectContaining({ tree: 'GAST', base: -1 }));
    up.flush({ tree: 'BEIDE', at: 10, merged: true });
    expect([raw('11'), raw('1.11'), svc.local(11)]).toEqual([null, 'BEIDE', 'BEIDE']);
  });

  it('Start: auch Ungesichertes ohne Kontovermerk geht hoch', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, 'OFFLINE');
    localStorage.setItem(EBOOK_CALC_META_KEY, JSON.stringify({ 11: { at: 5, ebookId: 3, dirty: true } }));
    setup(1);
    const post = http.expectOne('/api/ebooks/calc/bulk');
    expect(post.request.body).toEqual([{ diagramId: 11, tree: 'OFFLINE', at: 5, base: -1 }]);
    post.flush({ saved: 1, items: [{ diagramId: 11, at: 6 }] });
    expect([raw('11'), raw('1.11'), meta(1).dirty]).toEqual([null, 'OFFLINE', false]);
  });

  const tree = (fen: string, uci: string) => JSON.stringify({ version: 1, startFen: fen, rootId: 0, nextId: 2, nodes: [
    { id: 0, parentId: null, san: '', uci: '', fen, childIds: [1] }, { id: 1, parentId: 0, san: uci, uci, fen: 'x', childIds: [] }] });
  const [before, after] = [tree('8/8/8/8/8/8/8/K6k w - - 0 1', 'a1a2'), tree('8/8/8/8/8/8/8/K6k b - - 0 1', 'h1h2')];

  it('berichtigte Stellung: der frühere Baum bleibt, bis das Konto ihn bestätigt, und kommt von dort zurück', fakeAsync(() => {
    localStorage.setItem(`${EBOOK_CALC_PREFIX}5.11`, before);
    localStorage.setItem(`${EBOOK_CALC_META_KEY}.5`, JSON.stringify({ 11: { at: 50, ebookId: 3, dirty: false, base: 50 } }));
    setup(5);
    svc.fetch(3, 11).subscribe();
    get().flush({ tree: before, at: 50 });
    svc.save(3, 11, after);
    expect(svc.earlier(11)).toEqual([before]);
    expect(meta(5).previous).toEqual([before]);
    tick(EBOOK_CALC_DEBOUNCE_MS);
    const up = put();
    expect(up.request.body).toEqual({ tree: after, at: jasmine.any(Number), base: 50, previous: [before] });
    up.flush({ tree: after, at: 60, previous: [before] });
    expect(meta(5).previous).toBeUndefined();
    expect(svc.earlier(11)).toEqual([before]);
  }));

  it('berichtigte Stellung als Gast: der frühere Baum bleibt am Gerät', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, before);
    setup();
    svc.save(3, 11, after);
    expect(svc.local(11)).toBe(after);
    expect(svc.earlier(11)).toEqual([before]);
  });
});
