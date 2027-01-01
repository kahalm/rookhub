import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { TournamentPlayer, TournamentTeam } from '@rh/core/models';
import { PLAYER_COLUMNS, TEAM_COLUMNS } from './tournament-table.util';
import { TournamentTablesComponent } from './tournament-tables.component';
import { setDarkTheme, textContrast } from '@rh/testing/contrast';
import { setEinkActive } from '@rh/core/eink';
import { inFrame } from '@rh/testing/phone-frame';
import { useRealTranslations } from '@rh/testing/real-translations';
import { flexAlign } from '@rh/testing/flex-align';

describe('TournamentTablesComponent', () => {
  let fixture: ComponentFixture<TournamentTablesComponent>;
  let component: TournamentTablesComponent;

  const player = (over: Partial<TournamentPlayer> = {}): TournamentPlayer => ({
    id: 1, snr: 1, title: null, name: 'Anna Muster', fideId: null, elo: 2105, country: 'AUT', teamName: 'SK Dornbirn', boardNumber: 3, ...over,
  });
  const team = (over: Partial<TournamentTeam> = {}): TournamentTeam => ({ id: 1, snr: 1, name: 'SK Dornbirn', players: [], ...over });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TournamentTablesComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(TournamentTablesComponent);
    component = fixture.componentInstance;
    component.playerColumns = PLAYER_COLUMNS;
    component.teamColumns = TEAM_COLUMNS;
  });

  it('creates (template AOT-compiles + DI resolves)', () => {
    expect(component).toBeTruthy();
  });

  // ----- Codereview UX-080: 178 Spieler einer Landesliga ohne Suche, am Handy ohne Sortierung -----

  const field = () => fixture.nativeElement.querySelector('.player-search input') as HTMLInputElement | null;
  const cardNames = () => [...fixture.nativeElement.querySelectorAll('.player-card .player-name')]
    .map((n: Element) => n.textContent?.trim());

  function liga(): void {
    component.players = component.displayedPlayers = [
      player({ id: 1, snr: 1, name: 'Oberschmid, Patrik', teamName: 'SK Schwaz', elo: 1900 }),
      player({ id: 2, snr: 2, name: 'Muster, Anna', teamName: 'SK Dornbirn', elo: 2105 }),
      player({ id: 3, snr: 3, name: 'Martinović, Saša', teamName: null, club: 'ŠK Zagreb', elo: 2300 }),
      player({ id: 4, snr: 4, name: 'Huber, Franz', teamName: 'SK Schwaz', elo: 1700 }),
    ];
  }

  async function type(text: string): Promise<void> {
    const input = field()!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('ordnet einen Namen aus den Paarungen nur zu, wenn er in der Startliste einmal vorkommt', () => {
    liga();
    expect(component.playerByName('huber, franz ')?.snr).toBe(4);
    component.players = [...component.players, player({ id: 5, snr: 5, name: 'Huber, Franz', elo: 1500 })];
    expect(component.playerByName('Huber, Franz')).toBeNull();
    expect(component.playerByName('Muster, Anna')?.snr).toBe(2);
  });

  it('findet Spieler über Namen oder Verein, ohne Groß-/Kleinschreibung und Akzente', async () => {
    liga();
    fixture.detectChanges();
    expect(field()).withContext('Suchfeld über der Spielerliste').not.toBeNull();

    await type('schwaz');
    expect(cardNames()).toEqual(['Oberschmid, Patrik', 'Huber, Franz']);

    await type('sasa zagreb');
    expect(cardNames()).toEqual(['Martinović, Saša']);

    // Die Desktop-Tabelle zeigt dieselbe Auswahl.
    expect(fixture.nativeElement.querySelectorAll('tr.mat-mdc-row').length).toBe(1);
  });

  it('sagt, wenn kein Spieler zur Suche passt', async () => {
    liga();
    fixture.detectChanges();

    await type('Carlsen');

    expect(cardNames()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.search-none')).not.toBeNull();
    // d15-t-suche-leer-tabellenkopf: kein Tabellenkopf ohne Zeilen
    const table = fixture.nativeElement.querySelector('.table-scroll.desktop-only') as HTMLElement;
    expect(getComputedStyle(table).display).toBe('none');
    await type('');
    expect(getComputedStyle(table).display).not.toBe('none');
  });

  // d15-t-sortierknopf-handy-abgeschnitten
  it('Handy: mit Suchtext bleibt der Sortierknopf in der Suchzeile', async () => {
    liga();
    fixture.detectChanges();
    await type('Martinović, Saša');
    for (const width of [320, 366, 390]) {
      inFrame(fixture.nativeElement, width, root => {
        const btn = root.querySelector('.player-menu-btn')!.getBoundingClientRect();
        expect(btn.width).withContext(`${width} px`).toBeGreaterThan(0);
        expect(btn.right).withContext(`${width} px`).toBeLessThanOrEqual(root.querySelector('.player-tools')!.getBoundingClientRect().right + 0.5);
      });
    }
  });

  // d15-t-startliste-nummer-blass
  for (const dark of [false, true]) {
    it(`Startliste: Nummer, Angaben und Verein >= 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      try {
        liga();
        fixture.detectChanges();
        for (const cls of ['.player-snr', '.player-details', '.player-club']) {
          expect(textContrast(fixture.nativeElement.querySelector(cls))).withContext(cls).toBeGreaterThanOrEqual(4.5);
        }
      } finally { setDarkTheme(was); }
    });
  }

  it('bietet am Handy eine Sortierung an, Elo mit den Stärksten zuerst', () => {
    liga();
    const sorts: unknown[] = [];
    component.playerSort.subscribe(s => sorts.push(s));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.player-tools .player-menu-btn'))
      .withContext('Sortier-/Filterknopf fuer die Kartenliste').not.toBeNull();
    // z1-t-detail-sortier-knopf: sichtbar beschriftet, nicht nur ⇅ ▾
    expect(fixture.nativeElement.querySelector('.player-menu-btn .btn-label').textContent).toContain('tournaments.players.sortShort');
    expect(fixture.nativeElement.querySelector('.player-menu-btn .drop')).toBeNull();
    component.pickMobileSort('elo');
    component.pickMobileSort('team');

    expect(sorts).toEqual([{ active: 'elo', direction: 'desc' }, { active: 'team', direction: 'asc' }]);
    expect(component.mobileSortLabel('team')).toBe('tournaments.players.club');
  });

  // ----- d2-t-detail-vorlauf: Sortierung und Favoriten am Handy hinter EINEM Knopf -----

  it('legt Sortierung und „Nur Favoriten" ins Menue neben dem Suchfeld; eine Abweichung steht als Chip darunter', () => {
    liga();
    component.hasFavorites = true;
    const sorts: unknown[] = [];
    const favs: boolean[] = [];
    component.playerSort.subscribe(s => sorts.push(s));
    component.favoritesToggle.subscribe(f => favs.push(f));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.active-chips')).withContext('Standard: kein Chip').toBeNull();

    (root.querySelector('.player-menu-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-panel [mat-menu-item]')) as HTMLButtonElement[];
    expect(items.map(i => i.getAttribute('role'))).toEqual(['menuitemradio', 'menuitemradio', 'menuitemradio', 'menuitemradio', 'menuitemcheckbox']);
    items[2].click();   // Elo
    fixture.detectChanges();
    expect(sorts).toEqual([{ active: 'elo', direction: 'desc' }]);
    const chip = root.querySelector('.active-chips .sort-chip') as HTMLButtonElement;
    expect(chip.textContent).toContain('tournaments.players.elo');

    chip.click();
    fixture.detectChanges();
    expect(component.mobileSort).toBe('snr');
    expect(root.querySelector('.active-chips')).toBeNull();

    component.showFavoritesOnly = true;
    fixture.detectChanges();
    (root.querySelector('.active-chips .fav-chip') as HTMLButtonElement).click();
    expect(favs).toEqual([false]);
  });

  // ----- d2-t-players-paging: lange Startlisten in Portionen zu 50 -----

  function grosseListe(n: number): void {
    component.players = component.displayedPlayers =
      Array.from({ length: n }, (_, i) => player({ id: i + 1, snr: i + 1, name: `Spieler ${i + 1}`, teamName: i % 2 ? 'SK Schwaz' : 'SK Wörgl' }));
  }

  it('zeigt erst 50 Spieler, „Weitere 50 anzeigen" haengt die naechsten an', () => {
    grosseListe(122);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.player-card').length).toBe(50);
    expect(root.querySelectorAll('tr.mat-mdc-row').length).toBe(50);
    expect(root.querySelector('.more-count')!.textContent).toContain('tournaments.players.shownOf');
    expect(component.nextPlayerPortion).toBe(50);

    (root.querySelector('.more-players') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.player-card').length).toBe(100);
    expect(component.nextPlayerPortion).toBe(22);

    (root.querySelector('.more-players') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.player-card').length).toBe(122);
    expect(root.querySelector('.more-players')).toBeNull();
  });

  it('begrenzt bei Suche und „Nur Favoriten" nicht und faengt nach neuer Suche/Sortierung wieder bei 50 an', async () => {
    grosseListe(122);
    fixture.detectChanges();
    component.showMorePlayers();
    fixture.detectChanges();
    expect(component.visiblePlayers.length).toBe(100);

    await type('schwaz');
    expect(cardNames().length).withContext('Suche: alle 61 Treffer').toBe(61);
    expect(fixture.nativeElement.querySelector('.more-players')).toBeNull();

    await type('');
    expect(component.visiblePlayers.length).withContext('nach der Suche wieder erste Portion').toBe(50);

    component.showMorePlayers();
    component.pickMobileSort('elo');
    expect(component.visiblePlayers.length).withContext('neue Sortierung: erste Portion').toBe(50);

    component.showFavoritesOnly = true;
    expect(component.visiblePlayers.length).toBe(122);
  });

  // ----- d2-t-players-sticky-head -----

  // UI-Sweep 2026-10-12 (z3-t-zahlenkopf-rechts): Köpfe der Zahlenspalten fluchten rechts mit den Ziffern.
  it('stellt die Köpfe „Nr.", „Elo", „Br." rechtsbündig über die Ziffern (Pfeil links davor)', async () => {
    grosseListe(10);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    fixture.detectChanges();
    for (const col of ['snr', 'elo', 'board']) {
      const th = fixture.nativeElement.querySelector(`.table-scroll th.mat-column-${col}`) as HTMLElement | null;
      if (!th) continue;
      const box = getComputedStyle(th.querySelector('.mat-sort-header-container')!);
      expect(box.flexDirection).withContext(col).toBe('row-reverse');
      expect(flexAlign(box.justifyContent)).withContext(`${col}: in row-reverse heißt flex-start rechts`).toBe('flex-start');
      const label = th.querySelector('.mat-sort-header-content') as HTMLElement | null;
      const td = fixture.nativeElement.querySelector(`.table-scroll td.mat-column-${col}`) as HTMLElement | null;
      if (label && td && th.getBoundingClientRect().width > 0) {
        const pad = (e: HTMLElement) => parseFloat(getComputedStyle(e).paddingRight);
        expect(Math.abs((label.getBoundingClientRect().right) - (td.getBoundingClientRect().right - pad(td))))
          .withContext(`${col}: Kopf über den Ziffern`).toBeLessThan(3);
      }
    }
  });

  it('haelt den Kopf der Tabellen beim Scrollen fest, auf Flaechenfarbe', async () => {
    grosseListe(10);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    fixture.detectChanges();
    const th = fixture.nativeElement.querySelector('.table-scroll th.mat-mdc-header-cell') as HTMLElement;
    expect(th.classList).toContain('mat-mdc-table-sticky');
    expect(getComputedStyle(th).position).toBe('sticky');
    if (window.innerWidth > 768) {
      expect(getComputedStyle(fixture.nativeElement.querySelector('.table-scroll')).overflowX)
        .withContext('Wrapper ist kein Scroll-Container').toBe('visible');
    }
  });

  it('zeigt „Nur Favoriten" auch ohne Stern — gesperrt und mit Hinweis', () => {
    liga();
    component.hasFavorites = false;
    fixture.detectChanges();

    const toggle = () => fixture.nativeElement.querySelector('.player-tools .favorites-only button') as HTMLButtonElement | null;
    expect(toggle()).withContext('Schalter fehlt ohne Favoriten').not.toBeNull();
    expect(toggle()!.disabled).toBeTrue();
    // Der Hinweis steht hinter „?" (Tooltip + aria-label), nicht mehr als Satz daneben (t-fav-hint).
    const hint = () => fixture.nativeElement.querySelector('.player-tools .filter-hint-btn') as HTMLButtonElement | null;
    expect(hint()).not.toBeNull();
    expect(hint()!.getAttribute('aria-label')).toBe('tournaments.favoritesOnlyHint');
    expect(fixture.nativeElement.querySelector('.player-tools .filter-hint')).toBeNull();
    // z1-t-detail-fav-hilfe: kein Minus-Rand, das ? klebt nicht an der Beschriftung
    expect(getComputedStyle(hint()!).marginLeft).toBe('0px');

    component.hasFavorites = true;
    fixture.detectChanges();
    expect(toggle()!.disabled).toBeFalse();
    expect(hint()).toBeNull();
  });

  it('zeigt in der Titelspalte nur echte Titel — „Z56" aus der Startliste nicht (t-title-col)', () => {
    component.players = component.displayedPlayers = [
      player({ id: 1, snr: 1, title: 'GM', name: 'Navara David' }),
      player({ id: 2, snr: 2, title: 'Z56', name: 'Saric Ivan' }),
    ];
    fixture.detectChanges();
    const cells = [...fixture.nativeElement.querySelectorAll('td.mat-column-title')].map((c: Element) => c.textContent!.trim());
    expect(cells).toEqual(['GM', '—']);
    const cardTitles = [...fixture.nativeElement.querySelectorAll('.player-card .player-title')].map((c: Element) => c.textContent!.trim());
    expect(cardTitles).toEqual(['GM']);
  });

  /**
   * Startliste ohne Vereinsspalte: der uebernommene Verein steht kursiv da (Herkunft im Tooltip),
   * und fuer die, bei denen gar keiner steht, gibt es den Knopf „Vereine nachtragen".
   */
  it('zeigt uebernommene Vereine kursiv und bietet das Nachtragen fuer die uebrigen an', () => {
    component.players = component.displayedPlayers = [
      player({ id: 1, snr: 1, name: 'Martinovic, Sasa', fideId: '14509792', teamName: null, club: 'ŠK Zagreb', clubSource: 'Zagreb Open 2025' }),
      player({ id: 2, snr: 2, name: 'Ohne, Otto', fideId: '555', teamName: null }),
      player({ id: 3, snr: 3, name: 'Ohne FIDE, Fritz', fideId: null, teamName: null }),
    ];
    component.hasTeamPairings = false;
    const fill = jasmine.createSpy('fillClubs');
    component.fillClubs.subscribe(fill);
    fixture.detectChanges();

    const derived = fixture.nativeElement.querySelector('td .club-derived') as HTMLElement;
    expect(derived.textContent?.trim()).toBe('ŠK Zagreb');
    // Nur Otto: Martinovic hat einen (uebernommenen), Fritz laesst sich ohne FIDE-ID nicht sicher suchen.
    expect(component.playersWithoutClub).toBe(1);
    (fixture.nativeElement.querySelector('.fill-clubs') as HTMLButtonElement).click();
    expect(fill).toHaveBeenCalled();
  });

  /** In Mannschaftsturnieren ist die Spalte die MANNSCHAFT — dort gibt es nichts nachzutragen. */
  it('bietet in Mannschaftsturnieren kein Nachtragen an', () => {
    component.players = component.displayedPlayers = [player({ teamName: null, fideId: '555' })];
    component.hasTeamPairings = true;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.fill-clubs')).toBeNull();
  });

  /**
   * Ohne Teilnehmer steht ein Grund da, keine leere Tabelle — gemeldet an der Schachrallye Pradl,
   * deren Startliste auf chess-results erst am Turniermorgen eingetragen wird.
   */
  it('zeigt ohne Teilnehmer einen Hinweis statt einer leeren Tabelle', () => {
    component.players = component.displayedPlayers = [];
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.empty-state')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });

  /**
   * Mobil-Spielerkarte: der Verein oeffnet die Aufstellung, ohne dass die (selbst klickbare) Karte
   * darunter den Favoriten toggelt — vorher war der Name reiner Text und jeder Tipp ein Favoriten-Write.
   */
  it('oeffnet aus der Spielerkarte die Mannschaft, ohne den Favoriten zu toggeln', () => {
    component.players = component.displayedPlayers = [player()];
    component.hasTeamPairings = true;
    const teamSpy = jasmine.createSpy('showTeamPlayers');
    const favSpy = jasmine.createSpy('toggleFavorite');
    component.showTeamPlayers.subscribe(teamSpy);
    component.toggleFavorite.subscribe(favSpy);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('.player-card .team-link') as HTMLElement | null;
    expect(link).withContext('Team-Link in der Mobil-Karte').toBeTruthy();
    link!.click();
    expect(teamSpy).toHaveBeenCalledWith('SK Dornbirn');
    expect(favSpy).not.toHaveBeenCalled();
  });

  /** K15: Mannschaftsnamen waren `<span (click)>` — mit der Tastatur kam man nicht hin. */
  it('Mannschaftsnamen sind in allen Tabellen und Karten echte Knoepfe', () => {
    component.players = component.displayedPlayers = [player()];
    component.teams = component.displayedTeams = [team()];
    component.hasTeamPairings = true;
    component.pairingColumns = ['board', 'white', 'result', 'black'];
    component.displayedPairings = [{ board: 1, white: 'SK Dornbirn', black: 'SK Absam', result: '4-2' }];
    const spy = jasmine.createSpy('showTeamPlayers');
    component.showTeamPlayers.subscribe(spy);

    const seen: string[] = [];
    for (const tab of [0, 1, 2]) {
      component.selectedTabIndex = tab;
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      for (const link of Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.team-link'))) {
        expect(link.tagName).withContext(link.outerHTML).toBe('BUTTON');
        expect(link.getAttribute('type')).toBe('button');
        spy.calls.reset();
        link.click();
        expect(spy).toHaveBeenCalledOnceWith(link.textContent!.trim());
        const cell = link.closest('td, .player-card, .pairing-card')!;
        seen.push(cell.className.match(/mat-column-\w+|player-card|pairing-card/)![0]);
      }
    }
    expect(new Set(seen)).toEqual(new Set(['mat-column-team', 'player-card', 'mat-column-name', 'mat-column-white', 'mat-column-black', 'pairing-card']));
  });

  it('Enter und Leertaste auf dem Verein der Spielerkarte schalten nicht den Favoriten', () => {
    component.players = component.displayedPlayers = [player()];
    component.hasTeamPairings = true;
    const favSpy = jasmine.createSpy('toggleFavorite');
    component.toggleFavorite.subscribe(favSpy);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector('.player-card .team-link') as HTMLButtonElement;
    for (const key of ['Enter', ' ']) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      link.dispatchEvent(e);
      expect(e.defaultPrevented).withContext('sonst loest die Taste den Knopf nicht aus').toBeFalse();
    }
    expect(favSpy).not.toHaveBeenCalled();
  });

  /** K15-Nachtrag: Karten und `.cell-clip` schneiden ab (overflow: hidden) — der Fokusrahmen muss ganz darin liegen. */
  for (const teamPairings of [true, false]) {
    it(`am Handy ist der Fokusrahmen der Namensknoepfe nirgends abgeschnitten (${teamPairings ? 'Mannschaften' : 'Spieler'})`, async () => {
      const long = 'Spielgemeinschaft Schachklub Dornbirn-Hohenems und Umgebung Vorarlberg';
      component.players = component.displayedPlayers = [
        player({ name: long, teamName: long }), player({ id: 2, snr: 2, name: 'Bo', teamName: 'SK A' }),
      ];
      component.teams = component.displayedTeams = [team({ name: long })];
      component.hasTeamPairings = teamPairings;
      component.pairingColumns = ['board', 'white', 'result', 'black'];
      component.displayedPairings = [{ board: 1, white: long, black: 'Bo', result: '4-2' }];

      // Eigenes 390-px-Fenster: nur dort greifen die Handy-Regeln (@media), das Testfenster ist 1400 px breit.
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;top:0;left:0;width:390px;height:800px;border:0';
      frame.srcdoc = '<!doctype html><html style="--rh-accent:#06c"><body></body></html>';
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      document.body.appendChild(frame);
      try {
        await loaded;
        const doc = frame.contentDocument!;
        const win = frame.contentWindow!;
        const seen = new Set<string>();
        for (const tab of [0, 1, 2]) {
          component.selectedTabIndex = tab;
          fixture.changeDetectorRef.markForCheck();
          fixture.detectChanges();
          doc.head.replaceChildren(...[...document.querySelectorAll('style')].map(s => doc.importNode(s, true)));
          doc.body.replaceChildren(doc.importNode(fixture.nativeElement as HTMLElement, true));

          for (const link of Array.from(doc.querySelectorAll<HTMLElement>('.mat-mdc-tab-body-active :is(.team-link, .player-link)'))) {
            if (!link.getClientRects().length) continue;   // Desktop-Tabelle, hier ausgeblendet
            link.focus({ preventScroll: true });
            const style = win.getComputedStyle(link);
            expect(style.outlineStyle).withContext('Rahmen sichtbar: ' + link.outerHTML).toBe('solid');
            const grow = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
            const r = link.getBoundingClientRect();
            const box = link.closest('.pairing-team, .player-club, .player-main, td')!;
            seen.add(box.className.match(/pairing-team|player-club|player-main|mat-column-\w+/)![0]);
            for (let el = link.parentElement; el && !el.matches('.mat-mdc-tab-body-content'); el = el.parentElement) {
              if (win.getComputedStyle(el).overflowX === 'visible') continue;
              const c = el.getBoundingClientRect();
              const room = Math.min(r.left - c.left, r.top - c.top, c.right - r.right, c.bottom - r.bottom) - grow;
              expect(room).withContext(`${link.className} in ${el.className}`).toBeGreaterThanOrEqual(-0.5);
            }
          }
        }
        const expected = teamPairings
          ? ['player-main', 'player-club', 'mat-column-name', 'pairing-team'] : ['player-main', 'mat-column-name', 'pairing-team'];
        expect([...seen].sort()).toEqual(expected.sort());
      } finally {
        frame.remove();
      }
    });
  }

  // Wunsch 2026-11-22: Klick auf einen Spieler zeigt seine Begegnungen.
  it('Spielername (Tabelle und Karte) meldet showPlayer; in der Karte ohne den Favoriten zu toggeln', () => {
    const p = player();
    component.players = component.displayedPlayers = [p];
    const showSpy = jasmine.createSpy('showPlayer');
    const favSpy = jasmine.createSpy('toggleFavorite');
    component.showPlayer.subscribe(showSpy);
    component.toggleFavorite.subscribe(favSpy);
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('td.mat-column-name button.player-link') as HTMLButtonElement).click();
    expect(showSpy).toHaveBeenCalledWith(p);
    (fixture.nativeElement.querySelector('.player-card button.player-name') as HTMLButtonElement).click();
    expect(showSpy).toHaveBeenCalledTimes(2);
    expect(favSpy).not.toHaveBeenCalled();
  });

  it('Einzelpaarungen: Namen aus der Startliste sind klickbar, unbekannte bleiben Text', () => {
    const p = player({ name: 'Anna Muster' });
    component.players = component.displayedPlayers = [p];
    component.pairingColumns = ['board', 'white', 'result', 'black'];
    component.displayedPairings = [{ board: 1, white: 'Anna Muster', black: 'Unbekannt, Udo', result: '1-0' }];
    component.selectedTabIndex = 2;
    const showSpy = jasmine.createSpy('showPlayer');
    component.showPlayer.subscribe(showSpy);
    fixture.detectChanges();

    const white = fixture.nativeElement.querySelector('.pairing-card .pairing-team button.player-link') as HTMLButtonElement | null;
    expect(white?.textContent?.trim()).toBe('Anna Muster');
    expect(fixture.nativeElement.querySelectorAll('.pairing-card button.player-link').length).toBe(1);
    white!.click();
    expect(showSpy).toHaveBeenCalledWith(p);
  });

  /** Ohne Mannschaftspaarungen (Einzelturnier mit Vereinsspalte) gibt es nichts zu oeffnen: Text bleibt Text. */
  it('zeigt den Verein ohne Mannschaftspaarungen als reinen Text', () => {
    component.players = component.displayedPlayers = [player()];
    component.hasTeamPairings = false;
    fixture.detectChanges();

    const card = fixture.nativeElement.querySelector('.player-card') as HTMLElement;
    expect(card.querySelector('.team-link')).toBeNull();
    expect(card.querySelector('.player-club')!.textContent).toContain('SK Dornbirn');
  });

  /**
   * Der Trennpunkt zwischen Elo, Land und Brett ist ein CSS-Escape; mit doppeltem Backslash stand auf jedem Handy der
   * Text "\00b7" in der Karte. Seit UI-Sweep 2026-10-11 (r2-t-meta-dot) steht er VOR dem Folgeelement (::before) —
   * so bleibt er beim Umbruch nie allein am Zeilenende —, und der Verein hat eine eigene Zeile mit „…".
   */
  it('trennt die Kartendetails mit einem Mittelpunkt davor, der Verein in eigener Zeile', () => {
    component.players = component.displayedPlayers = [player({ teamName: 'ŠK Prakovce - www.sachovetreningy.sk' })];
    component.hasTeamPairings = true;
    fixture.detectChanges();

    // .mobile-only ist oberhalb 768px display:none — fuer den Pseudo-Element-Stil sichtbar schalten.
    const cards = fixture.nativeElement.querySelector('.player-cards') as HTMLElement;
    cards.style.display = 'block';
    const details = Array.from(cards.querySelectorAll('.player-details > span')) as HTMLElement[];
    expect(details.map(d => d.textContent!.trim())).toEqual(['2105', 'AUT', 'tournaments.players.boardShort 3']);

    const before = (el: HTMLElement) => getComputedStyle(el, '::before').content.replace(/["']/g, '');
    const after = (el: HTMLElement) => getComputedStyle(el, '::after').content.replace(/["']/g, '');
    expect(before(details[0])).toBe('none');
    expect(before(details[1])).toBe('·');
    expect(before(details[2])).toBe('·');
    expect(after(details[2])).withContext('kein Punkt am Zeilenende').toBe('none');

    const club = cards.querySelector('.player-club') as HTMLElement;
    expect(club.textContent).toContain('ŠK Prakovce');
    expect(getComputedStyle(club).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(club).whiteSpace).toBe('nowrap');
  });

  // UI-Sweep 2026-10-11 (r2-t-title-empty): eine durchgehend leere Titelspalte kostet nur Breite.
  it('blendet die Spalte „Titel" aus, wenn kein Spieler einen echten Titel traegt', () => {
    component.players = component.displayedPlayers = [player({ title: 'Z56' }), player({ id: 2, snr: 2, title: null })];
    fixture.detectChanges();
    expect(component.shownPlayerColumns).not.toContain('title');
    expect(fixture.nativeElement.querySelector('th.mat-column-title')).toBeNull();
    expect(component.shownPlayerColumns).toBe(component.shownPlayerColumns);

    component.players = component.displayedPlayers = [player({ title: 'GM' }), player({ id: 2, snr: 2 })];
    fixture.detectChanges();
    expect(component.shownPlayerColumns).toContain('title');
    expect(fixture.nativeElement.querySelector('th.mat-column-title')).not.toBeNull();
  });

  /**
   * Teams-Tab hat keine Mobil-Karten: der Favoriten-Klick sitzt auf der ganzen Zelle, nicht nur auf
   * dem 24-px-Stern — und ein Klick auf den Stern selbst feuert genau einmal (Bubbling, kein zweiter Handler).
   */
  it('toggelt den Team-Favoriten ueber die ganze Zelle, einmal je Klick', () => {
    component.displayedTeams = [team()];
    component.selectedTabIndex = 1;
    const spy = jasmine.createSpy('toggleTeamFavorite');
    component.toggleTeamFavorite.subscribe(spy);
    fixture.detectChanges();
    fixture.detectChanges();

    const cell = fixture.nativeElement.querySelector('td.fav-cell') as HTMLElement | null;
    expect(cell).withContext('Favoriten-Zelle der Team-Tabelle').toBeTruthy();
    cell!.click();
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.calls.mostRecent().args[0] as TournamentTeam).snr).toBe(1);

    (cell!.querySelector('.fav-icon') as HTMLElement).click();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  /**
   * Codereview UX-043: jeder Stern hiess „Favorit umschalten" — auf einer Turnierseite mit 178
   * Spielern 178-mal derselbe Name in der Schaltflaechenliste, ohne Hinweis, wem er gilt. Der
   * Zustand steht weiter in aria-pressed.
   */
  function useGermanStarLabel() {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { tournaments: { favorites: { toggleNameAria: '{{name}} als Favorit' } } });
    translate.use('de');
  }

  it('nennt am Stern den Spieler', () => {
    useGermanStarLabel();
    component.players = component.displayedPlayers = [player({ snr: 1, name: 'Anna Muster' }), player({ id: 2, snr: 2, name: 'Bert Beispiel' })];
    component.favoriteSnrs = new Set([2]);
    fixture.detectChanges();

    const stars = [...fixture.nativeElement.querySelectorAll('td .fav-icon')] as HTMLElement[];
    expect(stars.map(s => s.getAttribute('aria-label'))).toEqual(['Anna Muster als Favorit', 'Bert Beispiel als Favorit']);
    expect(stars.map(s => s.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    const cards = [...fixture.nativeElement.querySelectorAll('.player-card')] as HTMLElement[];
    expect(cards.map(c => c.getAttribute('aria-label'))).toEqual(['Anna Muster als Favorit', 'Bert Beispiel als Favorit']);
  });

  it('nennt am Stern die Mannschaft', () => {
    useGermanStarLabel();
    component.teams = component.displayedTeams = [team({ name: 'SK Dornbirn' })];
    component.favoriteTeamSnrs = new Set([1]);
    component.selectedTabIndex = 1;
    fixture.detectChanges();
    fixture.detectChanges();

    const star = fixture.nativeElement.querySelector('td.fav-cell .fav-icon') as HTMLElement;
    expect(star.getAttribute('aria-label')).toBe('SK Dornbirn als Favorit');
    expect(star.getAttribute('aria-pressed')).toBe('true');
  });

  // ----- UI-Sweep a1 -----

  // a1-t-fav-stern-hell: der leere Stern war fest #ccc (hell 1,53:1), der volle #ffc107 (hell ≈ 1,6:1).
  for (const dark of [false, true]) {
    it(`Favoriten-Sterne erreichen 3:1, leer und gesetzt (${dark ? 'dunkel' : 'hell'}) (a1-t-fav-stern-hell)`, () => {
      const was = setDarkTheme(dark);
      try {
        component.players = component.displayedPlayers = [player({ snr: 1 }), player({ id: 2, snr: 2, name: 'Bert Beispiel' })];
        component.favoriteSnrs = new Set([2]);
        fixture.detectChanges();
        const [off, on] = [...fixture.nativeElement.querySelectorAll('td .fav-icon')] as HTMLElement[];
        expect(on.classList).toContain('fav-active');
        for (const [name, el] of [['leer', off], ['gesetzt', on]] as const) {
          const ratio = textContrast(el);
          expect(ratio).withContext(`${name}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
        }
      } finally {
        setDarkTheme(was);
      }
    });
  }

  it('Sterne ohne festes #ccc; Sternspalte schmal, Namen einzeilig mit vollem Namen im title (a1-t-namen-umbruch-tablet)', () => {
    const css = ((TournamentTablesComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%NS%/g, '').replace(/\s+/g, '');
    expect(css).not.toContain('#ccc');
    expect(css).toMatch(/\.mat-column-fav[^{]*\{width:40px;padding-right:0/);
    expect(css).toMatch(/td\.mat-column-name[^{]*\{white-space:nowrap/);
    component.players = component.displayedPlayers = [player({ name: 'Navara, David' })];
    fixture.detectChanges();
    const cell = fixture.nativeElement.querySelector('td.mat-column-name') as HTMLElement;
    expect(cell.getAttribute('title')).toBe('Navara, David');
    expect(getComputedStyle(cell).whiteSpace).toBe('nowrap');
  });

  // ----- UI-Sweep u1 (u1-t-turnier-paarungen): ab 2400 px Paarungen neben Spielern/Teams -----

  const tabLabels = () => [...fixture.nativeElement.querySelectorAll('.mdc-tab__text-label')]
    .map((t: Element) => t.textContent?.trim());

  it('breit (split): Spieler und Teams als Reiter links, die Paarungen daneben in eigener Spalte', () => {
    liga();
    component.pairingColumns = ['board', 'white', 'result', 'black'];
    component.displayedPairings = [{ board: 1, white: 'Oberschmid, Patrik', black: 'Muster, Anna', result: '1-0' }];
    component.rounds = [1];
    component.split = true;
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(tabLabels()).toEqual(['tournaments.tabs.players', 'tournaments.tabs.teams']);
    const left = el.querySelector('.split-tables > mat-tab-group.split-left')!;
    expect(left.querySelector('.player-search')).withContext('Spielerliste links').not.toBeNull();
    const right = el.querySelector('.split-tables > section.split-pairings')!;
    expect(right.querySelector('h2')!.textContent).toContain('tournaments.tabs.pairings');
    expect(right.querySelector('.round-selector')).not.toBeNull();
    expect(right.querySelector('td.result-cell')!.textContent).toContain('1–0');
  });

  it('breit ohne Paarungen: ein Satz mit Grund statt eines leeren Tabellenkopfs (alles-voll-2)', () => {
    liga();
    component.displayedPairings = [];
    component.split = true;
    fixture.detectChanges();
    const right = (fixture.nativeElement as HTMLElement).querySelector('.split-tables > section.split-pairings')!;
    expect(right.querySelector('.empty-state')!.textContent).toContain('tournaments.pairings.none');
    expect(right.querySelector('table')).toBeNull();
  });

  it('breit: ein auf „Paarungen" stehender Reiter zeigt links die Spieler (die Paarungen stehen ja rechts)', () => {
    liga();
    component.split = true;
    component.selectedTabIndex = 2;
    fixture.detectChanges();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.split-left .player-search')).not.toBeNull();
  });

  it('schmal (Vorgabe): drei Reiter wie bisher, keine geteilte Ansicht', () => {
    liga();
    fixture.detectChanges();
    expect(tabLabels()).toEqual(['tournaments.tabs.players', 'tournaments.tabs.teams', 'tournaments.tabs.pairings']);
    expect((fixture.nativeElement as HTMLElement).querySelector('.split-tables')).toBeNull();
  });

  it('CSS: die Zweispalten-Regeln stehen nur in @media (min-width: 2400px)', () => {
    const css = ((TournamentTablesComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%NS%/g, '').replace(/\s+/g, '');
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.split-tables[^{]*\{display:grid;/);
    expect(css.slice(at)).toMatch(/\.split-pairings[^{]*\{position:sticky;top:1rem;max-height:calc\(100vh-2rem\);overflow:auto/);
    expect(css.slice(0, at)).not.toContain('split-');
  });

  // ----- UI-Sweep b1 -----

  const tablesCss = () => ((TournamentTablesComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/%NS%/g, '').replace(/\s+/g, ' ');

  // d3-t-team-star-vertikal-versetzt: die 24-px-Box des 20-px-Sterns saß auf der Grundlinie — Stern ~5 px über der Zeilenmitte.
  it('Favoriten-Stern sitzt auf der Mitte der Zeile (Teams-Tabelle)', async () => {
    component.teams = component.displayedTeams = [team()];
    component.selectedTabIndex = 1;
    fixture.detectChanges();
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const star = el.querySelector<HTMLElement>('.teams-table .fav-icon')!;
    const rank = el.querySelector<HTMLElement>('.teams-table td.mat-column-rank')!;
    const range = document.createRange();
    range.selectNodeContents(rank);
    const s = star.getBoundingClientRect(), r = range.getBoundingClientRect();
    expect(s.height).toBe(20);
    expect(Math.abs((s.top + s.bottom) / 2 - (r.top + r.bottom) / 2)).toBeLessThanOrEqual(2);
  });

  // d14-t-startliste-stern-versetzt: in der Flex-Zeile der Handy-Karte wirkte das vertical-align der Tabellen nicht
  it('Favoriten-Stern sitzt auch in der Handy-Karte auf der Mitte der Nummer', () => {
    component.players = component.displayedPlayers = [player()];
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cards = el.querySelector<HTMLElement>('.player-cards')!;
    for (let e: HTMLElement | null = cards; e && e !== el; e = e.parentElement) if (e.classList.contains('mobile-only')) e.style.display = 'block';
    const mid = (sel: string) => { const r = cards.querySelector(sel)!.getBoundingClientRect(); expect(r.height).toBeGreaterThan(0); return (r.top + r.bottom) / 2; };
    expect(Math.abs(mid('.fav-icon-sm') - mid('.player-snr'))).toBeLessThanOrEqual(2);
    // Ohne geladene Symbolschrift hätte auch „baseline“ die Mitte getroffen
    expect(getComputedStyle(cards.querySelector('.fav-icon-sm')!).alignSelf)
      .toMatch(/^(flex|flow)-start$/);   // Chrome ab 159 meldet flex-start als flow-start
    const name = cards.querySelector<HTMLElement>('.player-name')!;
    name.textContent = 'Mustermann-Oberlechner, Maximilian Alexander';
    cards.style.width = '330px';
    expect(name.offsetHeight).withContext('Name bricht um').toBeGreaterThan(25);
    expect(Math.abs(mid('.fav-icon-sm') - mid('.player-snr'))).withContext('zweizeiliger Name').toBeLessThanOrEqual(2);
  });

  // d4-t-teams-tabelle-spalten-gestreckt: ohne Punkte-Spalte wurde die Rangspalte bei 1920 px ≈ 220 px breit.
  it('Teams-Tabelle breit: Rangspalte höchstens 80 px, der Name nimmt den Rest', async () => {
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '1920px';
    // echte Kopfbeschriftung statt Schlüssel (der Schlüssel allein wäre einzeilig ≈ 170 px breit)
    const t = TestBed.inject(TranslateService);
    t.setTranslation('en', { tournaments: { teams: { rank: 'Rank', team: 'Team', points: 'Pts' } } }, true);
    t.use('en');
    component.teams = component.displayedTeams = [team(), team({ id: 2, snr: 2, name: 'ŠK Modra' })];
    component.selectedTabIndex = 1;
    fixture.detectChanges();
    fixture.detectChanges();
    await fixture.whenStable();
    const w = (sel: string) => host.querySelector<HTMLElement>(`.teams-table ${sel}`)!.getBoundingClientRect().width;
    expect(w('th.mat-column-rank')).toBeLessThanOrEqual(80);
    expect(w('th.mat-column-name')).toBeGreaterThan(1600);
  });

  // d3-t-kalender-vorlauf-zu-hoch: im niedrigen Fenster (Boox 200 %) Suchzeile kompakt wie am Laptop.
  // 0.808.x · Boox 200 % Falz: 4 statt 8 px über der Suche, Sortierknopf so hoch wie das Feld, Liste 4 px darunter.
  it('niedriges Fenster: Suchfeld und Sortierknopf 40 px, 4 px über der Suche, Liste 4 px darunter', () => {
    const css = tablesCss();
    expect(css).toMatch(/@media \(max-width: 768px\) and \(max-height: 720px\) \{ ?\.player-tools[^{]*\{ ?padding-top: 0\.25rem; ?\} ?\.player-search[^{]*\{ ?--mat-form-field-container-height: 40px/);
    expect(css).toMatch(/max-height: 720px\) \{[^@]*\.player-menu-btn[^{]*\{ ?height: 40px; ?\}/);
    // Nach der Grundregel `.player-cards { padding: 0.5rem 0 }` — sonst gewänne die.
    const base = css.indexOf('.player-cards[_ngcontent');
    const low = css.lastIndexOf('.player-cards[_ngcontent');
    expect(low).toBeGreaterThan(base);
    expect(css.slice(low)).toMatch(/^\.player-cards[^{]*\{ ?padding-top: 0\.25rem; ?\}/);
  });

  it('blendet die Spalte „Punkte" aus, solange kein Team Punkte hat (b1-t-teams-punkte-leer)', () => {
    component.teams = component.displayedTeams = [team(), team({ id: 2, snr: 2, name: 'ŠK Prakovce - www.sachovetreningy.sk' })];
    component.selectedTabIndex = 1;
    fixture.detectChanges();
    fixture.detectChanges();
    expect(component.shownTeamColumns).toEqual(['fav', 'rank', 'name']);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('th.mat-column-points')).toBeNull();
    // Voller Name im title, die Zelle kuerzt am Handy mit „…"
    const names = [...el.querySelectorAll('.teams-table td.mat-column-name')] as HTMLElement[];
    expect(names[1].getAttribute('title')).toBe('ŠK Prakovce - www.sachovetreningy.sk');
    // gemerkt: gleiche Eingabe, gleiches Array (sonst zeichnet mat-table die Kopfzeile je Durchlauf neu)
    expect(component.shownTeamColumns).toBe(component.shownTeamColumns);

    // Liefert der Crawler einmal Punkte, erscheint die Spalte von selbst.
    component.teams = component.displayedTeams = [{ ...team(), points: 7 } as TournamentTeam];
    fixture.detectChanges();
    expect(component.shownTeamColumns).toEqual(TEAM_COLUMNS);
    expect(el.querySelector('th.mat-column-points')).not.toBeNull();
  });

  it('kuerzt am Handy den Teamnamen einzeilig mit „…" (b1-t-teams-punkte-leer)', () => {
    const css = tablesCss();
    const mobile = css.slice(css.indexOf('@media (max-width: 768px)'));
    expect(mobile).toMatch(/\.teams-table[^{]*td\.mat-column-name[^{]*\{ ?max-width: 0; ?width: 100%/);
    expect(mobile).toMatch(/\.teams-table[^{]*\.team-link[^{]*\{ ?display: block; ?overflow: hidden; ?text-overflow: ellipsis; ?white-space: nowrap/);
  });

  it('ohne Runden: keine leere Rundenauswahl, Satz fuer das Turnier und „Aktualisieren" daneben (b1-t-paarungen-leer-ohne-weg)', () => {
    component.rounds = [];
    component.displayedPairings = [];
    component.canRefresh = true;
    component.selectedTabIndex = 2;
    const spy = jasmine.createSpy('refresh');
    component.refresh.subscribe(spy);
    fixture.detectChanges();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.round-selector')).toBeNull();
    const empty = el.querySelector('.pairings-empty')!;
    expect(empty.querySelector('p')!.textContent!.trim()).toBe('tournaments.pairings.noneTournament');
    expect(empty.querySelector('.pairings-full-view')).toBeNull();
    const button = empty.querySelector('button.pairings-refresh') as HTMLButtonElement;
    expect(button.textContent).toContain('tournaments.actions.refresh');
    button.click();
    expect(spy).toHaveBeenCalledTimes(1);

    component.refreshing = true;
    fixture.detectChanges();
    expect(button.disabled).toBeTrue();
  });

  it('mit Runden, aber leerer Runde: Auswahl bleibt, Satz fuer die Runde (b1-t-paarungen-leer-ohne-weg)', () => {
    component.rounds = [1, 2];
    component.selectedRound = 2;
    component.displayedPairings = [];
    component.selectedTabIndex = 2;
    fixture.detectChanges();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.round-selector')).not.toBeNull();
    expect(el.querySelector('.pairings-empty p')!.textContent!.trim()).toBe('tournaments.pairings.none');
    // Ohne Freigabe und ohne Link (Vorgabe): keine Aktion
    expect(el.querySelector('.pairings-empty button, .pairings-empty a')).toBeNull();
  });

  it('geteilte Ansicht: statt „Aktualisieren" der Weg zur vollen Ansicht (b1-t-paarungen-leer-ohne-weg)', () => {
    component.rounds = [];
    component.displayedPairings = [];
    component.fullViewLink = ['/tournaments', '42'];
    component.selectedTabIndex = 2;
    fixture.detectChanges();
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector('.pairings-empty a.pairings-full-view') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/tournaments/42');
    expect(link.textContent).toContain('tournaments.actions.openFull');
    expect((fixture.nativeElement as HTMLElement).querySelector('.pairings-refresh')).toBeNull();
  });

  // d12-t-verein-tablet-gekuerzt: statt fester 12rem nimmt der Verein den Rest der Zeile (max-width: 0; width: 100%).
  it('Tablet 769–1023 px: FIDE-ID aus, Verein einzeilig im Rest der Zeile, voller Name im title (b1-t-spieler-brettspalte-tablet-en)', () => {
    const css = tablesCss();
    const at = css.indexOf('@media (min-width: 769px) and (max-width: 1023.98px)');
    expect(at).toBeGreaterThan(-1);
    const tablet = css.slice(at, css.indexOf('}', css.indexOf('cell-clip', at)) + 1);
    expect(tablet).toMatch(/\.mat-column-fideId[^{]*\{ ?display: none/);
    expect(tablet).toMatch(/td\.mat-column-team[^{]*\{ ?max-width: 0; ?width: 100%/);
    expect(tablet).toMatch(/\.mat-column-team[^{]*\.cell-clip[^{]*\{ ?display: block; ?overflow: hidden; ?text-overflow: ellipsis/);
    expect(tablet).not.toContain('12rem');
    // Ausserhalb der Tablet-Stufe bleibt die FIDE-ID sichtbar.
    expect(css.slice(0, at)).not.toMatch(/\.mat-column-fideId[^{]*\{ ?display: none/);
    component.players = component.displayedPlayers = [player({ teamName: 'ŠK Prakovce - www.sachovetreningy.sk' })];
    fixture.detectChanges();
    const cell = (fixture.nativeElement as HTMLElement).querySelector('td.mat-column-team') as HTMLElement;
    expect(cell.getAttribute('title')).toBe('ŠK Prakovce - www.sachovetreningy.sk');
    expect(cell.querySelector('.cell-clip')!.textContent).toContain('ŠK Prakovce');
  });

  // ----- UI-Sweep 2026-11-10 (d10) -----

  const teamPairings = () => {
    component.pairingColumns = ['board', 'white', 'result', 'black'];
    component.hasTeamPairings = true;
    component.rounds = [1];
    component.selectedRound = 1;
    component.selectedTabIndex = 2;
    component.displayedPairings = [
      { board: 1, white: 'Musterverein Nord', black: 'Beispielklub Süd', result: '1.5 : 6.5' },
      { board: 2, white: 'Testklub West', black: 'Probeverein Ost', result: '4 : 4' },
    ];
  };

  // d10-t-ergebnis-dezimalpunkt: der Crawler liefert „1.5 : 6.5", angezeigt im Format der App-Sprache.
  it('zeigt Mannschaftsergebnisse in de mit Dezimalkomma, in Tabelle und Karte (d10-t-ergebnis-dezimalpunkt)', async () => {
    const translate = TestBed.inject(TranslateService);
    translate.use('de');
    teamPairings();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cards = [...el.querySelectorAll('.pairing-result')].map(r => r.textContent!.trim());
    expect(cards).toEqual(['1,5 : 6,5', '4 : 4']);
    expect(el.querySelector('td.result-cell')!.textContent!.trim()).toBe('1,5 : 6,5');
    translate.use('en');
    fixture.detectChanges();
    expect(el.querySelector('.pairing-result')!.textContent!.trim()).toBe('1.5 : 6.5');
  });

  // d10-t-paarungskarte-handy-nummer-blass: Nummer >= 4,5:1, Ergebnis fett in Textfarbe, keine Hinweiszeile unterm Rundenfeld.
  for (const dark of [false, true]) {
    it(`Paarungskarte: Nummer >= 4,5:1, Ergebnis fett und gleich gross wie die Teams (${dark ? 'dunkel' : 'hell'}) (d10-t-paarungskarte-handy-nummer-blass)`, async () => {
      const was = setDarkTheme(dark);
      try {
        teamPairings();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const el = fixture.nativeElement as HTMLElement;
        const board = el.querySelector('.pairing-board') as HTMLElement;
        const ratio = textContrast(board);
        expect(ratio).withContext(`Nummer ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        const result = getComputedStyle(el.querySelector('.pairing-result')!);
        const team = getComputedStyle(el.querySelector('.pairing-team')!);
        expect(result.fontWeight).toBe('600');
        expect(result.fontSize).toBe(team.fontSize);
        expect(result.color).toBe(getComputedStyle(el.querySelector('.pairing-teams')!).color);
        expect(el.querySelector('.round-selector .mat-mdc-form-field-subscript-dynamic-size')).not.toBeNull();
        expect(getComputedStyle(el.querySelector('.pairing-cards')!).paddingTop).toBe('0px');
      } finally {
        setDarkTheme(was);
      }
    });
  }

  it('E-Ink, 480 × 640: die Beschriftung des gefüllten Suchfelds berührt die Linie unter den Reitern nicht (d16)', async () => {
    await useRealTranslations('de');
    liga();
    fixture.detectChanges();
    await type('zzzzqx');
    field()!.dispatchEvent(new Event('focus'));
    await new Promise(r => setTimeout(r, 50));
    fixture.detectChanges();
    const gap = (root: HTMLElement) => root.querySelector('.player-search .mdc-floating-label')!.getBoundingClientRect().top
      - root.querySelector('.mat-mdc-tab-label-container')!.getBoundingClientRect().bottom;
    const before = inFrame(fixture.nativeElement, 480, root => root.querySelector('.player-tools')!.getBoundingClientRect().height, 640);
    setEinkActive(true);
    try {
      inFrame(fixture.nativeElement, 480, root => {
        expect(root.querySelector('.player-search .mdc-floating-label--float-above')).not.toBeNull();
        expect(gap(root)).toBeGreaterThanOrEqual(3);
        expect(root.querySelector('.player-tools')!.getBoundingClientRect().height - before).withContext('nur im Modus, 8 px').toBeCloseTo(8, 0);
      }, 640);
    } finally { setEinkActive(false); }
  });
});
