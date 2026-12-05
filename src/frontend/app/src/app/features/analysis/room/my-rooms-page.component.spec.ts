import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PromptService } from '../../../shared/prompt-dialog/prompt-dialog.component';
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

  it('leere Liste zeigt den Hinweis', () => {
    const { fixture } = setup([]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.empty')).not.toBeNull();
  });
});
