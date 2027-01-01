import { Type } from '@angular/core';
import { CourseBrowseComponent } from '../features/courses/course-browse.component';
import { GamesListComponent } from '../features/games/games-list.component';
import { MistakesTrainerComponent } from '../features/games/mistakes-trainer.component';
import { EndlessResultComponent } from '../features/puzzles/endless-result.component';
import { SharedReconstructionComponent } from '../features/reconstruct/shared-reconstruction.component';
import { PlanCompareViewComponent } from '../features/repertoire/plans/plan-compare-view.component';
import { PlanOwnRuleComponent } from '../features/repertoire/plans/plan-own-rule.component';
import { PlanPieceViewComponent } from '../features/repertoire/plans/plan-piece-view.component';
import { PlanPinTrayComponent } from '../features/repertoire/plans/plan-pin-tray.component';
import { PlanRuleComponent } from '../features/repertoire/plans/plan-rule.component';
import { PlanRuleReasonsComponent } from '../features/repertoire/plans/plan-rule-reasons.component';
import { PlanRuleSpotsComponent } from '../features/repertoire/plans/plan-rule-spots.component';
import { PlanRulesViewComponent } from '../features/repertoire/plans/plan-rules-view.component';
import { PlanSavedListComponent } from '../features/repertoire/plans/plan-saved-list.component';
import { PlanSetupsViewComponent } from '../features/repertoire/plans/plan-setups-view.component';
import { PlanSpotCardComponent } from '../features/repertoire/plans/plan-spot-card.component';
import { RepertoirePlansComponent } from '../features/repertoire/plans/repertoire-plans.component';
import { RepertoireDetailComponent } from '../features/repertoire/repertoire-detail.component';
import { RepertoireEditComponent } from '../features/repertoire/repertoire-edit.component';
import { RepertoireHolesComponent } from '../features/repertoire/repertoire-holes.component';
import { RepertoireLinesComponent } from '../features/repertoire/repertoire-lines.component';
import { RepertoireTrainerComponent } from '../features/repertoire/repertoire-trainer.component';
import { WeeklyListComponent } from '../features/weekly/weekly-list.component';
import { mountWithComponentStyles } from '../testing/contrast';
import { inFrame } from '../testing/phone-frame';
import { setEinkActive } from './eink';

/** Nachrunde d16 (Aufnahmen in Streifen), Bereich Repertoire: `_eink.scss` gegen die echten gekapselten Stile, Muster `eink-components.spec.ts`. */
describe('_eink.scss: Streifen-Nachrunde, Bereich repertoire', () => {
  const BLACK = 'rgb(0, 0, 0)';
  const WHITE = 'rgb(255, 255, 255)';
  const GREY = 'rgb(51, 51, 51)';
  const INSET = 'rgb(0, 0, 0) 0px 0px 0px 3px inset';
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    setEinkActive(false);
  });
  const name = (e: Element) => e.tagName + '.' + e.className;

  /** Elemente mit `data-t`; `data-host` markiert das Wirtselement der Komponente (ihre `:host`-Regeln gelten dort). */
  function mount(cmp: Type<unknown>, html: string): HTMLElement[] {
    cleanup.push(mountWithComponentStyles(cmp, `<div class="t-root">${html}</div>`));
    const root = Array.from(document.querySelectorAll('.t-root')).at(-1)!;
    const scope = root.parentElement!.getAttributeNames().find(a => a.startsWith('_nghost-'))!;
    root.querySelectorAll('[data-host]').forEach(e => e.setAttribute(scope, ''));
    return Array.from(root.querySelectorAll<HTMLElement>('[data-t]'));
  }

  const FRAMES: { id: string; cmp: Type<unknown>; html: string; left?: string }[] = [
    { id: 'merkregel-kasten', cmp: PlanRuleComponent, left: '4px',
      html: '<app-plan-rule data-t data-host>a</app-plan-rule><app-plan-rule data-t data-host class="weak">b</app-plan-rule>' },
    { id: 'merkregel-kasten (verworfen)', cmp: PlanSavedListComponent, left: '4px',
      html: '<section class="dismissed"><app-plan-rule data-t class="off">a</app-plan-rule></section>' },
    { id: 'merkregel-kasten (eigene)', cmp: PlanOwnRuleComponent, left: '4px', html: '<app-plan-own-rule><div data-t class="box">a</div></app-plan-own-rule>' },
    { id: 'sperrhinweis-rahmen', cmp: RepertoireEditComponent, html: '<app-repertoire-edit><div data-t class="lock-note">a</div></app-repertoire-edit>' },
    { id: 'trainer-rueckmeldekasten', cmp: RepertoireTrainerComponent,
      html: `<app-repertoire-trainer><div class="side-task"><div data-t class="feedback wrong">a</div><div data-t class="feedback tolerated">b</div></div>
        <div data-t class="feedback learn">c</div></app-repertoire-trainer>` },
    { id: 'rekonstruktion-zugliste-haarlinie', cmp: SharedReconstructionComponent,
      html: '<app-shared-reconstruction><div data-t class="moves-section"><div data-t class="gap-row">a</div></div></app-shared-reconstruction>' },
    { id: 'fehlertrainer-rahmen', cmp: MistakesTrainerComponent, html: '<app-mistakes-trainer data-t data-host>a</app-mistakes-trainer>' },
    { id: 'endlos-rueckblick-haarlinien', cmp: EndlessResultComponent, html: '<app-endless-result><ol data-t class="review-list"><li>a</li></ol></app-endless-result>' },
  ];
  for (const c of FRAMES) {
    it(`${c.id}: 2-px-Rahmen schwarz auf Weiß, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      expect(els.length).toBeGreaterThan(0);
      for (const e of els) expect(getComputedStyle(e).borderTopWidth).withContext(name(e)).not.toBe('2px');
      setEinkActive(true);
      for (const e of els) {
        const cs = getComputedStyle(e);
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const v = (p: string) => cs.getPropertyValue(`border-${side}-${p}`);
          expect([v('width'), v('style'), v('color')]).withContext(name(e) + ' ' + side).toEqual([side === 'left' ? c.left ?? '2px' : '2px', 'solid', BLACK]);
        }
        expect(cs.backgroundColor).withContext(name(e)).toBe(WHITE);
      }
    });
  }

  it('trainer-rueckmeldekasten: der Lernkasten in der Aufgabenzeile bleibt ohne Rahmen', () => {
    const [box] = mount(RepertoireTrainerComponent, '<app-repertoire-trainer><div class="side-task"><div data-t class="feedback learn">a</div></div></app-repertoire-trainer>');
    setEinkActive(true);
    expect(getComputedStyle(box).borderTopWidth).toBe('0px');
  });

  /** `data-t` nennt die Seite, an der die Linie liegt. */
  const LINES: { id: string; cmp: Type<unknown>; html: string; width?: string }[] = [
    { id: 'linienliste-trenner', cmp: RepertoireLinesComponent,
      html: `<app-repertoire-lines><div class="lines-list"><div data-t="bottom" class="course-bar">a</div><div data-t="bottom" class="chapter-block">
        <div class="chapter-head">b</div><div data-t="top" class="line-item">c</div></div><div class="chapter-block">d</div></div></app-repertoire-lines>` },
    { id: 'lochfinder-chip-linie', cmp: RepertoireHolesComponent,
      html: '<app-repertoire-holes><div data-t="bottom" class="settings">a</div><button data-t="bottom" class="hole">b</button></app-repertoire-holes>' },
    { id: 'plaene (Züge vergleichen)', cmp: PlanCompareViewComponent,
      html: '<app-plan-compare-view><table><thead><tr><th data-t="bottom">a</th></tr></thead><tbody><tr><td data-t="bottom">b</td></tr></tbody></table></app-plan-compare-view>' },
    { id: 'partienliste-trennlinien-blass', cmp: GamesListComponent, html: '<app-games-list><div class="table"><div data-t="bottom" class="row game">a</div></div></app-games-list>' },
    { id: 'endlos-rueckblick-haarlinien', cmp: EndlessResultComponent,
      html: '<app-endless-result><ol class="review-list"><li data-t="bottom" class="review-item review-failed">a</li><li class="review-item">b</li></ol></app-endless-result>' },
    { id: 'wochenpost-bestenliste-linien', cmp: WeeklyListComponent,
      html: '<app-weekly-list><table class="lb-table"><thead><tr><th data-t="bottom">a</th></tr></thead><tbody><tr><td data-t="bottom">b</td></tr></tbody></table></app-weekly-list>' },
  ];
  for (const c of LINES) {
    it(`${c.id}: Trennlinie 1 px schwarz, Höhe der Zeile unverändert`, () => {
      const els = mount(c.cmp, c.html);
      const color = (e: HTMLElement) => getComputedStyle(e).getPropertyValue(`border-${e.dataset['t']}-color`);
      for (const e of els) expect(color(e)).withContext(name(e)).not.toBe(BLACK);
      const heights = els.map(e => e.getBoundingClientRect().height);
      setEinkActive(true);
      for (const e of els) {
        expect(color(e)).withContext(name(e)).toBe(BLACK);
        expect(getComputedStyle(e).getPropertyValue(`border-${e.dataset['t']}-width`)).withContext(name(e)).toBe('1px');
      }
      expect(els.map(e => e.getBoundingClientRect().height)).toEqual(heights);
    });
  }

  it('linienliste-trenner-blass: Kapitelkopf weiß, letzte Linie am Kastenrahmen entfällt', () => {
    const [head, last] = mount(RepertoireLinesComponent, `<div class="side-panel--fit"><app-repertoire-lines><div class="lines-list">
      <div class="chapter-block"><div data-t class="chapter-head">a</div></div><div data-t class="chapter-block">b</div></div></app-repertoire-lines></div>`);
    expect(getComputedStyle(head).backgroundColor).not.toBe(WHITE);
    setEinkActive(true);
    expect(getComputedStyle(head).backgroundColor).toBe(WHITE);
    expect(getComputedStyle(last).borderBottomColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('endlos-rueckblick / lochfinder: getönte Zeilen weiß', () => {
    const [row] = mount(EndlessResultComponent, '<app-endless-result><li data-t class="review-item review-failed">a</li></app-endless-result>');
    setEinkActive(true);
    expect(getComputedStyle(row).backgroundColor).toBe(WHITE);
  });

  it('lochfinder-chip-linie: Schild und Status-Abzeichen der Linien weiß mit 1-px-Umriss', () => {
    const els = [...mount(RepertoireHolesComponent, '<app-repertoire-holes><span data-t class="side-chip">a</span></app-repertoire-holes>'),
      ...mount(RepertoireLinesComponent, '<app-repertoire-lines><span data-t class="sr-badge">a</span><span data-t class="sr-badge due">b</span></app-repertoire-lines>')];
    for (const e of els) expect(getComputedStyle(e).outlineStyle).toBe('none');
    setEinkActive(true);
    for (const e of els) {
      const cs = getComputedStyle(e);
      expect([cs.backgroundColor, cs.outlineStyle, cs.outlineWidth, cs.outlineColor]).withContext(name(e)).toEqual([WHITE, 'solid', '1px', BLACK]);
    }
  });

  it('plaene-spaetere-zuege-pillen: weiß mit 2-px-Umriss', () => {
    const [pill] = mount(PlanPieceViewComponent, '<app-plan-piece-view><ul class="later"><li data-t>a</li></ul></app-plan-piece-view>');
    expect(getComputedStyle(pill).outlineStyle).toBe('none');
    setEinkActive(true);
    const cs = getComputedStyle(pill);
    expect([cs.backgroundColor, cs.outlineStyle, cs.outlineWidth, cs.outlineColor]).toEqual([WHITE, 'solid', '2px', BLACK]);
  });

  it('rekonstruktion-aktueller-zug / lochfinder: gewählt = weiß, 3-px-Innenrahmen, fett', () => {
    const els = [...mount(SharedReconstructionComponent, `<app-shared-reconstruction><div class="moves-section"><span data-t class="move current">e4</span>
        <div data-t class="pos-row current">a</div></div></app-shared-reconstruction>`),
      ...mount(RepertoireHolesComponent, '<app-repertoire-holes><button data-t class="hole sel">a</button></app-repertoire-holes>')];
    for (const e of els) expect(getComputedStyle(e).boxShadow).toBe('none');
    setEinkActive(true);
    for (const e of els) {
      const cs = getComputedStyle(e);
      expect([cs.boxShadow, cs.backgroundColor, cs.fontWeight]).withContext(name(e)).toEqual([INSET, WHITE, '700']);
    }
  });

  it('rekonstruktion-aktueller-zug: bei 480 px Luft zwischen Innenrahmen und Schrift, nichts springt, Rahmen überlappen nicht', () => {
    const row = (a: string) => `<div class="move-row"><span class="no">1.</span><span class="cell"><span class="move ${a}">Sf3</span></span><span class="cell"><span class="move">Sc6</span></span></div>`;
    const pos = (a: string) => `<div class="pos-row ${a}"><span>Erinnerte Stellung</span></div>`;
    const [on, off] = mount(SharedReconstructionComponent, ['current', ''].map(a =>
      `<app-shared-reconstruction data-t style="display:block"><div class="moves-section">${row(a)}${row(a)}${pos(a)}</div></app-shared-reconstruction>`).join(''));
    setEinkActive(true);
    const measure = (e: HTMLElement) => inFrame(e, 480, root => {
      const moves = Array.from(root.querySelectorAll<HTMLElement>('.move')), pr = root.querySelector<HTMLElement>('.pos-row')!;
      const range = root.ownerDocument.createRange();
      range.selectNodeContents(moves[0]);
      const [text, box] = [range.getBoundingClientRect(), moves[0].getBoundingClientRect()];
      return { height: root.getBoundingClientRect().height, side: text.left - box.left, above: text.top - box.top,
        gap: moves[2].getBoundingClientRect().top - box.bottom, pad: parseFloat(root.ownerDocument.defaultView!.getComputedStyle(pr).paddingTop) };
    }, 640);
    const a = measure(on);
    expect(a.side).toBeGreaterThan(3);
    expect(a.above).toBeGreaterThan(3);
    expect(a.pad).toBeGreaterThan(3);
    expect(a.gap).toBeGreaterThanOrEqual(0);
    expect(a.height).toBe(measure(off).height);
  });

  it('linienliste-kaestchen-haarlinie: native Kästchen mit 2-px-Umriss in gleicher Größe, Fokusrahmen bleibt', () => {
    const els = [...mount(RepertoireLinesComponent, '<app-repertoire-lines><label class="line-pick-hit"><input data-t type="checkbox" class="line-pick"></label></app-repertoire-lines>'),
      ...mount(CourseBrowseComponent, '<app-course-browse><label class="line-pick-hit"><input data-t type="checkbox" class="line-pick" checked></label></app-course-browse>')];
    const size = (e: HTMLElement) => [e.offsetWidth, e.offsetHeight];
    const before = els.map(size);
    for (const e of els) expect(getComputedStyle(e).outlineStyle).toBe('none');
    setEinkActive(true);
    for (const e of els) {
      const cs = getComputedStyle(e);
      expect([cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.outlineOffset]).withContext(name(e)).toEqual(['solid', '2px', BLACK, '-1px']);
    }
    expect(els.map(size)).toEqual(before);
    els[0].focus({ focusVisible: true } as FocusOptions);
    expect(getComputedStyle(els[0]).outlineWidth).toBe('3px');
  });

  it('plan-pfeile-farbe: Linien und Spitzen schwarz, spätere Züge gestrichelt', () => {
    const [later, first, tip] = mount(PlanPieceViewComponent, `<app-plan-piece-view><div class="cg-wrap"><svg class="cg-shapes"><defs><marker id="arrowhead-y5"><path data-x fill="#e68f00"></path></marker></defs>
      <g><line data-t stroke="#e68f00" marker-end="url(#arrowhead-y5)"></line><line data-t stroke="#003088" marker-end="url(#arrowhead-b9)"></line></g></svg></div></app-plan-piece-view>`
      .replace('data-x', 'data-t')).sort((a, b) => Number(a.tagName === 'path') - Number(b.tagName === 'path'));
    expect(getComputedStyle(later).stroke).toBe('rgb(230, 143, 0)');
    setEinkActive(true);
    expect([getComputedStyle(later).stroke, getComputedStyle(first).stroke, getComputedStyle(tip).fill]).toEqual([BLACK, BLACK, BLACK]);
    expect(getComputedStyle(later).strokeDasharray).not.toBe('none');
    expect(getComputedStyle(first).strokeDasharray).toBe('none');
  });

  const s = (cls: string, tag = 'span') => `<${tag} data-t class="${cls}">a</${tag}>`;
  const TEXTS: { id: string; cmp: Type<unknown>; html: string }[] = [
    { id: 'repertoire-bretthinweis-blass / linienfilter-hinweis-grau', cmp: RepertoireDetailComponent,
      html: `<app-repertoire-detail>${s('filter-hint')}${s('filter-count')}${s('tree-board-hint')}</app-repertoire-detail>` },
    { id: 'repertoire-nebentext', cmp: RepertoireLinesComponent,
      html: `<app-repertoire-lines>${s('chapter-count')}${s('line-opening')}${s('line-summary')}</app-repertoire-lines><div class="mat-mdc-menu-panel">${s('menu-label')}</div>` },
    { id: 'repertoire-nebentext (Lochfinder)', cmp: RepertoireHolesComponent,
      html: `<app-repertoire-holes>${['summary', 'note', 'intro', 'freq', 'hole-path', 'hole-meta'].map(c => s(c)).join('')}</app-repertoire-holes>` },
    { id: 'plaene-nebentext (Seite)', cmp: RepertoirePlansComponent, html: `<app-repertoire-plans>${s('sub')}${s('facts')}${s('level-end')}</app-repertoire-plans>${s('opt-n')}` },
    { id: 'plaene-nebentext (Merkregeln)', cmp: PlanRulesViewComponent, html: `<app-plan-rules-view>${s('n')}${s('desc')}${s('none')}</app-plan-rules-view>` },
    { id: 'plaene-nebentext (Meine Merkregeln)', cmp: PlanSavedListComponent, html: `<app-plan-saved-list>${s('n')}${s('none')}</app-plan-saved-list>` },
    { id: 'plaene-nebentext (Regelkasten)', cmp: PlanRuleComponent, html: `<app-plan-rule>${s('stat')}${s('sentence suggested')}</app-plan-rule>` },
    { id: 'plaene-nebentext (Begründungen)', cmp: PlanRuleReasonsComponent, html: `<app-plan-rule-reasons>${s('n')}</app-plan-rule-reasons>` },
    { id: 'plaene-nebentext (Belege)', cmp: PlanRuleSpotsComponent, html: `<app-plan-rule-spots>${s('some')}</app-plan-rule-spots>` },
    { id: 'plaene-nebentext (eigene Regel)', cmp: PlanOwnRuleComponent, html: `<app-plan-own-rule>${s('hint')}</app-plan-own-rule>` },
    { id: 'plaene-nebentext (Figur)', cmp: PlanPieceViewComponent, html: `<app-plan-piece-view>${s('hint')}${s('meta')}<div class="note">${s('')}</div></app-plan-piece-view>` },
    { id: 'plaene-nebentext (Aufbau)', cmp: PlanSetupsViewComponent, html: `<app-plan-setups-view>${s('desc')}${s('n')}${s('label')}</app-plan-setups-view>` },
    { id: 'plaene-nebentext (Belegkarte)', cmp: PlanSpotCardComponent, html: `<app-plan-spot-card>${s('lead')}${s('foot')}</app-plan-spot-card>` },
    { id: 'plaene-nebentext (angepinnt)', cmp: PlanPinTrayComponent, html: `<app-plan-pin-tray>${s('hint')}</app-plan-pin-tray>` },
    { id: 'plaene-nebentext (Vergleich)', cmp: PlanCompareViewComponent,
      html: `<app-plan-compare-view>${s('hint')}<table><thead><tr>${s('', 'th')}</tr></thead><tbody><tr>${s('lo', 'td')}${s('self', 'td')}</tr></tbody></table></app-plan-compare-view>` },
    { id: 'fehlertrainer-rahmen (Nebentexte)', cmp: MistakesTrainerComponent, html: `<app-mistakes-trainer>${s('evals')}${s('cost')}${s('game', 'a')}</app-mistakes-trainer>` },
    { id: 'rekonstruktion-zugliste-haarlinie', cmp: SharedReconstructionComponent,
      html: `<app-shared-reconstruction>${s('meta')}${s('muted ply-count')}<div class="move-row">${s('no')}</div><div class="gap-row">${s('gap-icon')}${s('muted')}</div></app-shared-reconstruction>` },
    { id: 'endlos-rueckblick-haarlinien', cmp: EndlessResultComponent,
      html: `<app-endless-result><div class="gameover-stat">${s('', 'mat-icon')}${s('go-label')}</div>${s('review-title')}${s('review-number')}</app-endless-result>` },
    { id: 'wochenpost-bestenliste-linien', cmp: WeeklyListComponent,
      html: `<app-weekly-list>${['intro', 'wp-desc', 'wp-sched', 'wp-slash', 'wp-pct', 'wp-time'].map(c => s(c)).join('')}<table class="lb-table"><tbody><tr>${s('lb-time', 'td')}</tr></tbody></table></app-weekly-list>` },
  ];
  for (const c of TEXTS) {
    it(`${c.id}: Nebentext deckend in #333, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      expect(els.length).toBeGreaterThan(0);
      const faded = (e: HTMLElement) => getComputedStyle(e).color !== GREY || getComputedStyle(e).opacity !== '1';
      for (const e of els) expect(faded(e)).withContext(name(e)).toBeTrue();
      setEinkActive(true);
      for (const e of els) expect([getComputedStyle(e).color, getComputedStyle(e).opacity]).withContext(name(e)).toEqual([GREY, '1']);
    });
  }

  it('wochenpost / endlos / rekonstruktion: Pokal und neuer Bestwert schwarz, unsicherer Zug deckend, Warnung im Lochfinder behält ihre Farbe', () => {
    const [cup] = mount(WeeklyListComponent, '<app-weekly-list><mat-icon data-t class="lb-done">x</mat-icon></app-weekly-list>');
    const [best] = mount(EndlessResultComponent, '<app-endless-result><div data-t class="new-highscore">x</div></app-endless-result>');
    const [unsure] = mount(SharedReconstructionComponent, '<app-shared-reconstruction><span data-t class="move unsure">x</span></app-shared-reconstruction>');
    const [warn] = mount(RepertoireHolesComponent, '<app-repertoire-holes><p data-t class="note warn">x</p></app-repertoire-holes>');
    expect(getComputedStyle(cup).color).toBe('rgb(249, 168, 37)');
    setEinkActive(true);
    expect([getComputedStyle(cup).color, getComputedStyle(best).color]).toEqual([BLACK, BLACK]);
    expect(getComputedStyle(unsure).opacity).toBe('1');
    expect(getComputedStyle(warn).color).toBe('rgb(140, 0, 0)');
  });
});
