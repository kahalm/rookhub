import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TrainingDrillComponent } from './training-drill.component';
import { TrainingLessonComponent } from './training-lesson.component';
import { TrainingVideosListComponent } from './training-videos-list.component';
import { TrainingVideosService } from './training-videos.service';

/** DESIGN 4.6: der Zurück-Pfeil der Stunde führt in die Liste, wie man sie verlassen hat (Teil, „alle“, Suche). */
describe('Trainerstunden: Zurück-Pfeil', () => {
  const item = (id: number) => ({ id, date: '2026-10-27', summary: null, durationSec: null, hasVideo: false, segmentCount: 0, games: [], ownerName: null, part: 'private' });
  let harness: RouterTestingHarness;

  async function open(url: string): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(),
        provideRouter([
          { path: 'training-videos', component: TrainingVideosListComponent },
          { path: 'training-videos/:id/drill', component: TrainingDrillComponent },
          { path: 'training-videos/:id', component: TrainingLessonComponent },
        ]),
        { provide: TrainingVideosService, useValue: {
          list: () => of(Array.from({ length: 15 }, (_, i) => item(i + 1))),
          get: (id: number) => of({ ...item(id), segments: [], pgns: {}, analysisPgns: {}, otherParts: [], speakerTurns: [] }),
          searchText: () => of({ hits: [{ kind: 'segment', lessonId: 3, date: '2026-10-27', segmentId: 5, startSec: 7, fen: null, move: null, text: 'x', gameLabel: null, category: null, sameSide: null }], truncated: false }),
          listShares: () => of([]), shares: () => of([]),
        } }],
    });
    harness = await RouterTestingHarness.create(url);
    await settle();
    return harness.fixture.nativeElement as HTMLElement;
  }
  const settle = async () => { await harness.fixture.whenStable(); harness.detectChanges(); };
  const click = async (sel: string) => {
    const el = (harness.fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(sel);
    expect(el).withContext(sel).not.toBeNull();
    el!.click();
    await settle();
  };
  const url = () => TestBed.inject(Router).url;

  it('aufgeklappte Liste bleibt aufgeklappt, auch über „Nachspielen“', async () => {
    const el = await open('/training-videos');
    await click('.tv-all');
    const list = url();
    expect(list).toContain('all=1');
    await click('.lesson:nth-of-type(14) .tv-watch');
    expect(url()).toBe('/training-videos/14');
    await click('.tv-drill');
    expect(url()).toContain('/drill');
    await click('.title a');
    expect(url()).toBe('/training-videos/14');
    await click('.tv-back');
    expect(url()).withContext('gleiche Adresse: nur dann stellt scroll-memory die Stelle wieder her').toBe(list);
    expect(el.querySelectorAll('.lesson').length).toBe(15);
  });

  it('aus einem Suchtreffer zurück zur Suche', async () => {
    await open('/training-videos?part=private&q=Turm');
    await click('.tv-hit-watch');
    expect(url()).toContain('/training-videos/3?');
    await click('.tv-back');
    expect(url()).toBe('/training-videos?part=private&q=Turm');
  });

  it('direkt geöffnet: zum Teil der Stunde', async () => {
    await open('/training-videos/4');
    await click('.tv-back');
    expect(url()).toBe('/training-videos?part=private');
  });
});
