import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PromptService } from '../../../shared/prompt-dialog/prompt-dialog.component';
import { useRealTranslations } from '../../../testing/real-translations';
import { AnalysisRoomService } from './analysis-room.service';
import { AnalysisRoomListItem } from './analysis-room.models';
import { MyRoomsPageComponent } from './my-rooms-page.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const item = (over: Partial<AnalysisRoomListItem>): AnalysisRoomListItem => ({
  token: 'T1', title: 'Anna – Ben', startFen: START, pos: ['e2e4'], createdAt: '2026-12-01T10:00:00Z',
  lastActivityAt: '2026-12-05T10:00:00Z', participants: 3, online: 1, isOwner: true, moves: 12, ...over,
});

describe('MyRoomsPageComponent (1.103.0)', () => {
  function setup(list: AnalysisRoomListItem[]) {
    const api = {
      mine: () => of(list), rename: jasmine.createSpy('rename').and.returnValue(of(undefined)),
      remove: jasmine.createSpy('remove').and.returnValue(of(undefined)), storedKey: () => null,
    };
    TestBed.configureTestingModule({
      imports: [MyRoomsPageComponent],
      providers: [provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AnalysisRoomService, useValue: api },
        { provide: ConfirmService, useValue: { ask: () => of(true) } },
        { provide: PromptService, useValue: { ask: () => of({ title: ' Neu ' }) } }],
    });
    const fixture = TestBed.createComponent(MyRoomsPageComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, api };
  }

  it('listet Räume mit Name, Vorschau-Stellung und Zahlen; ohne Namen „ohne Namen“', () => {
    const { fixture, c } = setup([item({}), item({ token: 'T2', title: null, isOwner: false, pos: [] })]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('li.room').length).toBe(2);
    expect(el.querySelector('.name')!.textContent!.trim()).toBe('Anna – Ben');
    expect(c.fen(item({}))).toContain('4P3');
    expect(c.name(item({ title: null }))).toBe('analysisRoom.mine.untitled');
  });

  it('umbenennen und löschen aktualisieren die Liste', () => {
    const { c, api } = setup([item({}), item({ token: 'T2' })]);
    c.rename(c.rooms()![0]);
    expect(api.rename).toHaveBeenCalledWith('T1', 'Neu');
    expect(c.rooms()![0].title).toBe('Neu');
    c.remove(c.rooms()![1]);
    expect(api.remove).toHaveBeenCalledWith('T2');
    expect(c.rooms()!.length).toBe(1);
  });

  // d16-rk-raeume-halbzuege-als-zuege: gezählt werden alle Knoten des Baums, also Halbzüge samt Varianten.
  it('die Zahl der Züge heißt „Halbzüge“, mit Einzahl', async () => {
    const { fixture } = setup([item({ moves: 2 }), item({ token: 'T2', moves: 1 })]);
    await useRealTranslations('de');
    fixture.detectChanges();
    const rooms = [...(fixture.nativeElement as HTMLElement).querySelectorAll('li.room')].map(r => r.textContent!);
    expect(rooms[0]).toContain('2 Halbzüge');
    expect(rooms[1]).toMatch(/1 Halbzug(?!e)/);
  });

  it('leere Liste zeigt den Hinweis', () => {
    const { fixture } = setup([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.empty')).not.toBeNull();
  });

  it('Einleitung: ein Satz, die Aufbewahrung hinter dem ? (d15-rk-raeume-einleitung-zwei-saetze)', () => {
    const intro = (setup([]).fixture.nativeElement as HTMLElement).querySelector('.intro')!;
    expect(intro.firstChild!.textContent).toBe('analysisRoom.mine.intro');
    expect(intro.querySelector('.rh-nowrap > app-help-hint button')!.getAttribute('aria-label')).toBe('analysisRoom.mine.introHelp');
  });

  // d15-rk-raeume-oeffnen-nicht-rechts
  for (const [width, beside] of [[820, true], [390, false]] as const) {
    it(`${width} px: „Öffnen“ und ⋮ ${beside ? 'rechts neben' : 'unter'} den Angaben, in der Karte`, () => {
      const { fixture } = setup([item({})]);
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', { analysisRoom: { toBoard: 'Zum Analysebrett', mine: { open: 'Öffnen' } } });
      translate.use('en');
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      el.style.cssText = `display: block; width: ${width}px`;
      const rect = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
      const [info, actions, room] = [rect('.info'), rect('.actions'), rect('.room')];
      if (beside) expect(actions.left).toBeGreaterThanOrEqual(info.right);
      else expect(actions.top).toBeGreaterThanOrEqual(info.bottom);
      expect(info.left).toBeGreaterThan(rect('.thumb').right);
      expect(rect('.actions a').left).toBeGreaterThanOrEqual(info.left - 1);
      expect(actions.right).toBeLessThanOrEqual(room.right);
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
    });
  }
});
