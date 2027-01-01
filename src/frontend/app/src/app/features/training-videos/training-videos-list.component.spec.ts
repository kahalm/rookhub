import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { TrainingVideosListComponent, displayFen, looksLikeFen, pickPart, sortPositionHits } from './training-videos-list.component';
import { TrainingLessonListItem, TrainingSearchHit, TrainingVideosService } from './training-videos.service';
import { atWindowWidth } from '../../testing/window-width';
import { clickCenter, clickFreeSpot, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';

function hit(p: Partial<TrainingSearchHit>): TrainingSearchHit {
  return { kind: 'segment', lessonId: 1, date: '2026-10-27', segmentId: 5, startSec: 730, fen: null, move: null, text: 'x',
    gameLabel: 'A – B', category: null, sameSide: null, ...p };
}

describe('TrainingVideosListComponent', () => {
  it('erkennt FEN (auch nur das Figurenfeld) und ergänzt fürs Brett Weiß am Zug', () => {
    expect(looksLikeFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')).toBeTrue();
    expect(looksLikeFen('8/8/8/8/8/8/8/K6k')).toBeTrue();
    expect(looksLikeFen('Läuferopfer auf h7')).toBeFalse();
    expect(displayFen('8/8/8/8/8/8/8/K6k')).toBe('8/8/8/8/8/8/8/K6k w - - 0 1');
  });

  it('Stellungstreffer mit gleichem Zugrecht zuerst, sonst Reihenfolge des Servers', () => {
    const sorted = sortPositionHits([hit({ segmentId: 1, sameSide: false }), hit({ segmentId: 2, sameSide: true }), hit({ segmentId: 3, sameSide: null }), hit({ segmentId: 4, sameSide: true })]);
    expect(sorted.map(h => h.segmentId)).toEqual([2, 4, 1, 3]);
  });

  async function render(svc: Partial<TrainingVideosService>) {
    TestBed.configureTestingModule({
      imports: [TrainingVideosListComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: TrainingVideosService, useValue: svc }],
    });
    const fixture = TestBed.createComponent(TrainingVideosListComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('zeigt die Stunden als Karten mit „Ansehen“ und „Nachspielen“; Ladefehler ist kein Leerzustand', async () => {
    const fixture = await render({
      list: () => of([{ id: 4, date: '2026-10-27', summary: 'Kurz', durationSec: 3725, hasVideo: true, segmentCount: 18,
        games: [{ key: 'g', kind: 'own', white: 'Anna', black: '?', event: null, year: null, eco: null, result: null, fromSec: null, toSec: null, rookhubGameId: null, matchConfidence: null, hasPgn: false }],
        ownerName: null }]),
    });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.lesson').length).toBe(1);
    expect(el.querySelector('.duration')!.textContent).toContain('1:02:05');
    expect(el.querySelector('.tv-watch')!.getAttribute('href')).toBe('/training-videos/4');
    expect(el.querySelector('.tv-drill')!.getAttribute('href')).toBe('/training-videos/4/drill');
    TestBed.resetTestingModule();
    const failed = await render({ list: () => throwError(() => new Error('x')) });
    expect((failed.nativeElement as HTMLElement).querySelector('app-load-error')).not.toBeNull();
    expect((failed.nativeElement as HTMLElement).querySelector('.empty-state')).toBeNull();
  });

  it('d14: Züge in Zusammenfassung und Treffer in der Sprache der Oberfläche; Partie und Art nicht zusammengeklebt', async () => {
    const lesson = { id: 4, date: '2026-10-27', summary: 'Nach 14.Qe3? Nc6', durationSec: 3725, hasVideo: true, segmentCount: 18, ownerName: null,
      games: [{ key: 'g', kind: 'own', white: 'Anna', black: 'Ben', event: null, year: null, eco: null, result: null, fromSec: null, toSec: null, rookhubGameId: null, matchConfidence: null, hasPgn: false }] } as unknown as TrainingLessonListItem;
    const fixture = await render({ list: () => of([lesson]), searchText: () => of({ hits: [hit({ text: 'Besser Rxe5' })], truncated: false }) });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.lesson')!.textContent).toContain('Nach 14.Qe3? Nc6');
    TestBed.inject(TranslateService).use('de');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.lesson')!.textContent).toContain('Nach 14.De3? Sc6');
    const name = el.querySelector('.game-name')!, kind = el.querySelector('.chip.kind')!;
    expect(name.parentElement!.textContent).toMatch(/Ben\s+trainingVideos/);
    expect(kind.getBoundingClientRect().left - name.getBoundingClientRect().right).toBeGreaterThanOrEqual(6);
    fixture.componentInstance.query.set('Turm');
    fixture.componentInstance.submit();
    await fixture.whenStable();
    expect(el.textContent).toContain('Besser Txe5');
  });

  it('Textsuche erst ab drei Buchstaben; Treffer verlinken auf Zeit und Segment', async () => {
    const searchText = jasmine.createSpy('searchText').and.returnValue(of({ hits: [hit({ move: 'Nf3' })], truncated: false }));
    const fixture = await render({ list: () => of([]), searchText });
    const c = fixture.componentInstance;
    c.query.set('ab');
    c.submit();
    expect(searchText).not.toHaveBeenCalled();
    expect(c.hint()).toBe('trainingVideos.search.tooShort');
    c.query.set('Läufer');
    c.submit();
    await fixture.whenStable();
    expect(searchText).toHaveBeenCalledWith('Läufer');
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.tv-hit-watch')!.getAttribute('href')).toBe('/training-videos/1?t=730&seg=5');
    expect(el.querySelector('.tv-hit-drill')!.getAttribute('href')).toBe('/training-videos/1/drill?seg=5');
  });

  describe('Suche und Adresse', () => {
    const FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const url = () => TestBed.inject(Router).url;

    it('Stellungssuche, dann Textsuche, dann Teil gewechselt: die Texttreffer bleiben stehen', async () => {
      const searchText = jasmine.createSpy('searchText').and.returnValue(of({ hits: [hit({ segmentId: 7 })], truncated: false }));
      const searchPosition = jasmine.createSpy('searchPosition').and.returnValue(of({ hits: [], truncated: false }));
      const fixture = await render({ list: () => of([]), searchText, searchPosition });
      const c = fixture.componentInstance;
      c.selectPart('general');
      await fixture.whenStable();
      c.query.set(FEN);
      c.submit();
      await fixture.whenStable();
      expect(searchPosition).toHaveBeenCalledOnceWith(FEN);
      expect(url()).toContain('part=general');
      c.query.set('Läufer');
      c.submit();
      await fixture.whenStable();
      expect(url()).not.toContain('fen=');
      c.selectPart('private');
      await fixture.whenStable();
      expect(searchPosition).toHaveBeenCalledTimes(1);
      expect(c.search()?.kind).toBe('text');
      expect(c.query()).toBe('Läufer');
    });

    it('Textsuche steht in der Adresse: Zurück aus einer Stunde zeigt sie wieder; leeres Feld beendet sie', async () => {
      const searchText = jasmine.createSpy('searchText').and.returnValue(of({ hits: [hit({ move: 'Nf3', text: 'Der Plan' })], truncated: false }));
      const fixture = await render({ list: () => of([]), searchText });
      const c = fixture.componentInstance;
      c.query.set('Läufer');
      c.submit();
      await fixture.whenStable();
      expect(TestBed.inject(Router).parseUrl(url()).queryParams['q']).toBe('Läufer');
      expect(searchText).toHaveBeenCalledTimes(1);
      expect((fixture.nativeElement as HTMLElement).querySelector('.snippet')!.textContent).toContain('Nf3 Der Plan');
      c.query.set('');
      c.submit();
      await fixture.whenStable();
      expect(c.search()).toBeNull();
      expect(c.hint()).toBeNull();
      expect(url()).not.toContain('q=');
      await TestBed.inject(Router).navigateByUrl('/?q=Turm');
      await fixture.whenStable();
      expect(searchText).toHaveBeenCalledWith('Turm');
      expect(c.query()).toBe('Turm');
    });

    it('Suche geleert, während sie noch läuft: ihre Treffer erscheinen nicht mehr, der Teil bleibt', async () => {
      const hits$ = new Subject<{ hits: TrainingSearchHit[]; truncated: boolean }>();
      const fixture = await render({ list: () => of([]), searchPosition: () => hits$ });
      const c = fixture.componentInstance;
      c.selectPart('general');
      await fixture.whenStable();
      c.query.set(FEN);
      c.submit();
      await fixture.whenStable();
      expect(c.searching()).toBeTrue();
      c.clear();
      await fixture.whenStable();
      expect(c.searching()).toBeFalse();
      hits$.next({ hits: [hit({})], truncated: false });
      expect(c.search()).toBeNull();
      expect(url()).toContain('part=general');
      expect(url()).not.toContain('fen=');
    });

    it('Zurück zur Adresse ohne Stellung nimmt deren Treffer weg', async () => {
      const fixture = await render({ list: () => of([]), searchPosition: () => of({ hits: [hit({})], truncated: false }) });
      const c = fixture.componentInstance;
      c.query.set(FEN);
      c.submit();
      await fixture.whenStable();
      expect(c.search()?.hits.length).toBe(1);
      await TestBed.inject(Router).navigateByUrl('/');
      await fixture.whenStable();
      expect(c.search()).toBeNull();
      expect(c.query()).toBe('');
    });
  });

  // Ganze Karte / ganze Trefferzeile klickbar (DESIGN 5.2): die Fläche gehört „Ansehen“, „Mehr“ und „Nachspielen“ bleiben
  // eigene Ziele — Treffertest am gerenderten Element.
  it('Stundenkarte als Ganzes klickbar: Fläche → „Ansehen“; „Mehr“ und „Nachspielen“ treffen sich selbst', async () => {
    const fixture = await render({
      list: () => of([{ id: 4, date: '2026-10-27', summary: 'Sehr lange Zusammenfassung der Stunde. '.repeat(20), durationSec: 3725, hasVideo: true, segmentCount: 18,
        games: [{ key: 'g', kind: 'own', white: 'Anna', black: 'Bert', event: null, year: null, eco: null, result: null, fromSec: null, toSec: null, rookhubGameId: null, matchConfidence: null, hasPgn: false }],
        ownerName: null }]),
    });
    const went = recordNavigation();
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.lesson')!;
    const watch = card.querySelector<HTMLElement>('a.tv-watch')!;
    expectWholeTileClickable(card, watch);
    clickFreeSpot(card, watch);
    clickCenter(card.querySelector('.lesson-head h2')!);
    clickCenter(card.querySelector('.game-name')!);
    clickCenter(card.querySelector('a.tv-drill')!);
    expect(went()).toEqual(['/training-videos/4', '/training-videos/4', '/training-videos/4', '/training-videos/4/drill']);
    const more = card.querySelector<HTMLElement>('.clamp-more');
    if (more) {
      clickCenter(more);
      expect(fixture.componentInstance.open().has(4)).withContext('„Mehr“ klappt auf').toBeTrue();
      expect(went().length).toBe(4);
    }
  });

  it('Trefferzeile als Ganzes klickbar: Fläche → „Ansehen“ an der Stelle, „Nachspielen ab hier“ bleibt eigenes Ziel', async () => {
    const searchText = jasmine.createSpy('searchText').and.returnValue(of({ hits: [hit({ move: 'Nf3', text: 'Der Springer gehört nach f3.' })], truncated: false }));
    const fixture = await render({ list: () => of([]), searchText });
    fixture.componentInstance.query.set('Springer');
    fixture.componentInstance.submit();
    await fixture.whenStable();
    const went = recordNavigation();
    const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('li.hit')!;
    const watch = row.querySelector<HTMLElement>('a.tv-hit-watch')!;
    expectWholeTileClickable(row, watch);
    clickFreeSpot(row, watch);
    clickCenter(row.querySelector('.snippet')!);
    clickCenter(row.querySelector('a.tv-hit-drill')!);
    expect(went()).toEqual(['/training-videos/1?t=730&seg=5', '/training-videos/1?t=730&seg=5', '/training-videos/1/drill?seg=5']);
  });

  function item(id: number, part: 'private' | 'general'): TrainingLessonListItem {
    return { id, date: '2026-10-27', summary: null, durationSec: null, hasVideo: true, segmentCount: 1, games: [], ownerName: null, part };
  }

  it('Vorgabe-Teil: aus der Adresse, sonst privat — nur allgemeine Einträge → allgemein', () => {
    expect(pickPart('general', [item(1, 'private')])).toBe('general');
    expect(pickPart(null, [item(1, 'private'), item(2, 'general')])).toBe('private');
    expect(pickPart(null, [item(2, 'general')])).toBe('general');
    expect(pickPart('quatsch', [])).toBe('private');
    expect(pickPart(null, [{ ...item(3, 'private'), part: undefined }])).toBe('private');   // ältere Antwort ohne Feld
  });

  it('trennt private und allgemeine Partien per Umschalter mit Anzahl; jede Karte nennt den Teil', async () => {
    const fixture = await render({ list: () => of([item(1, 'private'), item(2, 'general'), item(3, 'general')]) });
    const el: HTMLElement = fixture.nativeElement;
    const toggles = el.querySelectorAll('mat-button-toggle');
    expect(toggles.length).toBe(2);
    expect(toggles[0].textContent).toContain('(1)');
    expect(toggles[1].textContent).toContain('(2)');
    expect(el.querySelectorAll('.lesson').length).toBe(1);
    expect(el.querySelector('.lesson .part-label')!.textContent).toContain('trainingVideos.part.private');
    fixture.componentInstance.selectPart('general');
    await fixture.whenStable();
    expect(el.querySelectorAll('.lesson').length).toBe(2);
    expect(el.querySelector('.lesson .part-label')!.textContent).toContain('trainingVideos.part.general');
  });

  it('d16: erst 12 Stunden, der Rest auf Knopfdruck; steht in der Adresse, Teilwechsel klappt wieder ein', async () => {
    const fixture = await render({ list: () => of([...Array.from({ length: 15 }, (_, i) => item(i + 1, 'private')), item(99, 'general')]) });
    const el: HTMLElement = fixture.nativeElement;
    const count = () => el.querySelectorAll('.lesson').length;
    expect(count()).toBe(12);
    el.querySelector<HTMLButtonElement>('.tv-all')!.click();
    await fixture.whenStable();
    expect(count()).toBe(15);
    expect(el.querySelector('.tv-all')).toBeNull();
    expect(TestBed.inject(Router).url).toContain('all=1');
    fixture.componentInstance.selectPart('general');
    await fixture.whenStable();
    fixture.componentInstance.selectPart('private');
    await fixture.whenStable();
    expect(count()).toBe(12);
    expect(TestBed.inject(Router).url).not.toContain('all=');
  });

  // d13-rk-trainerstunden-liste-vorlauf: am Handy begann die erste Stunde erst bei 57 % der Höhe.
  it('Einleitung im ? am Titel; am Handy Symbolknöpfe in Titel- und Suchzeile, der Name bleibt', async () => {
    let el: HTMLElement = (await render({ list: () => of([item(1, 'private')]) })).nativeElement;
    expect(el.querySelector('.intro')).toBeNull();
    expect(el.querySelector('h1 app-help-hint button')!.getAttribute('aria-label')).toBe('trainingVideos.intro');
    const find = () => ['.tv-notebook', '.tv-questions', '.tv-search', '.tv-setup'].map(s => el.querySelector<HTMLElement>(s)!);
    let buttons = find();
    const names = ['trainingVideos.notebook.open', 'trainingVideos.questionSet', 'common.search', 'trainingVideos.search.setup'];
    // breit: sichtbarer Text, kein doppelter Name
    expect(buttons.map(b => b.querySelector('.btn-text')!.textContent)).toEqual(names);
    expect(buttons.every(b => !b.hasAttribute('aria-label'))).toBeTrue();

    TestBed.resetTestingModule();
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake(q => {
      const mql = real(q);
      return q === '(max-width: 599.98px)' ? new Proxy(mql, { get: (t, k) => {
        const v = k === 'matches' ? true : Reflect.get(t, k, t);
        return typeof v === 'function' ? v.bind(t) : v;
      } }) : mql;
    });
    el = (await render({ list: () => of([item(1, 'private')]) })).nativeElement;
    buttons = find();
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(names);
    el.style.display = 'block';
    for (const w of [390, 320]) {
      el.style.width = `${w}px`;
      atWindowWidth(w, () => {
        const r = buttons.map(b => b.getBoundingClientRect());
        for (const b of r) expect([Math.round(b.width), Math.round(b.height)]).withContext(`${w} px`).toEqual([44, 44]);
        const title = el.querySelector('h1')!.getBoundingClientRect(), field = el.querySelector('.q-field')!.getBoundingClientRect();
        expect(r[0].top).withContext('neben dem Titel').toBeLessThan(title.bottom);
        expect(r[3].top).withContext('neben dem Suchfeld').toBeLessThan(field.bottom);
        expect(r[3].right).toBeLessThanOrEqual(el.getBoundingClientRect().right);
      });
    }
  });

  it('d15: das kleine Brett der Stellungssuche trägt keine Knopfzeile (DESIGN 5.12)', async () => {
    const fixture = await render({ list: () => of([]), searchPosition: () => of({ hits: [], truncated: false }) });
    fixture.componentInstance.query.set('8/8/8/8/8/8/8/K6k w - - 0 1');
    fixture.componentInstance.submit();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.mini-board app-chess-board')).not.toBeNull();
    expect(el.querySelector('.mini-board app-board-fullscreen-button')).toBeNull();
  });
});
