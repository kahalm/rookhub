import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { UserVideosService } from './user-videos.service';

describe('UserVideosService: Ausweis je Anmeldung', () => {
  it('ein neues Anmelde-Token (Passwortwechsel) holt einen neuen Ausweis', () => {
    const user$ = new BehaviorSubject<{ userId: number; token: string } | null>({ userId: 7, token: 'alt' });
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: { currentUser$: user$ } }] });
    const svc = TestBed.inject(UserVideosService);
    const http = TestBed.inject(HttpTestingController);
    const flush = (token: string) => http.expectOne('/api/user-videos/access-token')
      .flush({ token, expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
    const got: string[] = [];
    let count: number | null = null;
    svc.count$.subscribe(c => (count = c));
    svc.summary().subscribe();
    http.expectOne('/api/user-videos/summary').flush({ count: 2, totalBytes: 0 });
    svc.accessToken().subscribe(t => got.push(t));
    flush('a');
    user$.next({ userId: 7, token: 'neu' });
    svc.accessToken().subscribe(t => got.push(t));
    flush('b');
    expect(got).toEqual(['a', 'b']);
    expect(count as number | null).withContext('gleiches Konto: der Zähler bleibt').toBe(2);
    http.verify();
  });
});

describe('UserVideosService', () => {
  let svc: UserVideosService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(UserVideosService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('ruft Liste (mit Filter), Kurs, Repertoire, Video und Löschen unter /api/user-videos', () => {
    svc.list().subscribe();
    const all = http.expectOne(r => r.method === 'GET' && r.url === '/api/user-videos');
    expect(all.request.params.keys()).toEqual([]);
    all.flush([]);
    svc.list({ source: 'chessly', courseId: 'c 1' }).subscribe();
    const filtered = http.expectOne(r => r.url === '/api/user-videos');
    expect(filtered.request.params.get('source')).toBe('chessly');
    expect(filtered.request.params.get('courseId')).toBe('c 1');
    filtered.flush([]);
    svc.forCourse(12).subscribe();
    http.expectOne('/api/user-videos/for-course/12').flush([]);
    svc.forRepertoire(7).subscribe();
    http.expectOne('/api/user-videos/for-repertoire/7').flush([]);
    svc.get(3).subscribe();
    http.expectOne('/api/user-videos/3').flush({ video: {}, transcript: null, markers: [] });
    svc.delete(3).subscribe();
    const del = http.expectOne('/api/user-videos/3');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('Zähler: geteilte Videos zählen mit (Menüeintrag auch ohne eigene)', () => {
    let count: number | null = null;
    svc.count$.subscribe(c => (count = c));
    svc.refreshCount();
    http.expectOne('/api/user-videos/summary').flush({ count: 0, totalBytes: 0, sharedCount: 3 });
    expect(count as number | null).toBe(3);
  });

  it('Zähler: summary setzt ihn, Löschen zählt herunter, Fehler bleiben still', () => {
    const seen: (number | null)[] = [];
    svc.count$.subscribe(c => seen.push(c));
    svc.refreshCount();
    http.expectOne('/api/user-videos/summary').flush({ count: 2, totalBytes: 100 });
    svc.delete(1).subscribe();
    http.expectOne('/api/user-videos/1').flush(null, { status: 204, statusText: 'No Content' });
    svc.refreshCount();
    http.expectOne('/api/user-videos/summary').flush({}, { status: 500, statusText: 'x' });
    svc.resetCount();
    expect(seen).toEqual([null, 2, 1, null]);
  });

  it('holt den Ausweis einmal, teilt parallele Anfragen und baut Video- und Untertitel-Adressen', () => {
    const got: string[] = [];
    svc.accessToken().subscribe(t => got.push(t));
    svc.accessToken().subscribe(t => got.push(t));
    http.expectOne('/api/user-videos/access-token').flush({ token: 'a/b', expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
    svc.accessToken().subscribe(t => got.push(t));
    http.expectNone('/api/user-videos/access-token');
    expect(got).toEqual(['a/b', 'a/b', 'a/b']);
    expect(svc.videoUrl(4, 'a/b')).toBe('/api/user-videos/4/video?t=a%2Fb');
    expect(svc.subtitlesUrl(4, 'a/b')).toBe('/api/user-videos/4/subtitles?t=a%2Fb');
    expect(svc.subtitlesUrl(4, 't', 'de')).toBe('/api/user-videos/4/subtitles?t=t&lang=de');
  });

  it('holt einen neuen Ausweis, wenn der alte bald abläuft oder vergessen wurde', () => {
    svc.accessToken().subscribe();
    http.expectOne('/api/user-videos/access-token').flush({ token: 'x', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    svc.accessToken().subscribe();
    http.expectOne('/api/user-videos/access-token').flush({ token: 'y', expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
    svc.forgetToken();
    const got: string[] = [];
    svc.accessToken().subscribe(t => got.push(t));
    http.expectOne('/api/user-videos/access-token').flush({ token: 'z', expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() });
    expect(got).toEqual(['z']);
  });
});
