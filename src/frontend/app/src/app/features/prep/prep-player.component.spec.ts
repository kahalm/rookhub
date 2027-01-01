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
    expect(el().querySelector('.card-meta')?.textContent).toContain('playerCard.srcMega\xa0300');            // die Quellen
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

  it('Verlaufseintrag einer Partie von vor dem Neuladen der Seite: wird übersprungen (1.241.1)', async () => {
    history.pushState({ ...(history.state ?? {}), rhCardGame: 'alt' }, '');
    const done = new Promise<void>(r => window.addEventListener('popstate', () => r(), { once: true }));
    await create(card());
    await done;
    expect(history.state?.rhCardGame).toBeUndefined();
    expect(el().querySelector('h2')?.textContent).toContain('Carlsen, Magnus');
  });

  describe('Partie nachspielen und zurück (1.241.1)', () => {
    const GAME = { date: '2025.07.29', vs: 'Duda, Jan-Krzysztof', color: 's' as const,
      pgn: '[White "Duda, Jan-Krzysztof"]\n[Black "Carlsen, Magnus"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 Nc6 1/2-1/2\n' };
    const RECENT = Array.from({ length: 8 }, (_, i) => ({ ...GAME, date: `2025.07.${10 + i}`, event: 'Test', vs_elo: '2700', score: 0.5, opening: '1.e4 e5' }));
    const replay = () => el().querySelector('lh-game-replay');
    const rows = () => el().querySelectorAll<HTMLElement>('table.recent tr');
    let spacer: HTMLElement;
    let before: unknown;

    /** history.back()/forward() wirken erst mit dem popstate-Ereignis. */
    async function moved(act: () => void): Promise<void> {
      const done = new Promise<void>(r => window.addEventListener('popstate', () => r(), { once: true }));
      act();
      await done;
      await settle();
    }

    async function openRow(i: number): Promise<void> {
      rows()[i].click();
      await settle();
      expect(replay()).not.toBeNull();
    }

    beforeEach(async () => {
      before = history.state;
      await create(card({ recent: RECENT }));
      api.recent.and.resolveTo({ fide: '1503014', games: RECENT.map(r => ({ ...GAME, date: r.date })) });
      spacer = document.createElement('div');                                     // Seite sicher höher als das Fenster
      spacer.style.height = '3000px';
      document.body.appendChild(spacer);
    });

    afterEach(async () => {
      if (history.state?.rhCardGame) await moved(() => history.back());
      spacer.remove();
      window.scrollTo(0, 0);
    });

    it('„Zurück“ im Browser führt zur Karte, an dieselbe Stelle der Liste; „Vorwärts“ zeigt die Partie wieder', async () => {
      window.scrollTo(0, 400);
      await openRow(5);
      expect(history.state?.rhCardGame).toBeTruthy();
      window.scrollTo(0, 0);
      await moved(() => history.back());
      expect(replay()).toBeNull();
      expect(history.state).toEqual(before);
      expect(window.scrollY).toBe(400);
      expect(document.activeElement).toBe(rows()[5]);
      await moved(() => history.forward());
      expect(replay()).not.toBeNull();
    });

    it('„Zurück zur Karte“ nimmt den Verlaufseintrag mit weg und stellt Rollposition und Fokus wieder her', async () => {
      window.scrollTo(0, 300);
      await openRow(2);
      window.scrollTo(0, 0);
      await moved(() => (Array.from(el().querySelectorAll('button')).find(b => b.textContent?.includes('playerCard.backToCard')) as HTMLButtonElement).click());
      expect(replay()).toBeNull();
      expect(history.state?.rhCardGame).toBeUndefined();
      expect(window.scrollY).toBe(300);
      expect(document.activeElement).toBe(rows()[2]);
    });

    it('zweimal schnell auf „Zurück zur Karte“ verlässt die Seite nicht', async () => {
      await openRow(1);
      const back = spyOn(history, 'back').and.callThrough();
      const button = Array.from(el().querySelectorAll('button')).find(b => b.textContent?.includes('playerCard.backToCard')) as HTMLButtonElement;
      await moved(() => { button.click(); button.click(); });
      expect(back).toHaveBeenCalledTimes(1);
      expect(replay()).toBeNull();
    });

    it('Seite verlassen, während die Partie noch lädt: kein Verlaufseintrag auf der nächsten Seite', async () => {
      let answer!: (r: { fide: string; games: typeof GAME[] }) => void;
      api.recent.and.returnValue(new Promise(r => { answer = r; }) as never);
      rows()[0].click();
      const push = spyOn(history, 'pushState').and.callThrough();
      harness.fixture.destroy();
      answer({ fide: '1503014', games: RECENT.map(r => ({ ...GAME, date: r.date })) });
      await new Promise(r => setTimeout(r));
      expect(push).not.toHaveBeenCalled();
    });

    it('steht darüber inzwischen weniger (Eröffnungsbaum lädt neu), bleibt trotzdem die Zeile an ihrem Platz', async () => {
      const above = document.createElement('div');
      above.style.height = '500px';
      document.body.prepend(above);
      window.scrollTo(0, 600);
      const top = rows()[4].getBoundingClientRect().top;
      await openRow(4);
      above.style.height = '200px';
      await moved(() => history.back());
      expect(rows()[4].getBoundingClientRect().top).toBeCloseTo(top, 0);
      above.remove();
    });

    it('Karte neu geladen, während die Partie offen ist: kein toter Verlaufseintrag', async () => {
      await openRow(0);
      await moved(() => harness.routeDebugElement!.componentInstance.setTwin(true));
      expect(replay()).toBeNull();
      expect(history.state?.rhCardGame).toBeUndefined();
      expect(rows().length).toBe(8);
    });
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
