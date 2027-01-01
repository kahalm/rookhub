import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { registerFormatLocaleData } from '@rh/core/locale-data';
import { PlayerCardComponent } from '@rh/shared/player-card/player-card.component';
import { inFrame } from '@rh/testing/phone-frame';
import { useRealTranslations } from '@rh/testing/real-translations';
import { LeagueApiService } from './core/league-api.service';
import { PlayerCard } from './core/league.models';
import { MyGamesService } from './core/my-games.service';

/** Spielerkarte mit den globalen Stilen von LeagueHub (leaguehub.scss) in echter Handy- und Tabletbreite (d15-Nachprüfung). */
describe('LeagueHub: Spielerkarte, Umbrüche', () => {
  const CARD: PlayerCard = {
    fide: '1606921', name: 'Oberschmid, Patrik', n: 3115, years: ['2001', '2026'], online: 8530,
    src: { Mega: 1110, Lumbra: 900, 'Mega+Lumbra': 80, beide: 25, Verein: 1000 },
    white: { n: 2282, first: [['e4', 1282, 57], ['c4', 1000, 52]], lines: [] },
    black_e4: { n: 6, first: [['d6', 6, 42]], lines: [] },
    black_d4: { n: 5, first: [['Nf6', 5, 60]], lines: [] },
    black_other: { n: 0, first: [], lines: [] }, recent: [], accounts: [],
  };

  beforeAll(() => registerFormatLocaleData());

  async function open(card = CARD): Promise<{ host: HTMLElement; done: () => void }> {
    const api = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['card', 'pgn', 'recent', 'tree', 'profile', 'playerSuggestions']);
    api.playerSuggestions.and.resolveTo({ items: [] });
    api.card.and.resolveTo(card);
    // ohne Zeitraum-Filter, sonst käme das Profil gefiltert vom Server
    api.profile.and.resolveTo({ ...card, board: card.n, online: 0 } as never);
    TestBed.configureTestingModule({ imports: [PlayerCardComponent], providers: [provideTranslateService({ fallbackLang: 'de' }),
      { provide: LeagueApiService, useValue: api }, { provide: MyGamesService, useValue: { available: false, rookHubUrl: null } },
      { provide: AuthService, useValue: { has: () => false, isLoggedIn: false, isAdminLive: false } }] });
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(PlayerCardComponent);
    fixture.detectChanges();
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { host: fixture.nativeElement as HTMLElement, done: () => fixture.componentInstance.close() };
  }

  it('der Link „FIDE-Profil“ im Kopf bricht bei keiner Breite am Bindestrich um', async () => {
    const { host, done } = await open();
    for (let width = 340; width <= 820; width += 8) for (const squeeze of [false, true]) {
      // Zeilen des TEXTES: der Link ist ein Flex-Kind (.rh-dots) und selbst immer genau ein Rechteck. Mit `squeeze` ist die
      // Zeile schmaler als der Link — sonst nähme .rh-dots ihn im Ganzen in die nächste und verdeckte ein fehlendes nowrap.
      const lines = inFrame(host, width, root => {
        if (squeeze) root.querySelector<HTMLElement>('.card-meta')!.style.width = '50px';
        const a = root.querySelector('.card-meta a')!, r = a.ownerDocument.createRange();
        r.selectNodeContents(a);
        return new Set(Array.from(r.getClientRects()).map(x => Math.round(x.top))).size;
      });
      expect(lines).withContext(`${width} px`).toBe(1);
    }
    done();
  });

  const openings = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLTableRowElement>('table.stats tr')).map(r => {
    const td = r.cells[0], line = parseFloat(getComputedStyle(td).lineHeight) || 1.5 * parseFloat(getComputedStyle(td).fontSize);
    return { text: td.textContent!.trim(), lines: (td.clientHeight - 10) / line, cut: td.scrollWidth > td.clientWidth,
      num: Array.from(r.cells).slice(1).every(c => c.scrollWidth <= c.clientWidth), title: td.title,
      over: r.closest('table')!.getBoundingClientRect().right - r.closest('.card-body')!.getBoundingClientRect().right + 18 };
  });

  it('Handy: Eröffnungsnamen einzeilig und ganz, die Zahlenspalten laufen nicht über', async () => {
    const { host, done } = await open();
    inFrame(host, 390, root => {
      const rows = openings(root);
      const english = rows.find(r => r.text === 'Englisch (1.c4)')!;
      expect(english.cut).withContext('passt in die Zeile').toBeFalse();
      for (const r of rows) {
        expect(r.lines).withContext(r.text).toBeLessThan(1.2);
        expect(r.num).withContext(`${r.text}: Zahlen`).toBeTrue();
        expect(r.over).withContext(`${r.text}: Tabelle`).toBeLessThanOrEqual(1);
      }
    });
    done();
  });

  it('sehr schmal: ein zu langer Eröffnungsname endet mit „…“, voller Name im title', async () => {
    const { host, done } = await open();
    inFrame(host, 320, root => {
      const row = openings(root).find(r => r.text.startsWith('Pirc'))!;
      expect(row.lines).toBeLessThan(1.2);
      expect(row.cut).toBeTrue();
      expect(row.title).toBe(row.text);
      expect(getComputedStyle(root.querySelector('table.stats td')!).textOverflow).toBe('ellipsis');
      expect(row.num).toBeTrue();
      expect(row.over).toBeLessThanOrEqual(1);
    });
    done();
  });
});
