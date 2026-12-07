import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { MenuService } from '../../core/menu.service';
import { CHESSABLE_URL } from './course-import-hint.component';
import { CourseListComponent } from './course-list.component';
import { CourseListItem, CourseService } from './course.service';

/** Hinweis „So kommen deine Kurse hierher“: über die echte Kursliste geprüft, denn sie entscheidet, wer ihn sieht. */
describe('CourseImportHint in der Kursliste', () => {
  const OFF = 'rookhub_courses_hint_off_';
  const clear = () => [7, 8].forEach(id => localStorage.removeItem(OFF + id));
  beforeEach(clear);
  afterEach(clear);

  function course(over: Partial<CourseListItem> = {}): CourseListItem {
    return {
      bookId: 1, fileName: 'x.pgn', displayName: 'Mate in One', difficulty: null, rating: null, tags: null, description: null,
      puzzleCount: 5, solvedCount: 0, progressPercent: 0, lastMode: null, lastActivityAt: null, isOwned: false, isPinned: false, ...over,
    };
  }

  let http: HttpTestingController;
  let f: ComponentFixture<CourseListComponent>;
  const el = () => f.nativeElement as HTMLElement;
  const q = (s: string) => el().querySelector<HTMLElement>(s);

  /** `tokens`: Antwort von /api/profile/tokens, 'error' = gescheitert, null = der Hinweis darf gar nicht erst fragen. */
  async function open(courses: CourseListItem[] | 'error', tokens: object[] | 'error' | null,
                      menu = ['courses', 'chessable', 'repertoires'], userId = 7) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CourseListComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, currentUser: { userId } } },
        { provide: MenuService, useValue: { visible$: of(new Set(menu)) } },
        { provide: CourseService, useValue: { cachedCourses: () => null,
          getCourses: () => courses === 'error' ? throwError(() => new Error('x')) : of(courses) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    f = TestBed.createComponent(CourseListComponent);
    f.autoDetectChanges();
    if (tokens === null) { http.expectNone('/api/profile/tokens'); return; }
    expect(q('.import-hint')).withContext('erst nach der Antwort').toBeNull();
    const req = http.expectOne('/api/profile/tokens');
    if (tokens === 'error') req.flush(null, { status: 500, statusText: 'x' }); else req.flush(tokens);
    await f.whenStable();
  }

  it('neues Konto mit nur freigegebenen Kursen: drei Schritte über der Liste, EIN Hauptknopf → /chessable', async () => {
    await open([course()], []);
    expect(el().querySelectorAll('.import-hint ol li').length).toBe(3);
    expect(q('a.ih-main')!.getAttribute('href')).toBe('/chessable');
    expect(q('a.ih-openings')!.getAttribute('href')).toBe('/repertoires');
    expect(q('.import-hint')!.compareDocumentPosition(q('.course-section')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q('.create-btn')!.classList).toContain('mat-mdc-outlined-button');
    expect(el().querySelectorAll('.courses-container .mat-mdc-unelevated-button:not(app-course-card *)').length).toBe(1);
  });

  it('leere Liste: Hinweis statt Leersatz; nach × Leersatz und wieder gefüllter „Kurs erstellen“-Knopf', async () => {
    await open([], []);
    expect(q('.empty-state')).toBeNull();
    q('.ih-close')!.click();
    await f.whenStable();
    expect(q('.import-hint')).toBeNull();
    expect(q('.empty-state')).not.toBeNull();
    expect(q('.create-btn')!.classList).toContain('mat-mdc-unelevated-button');
  });

  it('× gilt je Konto: dasselbe sieht ihn nicht wieder, ein anderes am selben Gerät schon', async () => {
    await open([], []);
    q('.ih-close')!.click();
    await open([], null);
    expect(q('.import-hint')).toBeNull();
    await open([], [], undefined, 8);
    expect(q('.import-hint')).not.toBeNull();
  });

  it('RepCheck verbunden: nur der letzte Schritt, Hauptknopf öffnet Chessable', async () => {
    await open([], [{ scope: 'extension', expiresAt: null }]);
    expect(q('.import-hint ol')).toBeNull();
    expect(q('.ih-connected')).not.toBeNull();
    expect(q('a.ih-main')!.getAttribute('href')).toBe(CHESSABLE_URL);
  });

  it('abgelaufener oder fremder Token und gescheiterter Abruf gelten als nicht verbunden', async () => {
    for (const t of [[{ scope: 'extension', expiresAt: '2020-01-01T00:00:00Z' }, { scope: 'engine', expiresAt: null }], 'error' as const]) {
      await open([], t);
      expect(q('a.ih-main')!.getAttribute('href')).toBe('/chessable');
    }
  });

  it('eigener Kurs oder Ladefehler: kein Hinweis, keine Token-Abfrage', async () => {
    await open([course({ isOwned: true }), course({ bookId: 2 })], null);
    expect(q('.import-hint')).toBeNull();
    await open('error', null);
    expect(q('.import-hint')).toBeNull();
  });

  it('nennt nur freigegebene Wege: ohne die Menüpunkte bleibt das Hochladen als Hauptknopf und öffnet den Dialog', async () => {
    await open([], [], ['courses']);
    expect(q('a.ih-main')).toBeNull();
    expect(q('a.ih-openings')).toBeNull();
    expect(q('.ih-note')).toBeNull();
    expect(q('.ih-upload')!.classList).toContain('mat-mdc-unelevated-button');
    const dialog = spyOn(f.componentInstance, 'openImportDialog');
    q('.ih-upload')!.click();
    expect(dialog).toHaveBeenCalled();
  });
});
