import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { UserVideosPageComponent } from './user-videos-page.component';
import { UserVideoDownloadService } from './user-video-download.service';
import { uvItem } from './user-videos.testing';
import { expectWholeTileClickable } from '../../testing/tile-hit';

describe('UserVideosPageComponent', () => {
  let http: HttpTestingController;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  async function make(q: Record<string, string> = {}) {
    query = new BehaviorSubject(convertToParamMap(q));
    await TestBed.configureTestingModule({
      imports: [UserVideosPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({})), queryParamMap: query } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(UserVideosPageComponent);
    fixture.autoDetectChanges();
    return fixture;
  }

  afterEach(() => http.match(() => true));

  it('Leerzustand mit RepCheck-Hinweis, kein Ladefehler', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.empty-state')?.textContent).toContain('userVideos.emptyHint');
    el.style.cssText = 'display:block;width:1200px';
    const hint = el.querySelector<HTMLElement>('.empty-hint')!, box = hint.parentElement!.getBoundingClientRect(), r = hint.getBoundingClientRect();
    hint.style.width = '75ch';
    hint.style.maxWidth = 'none';
    expect(r.width).withContext('höchstens 75 Zeichen je Zeile').toBeLessThan(hint.getBoundingClientRect().width);
    expect(Math.abs((r.left - box.left) - (box.right - r.right))).withContext('mittig').toBeLessThan(1);
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('Ladefehler zeigt app-load-error statt Leerzustand', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush({ code: 'videos_not_configured' }, { status: 503, statusText: 'x' });
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();
    expect(fixture.componentInstance.notConfigured()).toBeTrue();
  });

  it('Liste nach Quelle → Kurs → Kapitel, Zeilen verlinken auf ?v=', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([
      uvItem({ id: 1, courseTitle: 'Najdorf', chapterNo: 1, chapterTitle: 'Basics', lessonTitle: 'Intro', durationSec: 90, sizeBytes: 2_000_000 }),
      uvItem({ id: 2, source: 'chessable', courseId: 'z', courseTitle: 'Endgames', lessonNo: 4 }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('.source-title')].map(h => h.textContent?.trim())).toEqual(['Chessly', 'Chessable']);
    expect(el.querySelector('.chapter-title')?.textContent).toContain('1. Basics');
    const links = [...el.querySelectorAll<HTMLAnchorElement>('a.lesson-link')];
    expect(links.length).toBe(2);
    expect(links[0].getAttribute('href')).toBe('/my-videos?v=1');
    expect(links[0].textContent).toContain('Intro');
    expect(links[0].textContent).toContain('1:30');
    expect(links[1].textContent).toContain('userVideos.lesson');
    expect(el.querySelector('app-user-video-player')).toBeNull();
    // DESIGN 5.3 „Listenzeile mit zweitem Ziel“: die Zeile trifft den Link, der Löschknopf sich selbst.
    const row = el.querySelector<HTMLElement>('li.lesson')!;
    expectWholeTileClickable(row, row.querySelector('a.lesson-link')!);
  });

  it('?v= öffnet den Player über der Liste', async () => {
    const fixture = await make({ v: '1' });
    http.expectOne('/api/user-videos').flush([uvItem({ id: 1, lessonTitle: 'Intro' })]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.player-title')?.textContent).toContain('Intro');
    const mid = (s: string) => { const r = el.querySelector(s)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    expect(Math.abs(mid('.player-title') - mid('.player-close'))).withContext('Titel auf der Höhe des ✕').toBeLessThan(2);
    expect(el.querySelector('app-user-video-player')).not.toBeNull();
    http.expectOne('/api/user-videos/1');
    http.expectOne('/api/user-videos/access-token');
  });

  describe('Link auf ein Video, das es nicht gibt', () => {
    const token = { token: 'tok', expiresAt: new Date(Date.now() + 3600_000).toISOString() };

    /** Seite mit `?v=<v>`; das Entfernen des Parameters läuft wie im Router über `queryParamMap`. */
    async function open(v: string, listed: number[]) {
      const fixture = await make({ v });
      const nav = spyOn(TestBed.inject(Router), 'navigate').and.callFake((_c, extras) => {
        query.next(convertToParamMap(extras?.queryParams?.['v'] ? { v: String(extras.queryParams['v']) } : {}));
        return Promise.resolve(true);
      });
      http.expectOne('/api/user-videos').flush(listed.map(id => uvItem({ id, lessonTitle: `L${id}` })));
      await fixture.whenStable();
      return { fixture, nav, el: fixture.nativeElement as HTMLElement };
    }

    async function missing(fixture: Awaited<ReturnType<typeof make>>, id: number): Promise<void> {
      http.match('/api/user-videos/access-token').forEach(r => { if (!r.cancelled) r.flush(token); });
      http.expectOne(`/api/user-videos/${id}`).flush({}, { status: 404, statusText: 'Not Found' });
      await fixture.whenStable();
    }

    it('meldet es, nimmt ?v= heraus und fragt nicht noch einmal', async () => {
      const { fixture, nav, el } = await open('99', [1]);
      await missing(fixture, 99);
      http.match('/api/user-videos').forEach(r => r.flush([uvItem({ id: 1, lessonTitle: 'L1' })]));
      await fixture.whenStable();
      http.expectNone('/api/user-videos/99');
      http.expectNone('/api/user-videos');
      expect(nav).toHaveBeenCalledTimes(1);
      expect(nav.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ replaceUrl: true }));
      expect(el.querySelector('app-user-video-player')).toBeNull();
      expect(el.querySelector('.missing[role="alert"]')?.textContent).toContain('userVideos.notFound');
      expect(el.querySelectorAll('a.lesson-link').length).toBe(1);
      // Ein anderes Video öffnen: der Hinweis ist weg.
      query.next(convertToParamMap({ v: '1' }));
      await fixture.whenStable();
      expect(el.querySelector('.missing')).toBeNull();
      expect(el.querySelector('app-user-video-player')).not.toBeNull();
    });

    it('ohne ein einziges Video: Hinweis und Leerzustand, kein Abruf des Videos', async () => {
      const { nav, el } = await open('99', []);
      http.expectNone('/api/user-videos/99');
      expect(nav).toHaveBeenCalledTimes(1);
      expect(el.querySelector('.missing')).not.toBeNull();
      expect(el.querySelector('.empty-state')).not.toBeNull();
    });

    it('steht das Video noch in der Liste, wird sie einmal nachgeladen — auch bei mehreren toten Links hintereinander', async () => {
      const { fixture, el } = await open('5', [1, 5]);
      await missing(fixture, 5);
      http.expectOne('/api/user-videos').flush([uvItem({ id: 1 }), uvItem({ id: 5 })]);   // Liste hinkt nach
      await fixture.whenStable();
      expect(el.querySelector('.missing')).not.toBeNull();
      query.next(convertToParamMap({ v: '5' }));
      await fixture.whenStable();
      await missing(fixture, 5);
      http.expectNone('/api/user-videos');
      expect(el.querySelector('.missing')).not.toBeNull();
    });
  });

  it('Löschen fragt nach und nimmt die Zeile heraus', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([uvItem({ id: 1, lessonTitle: 'A' }), uvItem({ id: 2, lessonTitle: 'B' })]);
    await fixture.whenStable();
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
    fixture.componentInstance.remove(fixture.componentInstance.videos()[0]);
    expect(ask).toHaveBeenCalledWith('userVideos.deleteConfirm', { title: 'A' });
    const del = http.expectOne('/api/user-videos/1');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    expect(fixture.componentInstance.videos().map(v => v.id)).toEqual([2]);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('a.lesson-link').length).toBe(1);
  });

  it('Geteilte Videos: „Geteilt“ statt Datum, kein Löschen und kein Herunterladen, eigene Summe', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([
      uvItem({ id: 1, courseTitle: 'Najdorf', lessonNo: 1, lessonTitle: 'A', sizeBytes: 5_000_000, shared: true, createdAt: null }),
      uvItem({ id: 2, courseTitle: 'Najdorf', lessonNo: 2, lessonTitle: 'B', sizeBytes: 2_000_000 }),
      uvItem({ id: 3, courseId: 'c2', courseTitle: 'Endspiele', lessonTitle: 'C', shared: true, createdAt: null }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const row = (id: number) => el.querySelector(`a.lesson-link[href="/my-videos?v=${id}"]`)!.closest('li')!;
    expect(row(1).querySelector('.lesson-shared')?.textContent).toContain('userVideos.shared');
    expect(row(1).querySelector('.lesson-delete, app-user-video-download-menu')).toBeNull();
    expect(row(2).querySelector('.lesson-shared')).toBeNull();
    expect(row(2).querySelectorAll('.lesson-delete, app-user-video-download-menu').length).toBe(2);
    expect(el.querySelectorAll('button.course-download-all').length).toBe(1);   // nur der Kurs mit eigenem Video
    const c = fixture.componentInstance;
    expect([c.own().length, c.sharedCount(), c.totalBytes()]).toEqual([1, 2, 2_000_000]);
    expect(el.querySelector('.summary')?.textContent).toContain('userVideos.summaryShared');
    const spy = spyOn(TestBed.inject(UserVideoDownloadService), 'downloadAll');
    c.downloadAll(c.groups()[0].courses.find(x => x.courseTitle === 'Najdorf')!);
    expect(spy.calls.mostRecent().args[0].map(v => v.id)).toEqual([2]);
  });

  it('Löschen abgelehnt: keine Anfrage', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([uvItem({ id: 1 })]);
    await fixture.whenStable();
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));
    fixture.componentInstance.remove(fixture.componentInstance.videos()[0]);
    http.expectNone('/api/user-videos/1');
    expect(fixture.componentInstance.videos().length).toBe(1);
  });

  it('Download-Menü je Video und „Alle herunterladen“ je Kurs (in Listen-Reihenfolge)', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos').flush([
      uvItem({ id: 1, courseTitle: 'Najdorf', lessonNo: 1, lessonTitle: 'Eins' }),
      uvItem({ id: 2, courseTitle: 'Najdorf', lessonNo: 2, lessonTitle: 'Zwei', subtitleLangs: ['en'] }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-user-video-download-menu button.uv-download').length).toBe(2);
    const dl = TestBed.inject(UserVideoDownloadService);
    const spy = spyOn(dl, 'downloadAll');
    el.querySelector<HTMLButtonElement>('button.course-download-all')!.click();
    expect(spy.calls.mostRecent().args[0].map(v => v.id)).toEqual([1, 2]);
  });
});
