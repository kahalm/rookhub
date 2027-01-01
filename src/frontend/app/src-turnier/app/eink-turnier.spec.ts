import { Type } from '@angular/core';
import { setEinkActive } from '@rh/core/eink';
import { mountWithComponentStyles } from '@rh/testing/contrast';
import { TurnierProfileComponent } from './features/profile/turnier-profile.component';
import { MissingTournamentDialogComponent } from './features/tournament-directory/missing-tournament-dialog.component';
import { ReportEntryDialogComponent } from './features/tournament-directory/report-entry-dialog.component';
import { SearchProfileDialogComponent } from './features/tournament-directory/search-profile-dialog.component';
import { EloCalculatorDialogComponent } from './features/tournament-history/elo-calculator-dialog.component';
import { TrackPlayerDialogComponent } from './features/tournament-history/track-player-dialog.component';
import { TournamentCalendarComponent } from './features/tournament-directory/tournament-calendar.component';
import { TournamentCardComponent } from './features/tournament-directory/tournament-card.component';
import { TournamentDirectoryComponent } from './features/tournament-directory/tournament-directory.component';
import { TournamentMapComponent } from './features/tournament-directory/tournament-map.component';
import { TournamentHistoryComponent } from './features/tournament-history/tournament-history.component';
import { TournamentListComponent } from './features/tournaments/tournament-list.component';

/** E-Ink-Regeln (`src/_eink.scss`) gegen die gekapselten Stile der Turnierseite; RookHub: `core/eink-*.spec.ts`. */
describe('_eink.scss an den Stilen der Turnierseite', () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => { while (cleanup.length) cleanup.pop()!(); setEinkActive(false); });

  function mount(cmp: Type<unknown>, html: string): HTMLElement[] {
    cleanup.push(mountWithComponentStyles(cmp, html));
    return Array.from(document.querySelectorAll<HTMLElement>('[data-t]'));
  }

  const SECONDARY: { cmp: Type<unknown>; html: string }[] = [
    { cmp: TournamentDirectoryComponent, html: '<app-tournament-directory><p data-t class="muted count">120 Turniere</p></app-tournament-directory>' },
    { cmp: TournamentListComponent, html: '<app-tournament-list><span data-t class="row-date muted">a</span></app-tournament-list>' },
    { cmp: TurnierProfileComponent, html: '<app-turnier-profile><p data-t class="muted">a</p></app-turnier-profile>' },
    { cmp: TournamentCalendarComponent, html: `<app-tournament-calendar><p data-t class="muted">a</p><div data-t class="cal-weekday">b</div>
      <div class="cal-week"><span data-t class="cal-daynum">1</span><button data-t class="cal-more">+2</button></div>
      <div class="agenda-day"><div data-t class="agenda-label">c</div><span data-t class="agenda-place">d</span></div></app-tournament-calendar>` },
    { cmp: TournamentHistoryComponent, html: `<app-tournament-history><p data-t class="muted">a</p><p data-t class="pending">b</p><div data-t class="summary">c</div><h3 data-t>d</h3>
      <span data-t class="inexact">e</span><span data-t class="row-date">f</span><span data-t class="row-meta">g</span><span data-t class="bc-source">h</span></app-tournament-history>` },
    { cmp: TournamentCardComponent, html: '<app-tournament-card><p data-t class="tc-line">a<span data-t class="approx">b</span></p></app-tournament-card>' },
    { cmp: TournamentMapComponent, html: `<app-tournament-map><p data-t class="tm-group-place">a</p><p data-t class="tm-group-vague">b</p><span data-t class="tm-group-when">c</span></app-tournament-map>` },
  ];
  for (const c of SECONDARY) {
    it(`d16-t-eink2-kalender-nebentexte-grau: Nebentext deckend in #333, nur im Modus: ${c.cmp.name}`, () => {
      const els = mount(c.cmp, c.html);
      const plain = (e: Element) => getComputedStyle(e).color === 'rgb(51, 51, 51)' && getComputedStyle(e).opacity === '1';
      expect(els.length).toBeGreaterThan(0);
      for (const e of els) expect(plain(e)).withContext(e.className).toBeFalse();
      setEinkActive(true);
      for (const e of els) expect(plain(e)).withContext(e.className).toBeTrue();
    });
  }

  // Der Dialoginhalt ist eine Spalte mit `gap`: die klebende Kante bekam ihn auch ab (Melden-Dialog: 20 px unter dem Titel).
  const GAPPED: { cmp: Type<unknown>; tag: string; cls?: string }[] = [
    { cmp: ReportEntryDialogComponent, tag: 'app-report-entry-dialog' },
    { cmp: MissingTournamentDialogComponent, tag: 'app-missing-tournament-dialog' },
    { cmp: SearchProfileDialogComponent, tag: 'app-search-profile-dialog', cls: 'form' },
    { cmp: TrackPlayerDialogComponent, tag: 'app-track-player-dialog' },
    { cmp: EloCalculatorDialogComponent, tag: 'app-elo-calculator-dialog' },
  ];
  for (const c of GAPPED) it(`die Weiterscroll-Kante verschiebt im Dialog nichts: ${c.tag}`, () => {
    const [box] = mount(c.cmp, `<${c.tag}><mat-dialog-content data-t class="mat-mdc-dialog-content rh-scroll-hint ${c.cls ?? ''}" style="padding-bottom: 6px"><p>a</p><p>b</p></mat-dialog-content></${c.tag}>`);
    expect(getComputedStyle(box).display).toBe('flex');
    const size = () => [box.querySelector('p')!.getBoundingClientRect().top - box.getBoundingClientRect().top, box.scrollHeight];
    const before = size();
    setEinkActive(true);
    expect(size()).toEqual(before);
  });

  it('d16-t-eink2-turnierkarte-abzeichen-ohne-rahmen: Abzeichen weiß mit 1 px, Warnung mit 2 px', () => {
    const [plain, warn] = mount(TournamentCardComponent,
      '<app-tournament-card><span data-t class="badge">Standard</span><span data-t class="badge warn">abgesagt</span></app-tournament-card>');
    expect(getComputedStyle(plain).outlineStyle).toBe('none');
    setEinkActive(true);
    const look = (e: Element) => { const cs = getComputedStyle(e); return [cs.outlineWidth, cs.outlineOffset, cs.outlineStyle, cs.outlineColor, cs.backgroundColor]; };
    expect(look(plain)).toEqual(['1px', '-1px', 'solid', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
    expect(look(warn)).toEqual(['2px', '-2px', 'solid', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
  });
});
