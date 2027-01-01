import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { inFrame } from '../../testing/phone-frame';
import { TrainingDrillComponent } from './training-drill.component';
import { TrainingLessonComponent } from './training-lesson.component';
import { TrainingSharePanelComponent } from './training-share-panel.component';
import { TrainingLesson, TrainingShare, TrainingVideosService } from './training-videos.service';

const FEN = 'r1bqkbnr/pp3ppp/2n1p3/2pp4/3PP3/5N2/PPPN1PPP/R1BQKB1R w KQkq - 2 5';

function lesson(p: Partial<TrainingLesson> = {}): TrainingLesson {
  return {
    id: 7, date: '2026-10-27', summary: 'Französisch', durationSec: 3737, hasVideo: true, ownerName: null,
    games: [{ key: 'g1', kind: 'own', white: 'A', black: 'B', event: null, year: null, eco: null, result: null, fromSec: 10, toSec: null,
      rookhubGameId: 4711, matchConfidence: 'high', hasPgn: false }],
    segments: [{ id: 1, startSec: 272, endSec: 300, gameKey: 'g1', fen: FEN, move: 'Bb5', moveKind: 'played', comment: 'Läuferzug',
      quote: null, variations: null, tags: [], hasQuestion: false, quoteStartSec: null, quoteEndSec: null, question: null, progress: null,
      taskFen: FEN, taskMove: 'Bb5' }],
    pgns: {}, analysisPgns: {}, part: 'private', otherParts: [{ id: 8, part: 'general' }], ...p,
  };
}

const share = (id: number, token: string): TrainingShare => ({ id, token, createdAt: '2026-11-17T10:00:00Z', expiresAt: '2026-11-24T10:00:00Z' });

function routeFor(params: Record<string, string>, data: Record<string, unknown> = {}) {
  return { snapshot: { paramMap: convertToParamMap(params), queryParamMap: convertToParamMap({}), data }, paramMap: of(convertToParamMap(params)) };
}

describe('Trainerstunden teilen', () => {
  let snack: jasmine.SpyObj<SnackbarService>;

  function setup(svc: Partial<TrainingVideosService>, route: unknown, confirm = true) {
    snack = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['warn', 'copy', 'info', 'offerCopy']);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: TrainingVideosService, useValue: { shareUrl: (t: string) => `https://x/tl/${t}`, sharedVideoUrl: (t: string) => `/api/training-videos/shared/${t}/video`, ...svc } },
        { provide: ActivatedRoute, useValue: route },
        { provide: SnackbarService, useValue: snack },
        { provide: ConfirmService, useValue: { ask: () => of(confirm) } }],
    });
  }

  describe('TrainingSharePanelComponent', () => {
    async function render(svc: Partial<TrainingVideosService>, confirm = true) {
      setup(svc, routeFor({}), confirm);
      const fixture = TestBed.createComponent(TrainingSharePanelComponent);
      fixture.componentRef.setInput('lessonId', 7);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      return fixture;
    }

    it('zeigt aktive Links mit Ablauf; „Link erstellen“ nimmt die gewählte Frist (Vorgabe 7) und stellt den neuen nach oben', async () => {
      const createShare = jasmine.createSpy('createShare').and.returnValue(of(share(2, 'neu')));
      const fixture = await render({ shares: () => of([share(1, 'alt')]), createShare });
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelectorAll('.link').length).toBe(1);
      expect(el.querySelector('.url')!.textContent).toContain('https://x/tl/alt');
      expect(fixture.componentInstance.days()).toBe(7);
      fixture.componentInstance.days.set(30);
      (el.querySelector('.tv-share-create') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(createShare).toHaveBeenCalledWith(7, 30);
      // Der neue Link wird angeboten, nicht ungefragt nach der Server-Antwort geschrieben (clipboard.util).
      expect(snack.offerCopy).toHaveBeenCalledOnceWith('https://x/tl/neu', jasmine.any(String));
      expect(Array.from(el.querySelectorAll('.url')).map(x => x.textContent)).toEqual(['https://x/tl/neu', 'https://x/tl/alt']);
    });

    it('Widerrufen fragt nach und nimmt den Link aus der Liste; abgelehnt bleibt er', async () => {
      const revokeShare = jasmine.createSpy('revokeShare').and.returnValue(of(undefined));
      let fixture = await render({ shares: () => of([share(1, 'a'), share(2, 'b')]), revokeShare }, false);
      (fixture.nativeElement.querySelector('.tv-share-revoke') as HTMLButtonElement).click();
      expect(revokeShare).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
      fixture = await render({ shares: () => of([share(1, 'a'), share(2, 'b')]), revokeShare });
      (fixture.nativeElement.querySelector('.tv-share-revoke') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(revokeShare).toHaveBeenCalledWith(7, 1);
      expect(fixture.componentInstance.shares().map(s => s.id)).toEqual([2]);
    });

    it('Ladefehler ist kein Leerzustand; Fehler beim Anlegen wird gemeldet', async () => {
      const fixture = await render({ shares: () => throwError(() => new Error('x')), createShare: () => throwError(() => new HttpErrorResponse({ status: 500 })) });
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('.error')).not.toBeNull();
      expect(el.querySelector('.none')).toBeNull();
      fixture.componentInstance.create();
      expect(snack.warn).toHaveBeenCalled();
    });
  });

  describe('Stundenseite über /tl/:token', () => {
    async function render(svc: Partial<TrainingVideosService>, params: Record<string, string>, data: Record<string, unknown>) {
      setup(svc, routeFor(params, data));
      const fixture = TestBed.createComponent(TrainingLessonComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      return fixture;
    }

    it('d14: Züge im Text in der Sprache der Oberfläche; Trennpunkt des Titels gehört nicht zum Teil-Namen', async () => {
      const l = lesson({ summary: 'Nach 14.Qe3? Nc6', otherParts: [] });
      l.segments[0].comment = 'Besser Rxe5';
      const fixture = await render({ getShared: () => of(l) }, { token: 'tok' }, { mode: 'share' });
      TestBed.inject(TranslateService).use('de');
      await fixture.whenStable();
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.textContent).toContain('Nach 14.De3? Sc6');
      expect(el.querySelector('.seg-comment')!.textContent).toContain('Besser Txe5');
      expect(el.querySelector('.header h1')!.classList).toContain('rh-dots');
      expect(el.querySelector('.part-label')!.textContent).not.toContain('·');
    });

    it('Gast: Stunde über das Token, Video über den Teilen-Weg, kein Zurück/anderer Teil/eigene Partie/Teilen; Nachspielen bleibt am Link', async () => {
      const getShared = jasmine.createSpy('getShared').and.returnValue(of(lesson({ otherParts: [], games: [{ ...lesson().games[0], rookhubGameId: null }] })));
      const accessToken = jasmine.createSpy('accessToken');
      const get = jasmine.createSpy('get');
      const fixture = await render({ getShared, accessToken, get }, { token: 'tok' }, { mode: 'share' });
      const el: HTMLElement = fixture.nativeElement;
      expect(getShared).toHaveBeenCalledWith('tok');
      expect(get).not.toHaveBeenCalled();
      expect(accessToken).not.toHaveBeenCalled();
      expect(el.querySelector('video')!.getAttribute('src')).toBe('/api/training-videos/shared/tok/video');
      expect(el.querySelector('a[href="/training-videos"]')).toBeNull();
      expect(el.querySelector('.tv-other-part')).toBeNull();
      expect(el.querySelector('.tv-game-open')).toBeNull();
      expect(el.querySelector('app-training-share-panel')).toBeNull();
      expect(el.querySelector('.guest-note')).not.toBeNull();
      expect(el.querySelector('.tv-drill')!.getAttribute('href')).toBe('/tl/tok/drill');
      expect(el.textContent).toContain('Läuferzug');
    });

    it('geteilte Stunde: „Erneut versuchen“ lädt das Video neu, obwohl die Adresse gleich bleibt', async () => {
      const fixture = await render({ getShared: () => of(lesson({ ownerName: 'Besitzer' })) }, { token: 'tok' }, { mode: 'share' });
      const el: HTMLElement = fixture.nativeElement;
      const load = spyOn(HTMLMediaElement.prototype, 'load');
      const first = el.querySelector('video')!;
      first.dispatchEvent(new Event('error'));
      await fixture.whenStable();
      el.querySelector<HTMLButtonElement>('.video-error button')!.click();
      await fixture.whenStable();
      const now = el.querySelector('video')!;
      expect(el.querySelector('.video-error')).toBeNull();
      expect(now !== first || load.calls.any()).withContext('neues Element oder load()').toBeTrue();
    });

    it('schnell zwischen zwei Teilen gewechselt: es gilt die Stunde der Adresse, auch bei späten Antworten', async () => {
      const params = new BehaviorSubject(convertToParamMap({ id: '7' }));
      const route = { snapshot: { paramMap: params.value, queryParamMap: convertToParamMap({}), data: {} }, paramMap: params };
      const answers: Record<number, Subject<TrainingLesson>> = {};
      setup({ get: (id: number) => (answers[id] = new Subject<TrainingLesson>()), accessToken: () => of('t'), videoUrl: () => 'about:blank', shares: () => of([]) }, route);
      const fixture = TestBed.createComponent(TrainingLessonComponent);
      fixture.autoDetectChanges();
      const go = (id: string) => { route.snapshot.paramMap = convertToParamMap({ id }); params.next(route.snapshot.paramMap); };
      answers[7].next(lesson());
      go('8');
      const of8 = answers[8];
      go('7');
      answers[7].next(lesson());
      of8.next(lesson({ id: 8 }));
      expect(fixture.componentInstance.lesson()!.id).toBe(7);
    });

    it('zweispaltig im niedrigen Fenster: die Stellungsliste reicht bis zur Unterkante von Video und Brett, schmal ohne Kasten', async () => {
      const l = lesson({ games: [] });
      l.segments = Array.from({ length: 40 }, (_, i) => ({ ...l.segments[0], id: i + 1, startSec: i * 10 }));
      const fixture = await render({ getShared: () => of(l) }, { token: 'tok' }, { mode: 'share' });
      const el: HTMLElement = fixture.nativeElement;
      el.style.cssText = 'display:block;width:1366px';
      const media = el.querySelector<HTMLElement>('.media')!, layout = el.querySelector<HTMLElement>('.layout')!;
      for (let i = 0; i < 20 && layout.style.getPropertyValue('--media-height') !== media.offsetHeight + 'px'; i++) await new Promise(r => setTimeout(r, 25));
      expect(layout.style.getPropertyValue('--media-height')).toBe(media.offsetHeight + 'px');
      inFrame(el, 1366, root => {
        const list = root.querySelector('.seg-list')!, col = root.querySelector('.media')!;
        expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
        expect(Math.abs(list.getBoundingClientRect().bottom - col.getBoundingClientRect().bottom)).toBeLessThan(2);
      }, 500);
      inFrame(el, 800, root => { const list = root.querySelector('.seg-list')!; expect(list.scrollHeight).toBe(list.clientHeight); }, 500);
    });

    it('abgelaufener oder widerrufener Link (410) und unbekannter (404) → „Link abgelaufen“, kein Weg zur Liste', async () => {
      for (const status of [410, 404]) {
        TestBed.resetTestingModule();
        const fixture = await render({ getShared: () => throwError(() => new HttpErrorResponse({ status })) }, { token: 'weg' }, { mode: 'share' });
        const el: HTMLElement = fixture.nativeElement;
        expect(el.querySelector('app-share-unavailable mat-icon')?.textContent).toContain('link_off');
        expect(el.querySelector('app-share-unavailable h1')?.textContent).toContain('trainingVideos.share.expiredTitle');
        expect(el.querySelector('app-share-unavailable a.to-home')?.getAttribute('href')).toBe('/');
        expect(el.querySelector('a[href="/training-videos"]')).toBeNull();
      }
    });

    it('Besitzer: Teilen-Feld da; Admin bei fremder Stunde (ownerName) nicht', async () => {
      const svc = { get: () => of(lesson()), accessToken: () => of('t'), videoUrl: () => '/v', shares: () => of([]) };
      let fixture = await render(svc, { id: '7' }, {});
      expect(fixture.nativeElement.querySelector('app-training-share-panel')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.tv-game-open')).not.toBeNull();
      TestBed.resetTestingModule();
      fixture = await render({ ...svc, get: () => of(lesson({ ownerName: 'patrik' })) }, { id: '7' }, {});
      expect(fixture.nativeElement.querySelector('app-training-share-panel')).toBeNull();
    });
  });

  describe('Nachspielen über /tl/:token/drill', () => {
    it('lädt über das Token und speichert KEINEN Stand', async () => {
      const saveProgress = jasmine.createSpy('saveProgress');
      setup({ getShared: () => of(lesson()), saveProgress }, routeFor({ token: 'tok' }, { mode: 'share' }));
      const fixture = TestBed.createComponent(TrainingDrillComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      const c = fixture.componentInstance;
      expect(c.items().length).toBe(1);
      c.skip();
      await fixture.whenStable();
      expect(saveProgress).not.toHaveBeenCalled();
      expect(c.status()).toBe('skipped');
      expect(c.backLink()).toEqual(['/tl', 'tok']);
    });

    it('„Überspringen“ und danach „Weiter“ stehen rechts in der Knopfzeile', async () => {
      setup({ getShared: () => of(lesson()) }, routeFor({ token: 'tok' }, { mode: 'share' }));
      const fixture = TestBed.createComponent(TrainingDrillComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      const expectRight = (sel: string) => {
        for (const width of [358, 700]) {
          inFrame(el, width, root => {
            const btn = root.querySelector(sel)!;
            expect(btn.getBoundingClientRect().right).withContext(sel + width).toBeCloseTo(btn.parentElement!.getBoundingClientRect().right, 0);
          });
        }
      };
      expectRight('.tv-skip');
      fixture.componentInstance.skip();
      await fixture.whenStable();
      expectRight('.tv-next');
    });

    it('Rohzitat steht zugeklappt unter dem Trainerkommentar — „Weiter“ blieb sonst weit unter dem Rand', async () => {
      const l = lesson();
      l.segments[0].quote = 'Also, ja, ich weiß nicht. '.repeat(100);
      setup({ getShared: () => of(l) }, routeFor({ token: 'tok' }, { mode: 'share' }));
      const fixture = TestBed.createComponent(TrainingDrillComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      fixture.componentInstance.skip();
      await fixture.whenStable();
      const raw = (fixture.nativeElement as HTMLElement).querySelector<HTMLDetailsElement>('details.raw')!;
      expect(raw.open).toBeFalse();
      expect(raw.offsetHeight).toBeLessThan(60);
    });

    // d12-rk-tl-link-abgelaufen-ohne-leerseite: toter Link → derselbe Zustand wie /tl/:token, ohne Kopf und Zurück-Pfeil.
    it('abgelaufener Link zeigt Symbol, Titel, Satz und „Zur Startseite“, keinen Zurück-Pfeil', async () => {
      setup({ getShared: () => throwError(() => new HttpErrorResponse({ status: 410 })) }, routeFor({ token: 'weg' }, { mode: 'share' }));
      const fixture = TestBed.createComponent(TrainingDrillComponent);
      fixture.autoDetectChanges();
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('app-share-unavailable mat-icon')?.textContent).toContain('link_off');
      expect(el.querySelector('app-share-unavailable h1')?.textContent).toContain('trainingVideos.share.expiredTitle');
      expect(el.textContent).toContain('trainingVideos.share.expiredText');
      expect(el.querySelector('app-share-unavailable a.to-home')?.getAttribute('href')).toBe('/');
      expect(el.textContent).not.toContain('arrow_back');
      expect(el.querySelector('.header')).toBeNull();
    });

  });
});
