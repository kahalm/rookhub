import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { UserVideoPlayerComponent } from './user-video-player.component';
import { uvItem } from './user-videos.testing';

@Component({
  standalone: true,
  imports: [UserVideoPlayerComponent],
  template: '<app-user-video-player [videoId]="id()" (notFound)="missing = missing + 1" />',
})
class HostComponent {
  readonly id = signal(5);
  missing = 0;
}

describe('UserVideoPlayerComponent', () => {
  let http: HttpTestingController;

  async function make() {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  function flushToken(): void {
    http.expectOne('/api/user-videos/access-token').flush({ token: 'tok', expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
  }

  afterEach(() => http.match(() => true));

  it('Video mit Untertitel-Spur, Sprungmarken und aufklappbarem Transkript', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/5').flush({
      video: uvItem({ id: 5, lessonTitle: 'Gabel', subtitleLangs: ['en'] }),
      transcript: 'Erster Absatz.\n\nZweiter Absatz.',
      markers: [{ id: 1, title: 'Start', startSec: 0, endSec: 30 }, { id: 2, title: 'Idee', startSec: 75, endSec: null }],
    });
    flushToken();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const video = el.querySelector('video')!;
    expect(video.getAttribute('src')).toBe('/api/user-videos/5/video?t=tok');
    expect(video.hasAttribute('autoplay')).toBeFalse();
    const track = el.querySelector('track')!;
    expect(track.getAttribute('kind')).toBe('subtitles');
    expect(track.getAttribute('src')).toBe('/api/user-videos/5/subtitles?t=tok');
    expect(track.getAttribute('srclang')).toBe('en');
    const markers = [...el.querySelectorAll('button.uv-marker')].map(b => b.textContent?.replace(/\s+/g, ' ').trim());
    expect(markers).toEqual(['0:00Start', '1:15Idee']);
    const row = el.querySelector('button.uv-marker')!.getBoundingClientRect(), title = el.querySelector('.uv-marker-title')!.getBoundingClientRect();
    expect(row.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs((title.top - row.top) - (row.bottom - title.bottom))).withContext('Text mittig in der Zeile').toBeLessThanOrEqual(1);
    const toggle = el.querySelector<HTMLButtonElement>('.uv-transcript-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.uv-transcript')).toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelectorAll('.uv-transcript p').length).toBe(2);
  });

  it('Abschnitte ohne Zeitmarke (1.182.2): ohne Zeit, nicht anklickbar', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/5').flush({
      video: uvItem({ id: 5 }), transcript: null,
      markers: [{ id: 1, title: 'A', startSec: null, endSec: null }, { id: 2, title: 'B', startSec: null, endSec: null }],
    });
    flushToken();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button.uv-marker')];
    expect(buttons.map(b => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['–A', '–B']);
    expect(buttons.every(b => b.disabled)).toBeTrue();
  });

  it('ohne Untertitel, Marken und Transkript: nur das Video', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/5').flush({ video: uvItem({ id: 5 }), transcript: null, markers: [] });
    flushToken();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('video')).not.toBeNull();
    expect(el.querySelector('track')).toBeNull();
    expect(el.querySelector('.uv-side')).toBeNull();
  });

  it('404: Ladefehler „gibt es nicht“ und notFound an den Aufrufer', async () => {
    const fixture = await make();
    http.expectOne('/api/user-videos/5').flush({}, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-load-error')).not.toBeNull();
    expect(fixture.componentInstance.missing).toBe(1);
  });
describe('Abspielstand (1.187.0)', () => {
    async function open(progress: object | null) {
      const fixture = await make();
      http.expectOne('/api/user-videos/5').flush({
        video: uvItem({ id: 5, durationSec: 1000, progress: progress as never }), transcript: null, markers: [],
      });
      flushToken();
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      const video = el.querySelector('video')!;
      video.dispatchEvent(new Event('loadedmetadata'));
      await fixture.whenStable();
      return { fixture, el, video };
    }

    it('angefangen: weiter 3 s vor der gemerkten Stelle, Hinweis mit „Von vorne“', async () => {
      const { fixture, el, video } = await open({ positionSec: 754, durationSec: 1000, watched: false, watchedAt: null, updatedAt: 'x' });
      expect(video.currentTime).toBe(751);
      expect(el.querySelector('.uv-resume')?.textContent).toContain('userVideos.progress.resumeAt');
      expect(el.querySelector('.uv-watched')).toBeNull();
      el.querySelector<HTMLButtonElement>('.uv-from-start')!.click();
      await fixture.whenStable();
      expect(video.currentTime).toBe(0);
      expect(el.querySelector('.uv-resume')).toBeNull();
    });

    it('gesehen: startet von vorne, Häkchen + „Als ungesehen markieren“ (DELETE)', async () => {
      const { fixture, el, video } = await open({ positionSec: 1000, durationSec: 1000, watched: true, watchedAt: 'x', updatedAt: 'x' });
      expect(video.currentTime).toBe(0);
      expect(el.querySelector('.uv-resume')).toBeNull();
      expect(el.querySelector('.uv-watched')).not.toBeNull();
      el.querySelector<HTMLButtonElement>('.uv-unwatch')!.click();
      const req = http.expectOne(r => r.method === 'DELETE' && r.url === '/api/user-videos/5/progress');
      req.flush(null, { status: 204, statusText: 'No Content' });
      await fixture.whenStable();
      expect(el.querySelector('.uv-watched')).toBeNull();
    });

    it('meldet bei Pause und Ende; ein bloß geöffnetes Video meldet nichts', async () => {
      const { video } = await open(null);
      video.dispatchEvent(new Event('pause'));
      http.expectNone(r => r.url === '/api/user-videos/5/progress');
      video.currentTime = 42;
      video.dispatchEvent(new Event('pause'));
      const pause = http.expectOne(r => r.method === 'POST' && r.url === '/api/user-videos/5/progress');
      expect(pause.request.body).toEqual(jasmine.objectContaining({ positionSec: 42, ended: false }));
      pause.flush({ positionSec: 42, durationSec: 1000, watched: false, watchedAt: null, updatedAt: 'x' });
      video.dispatchEvent(new Event('ended'));
      const end = http.expectOne(r => r.method === 'POST' && r.url === '/api/user-videos/5/progress');
      expect(end.request.body).toEqual(jasmine.objectContaining({ ended: true }));
    });

    it('Seite verlassen: keepalive-fetch mit Ausweis', async () => {
      const fetchSpy = spyOn(window, 'fetch').and.returnValue(Promise.resolve(new Response(null, { status: 200 })));
      const { video } = await open(null);
      video.currentTime = 50;
      window.dispatchEvent(new Event('pagehide'));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.calls.mostRecent().args as [string, RequestInit];
      expect(url).toBe('/api/user-videos/5/progress?t=tok');
      expect(init.keepalive).toBeTrue();
      expect(JSON.parse(init.body as string)).toEqual(jasmine.objectContaining({ positionSec: 50 }));
    });
  });
});
