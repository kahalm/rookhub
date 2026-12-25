import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RepertoireTrainingService, LineReviewRequest, SrLevel } from './repertoire-training.service';
import { SnackbarService } from '../../core/snackbar.service';
import { OFFLINE_QUEUE_KEY, OfflineQueueService } from '../../core/offline-queue.service';
import { mergeChapterColorsFromServer, setChapterColorOverride, setChapterColorSink } from '../../shared/repertoire/repertoire-color.util';

describe('RepertoireTrainingService', () => {
  let service: RepertoireTrainingService;
  let httpMock: HttpTestingController;
  const warn = jasmine.createSpy('warn');

  beforeEach(() => {
    warn.calls.reset();
    TestBed.configureTestingModule({
      providers: [RepertoireTrainingService, provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }), { provide: SnackbarService, useValue: { warn } }],
    });
    service = TestBed.inject(RepertoireTrainingService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  describe('Kapitelfarbe lässt sich nicht im Konto speichern', () => {
    const KEY = 'rookhub_rep_train_chaptercolor_12';
    afterEach(() => { localStorage.removeItem(KEY); setChapterColorSink(null); });
    const fail = () => httpMock.expectOne(r => r.method === 'PUT' && r.url === '/api/repertoires/12/training/chapter-colors')
      .flush(null, { status: 500, statusText: 'x' });

    const PUT = (r: { method: string; url: string }) => r.method === 'PUT' && r.url === '/api/repertoires/12/training/chapter-colors';
    const queue = () => TestBed.inject(OfflineQueueService);
    afterEach(() => { queue().clear(); queue().ngOnDestroy(); });

    it('eigene Wahl vom Server abgelehnt: Meldung', () => {
      setChapterColorOverride(12, 'Caro', 'b', true);
      httpMock.expectOne(PUT).flush(null, { status: 403, statusText: 'x' });
      expect(warn).toHaveBeenCalledOnceWith('repertoire.lines.color.saveFailed');
      expect(queue().pendingCount()).toBe(0);
    });

    it('Server nicht erreichbar: vorgemerkt, und bis zum Nachsenden gewinnt die Wahl am Gerät', () => {
      setChapterColorOverride(12, 'Caro', 'b', true);
      fail();
      expect(warn).not.toHaveBeenCalled();
      expect(mergeChapterColorsFromServer(12, { Caro: 'w' })).toBeFalse();
      expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ Caro: 'b' });

      // Eine weitere Wahl stellt sich dahinter an: beide kommen in der Reihenfolge an, in der sie getroffen wurden.
      setChapterColorOverride(12, 'Slaw', 'w', true);
      httpMock.expectNone(PUT);
      expect(queue().pendingCount()).toBe(2);

      queue().clear();
      expect(mergeChapterColorsFromServer(12, { Caro: 'w', Slaw: 'w' })).toBeTrue();
    });

    it('überlappende PUTs: scheitert der ältere zuletzt, wird die jetzige Wahl vorgemerkt', () => {
      setChapterColorOverride(12, 'Caro', 'b', true);
      const first = httpMock.expectOne(PUT);
      setChapterColorOverride(12, 'Caro', 'w', true);
      httpMock.expectOne(r => PUT(r) && r.body.colors.Caro === 'w').flush(null);
      first.flush(null, { status: 504, statusText: 'x' });
      expect(JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY)!).map((r: { body: unknown }) => r.body)).toEqual([{ colors: { Caro: 'w' } }]);
    });

    it('Hochladen im Hintergrund und Festlegen durch die Seite: still', () => {
      localStorage.setItem(KEY, JSON.stringify({ Caro: 'b' }));
      mergeChapterColorsFromServer(12, null);
      fail();
      setChapterColorOverride(12, 'Caro', 'w');
      expect(queue().pendingCount()).toBe(2);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  it('getPgn lädt das kombinierte PGN als Text', () => {
    service.getPgn(12).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/pgn');
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('text');
    req.flush('1. e4 *');
  });

  it('getLineStates lädt die Linien-SR-Zustände', () => {
    service.getLineStates(12).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/lines');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('reviewLine POSTet die Bewertung an die line-review-Route', () => {
    const body: LineReviewRequest = { lineKey: 'l1', label: '1.e4', correct: true };
    service.reviewLine(12, body).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/line-review');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(body);
    req.flush({});
  });

  it('promote POSTet die Linien-Schlüssel', () => {
    service.promote(12, ['a', 'b']).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/promote');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ lineKeys: ['a', 'b'] });
    req.flush({ affected: 2 });
  });

  it('setLineOrder PUTet die Reihenfolge an die line-order-Route des Repertoires', () => {
    service.setLineOrder(12, 'mostTrained').subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/line-order');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ order: 'mostTrained' });
    req.flush(null);
  });

  it('setPaused POSTet lineKeys + paused', () => {
    service.setPaused(12, ['a'], true).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/pause');
    expect(req.request.body).toEqual({ lineKeys: ['a'], paused: true });
    req.flush({ affected: 1 });
  });

  it('makeDue POSTet lineKeys (leer = ganzer Kurs)', () => {
    service.makeDue(12, []).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/make-due');
    expect(req.request.body).toEqual({ lineKeys: [] });
    req.flush({ affected: 5 });
  });

  it('getConfig lädt die effektive Konfiguration', () => {
    service.getConfig(12).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/config');
    expect(req.request.method).toBe('GET');
    req.flush({ effective: [], user: [], repertoire: null, source: 'default' });
  });

  it('setRepertoireConfig PUTtet die Stufen (null löscht den Override)', () => {
    const levels: SrLevel[] = [{ value: 4, unit: 'h' }];
    service.setRepertoireConfig(12, levels).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/config');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ levels });
    req.flush(null);
  });

  it('getUserConfig lädt die globalen Nutzer-Intervalle', () => {
    service.getUserConfig().subscribe();
    const req = httpMock.expectOne('/api/repertoires/training/sr-config');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('reset löscht die Zustände', () => {
    service.reset(12).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/reset');
    expect(req.request.method).toBe('DELETE');
    req.flush({ deleted: 3 });
  });

  it('resetLines schickt genau die Linien des Kapitels', () => {
    service.resetLines(12, ['a', 'b']).subscribe();
    const req = httpMock.expectOne('/api/repertoires/12/training/reset-lines');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ lineKeys: ['a', 'b'] });
    req.flush({ deleted: 2 });
  });
});
