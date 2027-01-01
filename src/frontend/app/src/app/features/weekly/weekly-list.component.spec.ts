import { of, throwError } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { WeeklyService } from './weekly.service';
import { WeeklyListComponent } from './weekly-list.component';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';
import { clickCenter, clickFreeSpot, expectTileNotClickable, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';

describe('WeeklyListComponent file validation', () => {
  let component: WeeklyListComponent;
  let infoCalls: number;

  beforeEach(() => {
    infoCalls = 0;
    const snackbar = { info: () => { infoCalls++; } } as any;
    const translate = { instant: (k: string) => k } as any;
    component = new WeeklyListComponent({} as any, {} as any, snackbar, translate, {} as any, {} as any);
  });

  function selectFile(name: string, size: number): HTMLInputElement {
    const file = new File(['x'], name, { type: 'application/octet-stream' });
    Object.defineProperty(file, 'size', { value: size });
    const input = { files: [file], value: 'preset' } as unknown as HTMLInputElement;
    component.onFileSelected({ target: input } as unknown as Event);
    return input;
  }

  it('accepts a valid .pgn file', () => {
    selectFile('lines.pgn', 1024);
    expect(component.uploadFile).toBeTruthy();
    expect(component.uploadFileName).toBe('lines.pgn');
    expect(infoCalls).toBe(0);
  });

  it('rejects a non-.pgn file and clears the selection', () => {
    const input = selectFile('evil.exe', 1024);
    expect(component.uploadFile).toBeNull();
    expect(component.uploadFileName).toBe('');
    expect(input.value).toBe('');
    expect(infoCalls).toBe(1);
  });

  it('rejects a .pgn file larger than 10 MB', () => {
    selectFile('huge.pgn', 10 * 1024 * 1024 + 1);
    expect(component.uploadFile).toBeNull();
    expect(infoCalls).toBe(1);
  });
});

// F5-009: Termin wird als Wandzeit eingegeben, der Server vergleicht mit UtcNow -> als UTC mit Z schicken
// und den (zonenlosen) UTC-Wert des Servers in Ortszeit zurücklesen. Erwartungen über new Date(y, m, d, h, mi)
// -> gilt in jeder Zeitzone.
describe('WeeklyListComponent Termin als UTC', () => {
  let component: WeeklyListComponent;
  let weekly: any;

  beforeEach(() => {
    weekly = {
      create: jasmine.createSpy('create').and.returnValue(of({})),
      update: jasmine.createSpy('update').and.callFake((id: number, dto: any) => of({ id, scheduledAt: dto.scheduledAt })),
      getAll: jasmine.createSpy('getAll').and.returnValue(of([])),
    };
    const snackbar = { info: () => {} } as any;
    const translate = { instant: (k: string) => k } as any;
    component = new WeeklyListComponent({ isLoggedIn: false } as any, weekly, snackbar, translate, {} as any, {} as any);
  });

  it('upload schickt die eingegebene Wandzeit als UTC-ISO mit Z', () => {
    component.uploadFile = new File(['1. e4 *'], 'post.pgn');
    component.uploadDate = '2026-06-08';
    component.uploadTime = '19:00';
    component.upload();
    expect(weekly.create).toHaveBeenCalled();
    expect(weekly.create.calls.mostRecent().args[1]).toBe(new Date(2026, 5, 8, 19, 0).toISOString());
  });

  it('Inline-Bearbeitung schickt die Wandzeit als UTC-ISO mit Z', () => {
    const row = { id: 7, title: 'T', description: null, scheduledAt: '', editDate: '2026-11-04', editTime: '19:00' } as any;
    component.savePost(row);
    expect(weekly.update.calls.mostRecent().args[1].scheduledAt).toBe(new Date(2026, 10, 4, 19, 0).toISOString());
  });

  it('liest den zonenlosen UTC-Termin des Servers in Ortszeit (Formular, Anzeige, Vorschlag)', () => {
    const at = new Date(2026, 5, 8, 19, 0);                        // eingegeben als 19:00 Ortszeit
    const fromApi = at.toISOString().replace(/\.\d{3}Z$/, '');     // DB-Wert ohne Zone, wie die API ihn liefert
    weekly.getAll.and.returnValue(of([{ id: 1, title: 'T', scheduledAt: fromApi }]));
    component.loadPosts();
    expect(component.rows[0].editDate).toBe('2026-06-08');
    expect(component.rows[0].editTime).toBe('19:00');
    expect(component.displayTime(component.rows[0])).toBe(at.getTime());
    expect(component.uploadDate).toBe('2026-06-15');
    expect(component.uploadTime).toBe('19:00');
  });
});

// Codereview F5-005: Anlegen/Bearbeiten/Löschen hängen am Recht weeklyposts.manage (wie der Server), nicht am Admin-Flag.
describe('WeeklyListComponent canManage', () => {
  it('follows weeklyposts.manage', () => {
    const make = (has: (p: string) => boolean) =>
      new WeeklyListComponent({ isAdmin: false, has } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    expect(make(p => p === 'weeklyposts.manage').canManage).toBeTrue();
    expect(make(() => false).canManage).toBeFalse();
  });
});

// Listenkarte im Lesemodus, bearbeitet wird über den Stift (Entwurf, erst beim Speichern übernommen).
describe('WeeklyListComponent Lesemodus + Bearbeiten', () => {
  let component: WeeklyListComponent;
  let weekly: any;

  beforeEach(() => {
    weekly = {
      update: jasmine.createSpy('update').and.callFake((id: number, dto: any) => of({ id, ...dto })),
      getAll: jasmine.createSpy('getAll').and.returnValue(of([])),
    };
    const translate = { instant: (k: string, p?: any) => k === 'weekly.title' ? 'Wochenpost' : (p ? `${k}:${p.title}` : k) } as any;
    component = new WeeklyListComponent({ isLoggedIn: false } as any, weekly, { info: () => {} } as any, translate, {} as any, {} as any);
  });

  it('beschriftet rein numerische Titel', () => {
    expect(component.titleLabel({ title: '3' } as any)).toBe('weekly.titleLabel:3');
    expect(component.titleLabel({ title: 'Wochenpost 5' } as any)).toBe('Wochenpost 5');
    expect(component.titleLabel({ title: 'Gabeln' } as any)).toBe('Gabeln');   // nur reine Zahlen bekommen das Wort
    expect(component.titleLabel({ title: '' } as any)).toBe('Wochenpost');
  });

  it('nennt die Puzzle-Anzahl nur, wenn sie bekannt ist', () => {
    expect(component.puzzleCount({ id: 1 } as any)).toBeNull();
    component.prog[1] = { total: 12 } as any;
    expect(component.puzzleCount({ id: 1 } as any)).toBe(12);
  });

  it('übernimmt den Entwurf erst beim Speichern und schließt danach', () => {
    const row = { id: 7, title: '3', description: null, scheduledAt: '', editDate: '2026-07-09', editTime: '21:00' } as any;
    component.startEdit(row);
    component.draft!.title = '4';
    component.draft!.time = '19:30';
    expect(row.title).toBe('3');
    component.saveEdit(row);
    const dto = weekly.update.calls.mostRecent().args[1];
    expect(dto.title).toBe('4');
    expect(dto.scheduledAt).toBe(new Date(2026, 6, 9, 19, 30).toISOString());
    expect(component.editId).toBeNull();
  });

  it('Abbrechen verwirft den Entwurf', () => {
    const row = { id: 7, title: '3', editDate: '2026-07-09', editTime: '21:00' } as any;
    component.startEdit(row);
    component.draft!.title = 'x';
    component.cancelEdit();
    expect(row.title).toBe('3');
    expect(weekly.update).not.toHaveBeenCalled();
  });

  it('Vorschau des Termins nur bei Datum und Uhrzeit', () => {
    expect(component.previewAt('', '21:00')).toBeNull();
    expect(component.previewAt('2026-07-16', '21:00')).toBe(new Date(2026, 6, 16, 21, 0).getTime());
  });
});

// d2-rk-weekly-upload: das offene Upload-Formular schob für Verwalter die Liste unter die Falz (Handy 99 % Vorlauf).
// Jetzt zugeklappt hinter „＋ Neuer Wochenpost" im Seitenkopf; nach „Anlegen" klappt es wieder zu.
describe('WeeklyListComponent Upload zugeklappt', () => {
  async function render() {
    const weekly = {
      getAll: () => of([{ id: 1, title: 'Wochenpost 1', scheduledAt: '2026-07-09T19:00:00', description: null }]),
      getAllProgress: () => of([]),
      create: jasmine.createSpy('create').and.returnValue(of({})),
    };
    await TestBed.configureTestingModule({
      imports: [WeeklyListComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true, isAdmin: false, has: (p: string) => p === 'weeklyposts.manage' } },
        { provide: WeeklyService, useValue: weekly },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(WeeklyListComponent);
    fixture.detectChanges();
    return { fixture, weekly };
  }

  it('zeigt das Formular erst nach dem Knopf im Kopf und klappt es nach „Anlegen" wieder zu', async () => {
    const { fixture, weekly } = await render();
    const el = fixture.nativeElement as HTMLElement;
    const c = fixture.componentInstance;
    expect(el.querySelector('.upload-card')).withContext('Vorgabe zu').toBeNull();
    expect(el.querySelector('.wp-list')).not.toBeNull();
    const toggle = el.querySelector('.header .header-actions button.upload-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.classList).toContain('mat-mdc-unelevated-button');
    toggle.click();
    fixture.detectChanges();
    expect(el.querySelector('.upload-card')).not.toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.classList).withContext('Hauptknopf ist jetzt „Anlegen“').toContain('mat-mdc-outlined-button');

    el.style.cssText = 'display: block; width: 788px';
    const mid = (s: string) => { const r = el.querySelector(s)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    expect(Math.abs(mid('.upload-row > button') - mid('.upload-row .f-date .mat-mdc-text-field-wrapper'))).toBeLessThanOrEqual(1);


    c.uploadFile = new File(['1. e4 *'], 'post.pgn');
    c.uploadDate = '2026-07-16';
    c.uploadTime = '19:00';
    c.upload();
    fixture.detectChanges();
    expect(weekly.create).toHaveBeenCalled();
    expect(c.showUpload()).toBeFalse();
    expect(el.querySelector('.upload-card')).toBeNull();
  });
});

/** UI-Sweep v1 (v1-rk-falsche-mehrzahl-puzzles, mitgeprüft): „1 Puzzle" statt „1 Puzzles" (DESIGN 5.13). */
describe('WeeklyListComponent Puzzle-Anzahl', () => {
  afterEach(() => TestBed.resetTestingModule());
  async function sched(total: number): Promise<string> {
    const weekly = {
      getAll: () => of([{ id: 1, title: 'Wochenpost 1', scheduledAt: '2026-07-09T19:00:00', description: null }]),
      getAllProgress: () => of([{ weeklyPostId: 1, total, solvedCount: 0 }]),
    };
    await TestBed.configureTestingModule({
      imports: [WeeklyListComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'de' }),
        { provide: AuthService, useValue: { isLoggedIn: true, isAdmin: false, has: () => false } },
        { provide: WeeklyService, useValue: weekly },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } }],
    }).compileComponents();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', { weekly: { puzzleCount: '{{count}} Puzzles', puzzleCountOne: '{{count}} Puzzle' } });
    t.use('de');
    const fixture = TestBed.createComponent(WeeklyListComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('.wp-sched')?.textContent ?? '';
  }

  it('Einzahl bei genau einem Puzzle, sonst Mehrzahl', async () => {
    const one = await sched(1);
    expect(one).toContain('1 Puzzle');
    expect(one).not.toContain('1 Puzzles');
    TestBed.resetTestingModule();
    expect(await sched(5)).toContain('5 Puzzles');
  });
});


/** Delta-Review 2026-11-09, F1-014: Ladefehler sahen aus wie „keine Wochenposts“, die Rangliste merkte sich [] für immer. */
describe('WeeklyListComponent Ladefehler (F1-014)', () => {
  afterEach(() => TestBed.resetTestingModule());
  async function render(weekly: any) {
    await TestBed.configureTestingModule({
      imports: [WeeklyListComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false, isAdmin: false, has: () => false } },
        { provide: WeeklyService, useValue: weekly },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(WeeklyListComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  const POST = { id: 1, title: 'Wochenpost 1', scheduledAt: '2026-07-09T19:00:00', description: null };

  it('Liste lädt nicht → app-load-error statt Leerzustand; Wiederholen lädt neu', async () => {
    let fail = true;
    const weekly = { getAll: () => fail ? throwError(() => ({ status: 500 })) : of([POST]), getAllProgress: () => of([]) };
    const { fixture, el } = await render(weekly);
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('weekly.empty');
    fail = false;
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.wp-list')).not.toBeNull();
  });

  it('Rangliste scheitert → Fehler statt leer; erneutes Aufklappen lädt wieder', async () => {
    let fail = true;
    const getResults = jasmine.createSpy('getResults').and.callFake(() =>
      fail ? throwError(() => ({ status: 500 })) : of({ total: 3, players: [] }));
    const { fixture } = await render({ getAll: () => of([POST]), getAllProgress: () => of([]), getResults });
    const c = fixture.componentInstance;
    c.toggleBoard(POST as any);
    expect(c.boardError[1]).toBeDefined();
    expect(c.board[1]).toBeUndefined();
    c.toggleBoard(POST as any);   // zu
    fail = false;
    c.toggleBoard(POST as any);   // wieder auf → neu laden
    expect(getResults).toHaveBeenCalledTimes(2);
    expect(c.boardError[1]).toBeUndefined();
    expect(c.board[1]).toEqual([]);
  });
});

/**
 * Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört „Spielen“ (ein echter Link); Bearbeiten, ⋮ und die Bestenliste —
 * samt aufgeklappter Tabelle — bleiben eigene Ziele; im Bearbeiten-Formular ist die Karte keine Kachel.
 */
describe('WeeklyListComponent: ganze Karte klickbar', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(players = [{ userId: 2, name: 'anna', solvedCount: 12, playedCount: 12, totalSeconds: 300, completed: true }]) {
    const weekly = {
      getAll: () => of([{ id: 1, title: 'Wochenpost 12: Gabeln und Spieße', scheduledAt: '2026-07-09T19:00:00', description: 'Zwölf Aufgaben zum Aufwärmen' }]),
      getAllProgress: () => of([{ weeklyPostId: 1, total: 12, solvedCount: 3, playedCount: 5, totalSeconds: 95 }]),
      getResults: () => of({ total: 12, players }),
    };
    await TestBed.configureTestingModule({
      imports: [WeeklyListComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true, isAdmin: false, has: (p: string) => p === 'weeklyposts.manage' } },
        { provide: WeeklyService, useValue: weekly },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: MatDialog, useValue: { open: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(WeeklyListComponent);
    fixture.detectChanges();
    const went = recordNavigation();
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.wp-card')!;
    return { fixture, card, went };
  }

  it('Fläche, Titel und Termin treffen „Spielen“; Bearbeiten, ⋮ und Bestenliste treffen sich selbst', async () => {
    const { fixture, card, went } = await render();
    const play = card.querySelector<HTMLElement>('a.wp-play')!;
    expect(play.getAttribute('href')).toBe('/weekly/1');
    expectWholeTileClickable(card, play);
    clickFreeSpot(card, play);
    clickCenter(card.querySelector('.wp-title')!);
    clickCenter(card.querySelector('.wp-sched')!);
    expect(went()).toEqual(['/weekly/1', '/weekly/1', '/weekly/1']);
    // Bestenliste aufklappen: bleibt auf der Seite, die Tabelle liegt über der Fläche.
    clickCenter(card.querySelector('.wp-actions button')!);
    fixture.detectChanges();
    expect(fixture.componentInstance.expandedId).toBe(1);
    const board = card.querySelector<HTMLElement>('.lb')!;
    expect(board).not.toBeNull();
    expect(clickCenter(board)?.closest('.lb')).toBe(board);
    expectWholeTileClickable(card, play);
    expect(went().length).toBe(3);
  });

  it('d14: „Spielen“ und Bestenlisten-Knopf halten 8 px Abstand, am Handy ragt nichts aus der Karte', async () => {
    const { fixture, card } = await render();
    for (const width of ['1000px', '390px']) {
      (fixture.nativeElement as HTMLElement).style.cssText = `display: block; width: ${width}`;
      const play = card.querySelector('.wp-play')!.getBoundingClientRect();
      const toggle = card.querySelector('.wp-actions button')!.getBoundingClientRect();
      expect(toggle.left - play.right).withContext(width).toBeGreaterThanOrEqual(8);
      expect(toggle.right).withContext(width).toBeLessThanOrEqual(card.getBoundingClientRect().right);
    }
  });

  it('Bestenliste, Stift und ⋮ stehen im gleichen Abstand von 8 px', async () => {
    const { fixture, card } = await render();
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 1000px';
    const [board, edit, more] = Array.from(card.querySelectorAll('.wp-actions button, .wp-manage button')).map(b => b.getBoundingClientRect());
    expect(edit.left - board.right).toBeCloseTo(8, 0);
    expect(more.left - edit.right).toBeCloseTo(8, 0);
  });

  it('Bestenliste und Hinweise mindestens 4,5:1, hell und dunkel', () => {
    const was = setDarkTheme(false);
    const clean = mountWithComponentStyles(WeeklyListComponent, '<table class="lb-table"><tr><th class="p">x</th><td class="lb-rank p">1</td></tr></table>'
      + '<p class="upload-hint p">x</p><span class="lb-empty p">x</span>', 'var(--mat-sys-surface-container-low)');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const e of Array.from(document.querySelectorAll('.p'))) expect(textContrast(e)).withContext(e.className + dark).toBeGreaterThanOrEqual(4.5);
      }
    } finally { clean(); setDarkTheme(was); }
  });

  it('d14: Bestenliste — Namen einzeilig mit „…“, nichts ragt hinaus, am Handy Nebenwerte unter dem Namen', async () => {
    const p = { userId: 2, solvedCount: 10, playedCount: 12, totalSeconds: 412, completed: true };
    const { fixture, card } = await render([{ ...p, name: 'Schachfreund' }, { ...p, name: 'x'.repeat(40) }]);
    (fixture.nativeElement as HTMLElement).style.cssText = 'display: block; width: 390px';
    clickCenter(card.querySelector('.wp-actions button')!);
    fixture.detectChanges();
    // Das Karma-Fenster ist breit: die Handy-Regeln (Spalten aus, Unterzeile an) von Hand nachgestellt.
    card.querySelectorAll<HTMLElement>('.lb-acc, .lb-time').forEach(e => e.style.display = 'none');
    card.querySelectorAll<HTMLElement>('.lb-sub').forEach(e => e.style.display = 'block');
    const [short, long] = Array.from(card.querySelectorAll<HTMLElement>('.lb-name'));
    expect(short.scrollWidth).withContext('kurzer Name ungekürzt').toBeLessThanOrEqual(short.clientWidth);
    expect(long.scrollWidth).withContext('langer Name gekürzt').toBeGreaterThan(long.clientWidth);
    expect(long.getBoundingClientRect().height).toBe(short.getBoundingClientRect().height);
    const box = card.querySelector<HTMLElement>('.lb-scroll')!;
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    expect(card.querySelector('.lb-sub')!.textContent).toMatch(/10\/12 · .*timer\s6:52/);
    expect(card.querySelector('.lb-sub mat-icon')!.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('td.lb-time')!.textContent!.trim()).toBe('6:52');   // die Spalte heißt schon „Zeit“
    expect(card.textContent).not.toContain('⏱');
    const css = ((WeeklyListComponent as any).ɵcmp.styles as string[]).join('').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s/g, '');
    const phone = css.slice(css.lastIndexOf('@media(max-width:599.98px)'));
    expect(phone).toContain('.lb-table.lb-acc,.lb-table.lb-time{display:none');
    expect(phone).toContain('.lb-sub{display:block');
  });

  it('Bearbeiten: der Stift öffnet nur das Formular — dann ist die Karte keine Kachel mehr', async () => {
    const { fixture, card, went } = await render();
    clickCenter(card.querySelector('.wp-edit-btn')!);
    fixture.detectChanges();
    expect(fixture.componentInstance.editId).toBe(1);
    expect(card.classList).not.toContain('rh-tile');
    expect(card.querySelector('a.wp-play')).toBeNull();
    expectTileNotClickable(card, null);
    expect(went()).toEqual([]);
  });

  it('Stift und ⋮: breit ganz rechts hinter den Aktionen, am Handy neben dem Titel über den Aktionen', async () => {
    const { fixture, card } = await render();
    const host = fixture.nativeElement as HTMLElement;
    const rects = (root: ParentNode) => ({
      manage: root.querySelector('.wp-manage')!.getBoundingClientRect(), actions: root.querySelector('.wp-actions')!.getBoundingClientRect(),
      title: root.querySelector('.wp-title')!.getBoundingClientRect() });
    for (const width of [800, 1000]) {
      host.style.cssText = `display: block; width: ${width}px`;
      const r = rects(card);
      expect(r.manage.left).withContext(String(width)).toBeGreaterThanOrEqual(r.actions.right);
    }
    host.style.cssText = '';
    inFrame(host, 390, root => {
      const r = rects(root);
      expect(r.manage.top).toBeLessThan(r.title.bottom);
      expect(r.manage.left).toBeGreaterThanOrEqual(r.title.right);
      expect(r.manage.bottom).toBeLessThanOrEqual(r.actions.top);
      expect(Math.abs(r.manage.right - r.actions.right)).toBeLessThan(1);
    });
  });
});
