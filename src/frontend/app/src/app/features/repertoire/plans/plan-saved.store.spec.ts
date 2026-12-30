import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { PlanSavedStore } from './plan-saved.store';
import { savedRule } from './plan-rules-view.component.spec';

describe('PlanSavedStore', () => {
  let http: HttpTestingController;
  let store: PlanSavedStore;
  let snackbar: jasmine.SpyObj<SnackbarService>;
  const URL = '/api/repertoires/7/plans/rules';

  beforeEach(() => {
    snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['warn']);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), PlanSavedStore,
        { provide: SnackbarService, useValue: snackbar }],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(PlanSavedStore);
  });
  afterEach(() => http.verify());

  function load(items = [savedRule({})]) {
    store.load(7, 'Kapitel');
    http.expectOne(r => r.url === URL && r.params.get('chapter') === 'Kapitel').flush(items);
  }

  it('lädt die Regeln des Kapitels und teilt sie in übernommen und verworfen', () => {
    load([savedRule({ id: 1 }), savedRule({ id: 2, key: 'r|Nc3|Nf6', dismissed: true })]);
    expect(store.kept().map(i => i.id)).toEqual([1]);
    expect(store.dismissed().map(i => i.id)).toEqual([2]);
    expect(store.isKept('w|f8|Be7|o:Nc3|+')).toBeTrue();
    expect(store.isDismissed('r|Nc3|Nf6')).toBeTrue();
    expect(store.get('x')).toBeNull();
  });

  it('beim Kapitelwechsel stehen die alten Regeln sofort nicht mehr da, eine verspätete Antwort zählt nicht', () => {
    load();
    store.load(7, 'Anderes');
    expect(store.items()).toEqual([]);
    store.load(7, 'Drittes');
    const [old, current] = http.match(r => r.url === URL);
    current.flush([]);
    old.flush([savedRule({})]);
    expect(store.items()).toEqual([]);
  });

  it('Übernehmen legt an; Verwerfen ändert dieselbe Regel und nennt Wortlaut und Notiz nicht (der Server behält sie)', () => {
    load([]);
    store.keep('k');
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ chapter: 'Kapitel', key: 'k', dismissed: false });
    expect(store.busy().has('k')).toBeTrue();
    put.flush(savedRule({ id: 5, key: 'k', text: 'meins', note: 'n' }));
    expect(store.busy().size).toBe(0);
    expect(store.kept().map(i => i.id)).toEqual([5]);

    store.dismiss('k');
    const again = http.expectOne({ method: 'PUT', url: URL });
    expect(again.request.body).toEqual({ chapter: 'Kapitel', key: 'k', dismissed: true });
    again.flush(savedRule({ id: 5, key: 'k', dismissed: true, text: 'meins', note: 'n' }));
    expect(store.items().length).toBe(1);
    expect(store.isDismissed('k')).toBeTrue();
  });

  it('Umformulieren: nur genannte Felder gehen hinaus, null löscht (leerer Text), danach läuft der Abschluss', () => {
    load([savedRule({ id: 5, key: 'k', text: 'alt', note: 'bleibt' })]);
    const done = jasmine.createSpy('done');
    store.save('k', { text: null }, done);
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ chapter: 'Kapitel', key: 'k', dismissed: false, text: '' });
    put.flush(savedRule({ id: 5, key: 'k', note: 'bleibt' }));
    expect(done).toHaveBeenCalled();
  });

  it('Lösen nimmt die Regel aus der Liste', () => {
    const item = savedRule({ id: 5 });
    load([item]);
    store.release(item);
    http.expectOne({ method: 'DELETE', url: URL + '/5' }).flush(null);
    expect(store.items()).toEqual([]);
  });

  it('Fehler: Meldung, die Liste bleibt, der Abschluss läuft nicht', () => {
    const item = savedRule({ id: 5 });
    load([item]);
    const done = jasmine.createSpy('done');
    store.save(item.key, { note: 'x' }, done);
    http.expectOne({ method: 'PUT', url: URL }).flush({ message: 'Note is too long.' }, { status: 400, statusText: 'x' });
    store.release(item);
    http.expectOne({ method: 'DELETE', url: URL + '/5' }).flush({}, { status: 500, statusText: 'x' });
    expect(snackbar.warn).toHaveBeenCalledTimes(2);
    expect(done).not.toHaveBeenCalled();
    expect(store.items()).toEqual([item]);
    expect(store.busy().size).toBe(0);
  });

  it('ohne geladene Regeln ist alles gesperrt; Ladefehler steht da, „Wiederholen“ gibt frei', () => {
    const item = savedRule({ id: 5 });
    store.load(7, 'Kapitel');
    expect([store.ready(), store.locked(item.key)]).toEqual([false, true]);
    store.keep(item.key);
    http.expectOne(r => r.url === URL && r.method === 'GET').flush({}, { status: 500, statusText: 'x' });
    expect([store.ready(), store.loadError() !== null]).toEqual([false, true]);
    store.dismiss(item.key);
    store.release(item);
    http.expectNone(() => true);   // nichts davon geht hinaus

    store.reload();
    expect(store.loadError()).toBeNull();
    http.expectOne(r => r.url === URL).flush([item]);
    expect([store.ready(), store.locked(item.key)]).toEqual([true, false]);
  });

  it('eine verspätete Speicher-Antwort landet nicht im neuen Kapitel und sperrt dort nichts', () => {
    load([]);
    const done = jasmine.createSpy('done');
    store.save('k', { text: 'x' }, done);
    const put = http.expectOne({ method: 'PUT', url: URL });
    store.load(7, 'Anderes');
    http.expectOne(r => r.url === URL && r.params.get('chapter') === 'Anderes').flush([]);
    expect(store.locked('k')).toBeFalse();
    store.keep('k');
    const other = http.expectOne({ method: 'PUT', url: URL });
    expect(other.request.body.chapter).toBe('Anderes');
    put.flush(savedRule({ id: 5, key: 'k', text: 'x' }));
    expect(done).withContext('das Formular ist trotzdem fertig').toHaveBeenCalled();
    expect(store.items()).toEqual([]);
    expect(store.locked('k')).withContext('das eigene Speichern läuft noch').toBeTrue();
    other.flush(savedRule({ id: 6, key: 'k' }));
    expect(store.items().map(i => i.id)).toEqual([6]);
  });

  it('lädt dasselbe Kapitel beim Speichern neu, kommt die Liste danach noch einmal', () => {
    load([]);
    store.keep('k');
    const put = http.expectOne({ method: 'PUT', url: URL });
    store.load(7, 'Kapitel', true);
    http.expectOne(r => r.url === URL && r.params.get('variations') === 'true').flush([]);
    put.flush(savedRule({ id: 5, key: 'k' }));
    http.expectOne(r => r.url === URL && r.params.get('variations') === 'true').flush([savedRule({ id: 5, key: 'k' })]);
    expect(store.isKept('k')).toBeTrue();
  });
});
