import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { of, throwError } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { PromptService } from '../../shared/prompt-dialog/prompt-dialog.component';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { WorksheetListComponent } from './worksheet-list.component';
import { WorksheetService, WorksheetSummary } from './worksheet.service';
import { clickCenter, clickFreeSpot, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';

const summary = (over: Partial<WorksheetSummary> = {}): WorksheetSummary => ({
  id: 1, name: 'Blatt', isClipboard: false, perPage: 6, itemCount: 3, themes: [],
  shareToken: null, createdAt: '', updatedAt: '', ...over,
});

describe('WorksheetListComponent', () => {
  let service: { list: jasmine.Spy; leave: jasmine.Spy };
  function make(list: WorksheetSummary[]): WorksheetListComponent {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorksheetService, useValue: service = {
          list: jasmine.createSpy('list').and.returnValue(of(list)),
          leave: jasmine.createSpy('leave').and.returnValue(of(undefined)),
        } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(true) } },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new WorksheetListComponent());
    c.ngOnInit();
    return c;
  }

  it('die Zwischenablage steht nicht zwischen den benannten Blättern', () => {
    const c = make([summary({ id: 9, isClipboard: true, name: '' }), summary({ id: 1 })]);

    expect(c.clipboard!.id).toBe(9);
    expect(c.named.map(s => s.id)).toEqual([1]);
  });

  it('„Mit mir geteilt“ steht getrennt von den eigenen Blättern; Verlassen nimmt mich heraus', () => {
    const c = make([
      summary({ id: 1 }),
      summary({ id: 2, isOwner: false, ownerName: 'Trainer' }),
    ]);
    expect(c.named.map(s => s.id)).toEqual([1]);
    expect(c.sharedWithMe.map(s => s.id)).toEqual([2]);

    c.leave(c.sharedWithMe[0]);
    expect(service.leave).toHaveBeenCalledWith(2);
    expect(service.list).toHaveBeenCalledTimes(2);   // neu geladen
  });

  it('die Filterzeile zeigt jedes vergebene Thema, häufigste zuerst', () => {
    const c = make([
      summary({ id: 1, themes: ['fork', 'pin'] }),
      summary({ id: 2, themes: ['fork'] }),
      summary({ id: 3, isClipboard: true, themes: [] }),
    ]);

    expect(c.allThemes).toEqual(['fork', 'pin']);
  });

  it('ein Thema dampft die Liste ein, ein zweiter Klick hebt den Filter auf', () => {
    const c = make([summary({ id: 1, themes: ['fork'] }), summary({ id: 2, themes: ['pin'] })]);

    c.toggleThemeFilter('fork');
    expect(c.named.map(s => s.id)).toEqual([1]);

    c.toggleThemeFilter('fork');
    expect(c.named.map(s => s.id)).toEqual([1, 2]);
  });

  it('die Schreibweise entscheidet beim Filtern nicht', () => {
    const c = make([summary({ id: 1, themes: ['Gabel'] })]);

    c.toggleThemeFilter('Gabel');
    c.themeFilter = 'gabel';

    expect(c.named.map(s => s.id)).toEqual([1]);
  });
});

// d2-rk-ws-list-clip: die LEERE Zwischenablage stand in voller Größe (Hinweis, Namensfeld, zwei gesperrte Knöpfe) vor der
// Blätterliste. Leer ist sie jetzt eine Zeile; „Leeres Blatt“ steht seit d15 im Seitenkopf.
describe('WorksheetListComponent Zwischenablage kompakt', () => {
  const ask = jasmine.createSpy('ask'), create = jasmine.createSpy('create');
  async function render(list: WorksheetSummary[]) {
    ask.calls.reset(); create.calls.reset();
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [WorksheetListComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { list: () => of(list), create } },
        { provide: PromptService, useValue: { ask } },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetListComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('leer: eine Zeile ohne Namensfeld und ohne Knopf', async () => {
    const fixture = await render([summary({ id: 9, isClipboard: true, name: '', itemCount: 0 })]);
    const clip = (fixture.nativeElement as HTMLElement).querySelector('.wl-clip')!;
    expect(clip.querySelector('.wl-save')).toBeNull();
    expect(clip.querySelector('button.mat-mdc-outlined-button, button.mat-mdc-unelevated-button')).toBeNull();
  });

  it('d16: Leertext nennt den nächsten Schritt — ohne Gesammeltes nicht das Sichern der Zwischenablage', async () => {
    const text = async (itemCount: number) =>
      ((await render([summary({ id: 9, isClipboard: true, name: '', itemCount })])).nativeElement as HTMLElement).querySelector('.wl-empty p')!.textContent;
    expect(await text(0)).toBe('worksheets.list.emptyStart');
    expect(await text(2)).toBe('worksheets.list.empty');
  });

  it('mit Stellungen: Namensfeld und nur „Als Aufgabenblatt speichern“', async () => {
    const fixture = await render([summary({ id: 9, isClipboard: true, name: '', itemCount: 2 })]);
    const save = (fixture.nativeElement as HTMLElement).querySelector('.wl-save')!;
    expect(save.querySelector('input')).not.toBeNull();
    expect(Array.from(save.querySelectorAll('button')).map(b => b.textContent)).toEqual([jasmine.stringContaining('worksheets.list.saveClipboard')]);
  });

  it('d15: „Leeres Blatt“ ist der einzige gefüllte Knopf, steht im Kopf und legt mit dem Namen aus dem Dialog an', async () => {
    const fixture = await render([summary({ id: 9, isClipboard: true, name: '', itemCount: 2 })]);
    const el = fixture.nativeElement as HTMLElement;
    const filled = Array.from(el.querySelectorAll<HTMLButtonElement>('.mat-mdc-unelevated-button'));
    expect(filled).toEqual([el.querySelector<HTMLButtonElement>('.header .header-actions .wl-new')!]);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    ask.and.returnValue(of(null));   // Abbrechen
    filled[0].click();
    expect(create).not.toHaveBeenCalled();

    ask.and.returnValue(of({ name: '  Gabeln ' }));
    create.and.returnValue(throwError(() => new Error('500')));
    filled[0].click();
    expect(create).toHaveBeenCalledOnceWith('Gabeln');
    expect(navigate).not.toHaveBeenCalled();

    create.and.returnValue(of(summary({ id: 5 })));
    filled[0].click();   // nach dem Fehler ist der Name vorbelegt
    expect(ask.calls.mostRecent().args[0].fields[0]).toEqual(jasmine.objectContaining({ value: 'Gabeln', maxLength: 120, required: true }));
    expect(navigate).toHaveBeenCalledOnceWith(['/worksheets', 5]);
  });

  for (const lang of ['de', 'en', 'hr', 'hu']) {
    it(`d15: am Handy (390 und 360 px) bleibt der Knopf neben dem einzeiligen Titel (${lang})`, async () => {
      const fixture = await render([]);
      await useRealTranslations(lang);
      fixture.detectChanges();
      for (const width of [390, 360]) {
        inFrame(fixture.nativeElement, width, root => {
          const h1 = root.querySelector('h1')!.getBoundingClientRect(), btn = root.querySelector('.wl-new')!.getBoundingClientRect();
          expect(h1.height).withContext(`${width}: Titel einzeilig`).toBeLessThan(45);
          expect(btn.left).withContext(`${width}`).toBeGreaterThanOrEqual(h1.right);
          expect(btn.top).toBeLessThan(h1.bottom);
          expect(btn.bottom).toBeGreaterThan(h1.top);
          expect(btn.right).toBeLessThanOrEqual(width - 15.5);
          expect(btn.height).toBeGreaterThanOrEqual(44);
          expect(root.querySelector('.wl-new-text')!.getBoundingClientRect().width > 0).toBe(width > 380);
        });
      }
    });
  }

  // Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört der ersten Aktion (Blatt öffnen); PDF und ⋮ bleiben eigene Ziele.
  it('Blatt-Karte als Ganzes klickbar: Fläche → Blatt öffnen; PDF, ⋮ und die Teilen-Marke treffen sich selbst', async () => {
    const fixture = await render([summary({ id: 3, name: 'Gabeln für die Jugend', itemCount: 6, themes: ['gabel', 'jugend'], shareToken: 't', updatedAt: '2026-10-11T10:00:00Z' })]);
    const went = recordNavigation();
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.wl-sheet')!;
    const open = card.querySelector<HTMLElement>('a.wl-open')!;
    expect(open.getAttribute('href')).toBe('/worksheets/3');
    expectWholeTileClickable(card, open);
    clickFreeSpot(card, open);
    clickCenter(card.querySelector('.wl-sub .wl-part')!);
    clickCenter(card.querySelector('.wl-theme')!);
    clickCenter(card.querySelectorAll('.wl-actions a')[1]);
    expect(went()).toEqual(['/worksheets/3', '/worksheets/3', '/worksheets/3', '/worksheets/3/print?print=1']);
    clickCenter(card.querySelector('.wl-more')!);
    fixture.detectChanges();
    expect(document.querySelector('.mat-mdc-menu-item.delete-item')).withContext('⋮-Menü offen').not.toBeNull();
    clickCenter(card.querySelector('.wl-shared')!);
    expect(went().length).toBe(4);
  });

  it('d15: der Erklärtext steht ganz im ⓘ am Titel, keine Zeile darunter', async () => {
    const fixture = await render([]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1 app-help-hint button')?.getAttribute('aria-label')).toBe('worksheets.list.hint\n\nworksheets.list.hintMore');
    expect(el.textContent).not.toContain('worksheets.list.hint');
  });
});

/** Kompilierte Komponenten-Styles, Leerraum vereinheitlicht. */
function compiledCss(cmp: unknown): string {
  return ((cmp as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/%NS%/g, '').replace(/\s+/g, ' ');
}

/** UI-Sweep a1 (a1-rk-ws-liste-aktionen-eigene-zeile): Knöpfe am Handy oben rechts in der Titelzeile, nicht darunter. */
describe('WorksheetListComponent Handy-Karte', () => {
  const css = compiledCss(WorksheetListComponent);
  it('kein Spaltenumbruch der Karte, Meta wächst, Knöpfe schrumpfen nicht', () => {
    expect(css).not.toMatch(/\.wl-sheet[^{]*\{ ?flex-direction: column/);
    expect(css).toMatch(/\.wl-meta[^{]*\{ ?flex: 1 1 auto/);
    expect(css).toMatch(/\.wl-actions[^{]*\{ ?flex: none/);
    const phone = css.slice(css.indexOf('@media (max-width: 599.98px)'));
    expect(phone).toMatch(/\.wl-sheet[^{]*\{ ?align-items: flex-start/);
  });
});

/** UI-Sweep b1 (b1-rk-aufgabenblaetter-datum-umbruch): die Meta-Zeile bricht nur zwischen den Angaben um. */
describe('WorksheetListComponent Meta-Zeile', () => {
  it('jede Angabe ist eine ungeteilte Einheit, das Datum bleibt am Handy in einer Zeile', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [WorksheetListComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { list: () => of([summary({ id: 3, name: 'Gabeln', updatedAt: '2026-10-11T10:00:00Z' })]) } },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: ConfirmService, useValue: { ask: () => of(false) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetListComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '230px';
    fixture.detectChanges();
    const parts = Array.from(host.querySelectorAll('.wl-sub > .wl-part')) as HTMLElement[];
    expect(parts.length).toBe(3);
    for (const p of parts) {
      expect(getComputedStyle(p).whiteSpace).toBe('nowrap');
      expect(p.getClientRects().length).withContext(p.textContent ?? '').toBe(1);
    }
    expect(getComputedStyle(parts[0], '::before').content).toBe('none');
    expect(getComputedStyle(parts[2], '::before').content).toContain('·');
    // Der Umbruch fällt zwischen die Teile: das Datum steht ganz in einer Zeile (Höhe = eine Zeile).
    const date = parts[2].getBoundingClientRect();
    expect(date.height).toBeLessThan(parseFloat(getComputedStyle(parts[2]).fontSize) * 2);
  });
});

/** UI-Sweep d3 (d3-rk-ws-liste-meta-punkt-zeilenanfang, d3-rk-ws-liste-loeschen-direkt-sichtbar). */
describe('WorksheetListComponent d3', () => {
  async function render(width: string) {
    TestBed.resetTestingModule();
    const ask = jasmine.createSpy('ask').and.returnValue(of(false));
    await TestBed.configureTestingModule({
      imports: [WorksheetListComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WorksheetService, useValue: { list: () => of([summary({ id: 3, name: 'Gabeln', updatedAt: '2026-10-11T10:00:00Z' })]) } },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: ConfirmService, useValue: { ask } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(WorksheetListComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = width;
    document.body.appendChild(host);
    fixture.detectChanges();
    return { fixture, host, ask };
  }

  it('der Trenner sitzt absolut in der Lücke und wird am Zeilenanfang abgeschnitten', async () => {
    const { host, fixture } = await render('200px');
    const sub = host.querySelector('.wl-sub') as HTMLElement;
    expect(getComputedStyle(sub).overflowX).toBe('clip');
    const parts = Array.from(sub.querySelectorAll('.wl-part')) as HTMLElement[];
    const before = getComputedStyle(parts[2], '::before');
    expect(before.content).toContain('·');
    expect(before.position).toBe('absolute');
    // Teile, die eine neue Zeile beginnen, stehen bündig links — ohne vorangestellten Punkt im Fluss.
    const left = sub.getBoundingClientRect().left;
    const lineStarts = parts.filter((p, i) => i > 0 && p.offsetTop > parts[i - 1].offsetTop);
    for (const p of lineStarts) expect(Math.round(p.getBoundingClientRect().left - left)).toBe(0);
    fixture.destroy();
  });

  it('Löschen steht nicht als Symbolknopf in der Zeile, sondern als roter letzter Eintrag im ⋮-Menü', async () => {
    const { host, fixture, ask } = await render('360px');
    const actions = host.querySelector('.wl-actions') as HTMLElement;
    expect(Array.from(actions.querySelectorAll('mat-icon')).map(i => i.textContent?.trim()))
      .toEqual(['edit', 'picture_as_pdf', 'more_vert']);
    (actions.querySelector('.wl-more') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-panel [mat-menu-item]')) as HTMLElement[];
    const last = items[items.length - 1];
    expect(last.classList).toContain('delete-item');
    last.click();
    expect(ask).toHaveBeenCalled();
    fixture.destroy();
  });
});
