import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { UserVideosPanelComponent } from './user-videos-panel.component';
import { UserVideoDownloadService } from './user-video-download.service';
import { uvItem } from './user-videos.testing';
import { UserVideosService } from './user-videos.service';

@Component({
  standalone: true,
  imports: [UserVideosPanelComponent],
  template: '<app-user-videos-panel [kind]="kind()" [refId]="refId()" />',
})
class HostComponent {
  readonly kind = signal<'course' | 'repertoire'>('course');
  readonly refId = signal(12);
}

describe('UserVideosPanelComponent', () => {
  let http: HttpTestingController;

  async function make(kind: 'course' | 'repertoire' = 'course') {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.kind.set(kind);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  afterEach(() => http.match(() => true));

  it('zeigt nichts, wenn es zum Kurs keine Videos gibt (und nichts bei Ladefehler)', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([]);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('.uv-panel')).toBeNull();
    fixture.componentInstance.refId.set(13);
    await fixture.whenStable();
    http.expectOne('/api/user-videos/for-course/13').flush({}, { status: 500, statusText: 'x' });
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('.uv-panel')).toBeNull();
  });

  it('Repertoire: kompakte Liste nach Kapitel, Klick klappt den Player auf', async () => {
    const fixture = await make('repertoire');
    http.expectOne('/api/user-videos/for-repertoire/12').flush([
      uvItem({ id: 1, chapterNo: 1, chapterTitle: 'A', lessonTitle: 'Eins', durationSec: 61 }),
      uvItem({ id: 2, chapterNo: 2, chapterTitle: 'B', lessonTitle: 'Zwei' }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.uv-panel-title')?.textContent).toContain('userVideos.panel.repertoire');
    expect([...el.querySelectorAll('.uv-chapter')].map(h => h.textContent?.trim())).toEqual(['1. A', '2. B']);
    const rows = [...el.querySelectorAll<HTMLButtonElement>('button.uv-lesson')];
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('1:01');
    expect(rows[0].getAttribute('aria-expanded')).toBe('false');
    rows[0].click();
    await fixture.whenStable();
    expect(rows[0].getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('app-user-video-player')).not.toBeNull();
    http.expectOne('/api/user-videos/1');
  });

  it('Download je Video (Menü) und „Alle herunterladen“ im Kopf', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([
      uvItem({ id: 1, lessonTitle: 'Eins', subtitleLangs: ['en'] }),
      uvItem({ id: 2, lessonTitle: 'Zwei' }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-user-video-download-menu button.uv-download').length).toBe(2);
    expect(el.querySelector('button.uv-download-all')).not.toBeNull();
  });

  it('Geteilte Videos: als geteilt erkennbar, ohne Herunterladen', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([
      uvItem({ id: 1, lessonNo: 1, lessonTitle: 'Eins', shared: true, createdAt: null }),
      uvItem({ id: 2, lessonNo: 2, lessonTitle: 'Zwei' }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const rows = [...el.querySelectorAll('.uv-lesson-row')];
    expect(rows.map(r => r.querySelector('.uv-shared-icon')?.getAttribute('aria-label') ?? null)).toEqual(['userVideos.shared', null]);
    expect(rows.map(r => !!r.querySelector('app-user-video-download-menu'))).toEqual([false, true]);
    const spy = spyOn(TestBed.inject(UserVideoDownloadService), 'downloadAll');
    el.querySelector<HTMLButtonElement>('button.uv-download-all')!.click();
    expect(spy.calls.mostRecent().args[0].map(v => v.id)).toEqual([2]);
  });

  it('Nur geteilte Videos: kein „Alle herunterladen“', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([uvItem({ id: 1, shared: true, createdAt: null })]);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('.uv-panel')).not.toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('.uv-download-all')).toBeNull();
  });

  it('Abspielstand (1.187.0): Häkchen für gesehene, Balken für angefangene, live nach „ungesehen“', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([
      uvItem({ id: 1, lessonNo: 1, lessonTitle: 'Eins', durationSec: 600, progress: { positionSec: 600, durationSec: 600, watched: true, watchedAt: 'x', updatedAt: 'x' } }),
      uvItem({ id: 2, lessonNo: 2, lessonTitle: 'Zwei', durationSec: 600, progress: { positionSec: 150, durationSec: 600, watched: false, watchedAt: null, updatedAt: 'x' } }),
      uvItem({ id: 3, lessonNo: 3, lessonTitle: 'Drei', durationSec: 600 }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const rows = [...el.querySelectorAll('.uv-lesson-row')];
    expect(rows.map(r => !!r.querySelector('.uv-watched-icon'))).toEqual([true, false, false]);
    expect(rows.map(r => r.querySelector('.uv-bar')?.getAttribute('aria-valuenow') ?? null)).toEqual([null, '25', null]);

    TestBed.inject(UserVideosService).clearProgress(1).subscribe();
    http.expectOne(r => r.method === 'DELETE' && r.url === '/api/user-videos/1/progress').flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    expect(el.querySelector('.uv-watched-icon')).toBeNull();
  });

  it('ohne Videos nimmt das Element keinen Platz (auch keinen Abstand der Seite) ein', async () => {
    const fixture = await make();
    const panel = (fixture.nativeElement as HTMLElement).querySelector('app-user-videos-panel')!;
    expect(getComputedStyle(panel).display).toBe('none');
    http.expectOne('/api/user-videos/for-course/12').flush([uvItem({ id: 1, lessonTitle: 'Eins' })]);
    await fixture.whenStable();
    expect(getComputedStyle(panel).display).toBe('block');
    expect(getComputedStyle(panel.querySelector('.uv-panel')!).marginTop).toBe('0px');
  });

  it('die Dauer endet mit und ohne Download-Knopf an derselben Kante; nur Geteiltes hält keinen Platz frei', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/for-course/12').flush([
      uvItem({ id: 1, lessonNo: 1, lessonTitle: 'Eins', durationSec: 61, shared: true, createdAt: null }),
      uvItem({ id: 2, lessonNo: 2, lessonTitle: 'Zwei', durationSec: 75 }),
    ]);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const [shared, own] = [...el.querySelectorAll('.uv-lesson-time')].map(t => t.getBoundingClientRect().right);
    expect(Math.abs(shared - own)).toBeLessThan(1);
    fixture.componentInstance.refId.set(13);
    await fixture.whenStable();
    http.expectOne('/api/user-videos/for-course/13').flush([uvItem({ id: 1, shared: true, createdAt: null })]);
    await fixture.whenStable();
    expect(el.querySelector('.uv-lesson-row')).not.toBeNull();
    expect(el.querySelector('.uv-dl-gap')).toBeNull();
  });
});
