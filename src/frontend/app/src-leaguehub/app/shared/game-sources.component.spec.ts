import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GameSources } from '../core/league.models';
import { GameSourcesComponent } from './game-sources.component';

const S: GameSources = {
  board: [{ key: 'Lumbra', label: 'Lumbras GigaBase', games: 300 }, { key: 'Mega', label: 'ChessBase-Megabase', games: 100 }], boardTotal: 400,
  online: [{ key: 'lichess', label: 'Lichess', games: 1000 }], onlineTotal: 1000, countedAt: 'x',
};

describe('GameSourcesComponent', () => {
  let fixture: ComponentFixture<GameSourcesComponent>;
  const el = () => fixture.nativeElement as HTMLElement;

  function render(s: GameSources, opponent: string | null, league: string | null = null): void {
    fixture = TestBed.createComponent(GameSourcesComponent);
    fixture.componentRef.setInput('sources', s);
    fixture.componentRef.setInput('opponent', opponent);
    fixture.componentRef.setInput('league', league);
    fixture.detectChanges();
  }

  it('ohne Liga und Begegnung zwei Spalten, Balken nach Anteil, größte Quelle rot', () => {
    render(S, null);
    expect(Array.from(el().querySelectorAll('thead th')).map(t => t.textContent!.trim())).toEqual(['Quelle', 'Gesamtalle Ligen']);
    const bars = Array.from(el().querySelectorAll<HTMLElement>('.src-share b'));
    expect(bars.map(b => b.style.width)).toEqual(['75%', '25%', '100%']);
    expect(bars.map(b => b.classList.contains('top'))).toEqual([true, false, true]);
    expect(el().querySelectorAll('.src-group').length).toBe(2);
    expect(el().querySelector('.src-scroll')!.classList).toContain('rh-scroll-hint-x');
  });

  it('nur Liga: die Spalte bleibt am Handy, mit Begegnung weicht sie ihr (Kopf, Gruppen, Zeilen)', () => {
    const block = { players: 8, board: { Lumbra: 7 }, boardTotal: 7, online: {}, onlineTotal: 0, onlineAccounts: 0 };
    render({ ...S, league: block }, null);
    expect(el().querySelector('.hide-s')).toBeNull();
    render({ ...S, league: block, opponent: block }, 'Bergheim');
    expect(el().querySelectorAll('.hide-s').length).toBe(el().querySelectorAll('tr').length);
    expect(Array.from(el().querySelectorAll('tr')).every(r => r.children[2].classList.contains('hide-s'))).toBeTrue();
  });

  it('Liga und Begegnung: Name und Spielerzahl unter der Überschrift (ohne Schrägstrich am Ende), „–“ mit Erklärung', () => {
    render({
      ...S,
      league: { players: 177, board: { Lumbra: 250 }, boardTotal: 250, online: { lichess: { games: 900, accounts: 4 } }, onlineTotal: 900, onlineAccounts: 4 },
      opponent: { players: 8, board: { Lumbra: 7 }, boardTotal: 7, online: {}, onlineTotal: 0, onlineAccounts: 0 },
    }, 'Freibauer Innsbruck/', 'Landesliga');
    expect(Array.from(el().querySelectorAll('thead th')).map(t => t.textContent!.trim().replace(/\s/g, ' ')))
      .toEqual(['Quelle', 'Gesamtalle Ligen', 'LigaLandesliga177 Spieler', 'BegegnungFreibauer Innsbruck8 Spieler']);
    // d16-l-quellen-kopf-trennpunkt: Name und Anzahl je in eigener Zeile, kein Trennpunkt
    const sub = Array.from(el().querySelectorAll<HTMLElement>('.src-sub')).slice(1);
    expect(sub.map(x => Array.from(x.children).map(c => c.textContent!.replace(/\s/g, ' ')))).toEqual([['Landesliga', '177 Spieler'], ['Freibauer Innsbruck', '8 Spieler']]);
    for (const x of sub) expect(getComputedStyle(x.children[1]).display).toBe('block');
    const rows = Array.from(el().querySelectorAll('tbody tr')).map(r => Array.from(r.children).map(c => c.textContent!.trim()));
    expect(rows).toEqual([['Brett', '400', '250', '7'], ['Lumbras GigaBase', '300', '250', '7'], ['ChessBase-Megabase', '100', '0', '0'],
      ['Online', '1.000', '900', '–'], ['Lichess', '1.000', '900', '–']]);
    const dash = Array.from(el().querySelectorAll<HTMLElement>('td.none'));
    expect(dash.map(d => d.textContent!.trim())).toEqual(['–', '–']);
    expect(dash[1].title).toBe('Für die Spieler von Freibauer Innsbruck ist kein Lichess-Konto eingetragen');
    expect(dash[0].title).toBe('Für die Spieler von Freibauer Innsbruck ist kein Online-Konto eingetragen');
  });

  // d16-l-quellen-kopf-trennpunkt, Nachprüfung: am Handy stand „Pinggau-“ / „Friedberg“ in zwei Zeilen
  it('Begegnung am Handy: kurzer Name mit Bindestrich bleibt ganz, langer bricht um; die Tabelle passt ohne Scrollen', async () => {
    const measure = async (opponent: string, width: number) => {
      render({
        board: [{ key: 'Lumbra', label: 'Lumbra', games: 524788 }, { key: 'Mega', label: 'ChessBase-Megabase', games: 250628 },
          { key: 'sbv', label: 'SBV-Ligamanager', games: 2290 }, { key: 'li', label: 'Lichess-Übertragungen', games: 519 }, { key: 'lr', label: 'Ligarunde (erste Züge)', games: 33 }],
        boardTotal: 783429, online: [{ key: 'lichess', label: 'Lichess', games: 1132915 }], onlineTotal: 1242695, countedAt: 'x',
        opponent: { players: 20, board: { Lumbra: 23659, Mega: 12820 }, boardTotal: 36488, online: {}, onlineTotal: 0, onlineAccounts: 0 },
      }, opponent);
      const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map(n =>
        n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : `<style>${n.textContent}</style>`).join('');
      const frame = document.createElement('iframe');
      frame.style.cssText = `width:${width}px;height:844px;border:0`;
      document.body.appendChild(frame);
      try {
        const loaded = new Promise(r => frame.addEventListener('load', r, { once: true }));
        const doc = frame.contentDocument!;
        doc.open();
        doc.write(`<!doctype html><html><head>${styles}</head><body><main class="wrap"><article class="fixture"><div class="info-panel">${el().outerHTML}</div></article></main></body></html>`);
        doc.close();
        await loaded;
        await doc.fonts.ready;
        const range = doc.createRange();
        const name = doc.querySelector('th:last-child .src-sub > span')!;
        range.selectNodeContents(name);
        const scroll = doc.querySelector('.src-scroll')!;
        return { text: name.textContent, lines: new Set(Array.from(range.getClientRects()).map(r => Math.round(r.top))).size, over: scroll.scrollWidth - scroll.clientWidth };
      } finally { frame.remove(); }
    };
    for (const width of [390, 375]) expect(await measure('Pinggau-Friedberg', width)).withContext(`${width}`).toEqual({ text: 'Pinggau-Friedberg', lines: 1, over: 0 });
    const long = await measure('Spg Fügen-Zillertal/Rattenberg', 390);
    expect(long.text).toBe('Spg Fügen-Zillertal/Rattenberg');
    expect(long.lines).toBeGreaterThan(1);
    expect(long.over).toBe(0);
    expect((await measure('Pinggau-Friedberg', 360)).over).toBe(0);      // schmaler: lieber umbrechen als scrollen
  });
});
