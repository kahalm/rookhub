import { Component, Type, ViewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MyRoomsPageComponent } from '../features/analysis/room/my-rooms-page.component';
import { LoginComponent } from '../features/auth/login.component';
import { RegisterComponent } from '../features/auth/register.component';
import { FlashcardBoardComponent } from '../features/courses/flashcards/flashcard-board.component';
import { FriendsComponent } from '../features/friends/friends.component';
import { GamesListComponent } from '../features/games/games-list.component';
import { LeaderboardsComponent } from '../features/leaderboards/leaderboards.component';
import { ActivityPresetsCardComponent } from '../features/training-goals/activity-presets-card.component';
import { ChessableThemesCardComponent } from '../features/training-goals/chessable-themes-card.component';
import { ManualActivitiesCardComponent } from '../features/training-goals/manual-activities-card.component';
import { PeriodBreakdownCardComponent } from '../features/training-goals/period-breakdown-card.component';
import { TrainingGoalsComponent } from '../features/training-goals/training-goals.component';
import { AppFooterComponent } from '../shared/app-footer/app-footer.component';
import { VisitorOriginsComponent } from '../features/visitors/visitor-origins.component';
import { mountWithComponentStyles } from '../testing/contrast';
import { inFrame } from '../testing/phone-frame';
import { setEinkActive } from './eink';

const ENTRIES = (n: number) => Array.from({ length: n }, (_, i) => 'Eintrag ' + (i + 1));

@Component({
  standalone: true, imports: [MatMenuModule],
  template: `<button [matMenuTriggerFor]="m">☰</button><mat-menu #m="matMenu">
    @for (e of entries; track e) { <button mat-menu-item>{{ e }}</button> }</mat-menu>`,
})
class MenuHost {
  entries = ENTRIES(30);
  @ViewChild(MatMenuTrigger) trigger!: MatMenuTrigger;
}

@Component({
  standalone: true, imports: [MatTabsModule],
  template: `<mat-tab-group><mat-tab label="A">a</mat-tab><mat-tab label="B">b</mat-tab></mat-tab-group>
    <nav mat-tab-nav-bar [tabPanel]="p"><a mat-tab-link active>C</a></nav><mat-tab-nav-panel #p />`,
})
class TabsHost {}

@Component({
  standalone: true, imports: [MatTooltipModule],
  template: `<button matTooltip="Dieses Repertoire stammt aus einer älteren Aufbereitung.">i</button>`,
})
class TooltipHost { @ViewChild(MatTooltip) tip!: MatTooltip; }

@Component({ standalone: true, imports: [FlashcardBoardComponent], template: '<app-flashcard-board fen="8/8/8/8/8/8/8/8 w - - 0 1" [shapes]="shapes" />' })
class FlashcardHost { shapes = [{ orig: 'g1' as const, dest: 'f3' as const, brush: 'yellow' }, { orig: 'e4' as const, brush: 'yellow' }]; }

/** Zweite Runde der E-Ink-Durchsicht (d16, Aufnahmen in Streifen bei 480 × 640): übrige RookHub-Seiten. Turnierseite: src-turnier. */
describe('_eink.scss, Streifen-Nachrunde: übrige Seiten', () => {
  const BLACK = 'rgb(0, 0, 0)';
  const WHITE = 'rgb(255, 255, 255)';
  const GREY = 'rgb(51, 51, 51)';
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    setEinkActive(false);
  });

  function mount(cmp: Type<unknown> | null, html: string): HTMLElement[] {
    if (cmp) cleanup.push(mountWithComponentStyles(cmp, html));
    else {
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      cleanup.push(() => host.remove());
    }
    return Array.from(document.querySelectorAll<HTMLElement>('[data-t]'));
  }
  const name = (e: Element) => e.tagName + '.' + e.getAttribute('class');

  const FRAMES: { id: string; cmp: Type<unknown>; html: string }[] = [
    { id: 'd16-rk-eink2-raumkarten-rahmen', cmp: MyRoomsPageComponent,
      html: '<app-my-rooms-page><ul class="room-list"><li data-t class="room">a</li></ul></app-my-rooms-page>' },
    { id: 'd16-t-eink2-konto-hinweis-ohne-rahmen (Registrieren)', cmp: RegisterComponent,
      html: '<app-register><p data-t class="site-note">a</p><div data-t class="kids-parents">b</div></app-register>' },
    { id: 'd16-t-eink2-konto-hinweis-ohne-rahmen (Anmelden)', cmp: LoginComponent,
      html: '<app-login><p data-t class="auth-required site-note">a</p></app-login>' },
  ];
  for (const c of FRAMES) {
    it(`${c.id}: weiß mit 2-px-Rahmen schwarz, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      for (const e of els) expect(getComputedStyle(e).borderTopWidth).withContext(name(e)).not.toBe('2px');
      setEinkActive(true);
      for (const e of els) {
        const cs = getComputedStyle(e);
        for (const side of ['top', 'right', 'bottom', 'left']) {
          expect(['width', 'style', 'color'].map(p => cs.getPropertyValue(`border-${side}-${p}`))).withContext(name(e) + ' ' + side)
            .toEqual(['2px', 'solid', BLACK]);
        }
        expect(cs.backgroundColor).withContext(name(e)).toBe(WHITE);
      }
    });
  }

  it('Anmeldemaske: der Satz IN der Hinweisbox bekommt keinen zweiten Rahmen', () => {
    const [inner] = mount(LoginComponent, '<app-login><p class="auth-required">a<span data-t class="site-note">b</span></p></app-login>');
    setEinkActive(true);
    expect(getComputedStyle(inner).borderTopWidth).toBe('0px');
  });

  it('d16-rk-eink2-revanche-ungelesen-toenung: neue Meldung und angesprungene Anfrage weiß mit Innenrahmen, gleich hoch', () => {
    const els = mount(FriendsComponent, '<app-friends><div data-t class="unseen">a</div><div data-t class="req-highlight">b</div><div data-t>c</div></app-friends>');
    const before = els.map(e => e.offsetHeight);
    expect(getComputedStyle(els[0]).boxShadow).toBe('none');
    setEinkActive(true);
    for (const e of els.slice(0, 2)) {
      expect(getComputedStyle(e).boxShadow).withContext(name(e)).toBe('rgb(0, 0, 0) 0px 0px 0px 2px inset');
      expect(getComputedStyle(e).backgroundColor).withContext(name(e)).toBe(WHITE);
    }
    expect(getComputedStyle(els[2]).boxShadow).toBe('none');
    expect(els.map(e => e.offsetHeight)).toEqual(before);
  });

  it('d16-rk-eink2-pfeil-orange: orange Pfeile und Kreise schwarz (Schaft und Spitze), die anderen behalten ihre Farbe', () => {
    const [tip, shaft, ring, green] = mount(null, `<div class="cg-wrap"><svg class="cg-shapes"><defs><marker><path data-t d="M0,0V4L3,2Z" fill="#e68f00"></path></marker></defs>
      <g><line data-t stroke="#e68f00"></line></g><g><circle data-t stroke="#e68f00"></circle></g><g><line data-t stroke="#15781B"></line></g></svg></div>`);
    expect(getComputedStyle(shaft).stroke).toBe('rgb(230, 143, 0)');
    expect(getComputedStyle(tip).fill).toBe('rgb(230, 143, 0)');
    setEinkActive(true);
    expect(getComputedStyle(shaft).stroke).toBe(BLACK);
    expect(getComputedStyle(tip).fill).toBe(BLACK);
    expect(getComputedStyle(ring).stroke).toBe(BLACK);
    expect(getComputedStyle(green).stroke).toBe('rgb(21, 120, 27)');
  });

  it('d16-rk-eink2-pfeil-orange: auch auf dem SVG-Brett der Lernkarten, dort deckend', () => {
    const f = TestBed.createComponent(FlashcardHost);
    f.detectChanges();
    const q = (s: string) => getComputedStyle(f.nativeElement.querySelector(s));
    expect(q('line').stroke).toBe('rgb(230, 143, 0)');
    setEinkActive(true);
    expect([q('line').stroke, q('polygon').fill, q('circle').stroke]).toEqual([BLACK, BLACK, BLACK]);
    expect([q('line').opacity, q('polygon').opacity, q('circle').opacity]).toEqual(['1', '1', '1']);
  });

  it('d16-rk-eink2-ziele-reiterlinie / d16-t-eink2-reiter-trennlinie: Linie unter jeder Reiterleiste 2 px schwarz', () => {
    const f = TestBed.configureTestingModule({ providers: [provideNoopAnimations()] }).createComponent(TabsHost);
    f.detectChanges();
    const bars = ['.mat-mdc-tab-label-container', '.mat-mdc-tab-link-container'].map(s => f.nativeElement.querySelector(s) as HTMLElement);
    for (const b of bars) expect(getComputedStyle(b).borderBottomWidth).toBe('1px');
    setEinkActive(true);
    for (const b of bars) {
      const cs = getComputedStyle(b);
      expect([cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor]).withContext(name(b)).toEqual(['2px', 'solid', BLACK]);
    }
  });

  it('d16-rk-eink2-tooltip-dunkel: Tooltip weiß mit 2-px-Rahmen und schwarzer Schrift, gleich groß', async () => {
    const f = TestBed.configureTestingModule({ providers: [provideNoopAnimations()] }).createComponent(TooltipHost);
    f.detectChanges();
    f.componentInstance.tip.show(0);
    await new Promise(r => setTimeout(r, 20));
    f.detectChanges();
    const box = document.querySelector<HTMLElement>('.mat-mdc-tooltip-surface')!;
    const size = [box.offsetWidth, box.offsetHeight];
    expect(getComputedStyle(box).backgroundColor).not.toBe(WHITE);
    setEinkActive(true);
    const cs = getComputedStyle(box);
    expect([cs.backgroundColor, cs.color, cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor, cs.boxShadow])
      .toEqual([WHITE, BLACK, '2px', 'solid', BLACK, 'none']);
    expect([box.offsetWidth, box.offsetHeight]).toEqual(size);
  });

  it('d16-rk-eink2-tooltip-dunkel: ebenso der Länder-Hinweis an der Besucherkarte', () => {
    const [tip] = mount(VisitorOriginsComponent, '<div data-t class="vo-tip">Österreich: 3</div>');
    expect(getComputedStyle(tip).borderTopWidth).toBe('0px');
    setEinkActive(true);
    const cs = getComputedStyle(tip);
    expect([cs.backgroundColor, cs.color, cs.borderTopWidth, cs.borderTopColor, cs.boxShadow]).toEqual([WHITE, BLACK, '2px', BLACK, 'none']);
  });

  /** Öffnet ein echtes Material-Menü und misst es bei 480 × 640; `::before`/`::after` als echte Elemente, nur so ist ihre Lage messbar. */
  function inMenu(count: number, check: (panel: HTMLElement, edge: HTMLElement, cover: HTMLElement) => void): void {
    const f = TestBed.configureTestingModule({ providers: [provideNoopAnimations()] }).createComponent(MenuHost);
    f.componentInstance.entries = ENTRIES(count);
    f.detectChanges();
    f.componentInstance.trigger.openMenu();
    f.detectChanges();
    setEinkActive(true);
    const pane = document.querySelector('.mat-mdc-menu-panel')!;
    try {
      inFrame(pane as HTMLElement, 480, panel => {
        const doc = panel.ownerDocument, view = doc.defaultView!;
        const plain = panel.scrollHeight;
        expect(view.getComputedStyle(panel, '::before').position).toBe('sticky');
        const style = doc.createElement('style');
        style.textContent = Array.from(doc.styleSheets).flatMap(s => Array.from(s.cssRules)).map(r => r.cssText)
          .filter(t => t.includes('.mat-mdc-menu-panel') && t.includes('::')).join('\n')
          .replaceAll('::before', '> .t-edge').replaceAll('::after', '> .t-cover')
          + '\n.mat-mdc-menu-panel::before, .mat-mdc-menu-panel::after { display: none !important; }';
        doc.head.appendChild(style);
        const [edge, cover] = ['t-edge', 't-cover'].map(c => Object.assign(doc.createElement('div'), { className: c }));
        panel.prepend(edge);
        panel.append(cover);
        expect(panel.scrollHeight).withContext('Kante nimmt keinen Platz').toBe(plain);
        check(panel, edge, cover);
      }, 640);
    } finally { f.componentInstance.trigger.closeMenu(); f.detectChanges(); }
  }

  it('d16-rk-eink2-menue-ohne-weiterscroll-kante: rollendes Menü mit 4-px-Kante vor dem angeschnittenen Eintrag, am Ende verdeckt', () => {
    inMenu(30, (panel, edge, cover) => {
      const e = () => edge.getBoundingClientRect();
      const inner = panel.getBoundingClientRect().bottom - 2;   // ab der Innenkante des Rahmens
      const max = panel.scrollHeight - panel.clientHeight;
      expect(panel.offsetHeight).toBe(640 - 16);
      expect(max).toBeGreaterThan(40);
      const cs = panel.ownerDocument.defaultView!.getComputedStyle(edge);
      expect([cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor]).toEqual(['4px', 'solid', BLACK]);
      edge.style.pointerEvents = 'auto';
      for (const y of [0, 33, max - 20]) {
        panel.scrollTop = y;
        expect(e().bottom).withContext('gerollt ' + y).toBeCloseTo(inner, 0);
        expect(panel.ownerDocument.elementFromPoint(e().left + 20, e().bottom - 2)).withContext('vor dem Eintrag').toBe(edge);
      }
      panel.scrollTop = max;
      const k = cover.getBoundingClientRect();
      expect(k.top).toBeLessThanOrEqual(e().top + 0.5);
      expect(k.bottom).toBeGreaterThanOrEqual(e().bottom - 0.5);
      const last = Array.from(panel.querySelectorAll('.mat-mdc-menu-item')).at(-1)!.getBoundingClientRect();
      expect(k.top).withContext('letzter Eintrag frei').toBeGreaterThanOrEqual(last.bottom - 0.5);
    });
  });

  it('kurzes Menü zeigt keine Kante', () => {
    inMenu(3, (panel, edge, cover) => {
      expect(panel.scrollHeight).toBe(panel.clientHeight);
      const [e, k] = [edge, cover].map(x => x.getBoundingClientRect());
      expect(k.top).toBeCloseTo(e.top, 1);
      expect(k.bottom).toBeCloseTo(e.bottom, 1);
    });
  });

  it('d16-rk-eink2-ziele-reiterlinie / -verlauf-tage-trenner: Trennlinien der Trainingsziele schwarz, 1 px', () => {
    const cases: [Type<unknown>, string][] = [
      [TrainingGoalsComponent, `<div data-t data-side="top" class="cat-weekly">a</div><div data-t data-side="top" class="period-breakdown">b</div>
        <ul class="history-cards"><li data-t class="hc">c</li></ul><table class="history"><thead><tr><th data-t>d</th></tr></thead><tbody><tr data-t><td>e</td></tr></tbody></table>`],
      [ManualActivitiesCardComponent, '<ul class="manual-list"><li data-t>a</li></ul>'],
      [ActivityPresetsCardComponent, '<ul class="preset-list"><li data-t>a</li></ul>'],
      [ChessableThemesCardComponent, '<ul class="course-list"><li data-t>a</li></ul>'],
    ];
    for (const [cmp, html] of cases) {
      setEinkActive(false);
      const els = mount(cmp, `<app-training-goals>${html}</app-training-goals>`);
      const line = (e: HTMLElement) => {
        const cs = getComputedStyle(e), side = e.dataset['side'] ?? 'bottom';
        return [cs.getPropertyValue(`border-${side}-width`), cs.getPropertyValue(`border-${side}-color`)];
      };
      for (const e of els) expect(line(e)[1]).withContext(name(e)).not.toBe(BLACK);
      setEinkActive(true);
      for (const e of els) expect(line(e)).withContext(name(e)).toEqual(['1px', BLACK]);
      cleanup.pop()!();
    }
  });

  const SECONDARY: { id: string; cmp: Type<unknown>; html: string }[] = [
    { id: 'd16-rk-eink2-partienliste-nebentexte-grau', cmp: GamesListComponent,
      html: `<app-games-list><p data-t class="hint">a</p><div class="row"><div class="kind"><mat-icon data-t class="src">b</mat-icon><span data-t class="tc">c</span></div>
        <span data-t class="elo">d</span><span data-t class="event">e</span><div class="score"><span data-t>0</span></div><span data-t class="muted">f</span>
        <span data-t class="no-analysis">–</span><span data-t class="moves">g</span><span data-t class="date">h</span><span data-t class="summary-wait">i</span>
        <div data-t class="foot"><span data-t class="mistakes">j</span></div><span data-t class="chip">k</span><span data-t class="chip tag">l</span></div>
        <div data-t class="row head-row">m</div></app-games-list>` },
    { id: 'd16-rk-eink2-bestenliste-einheit-blass', cmp: LeaderboardsComponent,
      html: `<app-leaderboards><li data-t class="lb-gap">⋯</li><li class="lb-row"><span data-t class="lb-rank">4</span>
        <span class="lb-count">3 <small data-t>Puzzles</small></span></li></app-leaderboards>` },
    { id: 'd16-rk-eink2-trainingsziele-einheit-blass', cmp: TrainingGoalsComponent,
      html: `<app-training-goals><p data-t class="intro">a</p><span data-t class="week-line">b</span><span data-t class="weekly-tag">c</span><span data-t class="cat-val">d</span>
        <div data-t class="bd-title">e</div><span data-t class="bd-val">f</span><p data-t class="muted">g</p><span data-t class="source-hint">h</span><span data-t class="legend-item">i</span>
        <table class="history"><tbody><tr><td><span data-t class="unit">Min</span></td></tr></tbody></table>
        <ul class="history-cards"><li class="hc"><div data-t class="hc-parts"><span class="hc-part">1 <span data-t class="unit">Min</span></span></div></li></ul></app-training-goals>` },
    { id: 'd16-rk-eink2-trainingsziele-einheit-blass (Aktivitäten)', cmp: ManualActivitiesCardComponent,
      html: `<app-training-goals><ul class="manual-list"><li><span data-t class="m-date">a</span><span class="m-amount">1 <span data-t class="unit">Min</span></span>
        <span data-t class="m-theme">b</span><span data-t class="m-note">c</span></li></ul></app-training-goals>` },
    { id: 'd16-rk-eink2-trainingsziele-einheit-blass (Vorlagen)', cmp: ActivityPresetsCardComponent,
      html: `<app-training-goals><ul class="preset-list"><li><mat-icon data-t class="p-icon">a</mat-icon><span data-t class="p-kind">b</span><span data-t class="p-theme">c</span></li></ul></app-training-goals>` },
    { id: 'd16-rk-eink2-trainingsziele-einheit-blass (Kurse)', cmp: ChessableThemesCardComponent,
      html: `<app-training-goals><ul class="course-list"><li><span data-t class="c-id">a</span><span class="c-time">1 <span data-t class="unit">Min</span></span>
        <span data-t class="c-lines">b</span><span data-t class="c-auto">c</span></li></ul></app-training-goals>` },
    { id: 'd16-rk-eink2-trainingsziele-einheit-blass (Zeitraum)', cmp: PeriodBreakdownCardComponent,
      html: `<app-training-goals><div class="pb-all"><span data-t class="pb-label">a</span></div><p data-t class="muted">b</p><div data-t class="bd-title">c</div>
        <span data-t class="bd-val">d</span></app-training-goals>` },
    { id: 'd16-t-eink2-fusszeile-grau', cmp: AppFooterComponent,
      html: `<footer data-t class="app-footer"><span data-t class="version-link">v1</span><span data-t class="footer-sep">·</span><a data-t class="feedback-link">a</a>
        <span class="legal-group"><a data-t class="legal-link">b</a></span></footer>` },
    { id: 'Freunde (Abschnittstitel)', cmp: FriendsComponent,
      html: '<app-friends><p data-t class="section-title">a</p><p data-t class="search-note">b</p></app-friends>' },
  ];
  for (const c of SECONDARY) {
    it(`${c.id}: Nebentext deckend in #333, nur im Modus; auch bei 480 px`, () => {
      const els = mount(c.cmp, c.html);
      const plain = (e: Element, view: Window = window) => {
        const cs = view.getComputedStyle(e);
        return cs.color === GREY && cs.opacity === '1';
      };
      expect(els.length).toBeGreaterThan(0);
      for (const e of els) expect(plain(e)).withContext(name(e)).toBeFalse();
      setEinkActive(true);
      for (const e of els) expect(plain(e)).withContext(name(e)).toBeTrue();
      inFrame(els[0].closest<HTMLElement>('div[_nghost-' + CSS.escape(ghost(els[0])) + ']')!, 480, root => {
        for (const e of Array.from(root.querySelectorAll('[data-t]'))) {
          expect(plain(e, root.ownerDocument.defaultView!)).withContext('480 px ' + name(e)).toBeTrue();
        }
      }, 640);
    });
  }
  /** Kennung, unter der `mountWithComponentStyles` die Stile eingehängt hat. */
  function ghost(e: Element): string {
    return e.getAttributeNames().find(a => a.startsWith('_ngcontent-'))!.slice('_ngcontent-'.length);
  }

  it('Bestenliste und Partienliste: Medaille, Sieger und Kästchen bleiben schwarz', () => {
    const [medal] = mount(LeaderboardsComponent, '<app-leaderboards><span data-t class="lb-rank lb-medal">🥇</span></app-leaderboards>');
    setEinkActive(true);
    expect(getComputedStyle(medal).color).toBe(BLACK);
    cleanup.pop()!();
    const [win, dot] = mount(GamesListComponent, '<app-games-list><div class="score"><span data-t class="win">1</span></div><i data-t class="dot white"></i></app-games-list>');
    expect(getComputedStyle(win).color).toBe(BLACK);
    expect(getComputedStyle(win).fontWeight).toBe('700');
    expect(getComputedStyle(dot).borderTopColor).toBe(BLACK);
  });
});
