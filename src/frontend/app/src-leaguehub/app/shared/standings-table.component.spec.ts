import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StandingsTableComponent } from './standings-table.component';
import { provideTestClub } from '../core/club-context.testing';
import type { Standings } from '../core/league.models';
import { barHeights, distTitle, forecastLabel, hasForecast, placePct, sortByForecast } from '../core/standings-format';

const OPEN: Standings = {
  after: 5, final: false, runs: 20000,
  model: { adv: 21.7, a: -0.13, b: 0.29, c: -1.39, games: 16701 },
  rows: [
    { team: 'Testdorf 1', rank: 1, played: 5, won: 4, drawn: 1, lost: 0, mp: 9, bp: 26.5,
      fc: { dist: [0.62, 0.3, 0.08, 0], exp: 1.46, mode: 1, lo: 1, hi: 2, mp: 16.2, bp: 47.3 } },
    { team: 'Absam', rank: 2, played: 5, won: 3, drawn: 0, lost: 2, mp: 6, bp: 21,
      fc: { dist: [0.2, 0.4, 0.3, 0.1], exp: 2.3, mode: 2, lo: 1, hi: 3, mp: 11, bp: 40.1 } },
    { team: 'Jenbach', rank: 3, played: 5, won: 1, drawn: 1, lost: 3, mp: 3, bp: 17,
      fc: { dist: [0.1, 0.2, 0.4, 0.3], exp: 2.9, mode: 3, lo: 2, hi: 4, mp: 6, bp: 33 } },
    { team: 'Kufstein', rank: 4, played: 5, won: 0, drawn: 1, lost: 4, mp: 1, bp: 15.5,
      fc: { dist: [0.08, 0.1, 0.22, 0.6], exp: 3.34, mode: 4, lo: 3, hi: 4, mp: 2, bp: 30 } },
  ],
};

describe('Endplatz-Prognose: Formate', () => {
  it('Bereich + Ø mit Komma und geschützten Leerzeichen; sicherer Platz ohne Bereich', () => {
    expect(forecastLabel(OPEN.rows[2].fc!)).toBe('2.–4. · Ø 2,9');
    expect(forecastLabel({ dist: [0, 0, 1], exp: 3, mode: 3, lo: 3, hi: 3, mp: 4, bp: 9 })).toBe('3. · Ø 3,0');
  });

  it('Titel nennt die Plätze ab 1 %, Balken relativ zum größten', () => {
    expect(distTitle(OPEN.rows[0].fc!)).toBe('1.: 62 % · 2.: 30 % · 3.: 8 %');
    expect(barHeights([0.5, 0.25, 0])).toEqual([100, 50, 0]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
  });

  it('Prozent je Platz: 0 bleibt „0 %“, winzige Anteile „< 1 %“, fast sicher „> 99 %“', () => {
    expect(placePct(0)).toBe('0\u00a0%');
    expect(placePct(0.004)).toBe('<\u00a01\u00a0%');
    expect(placePct(0.18)).toBe('18\u00a0%');
    expect(placePct(0.996)).toBe('>\u00a099\u00a0%');
    expect(placePct(1)).toBe('100\u00a0%');
  });

  it('nach der letzten Runde keine Prognose mehr', () => {
    expect(hasForecast(OPEN.rows)).toBeTrue();
    expect(hasForecast(OPEN.rows.map(r => ({ ...r, fc: null })))).toBeFalse();
  });
});

/** Beispiel Prod (Liga 1479342): Schwaz führt jetzt, Jenbach 1 hat den besten Ø Endplatz. */
const fc = (exp: number, bp: number) => ({ dist: [0.25, 0.25, 0.25, 0.25], exp, mode: 1, lo: 1, hi: 4, mp: 10, bp });
const MIXED: Standings = {
  after: 5, final: false, runs: 20000,
  rows: [
    { team: 'Testdorf 1', rank: 1, played: 5, won: 4, drawn: 0, lost: 1, mp: 8, bp: 14, fc: fc(2.6, 25) },
    { team: 'Schach Ohne Grenzen', rank: 2, played: 5, won: 4, drawn: 0, lost: 1, mp: 8, bp: 13, fc: fc(2.0, 24) },
    { team: 'Jenbach 1', rank: 3, played: 5, won: 3, drawn: 1, lost: 1, mp: 7, bp: 13, fc: fc(1.9, 26) },
    { team: 'Kufstein', rank: 4, played: 5, won: 0, drawn: 0, lost: 5, mp: 0, bp: 5, fc: fc(3.5, 15) },
  ],
};

describe('Endplatz-Prognose: Reihenfolge', () => {
  it('Ø Endplatz aufsteigend, „Pl.“ bleibt der jetzige', () => {
    expect(sortByForecast(MIXED.rows).map(r => `${r.rank} ${r.team}`))
      .toEqual(['3 Jenbach 1', '2 Schach Ohne Grenzen', '1 Testdorf 1', '4 Kufstein']);
  });

  it('gleicher Ø → mehr erwartete Brettpunkte zuerst, dann jetziger Platz; ohne Prognose ans Ende', () => {
    const row = (team: string, rank: number, f: ReturnType<typeof fc> | null) =>
      ({ team, rank, played: 1, won: 0, drawn: 0, lost: 0, mp: 0, bp: 0, fc: f });
    expect(sortByForecast([row('A', 1, fc(2, 20)), row('B', 2, fc(2, 21)), row('C', 3, null), row('D', 4, fc(3, 9))]).map(r => r.team))
      .toEqual(['B', 'A', 'D', 'C']);
    expect(sortByForecast([row('E', 3, fc(2, 20)), row('F', 2, fc(2, 20))]).map(r => r.team)).toEqual(['F', 'E']);
  });
});

describe('StandingsTableComponent', () => {
  let fixture: ComponentFixture<StandingsTableComponent>;

  function render(st: Standings, width?: number): HTMLElement {
    TestBed.configureTestingModule({ imports: [StandingsTableComponent], providers: [provideTestClub()] });
    fixture = TestBed.createComponent(StandingsTableComponent);
    fixture.componentRef.setInput('standings', st);
    const el = fixture.nativeElement as HTMLElement;
    if (width) { el.style.display = 'block'; el.style.width = `${width}px`; document.body.appendChild(el); }
    fixture.detectChanges();
    return el;
  }

  afterEach(() => (fixture?.nativeElement as HTMLElement | undefined)?.remove());

  it('Tabelle mit Spalte „Prognose“, eigene Mannschaft hervorgehoben', () => {
    const el = render(OPEN);
    expect(el.querySelector('h2')?.textContent).toContain('nach Runde 5');
    expect(Array.from(el.querySelectorAll('thead th')).map(t => t.textContent?.trim())).toContain('Prognose');
    const rows = el.querySelectorAll('tbody tr');
    expect(rows.length).toBe(4);
    expect(rows[0].classList).toContain('own');
    expect(rows[1].classList).not.toContain('own');
    expect(rows[0].querySelector('.fc-btn')?.textContent?.trim()).toBe('1.–2. · Ø 1,5');
    expect(rows[0].querySelector('.fc-btn')?.getAttribute('title')).toContain('1.: 62');
    expect(rows[0].textContent).toContain('26½');
  });

  it('mit Prognose nach Ø Endplatz sortiert, Spalte „Pl.“ zeigt den jetzigen Platz', () => {
    const el = render(MIXED);
    const rows = Array.from(el.querySelectorAll('tbody tr'));
    expect(rows.map(r => r.querySelector('td.team')?.textContent?.trim()))
      .toEqual(['Jenbach 1', 'Schach Ohne Grenzen', 'Testdorf 1', 'Kufstein']);
    expect(rows.map(r => r.querySelector('td.num')?.textContent?.trim())).toEqual(['3.', '2.', '1.', '4.']);
    expect(rows[2].classList).toContain('own');
  });

  it('ohne Prognose (Saison fertig) bleibt die gelieferte Reihenfolge MP → BP', () => {
    const el = render({ ...MIXED, final: true, rows: MIXED.rows.map(r => ({ ...r, fc: null })) });
    expect(Array.from(el.querySelectorAll('tbody td.team')).map(t => t.textContent?.trim()))
      .toEqual(['Testdorf 1', 'Schach Ohne Grenzen', 'Jenbach 1', 'Kufstein']);
  });

  it('Antippen klappt die Verteilung je Platz auf, wahrscheinlichster Platz markiert; nochmal zu', () => {
    const el = render(OPEN);
    const btn = el.querySelector('tbody tr:nth-child(2) .fc-btn') as HTMLButtonElement;   // Absam (zweite Zeile)
    btn.click();
    fixture.detectChanges();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const cols = el.querySelectorAll('.fc-col');
    expect(cols.length).toBe(4);
    expect(cols[1].querySelector('.fc-fill')?.classList).toContain('mode');
    expect(cols[1].getAttribute('aria-label')).toBe('2. Platz: 40 %');
    expect(el.querySelector('.fc-meta')?.textContent).toContain('Am wahrscheinlichsten 2.');
    const meta = el.querySelector('.fc-meta')!.textContent!;
    expect(meta.match(/Ø\xa0\d/g)?.length).toBe(2);
    expect(meta).not.toMatch(/Ø[ \n]/);
    expect(meta).toMatch(/\d\xa0MP, .*\d\xa0BP/);
    btn.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.fc-col').length).toBe(0);
  });

  it('Säule antippen zeigt die Wahrscheinlichkeit dieses Platzes darunter und rahmt sie ein (Knöpfe, vorlesbar)', () => {
    const el = render(OPEN);
    (el.querySelector('tbody tr:nth-child(1) .fc-btn') as HTMLButtonElement).click();   // Testdorf 1: 62/30/8/0
    fixture.detectChanges();
    const cols = Array.from(el.querySelectorAll<HTMLButtonElement>('.fc-col'));
    expect(cols.every(c => c.tagName === 'BUTTON' && c.type === 'button')).toBeTrue();
    expect(cols.map(c => c.getAttribute('aria-label')?.replace(/\u00a0/g, ' '))).toEqual(['1. Platz: 62 %', '2. Platz: 30 %', '3. Platz: 8 %', '4. Platz: 0 %']);
    const pick = () => el.querySelector('.fc-pick')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(pick()).toContain('Säule antippen');
    cols[1].click();
    fixture.detectChanges();
    expect(pick()).toBe('2. Platz: 30 %');
    expect(cols[1].classList).toContain('on');
    expect(cols[1].getAttribute('aria-pressed')).toBe('true');
    expect(cols[0].getAttribute('aria-pressed')).toBe('false');
    cols[3].click();
    fixture.detectChanges();
    expect(pick()).toBe('4. Platz: 0 %');
    expect(cols[1].classList).not.toContain('on');
  });

  it('Maus über einer Säule zeigt deren Wert, beim Verlassen wieder die angetippte; Tastaturfokus wählt aus', () => {
    const el = render(OPEN);
    (el.querySelector('tbody tr:nth-child(1) .fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    const cols = Array.from(el.querySelectorAll<HTMLButtonElement>('.fc-col'));
    const pick = () => el.querySelector('.fc-pick')?.textContent?.replace(/\s+/g, ' ').trim();
    cols[0].focus();
    fixture.detectChanges();
    expect(pick()).toBe('1. Platz: 62 %');
    cols[2].dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    fixture.detectChanges();
    expect(pick()).toBe('3. Platz: 8 %');
    expect(cols[2].classList).toContain('on');
    el.querySelector('.fc-dist')!.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    fixture.detectChanges();
    expect(pick()).toBe('1. Platz: 62 %');
    cols[3].dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' }));   // Finger: kein Hover
    fixture.detectChanges();
    expect(pick()).toBe('1. Platz: 62 %');
  });

  it('andere Mannschaft aufklappen beginnt ohne Auswahl', () => {
    const el = render(OPEN);
    (el.querySelector('tbody tr:nth-child(1) .fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    (el.querySelectorAll<HTMLButtonElement>('.fc-col')[1]).click();
    fixture.detectChanges();
    (el.querySelector('tbody tr.fc-row + tr .fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.fc-pick')?.textContent).toContain('Säule antippen');
    expect(el.querySelector('.fc-col.on')).toBeNull();
  });

  it('(i) erklärt Modell und Backtest', () => {
    const el = render(OPEN);
    (el.querySelector('.chk-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    const text = el.querySelector('#st-info')?.textContent ?? '';
    expect(text).toContain('20.000');
    expect(text).toContain('16.701');
    expect(text).toContain('Rückblick');
  });

  it('nach der letzten Runde ohne Spalte „Prognose“', () => {
    const el = render({ ...OPEN, final: true, runs: 0, rows: OPEN.rows.map(r => ({ ...r, fc: null })) });
    expect(Array.from(el.querySelectorAll('thead th')).map(t => t.textContent?.trim())).not.toContain('Prognose');
    expect(el.querySelector('.fc-btn')).toBeNull();
    expect(el.querySelector('.chk-btn')).toBeNull();
  });

  it('360 px: kein waagrechter Überlauf, auch mit aufgeklappter Verteilung', async () => {
    const many: Standings = { ...OPEN, rows: Array.from({ length: 12 }, (_, i) => ({
      team: `Spielgemeinschaft Langername-Mannschaft ${i + 1}`, rank: i + 1, played: 5, won: 2, drawn: 1, lost: 2, mp: 5, bp: 20,
      fc: { dist: Array.from({ length: 12 }, (__, j) => (j === i ? 0.45 : 0.05)), exp: i + 1.2, mode: i + 1, lo: Math.max(1, i), hi: Math.min(12, i + 3), mp: 10, bp: 44 },
    })) };
    const el = render(many, 360);
    (el.querySelector('.fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    // Als erster Test des Laufs ist die Schrift noch unterwegs, und die Ersatzschrift ist breiter (CI 24.12.2026: 377 statt 323 px).
    void el.offsetWidth;
    await document.fonts.ready;
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    const scroll = el.querySelector('.st-scroll') as HTMLElement;
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  });

  // d14-l-tabelle-prognose-versetzt: der 44-px-Knopf schob seinen Text unter die übrigen Werte der Zeile
  it('Prognose steht auf der Linie der übrigen Werte, der Knopf bleibt 44 px hoch', () => {
    const el = render(OPEN, 900);
    const row = el.querySelector('tbody tr')!;
    const mid = (n: Element) => { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    const btn = row.querySelector('.fc-btn')!;
    expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(mid(btn) - mid(row.querySelector('td.team')!))).toBeLessThanOrEqual(2);
    expect(Math.abs(mid(btn) - mid(row.querySelector('td')!))).toBeLessThanOrEqual(2);
  });

  it('Erklärsatz: der Gedankenstrich bricht nie an den Zeilenanfang um', () => {
    expect(render(OPEN).querySelector('.st-note')!.textContent).toContain('Saisonende\xa0— Bereich');
  });

  it('Platzspalte nur so breit wie ihr Inhalt, auch mit aufgeklappter Verteilung', () => {
    const el = render(OPEN, 1200);
    const width = () => el.querySelector('thead th')!.getBoundingClientRect().width;
    expect(width()).toBeLessThanOrEqual(48);
    (el.querySelector('.fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(width()).toBeLessThanOrEqual(48);
  });
});
