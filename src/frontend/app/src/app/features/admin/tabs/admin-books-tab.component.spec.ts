import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AdminService } from '../../../core/admin.service';
import { AuthService } from '../../../core/auth.service';
import { registerFormatLocaleData } from '../../../core/locale-data';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PromptService } from '../../../shared/prompt-dialog/prompt-dialog.component';
import { contrast, effectiveBackground, parseColor, setDarkTheme } from '../../../testing/contrast';
import { AdminGroupsStore } from '../admin-groups.store';
import { AdminBooksTabComponent } from './admin-books-tab.component';

/** Rückfrage-Doppelgänger: `answer` legt fest, was der Dialog liefert (F5-013). */
const confirmStub = { answer: true, ask: jasmine.createSpy('ask') };
/** Eingabe-Doppelgänger (F5-016): `answer` = Werte je Feld-Key, `null` = abgebrochen. */
const promptStub: { answer: Record<string, string> | null; ask: jasmine.Spy } = { answer: null, ask: jasmine.createSpy('ask') };

/** Ohne Template/ngOnInit — testet die Komponenten-Logik (aus admin.component.spec umgezogen, Zerlegung Z30). */
function make(adminOverrides: any = {}, auth: any = {}) {
  const adminService = {
    getBooks: jasmine.createSpy('getBooks').and.returnValue(of([])),
    ...adminOverrides,
  };
  const snackbar = { info: jasmine.createSpy('info') };
  TestBed.configureTestingModule({
    providers: [
      AdminGroupsStore,
      { provide: AdminService, useValue: adminService },
      { provide: AuthService, useValue: { has: () => true, isAdminLive: true, ...auth } },
      { provide: SnackbarService, useValue: snackbar },
      { provide: TranslateService, useValue: { instant: (k: string) => k } },
      { provide: ConfirmService, useValue: confirmStub },
      { provide: PromptService, useValue: promptStub },
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
    ],
  });
  const c = TestBed.runInInjectionContext(() => new AdminBooksTabComponent());
  return { c, adminService, snackbar };
}

describe('AdminBooksTabComponent', () => {
  beforeEach(() => {
    confirmStub.answer = true;
    confirmStub.ask = jasmine.createSpy('ask').and.callFake(() => of(confirmStub.answer));
    promptStub.answer = null;
    promptStub.ask = jasmine.createSpy('ask').and.callFake(() => of(promptStub.answer));
  });

  it('lädt beim Öffnen die Bücher und wendet den Filter an', () => {
    const getBooks = jasmine.createSpy('getBooks').and.returnValue(of([{ id: 1, displayName: 'A' }, { id: 2, displayName: 'B' }]));
    const { c } = make({ getBooks });
    c.bookSearch.set('b');
    c.ngOnInit();
    expect(c.books().length).toBe(2);
    expect(c.filteredBooks().map(b => b.id)).toEqual([2]);
    expect(c.booksLoading()).toBeFalse();
  });

  it('Spaltenfilter, Zurücksetzen und Suche leeren', () => {
    const { c } = make();
    c.books.set([
      { id: 1, displayName: 'Endgame', fileName: 'e.pgn', kind: 'Puzzle', puzzleCount: 50, accessGroupIds: [4] },
      { id: 2, displayName: 'Tactics', fileName: 't.pgn', kind: 'Study', puzzleCount: 500, accessGroupIds: [] },
    ] as any);

    c.bookFilters.kind = 'Puzzle';
    c.applyBookFilter();
    expect(c.filteredBooks().map(b => b.id)).toEqual([1]);
    expect(c.hasActiveBookFilters()).toBeTrue();

    c.resetBookFilters();
    expect(c.filteredBooks().length).toBe(2);
    expect(c.hasActiveBookFilters()).toBeFalse();

    c.bookSearch.set('tactics');
    c.applyBookFilter();
    expect(c.filteredBooks().map(b => b.id)).toEqual([2]);
    c.clearBookSearch();
    expect(c.bookSearch()).toBe('');
    expect(c.filteredBooks().length).toBe(2);
  });

  it('renameBook sends the new DisplayName and updates the row + filter', () => {
    const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
    const { c } = make({ updateBook });
    const book = { id: 7, displayName: 'Old Name', fileName: 'x.pgn', tags: null, minElo: 800, maxElo: 1200 } as any;
    c.books.set([book]);
    promptStub.answer = { name: '  New Name  ' };

    c.renameBook(book);

    expect(promptStub.ask.calls.mostRecent().args[0].fields).toEqual([{ key: 'name', label: 'admin.books.renamePrompt', value: 'Old Name' }]);
    // Nur der Name: der Endpunkt lässt fehlende Felder unverändert, auch die Elo-Spanne (N9-009).
    expect(updateBook).toHaveBeenCalledWith(7, { displayName: 'New Name' });
    expect(book.displayName).toBe('New Name');
    expect(c.filteredBooks()).toEqual([book]);
  });

  it('renameBook does nothing on cancel or unchanged name', () => {
    const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
    const { c } = make({ updateBook });
    const book = { id: 7, displayName: 'Same', fileName: 'x.pgn', tags: null } as any;

    promptStub.answer = null;                                           // cancelled
    c.renameBook(book);
    promptStub.answer = { name: 'Same' };                               // unchanged
    c.renameBook(book);

    expect(updateBook).not.toHaveBeenCalled();
  });

  it('editKidsTitles fragt alle KidHub-Sprachen in EINEM Dialog ab und speichert alle, ohne die Elo zu verlieren', () => {
    const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({ kidsTitles: { de: 'Matt in einem Zug', en: 'Checkmate in One' } }));
    const { c } = make({ updateBook });
    const book = { id: 9, displayName: 'Learn Chess', forKids: true, minElo: null, maxElo: 1000, kidsTitles: { de: 'Alt' } } as any;
    promptStub.answer = { de: ' Matt in einem Zug ', en: 'Checkmate in One', hr: '', hu: '' };

    c.editKidsTitles(book);

    // F5-016: ein Dialog statt vier Abfragen nacheinander; vorhandener Titel vorbelegt.
    expect(promptStub.ask).toHaveBeenCalledTimes(1);
    const fields = promptStub.ask.calls.mostRecent().args[0].fields;
    expect(fields.map((f: any) => f.key)).toEqual(['de', 'en', 'hr', 'hu']);
    expect(fields[0].value).toBe('Alt');
    expect(updateBook).toHaveBeenCalledWith(9, {
      kidsTitles: { de: 'Matt in einem Zug', en: 'Checkmate in One', hr: '', hu: '' },
    });
    expect(book.kidsTitles).toEqual({ de: 'Matt in einem Zug', en: 'Checkmate in One' });
  });

  it('editKidsTitles: Abbrechen speichert nichts', () => {
    const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
    const { c } = make({ updateBook });
    promptStub.answer = null;

    c.editKidsTitles({ id: 9, displayName: 'x', forKids: true } as any);

    expect(updateBook).not.toHaveBeenCalled();
  });

  it('saveBook schickt ein geleertes Elo-Feld als 0 (Grenze entfernen), null hiesse unverändert', () => {
    const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
    const { c } = make({ updateBook });

    c.saveBook({ id: 3, displayName: 'x', kind: 'Puzzle', minElo: null, maxElo: 1800 } as any);

    expect(updateBook.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ minElo: 0, maxElo: 1800 }));
  });

  // F5-013: „Öffentlich" und „Kinder" erst nach Rückfrage einschalten; Abbrechen stellt den Schalter zurück.
  describe('Öffentlich/Kinder', () => {
    it('Einschalten fragt nach; Abbrechen stellt zurück und speichert nicht', () => {
      confirmStub.answer = false;
      const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
      const { c } = make({ updateBook });
      const book = { id: 9, displayName: 'Privatkurs', isPublic: true, forKids: false } as any;   // ngModel hat schon umgestellt

      c.toggleExposure(book, 'isPublic');

      expect(confirmStub.ask).toHaveBeenCalledWith('admin.books.confirmPublic', { name: 'Privatkurs' }, { confirm: 'admin.books.expose' });
      expect(book.isPublic).toBeFalse();
      expect(updateBook).not.toHaveBeenCalled();
    });

    it('Einschalten mit OK speichert; Ausschalten speichert ohne Rückfrage', () => {
      const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
      const { c } = make({ updateBook });

      c.toggleExposure({ id: 9, displayName: 'K', forKids: true } as any, 'forKids');
      expect(confirmStub.ask).toHaveBeenCalledWith('admin.books.confirmKids', { name: 'K' }, { confirm: 'admin.books.expose' });
      expect(updateBook).toHaveBeenCalledTimes(1);

      confirmStub.ask.calls.reset();
      c.toggleExposure({ id: 9, displayName: 'K', forKids: false } as any, 'forKids');
      expect(confirmStub.ask).not.toHaveBeenCalled();
      expect(updateBook).toHaveBeenCalledTimes(2);
    });
  });

  // N9-010: private Bücher anderer Konten — Besitzer erkennbar, auch die Pools fragen nach und nennen ihn.
  describe('fremde private Bücher', () => {
    const me = { currentUser: { userId: 1 } };

    it('erkennt fremde private Bücher, nicht globale und nicht die eigenen', () => {
      const { c } = make({}, me);
      expect(c.isForeignBook({ ownerUserId: 42 } as any)).toBeTrue();
      expect(c.isForeignBook({ ownerUserId: 1 } as any)).toBeFalse();
      expect(c.isForeignBook({ ownerUserId: null } as any)).toBeFalse();
    });

    it('Tagespuzzle auf einer fremden Kopie fragt mit Besitzer nach; Abbrechen stellt zurück', () => {
      confirmStub.answer = false;
      const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
      const { c } = make({ updateBook }, me);
      const book = { id: 7, displayName: 'Lifetime Repertoires', ownerUserId: 42, ownerName: 'bob', forDaily: true } as any;

      c.toggleExposure(book, 'forDaily');

      expect(confirmStub.ask).toHaveBeenCalledWith('admin.books.confirmForeign', { name: 'Lifetime Repertoires', owner: 'bob' }, { confirm: 'admin.books.expose' });
      expect(book.forDaily).toBeFalse();
      expect(updateBook).not.toHaveBeenCalled();
    });

    it('Pools auf globalen und eigenen Büchern speichern ohne Rückfrage', () => {
      const updateBook = jasmine.createSpy('updateBook').and.returnValue(of({}));
      const { c } = make({ updateBook }, me);

      c.toggleExposure({ id: 7, displayName: 'G', ownerUserId: null, forRandom: true } as any, 'forRandom');
      c.toggleExposure({ id: 8, displayName: 'Mein', ownerUserId: 1, forBlind: true } as any, 'forBlind');

      expect(confirmStub.ask).not.toHaveBeenCalled();
      expect(updateBook).toHaveBeenCalledTimes(2);
    });
  });

  it('die Gruppen-Auswahl kommt aus dem Store der Seite', () => {
    const { c } = make();
    TestBed.inject(AdminGroupsStore).groupOptions.set([{ id: 3, name: 'Verein', memberCount: 4 }]);
    expect(c.groupOptions().map(g => g.name)).toEqual(['Verein']);
  });
});

describe('AdminBooksTabComponent – Darstellung', () => {
  it('creates und rendert die gefilterten Bücher (OnPush, nach der Antwort ohne Klick)', async () => {
    TestBed.configureTestingModule({
      imports: [AdminBooksTabComponent],
      providers: [
        AdminGroupsStore,
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AdminService, useValue: { getBooks: () => of([
          { id: 1, displayName: 'Endgame', fileName: 'e.pgn', kind: 'Puzzle', puzzleCount: 3, accessGroupIds: [] },
        ]) } },
        { provide: AuthService, useValue: { currentUser: { userId: 1 }, has: () => true, isAdminLive: true } },
      ],
    });
    const fixture = TestBed.createComponent(AdminBooksTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('tr.mat-mdc-row').length).toBe(1);
    expect(el.querySelector('.book-name')!.textContent).toContain('Endgame');
    expect(el.querySelector('.search-row .filters-toggle')).not.toBeNull();
    // d13-rk-admin-buecher-tabelle-abgeschnitten: Weiterscroll-Schatten, Buchname klebt auf deckender Fläche, Stift daneben
    expect(el.querySelector('.table-responsive')!.classList).toContain('rh-scroll-hint-x');
    const cell = el.querySelector('td.mat-column-displayName')!;
    expect(getComputedStyle(cell).position).toBe('sticky');
    expect(getComputedStyle(cell).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(el.querySelector('table.books-table')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(cell.querySelector('.book-head > .book-rename-btn')).not.toBeNull();
    expect(el.querySelector('td.mat-column-kind .kind-select')).not.toBeNull();
  });
});

describe('AdminBooksTabComponent – Filter und Felder (d14)', () => {
  const EVERYONE = 'ebooks.visibility.everyone';

  async function render() {
    TestBed.configureTestingModule({
      imports: [AdminBooksTabComponent],
      providers: [
        AdminGroupsStore,
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AdminService, useValue: { getBooks: () => of([
          { id: 1, displayName: 'Endgame', fileName: 'e.pgn', kind: 'Puzzle', puzzleCount: 3, minElo: 1500, accessGroupIds: [4], isPublic: true },
          { id: 2, displayName: 'Tactics', fileName: 't.pgn', kind: 'Study', puzzleCount: 9, minElo: null, accessGroupIds: [] },
        ]) } },
        { provide: AuthService, useValue: { currentUser: { userId: 1 }, has: () => true, isAdminLive: true } },
      ],
    });
    TestBed.inject(AdminGroupsStore).groupOptions.set([{ id: 4, name: 'Everyone', isEveryone: true, memberCount: 9 }]);
    const fixture = TestBed.createComponent(AdminBooksTabComponent);
    const draw = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    await draw();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, draw, toggle: el.querySelector<HTMLButtonElement>('.filters-toggle')! };
  }

  it('der Filterkasten ist zu; „Filter ▾“ öffnet ihn, alle Felder sind Material-Felder', async () => {
    const { el, draw, toggle } = await render();
    expect(el.querySelector('.book-filters')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    await draw();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(el.querySelector('.book-filters')!.id);
    const inputs = [...el.querySelectorAll('.book-filters input')];
    expect(inputs.length).toBe(6);
    expect(inputs.filter(i => !i.closest('mat-form-field'))).toEqual([]);
  });

  it('Von-bis-Felder: die Beschriftung passt im leeren Feld ganz hinein (en/de/hr/hu)', async () => {
    const { fixture, el, draw, toggle } = await render();
    const translate = TestBed.inject(TranslateService);
    toggle.click();
    await draw();
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      translate.setTranslation(lang, await (await fetch(`/i18n/${lang}.json`)).json());
      translate.use(lang);
      fixture.changeDetectorRef.markForCheck();
      await draw();
      const labels = [...el.querySelectorAll<HTMLElement>('.bf-pair label')];
      expect(labels.length).toBe(4);
      const pair = getComputedStyle(el.querySelector('.bf-pair')!);
      expect(pair.columnGap).withContext('Paare fluchten mit dem Raster').toBe(getComputedStyle(el.querySelector('.bf-grid')!).columnGap);
      for (const l of labels) expect(l.scrollWidth).withContext(`${lang}: ${l.textContent}`).toBeLessThanOrEqual(l.clientWidth);
    }
  });

  it('„Elo von“ filtert auch zugeklappt weiter; Zahl am Knopf, Chip nimmt den Filter zurück', async () => {
    const { el, draw, toggle } = await render();
    toggle.click();
    await draw();
    const eloFrom = [...el.querySelectorAll('.book-filters mat-form-field')]
      .find(f => f.textContent!.includes('admin.books.filters.eloFrom'))!.querySelector('input')!;
    eloFrom.value = '1400';
    eloFrom.dispatchEvent(new Event('input'));
    toggle.click();
    await draw();
    expect(el.querySelector('.book-filters')).toBeNull();
    expect(toggle.textContent).toContain('(1)');
    expect(el.querySelectorAll('tr.mat-mdc-row').length).toBe(1);
    const chip = el.querySelector<HTMLButtonElement>('.filter-chip')!;
    expect(chip.textContent).toContain('admin.books.filters.eloFrom 1400');
    chip.click();
    await draw();
    expect(el.querySelector('.filter-chip')).toBeNull();
    expect(el.querySelectorAll('tr.mat-mdc-row').length).toBe(2);
  });

  it('filterChips: ein Von-bis-Paar ist ein Filter, die Systemgruppe steht übersetzt', async () => {
    const { fixture } = await render();
    const c = fixture.componentInstance;
    c.bookFilters = { ...c.bookFilters, puzzlesMin: 0, puzzlesMax: 5, public: 'yes', group: 4 };
    expect(c.filterChips().map(x => x.key)).toEqual(['puzzles', 'public', 'group']);
    expect(c.filterChips()[2].label).toContain(EVERYONE);
    c.bookFilters = { ...c.bookFilters, group: 'none' };
    expect(c.filterChips()[2].label).toContain('admin.books.adminOnly');
  });

  it('Spalte „Sichtbar für“: die Systemgruppe heißt nicht „Everyone“', async () => {
    const { el } = await render();
    const cell = el.querySelector('td.mat-column-groups')!;
    expect(cell.textContent).toContain(EVERYONE);
    expect(cell.textContent).not.toContain('Everyone');
  });

  it('Elo- und Kurzadress-Feld: Platzhalter mindestens 4,5:1 in hell und dunkel, Elo-Felder mit Namen', async () => {
    const { el } = await render();
    const elo = [...el.querySelector('td.mat-column-elo')!.querySelectorAll('input')];
    expect(elo.map(i => i.getAttribute('aria-label')))
      .toEqual(['admin.books.filters.eloFrom – Endgame', 'admin.books.filters.eloTo – Endgame']);
    const was = setDarkTheme(false);
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const field of [elo[1], el.querySelector('.slug-input')!]) {
          const ratio = contrast(parseColor(getComputedStyle(field, '::placeholder').color), effectiveBackground(field));
          expect(ratio).withContext(`${field.className} ${dark ? 'dunkel' : 'hell'}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally {
      setDarkTheme(was);
    }
  });
});

describe('AdminBooksTabComponent Filterleiste (d12-rk-admin-books-filterlabel-abgeschnitten)', () => {
  it('das Feld „Sichtbar für (Kurse)“ ist breiter als die 150-px-Felder', async () => {
    const css = ((AdminBooksTabComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, '')
      .replace(/\[_ngcontent-%COMP%\]/g, '');
    expect(css).toMatch(/mat-form-field\.bf-group\{width:auto;min-width:200px;?\}/);
    const r = await fetch('/base/src/app/features/admin/tabs/admin-books-tab.component.html');
    expect(await r.text()).toMatch(/class="bf-group">\s*<mat-label>\{\{ 'admin\.books\.columns\.visibleFor'/);
  });
});

describe('AdminBooksTabComponent – Zeilen (d15)', () => {
  async function render() {
    confirmStub.ask = jasmine.createSpy('ask').and.returnValue(of(false));
    TestBed.configureTestingModule({
      imports: [AdminBooksTabComponent],
      providers: [
        AdminGroupsStore,
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: AdminService, useValue: { getBooks: () => of([
          { id: 1, displayName: 'Endgame', fileName: 'e.pgn', kind: 'Puzzle', puzzleCount: 1036, accessGroupIds: [], isPublic: true, forKids: true },
          { id: 2, displayName: 'Tactics', fileName: 't.pgn', kind: 'Study', puzzleCount: 9, accessGroupIds: [], ownerUserId: 1, ownerName: 'ich' },
        ]) } },
        { provide: AuthService, useValue: { currentUser: { userId: 1 }, has: () => true, isAdminLive: true } },
        { provide: ConfirmService, useValue: confirmStub },
      ],
    });
    registerFormatLocaleData();
    TestBed.inject(TranslateService).use('de');
    const fixture = TestBed.createComponent(AdminBooksTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('Filter „Kinder“: Feld im Filterkasten, filtert die Tabelle, der Chip nimmt ihn zurück', async () => {
    const { fixture, el } = await render();
    const draw = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    const toggle = el.querySelector<HTMLButtonElement>('.filters-toggle')!;
    toggle.click();
    await draw();
    const field = [...el.querySelectorAll('.book-filters mat-form-field')]
      .find(f => f.querySelector('mat-label')?.textContent === 'admin.books.columns.kids')!;
    field.querySelector<HTMLElement>('.mat-mdc-select-trigger')!.click();
    await draw();
    const options = [...document.querySelectorAll<HTMLElement>('mat-option')];
    expect(options.map(o => o.textContent!.trim())).toEqual(['all', 'yes', 'no'].map(k => 'admin.books.filters.' + k));
    options[1].click();
    toggle.click();
    await draw();
    expect([...el.querySelectorAll('.book-name')].map(n => n.textContent)).toEqual(['Endgame']);
    const chip = el.querySelector<HTMLButtonElement>('.filter-chip')!;
    expect(chip.textContent).toContain('admin.books.columns.kids: admin.books.filters.yes');
    chip.click();
    await draw();
    expect(el.querySelector('.filter-chip')).toBeNull();
    expect(el.querySelectorAll('.book-name').length).toBe(2);
  });

  it('die Puzzle-Anzahl trägt den Tausendertrenner, auch in der Lösch-Rückfrage', async () => {
    const { fixture, el } = await render();
    expect(el.querySelector('td.mat-column-puzzleCount')!.textContent).toBe('1.036');
    fixture.componentInstance.deleteBook(fixture.componentInstance.books()[0]);
    expect(confirmStub.ask).toHaveBeenCalledWith('admin.books.deleteConfirm', { name: 'Endgame', count: '1.036' });
  });

  it('der Stift steht mittig neben dem Buchtitel', async () => {
    const { el } = await render();
    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    const heads = [...el.querySelectorAll('.book-head')];
    expect(heads.length).toBe(2);
    for (const h of heads) expect(Math.abs(mid(h.querySelector('mat-icon')!) - mid(h.querySelector('.book-name')!))).toBeLessThanOrEqual(1);
  });

  it('Felder und Schalter halten Abstand zu den Zeilenlinien', async () => {
    const { el } = await render();
    const items = [...el.querySelectorAll('td :is(mat-form-field, mat-slide-toggle, .slug-input)')];
    expect(el.querySelector('td .slug-input')).not.toBeNull();
    for (const item of items) {
      const [box, cell] = [item.getBoundingClientRect(), item.closest('td')!.getBoundingClientRect()];
      expect(Math.min(box.top - cell.top, cell.bottom - box.bottom)).withContext(item.closest('td')!.className).toBeGreaterThanOrEqual(4);
    }
  });
});
