import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { CourseAuthoringApi } from './course-authoring-api';
import { CourseSolvedActions } from './course-solved.actions';

describe('CourseSolvedActions', () => {
  let http: HttpTestingController, action: Subject<void>, snack: jasmine.SpyObj<SnackbarService>, reloads: number;
  beforeEach(() => {
    action = new Subject<void>();
    snack = jasmine.createSpyObj('snack', ['show', 'info', 'warn']);
    snack.show.and.returnValue({ onAction: () => action } as never);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), { provide: SnackbarService, useValue: snack }] });
    http = TestBed.inject(HttpTestingController);
    reloads = 0;
  });
  afterEach(() => http.verify());

  const mark = (solved: boolean) => TestBed.inject(CourseSolvedActions).mark(7, solved, { chapter: null }).subscribe({ next: () => reloads++, error: () => { /* gemeldet */ } });

  it('markiert, bietet „Rückgängig“ und lädt danach noch einmal', () => {
    mark(true);
    const r = http.expectOne('/api/courses/7/solved');
    expect([r.request.method, r.request.body]).toEqual(['PUT', { solved: true, chapter: null }]);
    r.flush({ changed: 3, undoToken: 'abc' });
    expect(snack.show.calls.mostRecent().args).toEqual(['courses.solved.done', { action: 'common.undo', duration: 10000 }]);
    expect(reloads).toBe(1);
    action.next();
    http.expectOne('/api/courses/7/solved/undo/abc').flush(null);
    expect(reloads).toBe(2);
  });

  it('nichts zu ändern: kein „Rückgängig“; Fehler wird gemeldet', () => {
    mark(false);
    http.expectOne('/api/courses/7/solved').flush({ changed: 0, undoToken: null });
    expect(snack.show).not.toHaveBeenCalled();
    expect(snack.info).toHaveBeenCalled();
    mark(false);
    http.expectOne('/api/courses/7/solved').flush({}, { status: 500, statusText: 'x' });
    expect(snack.warn).toHaveBeenCalled();
  });

  it('Editor-Schnittstelle: Adressen und Rümpfe', () => {
    const api = TestBed.inject(CourseAuthoringApi), line = { fen: 'f' } as never;
    api.getEditable().subscribe(); api.getLineEdit(7, 9).subscribe(); api.createLine(7, line).subscribe(); api.updateLine(7, 9, line, 'v').subscribe(); api.copyCourse(7, 'K', false).subscribe();
    expect(http.match(() => true).map(r => `${r.request.method} ${r.request.url} ${JSON.stringify(r.request.body)}`)).toEqual([
      'GET /api/courses/editable null', 'GET /api/courses/7/lines/9/edit null', 'POST /api/courses/7/lines/authored {"fen":"f"}',
      'PUT /api/courses/7/lines/9 {"fen":"f","version":"v"}', 'POST /api/courses/7/copy {"name":"K","withProgress":false}',
    ]);
  });
});
