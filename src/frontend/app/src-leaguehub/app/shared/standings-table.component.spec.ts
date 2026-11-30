import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StandingsTableComponent } from './standings-table.component';
import { provideTestClub } from '../core/club-context.testing';
import type { Standings } from '../core/league.models';
import { barHeights, distTitle, forecastLabel, hasForecast } from '../core/standings-format';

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

  it('nach der letzten Runde keine Prognose mehr', () => {
    expect(hasForecast(OPEN.rows)).toBeTrue();
    expect(hasForecast(OPEN.rows.map(r => ({ ...r, fc: null })))).toBeFalse();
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
    btn.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.fc-col').length).toBe(0);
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

  it('360 px: kein waagrechter Überlauf, auch mit aufgeklappter Verteilung', () => {
    const many: Standings = { ...OPEN, rows: Array.from({ length: 12 }, (_, i) => ({
      team: `Spielgemeinschaft Langername-Mannschaft ${i + 1}`, rank: i + 1, played: 5, won: 2, drawn: 1, lost: 2, mp: 5, bp: 20,
      fc: { dist: Array.from({ length: 12 }, (__, j) => (j === i ? 0.45 : 0.05)), exp: i + 1.2, mode: i + 1, lo: Math.max(1, i), hi: Math.min(12, i + 3), mp: 10, bp: 44 },
    })) };
    const el = render(many, 360);
    (el.querySelector('.fc-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    const scroll = el.querySelector('.st-scroll') as HTMLElement;
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
  });
});
