import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../core/auth.service';
import { flushBeforeLogout } from '../../core/logout-flush';
import { EBOOK_CALC_DEBOUNCE_MS, EBOOK_CALC_META_KEY, EBOOK_CALC_PREFIX, EbookCalcSyncService } from './ebook-calc-sync.service';

/** Kalkulation: Laden gescheitert, noch unterwegs, oder ein anderes Gerät hat inzwischen gespeichert. */
describe('EbookCalcSyncService (Kontostand unbekannt oder geändert)', () => {
  const URL = '/api/ebooks/3/diagrams/11/calc';
  let http: HttpTestingController;
  let svc: EbookCalcSyncService;

  function setup(): void {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { isLoggedIn: true } }],
    });
    http = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(EbookCalcSyncService);
  }
  const clear = () => { localStorage.removeItem(EBOOK_CALC_PREFIX + 11); localStorage.removeItem(EBOOK_CALC_META_KEY); };
  const meta = () => JSON.parse(localStorage.getItem(EBOOK_CALC_META_KEY)!)['11'];
  beforeEach(clear);
  afterEach(() => { http.verify(); clear(); });

  it('Laden gescheitert: kein Speichern ins Konto, bevor es gelungen ist; dann mit dem unbekannten Kontostand', fakeAsync(() => {
    setup();
    svc.fetch(3, 11).subscribe();
    http.expectOne(r => r.method === 'GET').flush('', { status: 500, statusText: 'x' });
    svc.save(3, 11, 'NEU');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectNone(r => r.method === 'PUT');
    http.expectOne(r => r.method === 'GET').flush('', { status: 500, statusText: 'x' });   // erst wieder laden
    expect(svc.local(11)).toBe('NEU');
    expect(svc.unsynced().has(11)).toBeTrue();

    svc.retry(3, 11);
    http.expectOne(r => r.method === 'GET').flush({ tree: 'KONTO', at: 50 });
    const put = http.expectOne(r => r.method === 'PUT' && r.url === URL);
    expect(put.request.body).toEqual({ tree: 'NEU', at: jasmine.any(Number), base: -1 });
    const shown: [number, string][] = [];
    svc.replaced$.subscribe(r => shown.push([r.diagramId, r.tree]));
    put.flush({ tree: 'BEIDE', at: 99, merged: true });
    expect(shown).toEqual([[11, 'BEIDE']]);
    expect(svc.local(11)).toBe('BEIDE');
    expect(meta()).toEqual(jasmine.objectContaining({ base: 99, dirty: false }));
    expect(svc.unsynced().has(11)).toBeFalse();
  }));

  it('Laden noch unterwegs: die Pause allein speichert nichts ins Konto', fakeAsync(() => {
    setup();
    svc.fetch(3, 11).subscribe();
    const get = http.expectOne(r => r.method === 'GET');
    svc.save(3, 11, 'NEU');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectNone(r => r.method === 'PUT');
    get.flush(null, { status: 204, statusText: 'No Content' });
    const put = http.expectOne(r => r.method === 'PUT');
    expect(put.request.body.base).toBe(0);   // das Konto hatte keinen Stand
    put.flush({ tree: 'NEU', at: 5 });
    expect(meta().base).toBe(5);
  }));

  it('während des Speicherns weiter geändert: danach mit dem neuen Kontostand als Ausgang', fakeAsync(() => {
    setup();
    svc.fetch(3, 11).subscribe();
    http.expectOne(r => r.method === 'GET').flush({ tree: 'A', at: 7 });
    svc.save(3, 11, 'AB');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    const first = http.expectOne(r => r.method === 'PUT');
    expect(first.request.body.base).toBe(7);
    svc.save(3, 11, 'ABC');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectNone(r => r.method === 'PUT');   // nacheinander, nicht überholend
    first.flush({ tree: 'AB', at: 20 });
    const second = http.expectOne(r => r.method === 'PUT');
    expect(second.request.body).toEqual(jasmine.objectContaining({ tree: 'ABC', base: 20 }));
    second.flush({ tree: 'ABC', at: 21 });
    expect(meta().dirty).toBeFalse();
  }));

  it('Abmelden vor dem ersten Laden: geht mit unbekanntem Kontostand hoch', () => {
    setup();
    svc.save(3, 11, 'ARBEIT');
    flushBeforeLogout('tok');
    const post = http.expectOne('/api/ebooks/calc/bulk');
    expect(post.request.body).toEqual([{ diagramId: 11, tree: 'ARBEIT', at: jasmine.any(Number), base: -1 }]);
    post.flush({ saved: 1, items: [] });
  });

  it('Start: Ungesichertes geht hoch, ein zusammengeführter Stand kommt zurück, Unbeantwortetes bleibt ungesichert', () => {
    localStorage.setItem(EBOOK_CALC_PREFIX + 11, 'OFFLINE');
    localStorage.setItem(EBOOK_CALC_META_KEY, JSON.stringify({ 11: { at: 5, ebookId: 3, dirty: true }, 12: { at: 5, ebookId: 3, dirty: true } }));
    localStorage.setItem(EBOOK_CALC_PREFIX + 12, 'WEG');
    setup();
    http.expectOne('/api/ebooks/calc/bulk').flush({ saved: 1, items: [{ diagramId: 11, at: 60, merged: true, tree: 'BEIDE' }] });
    expect(svc.local(11)).toBe('BEIDE');
    expect(meta()).toEqual(jasmine.objectContaining({ base: 60, dirty: false }));
    expect(JSON.parse(localStorage.getItem(EBOOK_CALC_META_KEY)!)['12'].dirty).toBeTrue();
    localStorage.removeItem(EBOOK_CALC_PREFIX + 12);
  });

  it('nicht gespeichert (zu groß): der Gerätestand bleibt und gilt als ungesichert', fakeAsync(() => {
    setup();
    svc.fetch(3, 11).subscribe();
    http.expectOne(r => r.method === 'GET').flush({ tree: 'A', at: 7 });
    svc.save(3, 11, 'GROSS');
    tick(EBOOK_CALC_DEBOUNCE_MS);
    http.expectOne(r => r.method === 'PUT').flush({ tree: 'A', at: 7, rejected: true });
    expect(svc.local(11)).toBe('GROSS');
    expect(meta().dirty).toBeTrue();
    expect(svc.unsynced().has(11)).toBeTrue();
  }));

  it('ein anderer Tab hat gespeichert: das offene Brett bekommt dessen Stand', () => {
    setup();
    const shown: string[] = [];
    svc.replaced$.subscribe(r => shown.push(r.tree));
    window.dispatchEvent(new StorageEvent('storage', { key: EBOOK_CALC_PREFIX + 11, newValue: 'TAB2', storageArea: localStorage }));
    window.dispatchEvent(new StorageEvent('storage', { key: EBOOK_CALC_PREFIX + 11, newValue: null, storageArea: localStorage }));
    expect(shown).toEqual(['TAB2']);
  });
});
