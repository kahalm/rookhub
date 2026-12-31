import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatChipListbox } from '@angular/material/chips';
import { MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { CountedGamesComponent } from './counted-games.component';
import { CountSettings, CountedGame } from './counted-games.service';

const BASE = '/api/repertoires/counted-games';

function settings(over: Partial<CountSettings> = {}): CountSettings {
  return {
    enabled: true, since: '2026-12-20', speeds: ['blitz', 'rapid'], online: false, withoutNames: false, lastRunAt: null,
    repertoires: [{ id: 1, name: 'Weiß', counts: true }, { id: 2, name: 'Schwarz', counts: true }], ...over,
  };
}

function game(over: Partial<CountedGame> = {}): CountedGame {
  return {
    id: 7, gameId: 70, url: null, white: 'A', black: 'B', result: '1-0', color: 'w', playedAt: '2026-12-21T18:00:00Z', counted: true, right: 3, wrong: 1, kept: 0,
    moves: [
      { ply: 1, san: 'e4', expected: null, right: true, levelBefore: 3, levelAfter: 4, dueAt: '2026-12-24T06:00:00Z' },
      { ply: 5, san: 'h3', expected: 'Bc4', right: false, levelBefore: 6, levelAfter: 1, dueAt: '2026-12-21T22:00:00Z' },
    ], ...over,
  };
}

describe('CountedGamesComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<CountedGamesComponent>;
  let el: HTMLElement;
  const snack = { info: jasmine.createSpy('info') };

  beforeEach(() => {
    snack.info.calls.reset();
    TestBed.configureTestingModule({
      imports: [CountedGamesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService(), { provide: SnackbarService, useValue: snack }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CountedGamesComponent);
    el = fixture.nativeElement;
  });
  afterEach(() => http.verify());

  function open(s = settings(), games: CountedGame[] = [], total = games.length): void {
    fixture.detectChanges();
    http.expectOne(`${BASE}/settings`).flush(s);
    http.expectOne(r => r.url === BASE).flush({ total, games });
    fixture.detectChanges();
  }
  const change = (type: Parameters<typeof By.directive>[0], event: string, value: unknown, at = 0) => {
    fixture.debugElement.queryAll(By.directive(type))[at].triggerEventHandler(event, value);
    fixture.detectChanges();
  };
  const saved = (answer: CountSettings) => {
    const put = http.expectOne({ method: 'PUT', url: `${BASE}/settings` });
    put.flush(answer);
    fixture.detectChanges();
    return put.request.body;
  };

  it('aus: nur der Schalter; Einschalten speichert und gleicht gleich ab', () => {
    open(settings({ enabled: false, since: null }));
    expect(el.querySelector('.speeds')).toBeNull();
    expect(el.querySelector('.empty')).toBeNull();

    change(MatSlideToggle, 'change', { checked: true });
    expect(saved(settings())).toEqual({ enabled: true, speeds: ['blitz', 'rapid'], online: false, excluded: [] });
    http.expectOne({ method: 'POST', url: `${BASE}/run` }).flush({ games: 1, pending: 0, online: [] });
    http.expectOne(r => r.url === BASE).flush({ total: 1, games: [game()] });
    fixture.detectChanges();

    expect(el.querySelector('.ran')!.textContent).toContain('countedGames.ranOne');
    expect(el.querySelectorAll('.row').length).toBe(1);
  });

  it('eine Partie: Fehler mit gespieltem und gelerntem Zug, Vorgerücktes als Zahl, Link in die Partie', () => {
    open(settings(), [game()]);
    const row = el.querySelector('.row')!;
    expect(row.querySelector('.mistake')!.textContent).toMatch(/3\.\s+h3\s+repertoire\.countedGames\.insteadOf\s+[BL]c4/);
    expect(row.querySelector('.advanced')!.textContent).toContain('advancedOne');
    expect(row.querySelector('.who a')!.getAttribute('href')).toBe('/games/70');
    expect(row.querySelector('.wrong')).not.toBeNull();
  });

  it('nur auf der Plattform: Link dorthin; ohne geänderte Stellung kein Knopf', () => {
    open(settings(), [game({ gameId: null, url: 'https://lichess.org/abcd1234', moves: [], wrong: 0 })]);
    expect(el.querySelector('.who a')!.getAttribute('href')).toBe('https://lichess.org/abcd1234');
    expect(el.querySelector('.toggle')).toBeNull();
    expect(el.querySelector('.wrong')).toBeNull();
  });

  it('„Nicht werten“ nimmt zurück, sagt, was blieb, und lässt sich umkehren', () => {
    open(settings(), [game()]);
    el.querySelector<HTMLElement>('.toggle')!.click();
    const put = http.expectOne({ method: 'PUT', url: `${BASE}/7` });
    expect(put.request.body).toEqual({ counted: false });
    put.flush(game({ counted: false, kept: 1 }));
    fixture.detectChanges();
    expect(snack.info).toHaveBeenCalledOnceWith('repertoire.countedGames.keptOne');
    expect(el.querySelector('.row')!.classList).toContain('not-counted');
    expect(el.querySelector('.toggle')!.textContent).toContain('recount');

    el.querySelector<HTMLElement>('.toggle')!.click();
    const again = http.expectOne({ method: 'PUT', url: `${BASE}/7` });
    expect(again.request.body).toEqual({ counted: true });
    again.flush(null, { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(el.querySelector('.row')!.classList).withContext('Fehler: bleibt').toContain('not-counted');
  });

  it('ohne Bedenkzeit wird nicht gespeichert', () => {
    open();
    change(MatChipListbox, 'change', { value: [] });
    http.expectNone({ method: 'PUT', url: `${BASE}/settings` });
    expect(el.querySelector('.need-speed')).not.toBeNull();
    change(MatChipListbox, 'change', { value: ['unknown', 'rapid'] });
    expect(saved(settings()).speeds).toEqual(['rapid', 'unknown']);
    expect(el.querySelector('.need-speed')).toBeNull();
  });

  it('Repertoires: gespeichert wird beim Schließen des Felds und nur bei einer Änderung', () => {
    open();
    change(MatSelect, 'selectionChange', { value: [2] });
    http.expectNone({ method: 'PUT', url: `${BASE}/settings` });
    change(MatSelect, 'openedChange', false);
    expect(saved(settings()).excluded).toEqual([1]);
    change(MatSelect, 'openedChange', false);
    http.expectNone({ method: 'PUT', url: `${BASE}/settings` });
  });

  it('Speichern gescheitert: der alte Stand steht wieder da, mit Meldung', () => {
    open();
    change(MatSlideToggle, 'change', { checked: true }, 1);
    http.expectOne({ method: 'PUT', url: `${BASE}/settings` }).flush(null, { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(fixture.componentInstance.settings()!.online).toBeFalse();
    expect(snack.info).toHaveBeenCalled();
  });

  it('noch nicht eingelesene Repertoires und eine gescheiterte Plattform stehen beim Knopf', () => {
    open(settings({ online: true }));
    el.querySelector<HTMLElement>('.run-now')!.click();
    http.expectOne({ method: 'POST', url: `${BASE}/run` }).flush({
      games: 0, pending: 2, online: [{ platform: 'lichess', status: 'limited', count: 0, truncated: false }, { platform: 'chess.com', status: 'noName', count: 0, truncated: false }],
    });
    fixture.detectChanges();
    expect(el.querySelector('.ran')!.textContent).toContain('countedGames.pending');
    expect(el.querySelectorAll('.platform').length).toBe(1);
  });

  it('„Weitere zeigen“ hängt an und zeigt keine Partie doppelt', () => {
    open(settings(), [game(), game({ id: 6 })], 3);
    el.querySelector<HTMLElement>('.more')!.click();
    const next = http.expectOne(r => r.url === BASE);
    expect(next.request.params.get('skip')).toBe('2');
    next.flush({ total: 3, games: [game({ id: 6 }), game({ id: 5 })] });
    fixture.detectChanges();
    expect(fixture.componentInstance.games().map(g => g.id)).toEqual([7, 6, 5]);
    expect(el.querySelector('.more')).toBeNull();
  });
});
