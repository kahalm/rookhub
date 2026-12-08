import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuthService } from '@rh/core/auth.service';
import { MyGamesService } from '@lh/core/my-games.service';
import { PrepApiService } from './prep-api.service';
import { PrepPlayerComponent } from './prep-player.component';
import { PrepCardJson } from './prep.models';

function card(over: Partial<PrepCardJson> = {}): PrepCardJson {
  return {
    id: 31252, fide: '1503014', name: 'Carlsen, Magnus', n: 500, games: 8530, loaded: 500, limited: true, limit: 500, max: 3000,
    since: '2015.10.11', twin: null, twinIncluded: false, src: { Mega: 300, Lumbra: 120, 'Mega+Lumbra': 80 }, recent: [],
    white: { n: 250, first: [['e4', 150, 60]], lines: [] }, black_e4: { n: 120, first: [], lines: [] },
    black_d4: { n: 100, first: [], lines: [] }, black_other: { n: 30, first: [], lines: [] }, accounts: [], online: 0, onlineUnsure: 0,
    ...over,
  };
}

describe('PrepPlayerComponent', () => {
  let harness: RouterTestingHarness;
  let api: jasmine.SpyObj<PrepApiService>;
  let perms: Set<string>;
  const el = () => harness.routeNativeElement as HTMLElement;

  async function create(c: PrepCardJson): Promise<void> {
    perms = new Set(['prep.view']);
    api = jasmine.createSpyObj<PrepApiService>('PrepApiService', ['card', 'profile', 'recent', 'tree', 'pgn', 'search', 'suggestions',
      'scanSuggestions', 'acceptSuggestion', 'rejectSuggestion', 'suggestionChecks']);
    api.suggestions.and.resolveTo({ items: [], perHour: 20, remaining: 20 });
    (api as unknown as { lastQuery: () => string }).lastQuery = () => 'Carlsen';
    api.card.and.resolveTo(c);
    TestBed.configureTestingModule({
      imports: [PrepPlayerComponent],
      providers: [provideRouter([{ path: 'prep/:id', component: PrepPlayerComponent }, { path: 'prep', children: [] }]),
        provideTranslateService({ fallbackLang: 'en' }), provideNoopAnimations(), { provide: PrepApiService, useValue: api },
        { provide: AuthService, useValue: { has: (p: string) => perms.has(p), isLoggedIn: true } },
        { provide: MyGamesService, useValue: { available: false, rookHubUrl: null } }],
    });
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/prep/31252', PrepPlayerComponent);
    await settle();
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await harness.fixture.whenStable();
      harness.detectChanges();
    }
  }

  afterEach(() => document.head.querySelectorAll('link[data-prep-card]').forEach(l => l.remove()));

  it('öffnet die Karte des Spielers als Teil der Seite, mit dem, was geladen ist', async () => {
    await create(card());
    expect(api.card).toHaveBeenCalledWith(31252, { all: false, twin: false, years: 10 });
    const dlg = el().querySelector('dialog.card')!;
    expect(dlg.classList).toContain('inline');
    expect((dlg as HTMLDialogElement).open).toBeTrue();
    expect(el().querySelector('h2')?.textContent).toContain('Carlsen, Magnus');
    expect(el().querySelector('.card-meta')?.textContent).toContain('Mega 300');            // die Quellen
    expect(el().querySelector('.card-meta a')?.getAttribute('href')).toBe('https://ratings.fide.com/profile/1503014');
    expect(el().querySelector('.prep-scope')?.textContent).toContain('prep.loadedPartial');
    expect(el().querySelector('.prep-scope button')?.textContent).toContain('prep.loadAll');
    // z1-rk-prep-vorlauf: eine Zeile ohne eigenen Hinweis-Absatz — „kann dauern" steht im Tooltip des Knopfs.
    expect(el().querySelector('.prep-scope p')).toBeNull();
    expect(el().querySelector('.prep-scope')?.textContent).not.toContain('prep.loadAllHint');
    expect(el().querySelector('.prep-scope button')?.getAttribute('title')).toBe('prep.loadAllHint');
    // z2-rk-prep-alle-laden: bricht die Zeile um, fluchtet „Alle laden" mit dem Text (Polster per Rand ausgeglichen).
    const loadAll = getComputedStyle(el().querySelector('.prep-scope .load-all')!);
    expect(loadAll.marginLeft).toBe('-4px');
    expect(loadAll.paddingLeft).toBe('4px');
    expect(el().querySelector('mat-checkbox')).toBeNull();                               // kein Zwilling, kein Schalter
    expect(el().querySelector('lh-online-accounts')).toBeNull();                           // keine Konten, nichts Leeres
    expect(el().querySelector('.check')).toBeNull();                                       // ohne prep.manage kein „unsichere"
    expect(el().querySelector('a.back')?.getAttribute('href')).toBe('/prep?q=Carlsen');
    expect(document.head.querySelector('link[data-prep-card]')?.getAttribute('href')).toBe('prep-card.css');
    expect(el().querySelector('app-prep-accounts')).toBeNull();                        // ohne accountSearch kein Knopf
    expect(api.suggestions).not.toHaveBeenCalled();
  });

  it('Online-Konten suchen nur, wenn die Karte es anbietet (Verwalter, Schalter, FIDE-ID)', async () => {
    await create(card({ accountSearch: true }));
    expect(el().querySelector('app-prep-accounts')).not.toBeNull();
    expect(api.suggestions).toHaveBeenCalledWith(31252);
    expect(el().querySelector('app-prep-accounts button')?.textContent).toContain('prep.accounts.scan');
  });

  it('„alle laden" fragt mit all=true neu und sagt danach, dass mehr nicht geht', async () => {
    await create(card());
    api.card.and.resolveTo(card({ loaded: 3000, limit: 3000, since: '1999.10.29', n: 3000 }));
    (el().querySelector('.prep-scope button') as HTMLButtonElement).click();
    await settle();
    expect(api.card).toHaveBeenCalledWith(31252, { all: true, twin: false, years: 10 });
    expect(el().querySelector('.prep-scope button')).toBeNull();
    expect(el().querySelector('.prep-scope')?.textContent).toContain('prep.capped');
  });

  it('„seit …" im Ladestand in der Sprache der Oberfläche, nicht im PGN-Format (Englisch-Nachprüfung e1)', async () => {
    await create(card());
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { prep: { loadedPartial: 'since {{since}}' } });
    translate.use('en');
    await settle();
    expect(el().querySelector('.prep-scope')?.textContent).toContain('since Oct 11, 2015');
    expect(el().querySelector('.prep-scope')?.textContent).not.toContain('2015.10.11');
    translate.setTranslation('de', { prep: { loadedPartial: 'seit {{since}}' } });
    translate.use('de');
    await settle();
    expect(el().querySelector('.prep-scope')?.textContent).toContain('seit 11.10.2015');
  });

  it('Vorgabe = alle bis zur Obergrenze (1.050.0): mehr im Bestand → deutlicher Hinweis, kein „Alle laden"', async () => {
    await create(card({ loaded: 3000, limit: 3000, n: 3000 }));
    const scope = el().querySelector('.prep-scope')!;
    expect(scope.classList).toContain('partial');
    expect(scope.querySelector('mat-icon')?.textContent).toContain('warning');
    expect(scope.querySelector('.scope-partial')?.textContent).toContain('prep.loadedPartial');
    expect(scope.querySelector('button')).toBeNull();
    expect(scope.textContent).toContain('prep.capped');
  });

  it('Zeitraum (1.051.0): öffnet mit den letzten 10 Jahren; „Alle Jahre" lädt die Karte mit years=null neu (dann alle)', async () => {
    await create(card({ period: 10, limited: false }));
    expect(el().querySelector('.prep-scope')?.textContent).toContain('prep.loadedYears');
    expect(el().querySelector('.prep-scope button')).toBeNull();
    const select = el().querySelector('lh-tree-filter-bar select, .tree-filter select') as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    expect(select!.value).toBe('10');
    api.card.and.resolveTo(card({ period: null, limited: false, loaded: 51, games: 51 }));
    select!.value = '';
    select!.dispatchEvent(new Event('change'));
    await settle();
    expect(api.card).toHaveBeenCalledWith(31252, { all: false, twin: false, years: null });
    expect(el().querySelector('.prep-scope')?.textContent).toContain('prep.loadedAll');
  });

  it('alles geladen: kein Knopf', async () => {
    await create(card({ games: 51, loaded: 51, n: 51, limited: false, since: null }));
    expect(el().querySelector('.prep-scope')?.textContent).toContain('prep.loadedAll');
    expect(el().querySelector('.prep-scope')?.classList).not.toContain('partial');
    expect(el().querySelector('.prep-scope mat-icon')).toBeNull();
    expect(el().querySelector('.prep-scope button')).toBeNull();
  });

  it('Namens-Zwilling: Schalter mit Partienzahl, Vorgabe aus, an = mit twin=true', async () => {
    await create(card({ twin: { id: 77, name: 'Carlsen, Magnus', games: 12 } }));
    const box = el().querySelector('mat-checkbox input') as HTMLInputElement;
    expect(box).not.toBeNull();
    expect(box.checked).toBeFalse();
    box.click();
    await settle();
    expect(api.card).toHaveBeenCalledWith(31252, { all: false, twin: true, years: 10 });
  });

  it('Konten erscheinen, wenn die API sie liefert; ohne FIDE-ID kein FIDE-Link', async () => {
    await create(card({ fide: null, accounts: [{ site: 'lichess', user: 'magnus', url: 'https://lichess.org/@/magnus', conf: 'sicher' }] }));
    expect(el().querySelector('.card-meta a')).toBeNull();
    expect(el().querySelector('lh-online-accounts')?.textContent).toContain('magnus');
    expect(el().querySelector('lh-online-accounts .chk-btn')).toBeNull();                 // die Prüfung gehört zu LeagueHub
  });
});

/** a1-rk-prep-ultrawide: ab 2400 px stehen die Statistik-Blöcke der Spielerkarte nebeneinander statt 2 × 2. */
describe('PrepPlayerComponent Breitbild-Stufe', () => {
  const css = ((PrepPlayerComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s+/g, '')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  it('Blöcke ab 2400 px als auto-fit-Raster, darunter keine eigene Regel', () => {
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.prep\.card\.inline\.sides\{grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,240px\),1fr\)\)/);
    expect(css.slice(0, at)).not.toContain('.sides');
  });
});
