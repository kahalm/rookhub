import { Type } from '@angular/core';
import { CatalogComponent } from '../features/catalog/catalog.component';
import { GameAnalysisDetailComponent } from '../features/analysis/game-analysis-detail.component';
import { LineStudyCardComponent } from '../features/analysis/line-study-card.component';
import { MoveCompareDialogComponent } from '../features/analysis/move-compare-dialog.component';
import { OpeningExplorerComponent } from '../features/analysis/opening-explorer.component';
import { PositionLookupTabsComponent } from '../features/analysis/position-lookup/position-lookup-tabs.component';
import { TablebasePanelComponent } from '../features/analysis/tablebase-panel.component';
import { RoomNotesCardComponent } from '../features/analysis/room/room-notes-card.component';
import { CalcAnnotateCardComponent } from '../features/courses/calc/calc-annotate-card.component';
import { CalculationComponent } from '../features/courses/calc/calculation.component';
import { ChapterRowComponent } from '../features/courses/chapter-row.component';
import { CourseBrowseComponent } from '../features/courses/course-browse.component';
import { CourseCardComponent } from '../features/courses/course-card.component';
import { CourseDetailComponent } from '../features/courses/course-detail.component';
import { DashboardComponent } from '../features/dashboard/dashboard.component';
import { EbookEditDialogComponent } from '../features/ebooks/ebook-edit-dialog.component';
import { EbookFilterPanelComponent } from '../features/ebooks/ebook-filter-panel.component';
import { EbookListComponent } from '../features/ebooks/ebook-list.component';
import { FriendRevengeComponent } from '../features/friends/friend-revenge.component';
import { FriendsComponent } from '../features/friends/friends.component';
import { GameRecapComponent } from '../features/games/game-recap.component';
import { SharedGameComponent } from '../features/games/shared-game.component';
import { AdminBooksTabComponent } from '../features/admin/tabs/admin-books-tab.component';
import { SheetWorkbenchComponent } from '../features/games/sheet-workbench/sheet-workbench.component';
import { HelpComponent } from '../features/help/help.component';
import { MasterGamesComponent } from '../features/master-games/master-games.component';
import { NotificationsComponent } from '../features/notifications/notifications.component';
import { BookBoardHintComponent } from '../features/puzzles/book-board-hint.component';
import { BookCommentBlockComponent } from '../features/puzzles/book-comment-block.component';
import { EndlessConfigComponent } from '../features/puzzles/endless-config.component';
import { RememberedLinesComponent } from '../features/remembered/remembered-lines.component';
import { MergedTreeComponent } from '../features/repertoire/merged-tree/merged-tree.component';
import { PlanPinTrayComponent } from '../features/repertoire/plans/plan-pin-tray.component';
import { PlanSetupsViewComponent } from '../features/repertoire/plans/plan-setups-view.component';
import { PlanSpotCardComponent } from '../features/repertoire/plans/plan-spot-card.component';
import { RepertoireDetailComponent } from '../features/repertoire/repertoire-detail.component';
import { RepertoireEditComponent } from '../features/repertoire/repertoire-edit.component';
import { RepertoireLinesComponent } from '../features/repertoire/repertoire-lines.component';
import { WoodpeckerStatsDialogComponent } from '../features/woodpecker/woodpecker-stats-dialog.component';
import { WorksheetDetailComponent } from '../features/worksheets/worksheet-detail.component';
import { SlideDeckComponent } from '../features/year-review/slides/slide-deck.component';
import { HelpHintComponent } from '../shared/help-hint/help-hint.component';
import { PromotionPickerComponent } from '../shared/promotion-picker/promotion-picker.component';
import { MarkNotesEditorComponent } from '../shared/mark-position/mark-notes-editor.component';
import { ReprocessBannerComponent } from '../shared/reprocess-banner/reprocess-banner.component';
import { mountWithComponentStyles, textContrast } from '../testing/contrast';
import { realPseudos } from '../testing/eink-dialog';
import { inFrame } from '../testing/phone-frame';
import { setEinkActive } from './eink';

/**
 * E-Ink-Regeln (`src/_eink.scss`) gegen die ECHTEN gekapselten Stile der Seiten (Durchsicht d16): eine Regel, die an
 * deren Spezifität verliert, fällt hier auf. Allgemeine Regeln stehen in `eink-styles.spec.ts`.
 */
describe('_eink.scss an den Stilen der Seiten', () => {
  const BLACK = 'rgb(0, 0, 0)';
  const WHITE = 'rgb(255, 255, 255)';
  const GREY = 'rgb(51, 51, 51)';
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    setEinkActive(false);
  });

  /** Hängt das Markup ein und gibt die Elemente mit `data-t` zurück. */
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
  const name = (e: Element) => e.tagName + '.' + e.className;

  function expectFrame(el: HTMLElement): void {
    const cs = getComputedStyle(el);
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(cs.getPropertyValue(`border-${side}-width`)).withContext(name(el)).toBe('2px');
      expect(cs.getPropertyValue(`border-${side}-style`)).withContext(name(el)).toBe('solid');
      expect(cs.getPropertyValue(`border-${side}-color`)).withContext(name(el)).toBe(BLACK);
    }
  }

  const FRAMES: { id: string; cmp: Type<unknown> | null; html: string; white?: boolean }[] = [
    { id: 'd16-rk-eink-startseite-karten-haarlinie', cmp: null,
      html: '<li data-t class="rh-landing-card">a</li><section data-t class="rh-feature-cta">b</section><figure class="rh-feature-shot"><img data-t alt=""></figure>' },
    { id: 'd16-rk-eink-markierdialog-chips-felder-haarlinie', cmp: MarkNotesEditorComponent,
      html: '<button data-t class="mn-chip">a</button><button data-t class="mn-chip other" aria-pressed="false">b</button><span data-t class="mn-chip on">c</span><span data-t class="mn-chip other">d</span><input data-t class="mn-input"><textarea data-t class="mn-text"></textarea>' },
    { id: 'd16-rk-eink-markierdialog-chips-felder-haarlinie (Explorer)', cmp: OpeningExplorerComponent,
      html: '<app-opening-explorer><button data-t class="chip" aria-pressed="false">2000</button></app-opening-explorer>' },
    { id: 'd16-rk-eink-anmerkungen-haarlinie', cmp: CalcAnnotateCardComponent,
      html: '<button data-t class="calc-sym">!</button><div class="calc-comment-row"><textarea data-t></textarea></div>' },
    { id: 'd16-rk-eink-anmerkungen-haarlinie (Analyseraum)', cmp: RoomNotesCardComponent,
      html: '<app-room-notes-card><button data-t class="glyph">!</button><div class="write"><input data-t></div></app-room-notes-card>' },
    { id: 'd16-rk-eink-linienleiste-haarlinie', cmp: LineStudyCardComponent,
      html: '<app-line-study-card><div data-t class="line-study">a</div></app-line-study-card>' },
    { id: 'd16-rk-eink-kaesten-haarlinie (Katalog)', cmp: CatalogComponent,
      html: '<app-catalog><div data-t class="item-row">a</div><div data-t class="req-row">b</div><div data-t class="search-row">c</div></app-catalog>' },
    { id: 'd16-rk-eink-kaesten-haarlinie (Update-Banner)', cmp: ReprocessBannerComponent, white: true,
      html: '<div data-t class="reprocess-banner">a</div>' },
    { id: 'd16-rk-eink-kaesten-haarlinie (Auswahlleiste)', cmp: CourseDetailComponent, white: true,
      html: '<app-course-detail><div data-t class="select-bar">a</div></app-course-detail>' },
    { id: 'd16-rk-eink-browse-liste-blass', cmp: CourseBrowseComponent,
      html: '<app-course-browse><div data-t class="line-list">a</div></app-course-browse>' },
    { id: 'd16-rk-eink-partieseite-kaesten-haarlinie (Reiter)', cmp: null,
      html: '<app-board-tabs data-t style="display:block;border:1px solid red">a</app-board-tabs>' },
    { id: 'd16-rk-eink-partieseite-kaesten-haarlinie (Kurzbericht)', cmp: GameRecapComponent, white: true,
      html: '<app-game-recap><p data-t class="recap">a</p><p data-t class="recap roast">b</p></app-game-recap>' },
    { id: 'd16-rk-eink-dashboard-steuerleiste-schatten', cmp: DashboardComponent, white: true,
      html: '<app-dashboard><div data-t class="tile-controls">a</div></app-dashboard>' },
    { id: 'd16-rk-eink-ebook-filterchips-haarlinie', cmp: EbookFilterPanelComponent,
      html: '<button data-t class="eb-chip">a</button><button data-t class="eb-chip eb-tags-more">b</button>' },
    { id: 'd16-rk-eink-ebook-filterchips-haarlinie (Filterknopf)', cmp: EbookListComponent,
      html: '<button data-t class="eb-chip eb-filter-toggle">a</button>' },
    { id: 'd16-rk-eink-ws-thema-knopf-gestrichelt', cmp: WorksheetDetailComponent,
      html: '<button data-t class="wd-chip wd-chip--add wd-theme-toggle">+ Thema</button><button data-t class="wd-chip wd-chip--add">b</button>' },
    { id: 'd16-rk-eink-partie-korrektur-hilfe-kaesten-haarlinie (Werkbank)', cmp: SheetWorkbenchComponent,
      html: '<app-sheet-workbench><section data-t class="panel scan-board">a</section></app-sheet-workbench>' },
    { id: 'd16-rk-eink-partie-korrektur-hilfe-kaesten-haarlinie (Hilfe)', cmp: HelpComponent, white: true,
      html: '<app-help><details class="help-toc"><summary data-t>Inhalt</summary></details></app-help>' },
    { id: 'd16-rk-eink-filter-chips-ohne-rahmen (Meisterpartien)', cmp: MasterGamesComponent, white: true,
      html: '<app-master-games><button data-t class="filter-chip">a ✕</button></app-master-games>' },
    { id: 'd16-rk-eink-filter-chips-ohne-rahmen (Admin)', cmp: AdminBooksTabComponent, white: true, html: '<button data-t class="filter-chip">a ✕</button>' },
    { id: 'd16-rk-eink-filter-chips-ohne-rahmen (Benachrichtigungen)', cmp: NotificationsComponent, white: true, html: '<button data-t class="hidden-chip">a</button>' },
    { id: 'd16-rk-eink-auge-knopf-haarlinie', cmp: BookBoardHintComponent, white: true, html: '<button data-t class="board-hint-show board-hint-eye">a</button>' },
    { id: 'd16-rk-eink-loeser-kaesten-haarlinie (Kommentar)', cmp: BookCommentBlockComponent, white: true,
      html: '<app-book-comment-block><div data-t class="ctx-comment">a</div></app-book-comment-block>' },
    { id: 'd16-rk-eink-loeser-kaesten-haarlinie (Endlos-Start)', cmp: EndlessConfigComponent, white: true,
      html: '<app-endless-config><div data-t class="resume-banner">a</div><div data-t class="timed-block">b</div><div data-t class="timed-block on">c</div></app-endless-config>' },
    { id: 'd16-rk-eink-endlos-schnellauswahl-haarlinie', cmp: EndlessConfigComponent,
      html: '<app-endless-config><button data-t class="theme-preset-chip">a</button><button data-t class="theme-preset-chip active">b</button></app-endless-config>' },
    { id: 'd16-rk-eink-gemerkte-auswahlleiste-rahmen', cmp: RememberedLinesComponent, white: true,
      html: '<app-remembered-lines><div data-t class="select-bar">a</div><div data-t class="select-bar active">b</div></app-remembered-lines>' },
    { id: 'd16-rk-eink-gesamtbaum-linienliste-haarlinie', cmp: MergedTreeComponent,
      html: `<app-merged-tree><div class="stack"><div data-t class="draft-bar">a</div></div><div data-t class="path-row">b</div><div data-t class="move-box">c</div>
        <div data-t class="tree-panel">d</div><div data-t class="lines-panel">e</div></app-merged-tree>` },
    { id: 'd16-rk-eink-linienliste-haarlinie', cmp: RepertoireDetailComponent,
      html: '<app-repertoire-detail><div data-t class="side-panel">a</div><div data-t class="side-panel side-panel--fit">b</div></app-repertoire-detail>' },
    { id: 'd16-rk-eink-linienliste-haarlinie (Kapitelfarbe)', cmp: RepertoireLinesComponent,
      html: '<app-repertoire-lines><span data-t class="chapter-color w">a</span><span data-t class="chapter-color b">b</span></app-repertoire-lines>' },
  ];
  for (const c of FRAMES) {
    it(`${c.id}: 2-px-Rahmen schwarz, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      expect(els.length).toBeGreaterThan(0);
      for (const e of els) expect(getComputedStyle(e).borderTopWidth).withContext(name(e)).not.toBe('2px');
      setEinkActive(true);
      for (const e of els) {
        expectFrame(e);
        if (!c.white) continue;
        expect(getComputedStyle(e).backgroundColor).withContext(name(e)).toBe(WHITE);
        expect(getComputedStyle(e).boxShadow).withContext(name(e)).toBe('none');
      }
    });
  }

  it('Brettansicht: Engine-Leiste und Zugliste mit kräftigen Linien, an der Naht zu den Reitern ohne zweite Linie', () => {
    const [top, list] = mount(SharedGameComponent, '<div class="viewer"><div class="body"><div data-t class="moves-top">a</div><div data-t class="moves-section">b</div></div></div>');
    const width = (e: HTMLElement, side: string) => getComputedStyle(e).getPropertyValue(`border-${side}-width`);
    expect(width(top, 'top')).not.toBe('2px');
    setEinkActive(true);
    expect([width(top, 'top'), width(top, 'left'), width(top, 'bottom')]).toEqual(['2px', '2px', '0px']);
    expect([width(list, 'top'), width(list, 'left'), width(list, 'bottom')]).toEqual(['0px', '2px', '2px']);
    for (const e of [top, list]) expect(getComputedStyle(e).borderLeftColor).withContext(name(e)).toBe(BLACK);
  });

  it('ausgeblendete Auswertung der Partieseite bleibt auch im Modus ausgeblendet', () => {
    const [slot] = mount(SharedGameComponent, '<div data-t class="review-slot off"></div>');
    setEinkActive(true);
    expect(getComputedStyle(slot).display).toBe('none');
  });

  it('d16-rk-eink-gesamtbaum-linienliste-haarlinie: Entwurf in der Knopfzeile und Zugliste am Handy bleiben rahmenlos', () => {
    const els = mount(MergedTreeComponent, `<app-merged-tree><div class="move-actions"><div data-t class="draft-bar">a</div></div>
      <div class="merged-tree mobile"><div data-t class="tree-panel">b</div></div></app-merged-tree>`);
    setEinkActive(true);
    for (const e of els) expect(getComputedStyle(e).borderTopWidth).withContext(name(e)).toBe('0px');
  });

  it('Werkbank: Brettkarte im schmalen Container rahmenlos, breit und an den Nachbarkarten 2 px', () => {
    const html = (px: number) => `<app-sheet-workbench><div class="scan-wrap" style="width: ${px}px">
      <section data-t class="panel scan-board">a</section><section data-t class="panel scan-moves">b</section></div></app-sheet-workbench>`;
    setEinkActive(true);
    for (const [px, border] of [[480, '0px'], [900, '2px']] as const) {
      const [board, moves] = mount(SheetWorkbenchComponent, html(px));
      expect(getComputedStyle(board).borderTopWidth).withContext(`Brett bei ${px} px`).toBe(border);
      expect(getComputedStyle(moves).borderTopWidth).withContext(`Zugliste bei ${px} px`).toBe('2px');
      cleanup.pop()!();
    }
  });

  /** Headless meldet einen feinen Zeiger: die Regeln für groben Zeiger der zuletzt eingehängten Komponentenstile einschalten. */
  function applyCoarsePointer(): void {
    const sheet = Array.from(document.head.querySelectorAll('style')).at(-1)!.sheet!;
    for (const r of Array.from(sheet.cssRules)) {
      if (r instanceof CSSMediaRule && r.media.mediaText.includes('pointer: coarse')) r.media.mediaText = 'all';
    }
  }

  const HIT_AREAS: { cmp: Type<unknown>; html: string }[] = [
    { cmp: NotificationsComponent, html: '<button data-t class="hidden-chip">a</button>' },
    { cmp: MarkNotesEditorComponent, html: '<div class="mn-chips" role="group"><button data-t class="mn-chip">a</button></div>' },
    { cmp: OpeningExplorerComponent, html: '<app-opening-explorer><div class="chips"><button data-t class="chip">2000</button></div></app-opening-explorer>' },
    { cmp: MoveCompareDialogComponent, html: '<app-move-compare-dialog><div class="moves"><button data-t class="mv">e4</button></div></app-move-compare-dialog>' },
    { cmp: TablebasePanelComponent, html: '<app-tablebase-panel><div class="moves"><button data-t class="move">Kd5</button></div></app-tablebase-panel>' },
    { cmp: EndlessConfigComponent, html: '<app-endless-config><div class="theme-presets-chips"><button data-t class="theme-preset-chip">a</button></div></app-endless-config>' },
  ];
  for (const c of HIT_AREAS) {
    it(`Trefferfläche der Pillen bleibt am Touchgerät mit dem dickeren Rahmen 44 px hoch: ${c.cmp.name}`, () => {
      const [pill] = mount(c.cmp, c.html);
      applyCoarsePointer();
      setEinkActive(true);
      expect(getComputedStyle(pill).borderTopWidth).toBe('2px');
      const hit = getComputedStyle(pill, '::after');
      expect(hit.position).toBe('absolute');
      expect(parseFloat(hit.height)).toBeGreaterThanOrEqual(44);
    });
  }

  it('d16-rk-eink-filter-chips-ohne-rahmen: Ergebnis-Pille 1 px schwarz auf Weiß, Kategorie-Chips unberührt', () => {
    const [pill] = mount(MasterGamesComponent, '<app-master-games><span data-t class="result">1–0</span></app-master-games>');
    expect(getComputedStyle(pill).borderTopStyle).toBe('none');
    setEinkActive(true);
    expect(getComputedStyle(pill).borderTopWidth).toBe('1px');
    expect(getComputedStyle(pill).borderTopColor).toBe(BLACK);
    expect(getComputedStyle(pill).backgroundColor).toBe(WHITE);
    cleanup.pop()!();
    const [chip] = mount(NotificationsComponent, '<span data-t class="mat-mdc-chip filter-chip">a</span>');
    expect(getComputedStyle(chip).borderTopStyle).toBe('none');
  });

  it('d16-rk-eink-werkbank-gesperrt-ohne-strichart: gesperrt gestrichelt in #333, bedienbar nicht, Maße gleich', () => {
    const [off, on] = mount(SheetWorkbenchComponent,
      '<app-sheet-workbench><button data-t class="btn-sec" disabled>a</button><button data-t class="btn-sec">a</button></app-sheet-workbench>');
    expect(getComputedStyle(off).outlineStyle).toBe('none');
    setEinkActive(true);
    const cs = getComputedStyle(off);
    expect(cs.outlineStyle).toBe('dashed');
    expect(cs.outlineWidth).toBe('2px');
    expect(cs.outlineColor).toBe(GREY);
    expect(cs.color).toBe(GREY);
    expect(getComputedStyle(on).outlineStyle).toBe('none');
    expect(off.offsetWidth).toBe(on.offsetWidth);
  });

  it('d16-rk-eink-hilfesymbol-blass: das ? deckend, auch im gedämpften Satz ≥ 7:1', () => {
    const [btn] = mount(HelpHintComponent, '<p style="color: rgba(0, 0, 0, 0.55)"><app-help-hint><button data-t class="hh-btn">?</button></app-help-hint></p>');
    expect(textContrast(btn)).toBeLessThan(4.5);
    setEinkActive(true);
    expect(getComputedStyle(btn).opacity).toBe('1');
    expect(textContrast(btn)).toBeGreaterThanOrEqual(7);
  });

  it('d16-rk-eink-umwandlung-schleier: kein Schleier über dem Brett, Auswahl mit Rahmen nach innen', () => {
    const [veil, box] = mount(PromotionPickerComponent,
      '<div data-t class="promotion-backdrop"></div><div data-t class="promotion-choices"><button class="promotion-piece">a</button></div>');
    expect(getComputedStyle(veil).backgroundColor).toBe('rgba(0, 0, 0, 0.35)');
    setEinkActive(true);
    expect(getComputedStyle(veil).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const cs = getComputedStyle(box);
    expect([cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.outlineOffset]).toEqual(['solid', '2px', BLACK, '-2px']);
  });

  it('d16-rk-eink-plaene-kreise-ohne-kontrast: Kreise um Figuren schwarz, nur im Modus', () => {
    const [circle] = mount(null, '<app-plan-setups-view><div class="cg-wrap"><svg class="cg-shapes"><g><circle data-t stroke="#e68f00" r="1"></circle></g></svg></div></app-plan-setups-view>');
    expect(getComputedStyle(circle).stroke).toBe('rgb(230, 143, 0)');
    setEinkActive(true);
    expect(getComputedStyle(circle).stroke).toBe(BLACK);
  });

  const PILLS: { cmp: Type<unknown>; html: string }[] = [
    { cmp: PlanSetupsViewComponent, html: '<app-plan-setups-view><p class="moves"><span data-t class="distinct">d3</span></p></app-plan-setups-view>' },
    { cmp: PlanSpotCardComponent, html: '<app-plan-spot-card><span data-t class="hit">d3</span></app-plan-spot-card>' },
    { cmp: PlanPinTrayComponent, html: '<app-plan-pin-tray><span data-t class="hit">d3</span></app-plan-pin-tray>' },
  ];
  it('d16-rk-eink-plaene-zugpille-blass: Zug-Pillen weiß mit 2-px-Umriss, nur im Modus', () => {
    for (const p of PILLS) {
      setEinkActive(false);
      const [pill] = mount(p.cmp, p.html);
      expect(getComputedStyle(pill).outlineStyle).withContext(p.html).toBe('none');
      setEinkActive(true);
      const cs = getComputedStyle(pill);
      expect([cs.backgroundColor, cs.outlineStyle, cs.outlineWidth, cs.outlineColor]).withContext(p.html).toEqual([WHITE, 'solid', '2px', BLACK]);
      cleanup.pop()!();
    }
  });

  it('d16-rk-eink-gesperrte-ablage-und-schalter-grauton: Ablage frei durchgezogen, gesperrt gestrichelt in #333 und deckend', () => {
    const [free, off, icon] = mount(RepertoireEditComponent, `<app-repertoire-edit><div data-t class="upload-area">a</div>
      <div data-t class="upload-area disabled"><mat-icon data-t>x</mat-icon></div></app-repertoire-edit>`);
    expect(getComputedStyle(free).borderTopStyle).toBe('dashed');
    setEinkActive(true);
    expectFrame(free);
    const cs = getComputedStyle(off);
    expect([cs.borderTopStyle, cs.borderTopWidth, cs.borderTopColor, cs.opacity, cs.color]).toEqual(['dashed', '2px', GREY, '1', GREY]);
    expect(getComputedStyle(icon).color).toBe(GREY);
  });

  it('d16-rk-eink-rueckblick-segmente-hellgrau: offene Abschnitte weiß mit Umriss, gesehene schwarz; die Bühne bleibt', () => {
    const [seen, open, stage] = mount(SlideDeckComponent, `<app-slide-deck><button data-t class="segment seen"></button><button data-t class="segment"></button></app-slide-deck>
      <app-slide-deck class="stage"><button data-t class="segment"></button></app-slide-deck>`);
    const before = (e: HTMLElement) => getComputedStyle(e, '::before');
    const stageBg = before(stage).backgroundColor;
    setEinkActive(true);
    expect(before(seen).backgroundColor).toBe(BLACK);
    expect(before(open).backgroundColor).toBe(WHITE);
    expect([before(open).outlineStyle, before(open).outlineColor]).toEqual(['solid', BLACK]);
    expect(before(stage).outlineStyle).toBe('none');
    expect(before(stage).backgroundColor).toBe(stageBg);
  });

  it('d16-rk-eink-weiterscroll-verlauf: harte Kante statt Verlauf, auch in den Nachbauten der Komponenten', () => {
    mount(null, `<div data-t class="rh-scroll-hint-y">a</div><div data-t class="rh-scroll-hint-x">b</div>
      <div data-t class="mat-mdc-dialog-content rh-scroll-hint">c</div>`);
    const els = mount(BookCommentBlockComponent,
      '<app-book-comment-block><div class="ctx-comment ctx-comment-long"><div data-t class="ctx-comment-text">d</div></div></app-book-comment-block>');
    expect(els.length).toBe(4);
    for (const e of els) expect(getComputedStyle(e).backgroundImage).withContext(name(e)).toContain('radial-gradient');
    setEinkActive(true);
    // Dialoginhalt: die Kante kommt allein von ::before, im Hintergrund blieb am Ende eine Haarlinie stehen.
    const dialog = els.splice(els.findIndex(e => e.classList.contains('mat-mdc-dialog-content')), 1)[0];
    expect(getComputedStyle(dialog).backgroundImage).toBe('none');
    expect(getComputedStyle(dialog, '::before').borderBottom).toBe('4px solid rgb(0, 0, 0)');
    for (const e of els) {
      const cs = getComputedStyle(e);
      expect(cs.backgroundImage).withContext(name(e)).not.toContain('radial-gradient');
      expect(cs.backgroundImage).withContext(name(e)).toContain('linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))');
      expect(cs.backgroundImage).withContext(name(e) + ': Deckfläche weiß').toContain('linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))');
      expect(cs.backgroundAttachment).withContext(name(e)).toMatch(/^local.*scroll$/);
    }
  });

  const LONG = Array.from({ length: 60 }, () => 'Der Springer nimmt dem König zwei Felder.').join(' ');
  const EDGED: { what: string; cmp: Type<unknown> | null; html: (text: string) => string; lines?: number }[] = [
    { what: 'Kommentar einspaltig', cmp: BookCommentBlockComponent, lines: 5,
      html: t => `<app-book-comment-block><div class="ctx-comment ctx-comment-long"><div data-t class="ctx-comment-text"><p>${t}</p></div></div></app-book-comment-block>` },
    { what: 'Kommentar zweispaltig', cmp: BookCommentBlockComponent,
      html: t => `<app-book-comment-block style="--rh-comment-max: 150px"><div class="ctx-comment ctx-comment-long ctx-comment-fit"><div data-t class="ctx-comment-text"><p>${t}</p></div></div></app-book-comment-block>` },
    { what: 'Dialog mit Knöpfen', cmp: null,
      html: t => `<div class="mat-mdc-dialog-container mat-mdc-dialog-container-with-actions"><div data-t class="mat-mdc-dialog-content rh-scroll-hint" style="overflow:auto;max-height:200px;padding:0 24px 6px"><p>${t}</p></div></div>` },
    { what: 'Dialog ohne Knöpfe', cmp: null,
      html: t => `<div class="mat-mdc-dialog-container"><div data-t class="mat-mdc-dialog-content rh-scroll-hint" style="overflow:auto;max-height:200px;padding:0 24px 20px"><p>${t}</p></div></div>` },
  ];
  for (const c of EDGED) {
    it(`d16-rk-eink-loeser-kaesten-haarlinie: die Kante liegt vor dem Text statt hindurch und fehlt am Ende: ${c.what}`, () => {
      const [src] = mount(c.cmp, c.html(LONG));
      setEinkActive(true);
      inFrame(src.closest<HTMLElement>('app-book-comment-block, .mat-mdc-dialog-container')!.parentElement!, 480, root => {
        const box = root.querySelector<HTMLElement>('[data-t]')!;
        const p = box.querySelector('p')!;
        const plain = { height: box.scrollHeight, top: p.getBoundingClientRect().top };
        const view = box.ownerDocument.defaultView!;
        const before = view.getComputedStyle(box, '::before');
        expect(before.position).toBe('sticky');
        const { edge, cover } = realPseudos(box);
        expect(box.scrollHeight).withContext('gleich hoch').toBe(plain.height);
        expect(p.getBoundingClientRect().top).withContext('Text rückt nicht').toBeCloseTo(plain.top, 1);
        const b = () => box.getBoundingClientRect(), e = () => edge.getBoundingClientRect();
        const maxScroll = box.scrollHeight - box.clientHeight;
        expect(maxScroll).toBeGreaterThan(40);
        for (const y of [0, 33, maxScroll - 30]) {
          box.scrollTop = y;
          expect(e().bottom).withContext('Kante am unteren Rand, gerollt ' + y).toBeCloseTo(b().bottom, 0);
          edge.style.pointerEvents = 'auto';
          expect(box.ownerDocument.elementFromPoint(e().left + 20, e().bottom - 2)).withContext('vor dem Text').toBe(edge);
        }
        if (c.lines) {
          box.scrollTop = 0;
          const line = parseFloat(view.getComputedStyle(p).lineHeight);
          expect(Math.abs(e().top - p.getBoundingClientRect().top - c.lines * line)).withContext('zwischen zwei Zeilen').toBeLessThan(1);
        }
        box.scrollTop = maxScroll;
        const k = cover.getBoundingClientRect();
        expect(k.top).withContext('am Ende verdeckt').toBeLessThanOrEqual(e().top + 0.5);
        expect(k.bottom).withContext('am Ende verdeckt').toBeGreaterThanOrEqual(e().bottom - 0.5);
        expect(k.top).withContext('letzte Zeile frei').toBeGreaterThanOrEqual(p.getBoundingClientRect().bottom - 0.5);
      }, 640);
    });
    it(`kurzer Text ohne Kante: ${c.what}`, () => {
      const [src] = mount(c.cmp, c.html('Kurz.'));
      setEinkActive(true);
      inFrame(src.closest<HTMLElement>('app-book-comment-block, .mat-mdc-dialog-container')!.parentElement!, 480, root => {
        const box = root.querySelector<HTMLElement>('[data-t]')!;
        const { edge, cover } = realPseudos(box);
        const [e, k] = [edge, cover].map(x => x.getBoundingClientRect());
        expect(box.scrollHeight).toBe(box.clientHeight);
        expect([k.top, k.bottom]).toEqual([e.top, e.bottom]);
      }, 640);
    });
  }

  // Liegt der Dialoginhalt als Spalte mit `gap`, rückt die Kante den Text sonst nach unten (Melden-Dialog: 20 px).
  const GAPPED: { cmp: Type<unknown>; html: string }[] = [
    { cmp: EbookEditDialogComponent, html: '<app-ebook-edit-dialog><mat-dialog-content data-t style="padding-bottom: 6px" class="mat-mdc-dialog-content rh-scroll-hint"><p>a</p><p>b</p></mat-dialog-content></app-ebook-edit-dialog>' },
    { cmp: WoodpeckerStatsDialogComponent, html: '<app-woodpecker-stats-dialog><mat-dialog-content data-t style="padding-bottom: 6px" class="mat-mdc-dialog-content rh-scroll-hint wpd-content"><p>a</p><p>b</p></mat-dialog-content></app-woodpecker-stats-dialog>' },
  ];
  for (const c of GAPPED) it(`die Kante verschiebt nichts, auch wo der Inhalt ein Flex mit Abstand ist: ${c.cmp.name}`, () => {
    const [box] = mount(c.cmp, c.html);
    expect(getComputedStyle(box).display).toBe('flex');
    const size = () => [box.querySelector('p')!.getBoundingClientRect().top - box.getBoundingClientRect().top, box.scrollHeight];
    const before = size();
    setEinkActive(true);
    expect(size()).toEqual(before);
  });

  const MASKED: { cmp: Type<unknown>; html: string }[] = [
    { cmp: HelpComponent, html: '<app-help><nav data-t class="help-toc more">a</nav></app-help>' },
    { cmp: GameAnalysisDetailComponent, html: '<app-game-analysis-detail><div data-t class="moves more">a</div></app-game-analysis-detail>' },
  ];
  for (const c of MASKED) {
    it(`d16-rk-eink-weiterscroll-verlauf: harte Kante statt weicher Maske: ${c.cmp.name}`, () => {
      const [box] = mount(c.cmp, c.html);
      expect(getComputedStyle(box).maskImage).toContain('linear-gradient');
      setEinkActive(true);
      const cs = getComputedStyle(box);
      expect(cs.maskImage).toBe('none');
      expect(cs.backgroundImage).toContain('linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))');
      expect(cs.backgroundAttachment).toBe('local, scroll');
    });
  }

  it('d16-rk-eink-markierdialog-chips-felder-haarlinie: gewählter Chip weiß mit Innenrahmen statt grün', () => {
    const [chip] = mount(MarkNotesEditorComponent, '<button data-t class="mn-chip on" aria-pressed="true">a</button>');
    setEinkActive(true);
    const cs = getComputedStyle(chip);
    expect(cs.backgroundColor).toBe(WHITE);
    expect(cs.color).toBe(BLACK);
    expect(cs.boxShadow).toContain('inset');
    expect(parseFloat(cs.paddingTop)).toBeGreaterThan(3);
  });

  it('d16-rk-eink-ergebnisreiter-rahmen-nur-um-name: der Innenrahmen liegt an der Reiterfläche, nicht am Namen', () => {
    const [tab, label] = mount(PositionLookupTabsComponent,
      '<div data-t class="plt-tab plt-tab-on"><button data-t class="plt-tab-label" aria-selected="true">Partien</button></div>');
    setEinkActive(true);
    expect(getComputedStyle(tab).boxShadow).toBe('rgb(0, 0, 0) 0px 0px 0px 3px inset');
    expect(getComputedStyle(tab).backgroundColor).toBe(WHITE);
    expect(getComputedStyle(label).boxShadow).toBe('none');
    expect(getComputedStyle(label).fontWeight).toBe('700');
  });

  it('d16-rk-eink-browse-gewaehlte-linie(-ohne-rahmen): die ganze Zeile trägt den 3-px-Innenrahmen', () => {
    const [row, item, other] = mount(CourseBrowseComponent, `<app-course-browse><div data-t class="line-row active">
      <button data-t class="line-item" aria-current="true">a</button></div><div data-t class="line-row">b</div></app-course-browse>`);
    expect(getComputedStyle(row).boxShadow).toBe('none');
    setEinkActive(true);
    expect(getComputedStyle(row).boxShadow).toBe('rgb(0, 0, 0) 0px 0px 0px 3px inset');
    expect(getComputedStyle(row).backgroundColor).toBe(WHITE);
    expect(getComputedStyle(item).fontWeight).toBe('700');
    expect(getComputedStyle(other).boxShadow).toBe('none');
  });

  it('d16-rk-eink-browse-zeilenknoepfe-blass / -browse-liste-blass: Knöpfe und Liniennummer deckend, Trennlinie schwarz', () => {
    const els = mount(CourseBrowseComponent, `<app-course-browse><div class="chapter-head">x</div><button class="chapter-head chapter-toggle">k</button>
      <button data-t class="line-action">♡</button><span data-t class="line-idx">1</span><span data-t class="info-badge">i</span></app-course-browse>`);
    setEinkActive(true);
    for (const e of els) {
      expect(getComputedStyle(e).opacity).withContext(name(e)).toBe('1');
      expect(textContrast(e)).withContext(name(e)).toBeGreaterThanOrEqual(7);
    }
    expect(getComputedStyle(document.querySelector('.chapter-toggle')!).borderTopColor).toBe(BLACK);
  });

  it('d16-rk-eink-kalk-kopfleiste-ohne-rahmen: Innenrahmen auf Weiß, Höhe unverändert', () => {
    const [bar] = mount(CalculationComponent, '<div data-t class="calc-bar">a</div>');
    const before = bar.offsetHeight;
    expect(getComputedStyle(bar).boxShadow).toBe('none');
    setEinkActive(true);
    expect(getComputedStyle(bar).boxShadow).toBe('rgb(0, 0, 0) 0px 0px 0px 2px inset');
    expect(getComputedStyle(bar).backgroundColor).toBe(WHITE);
    expect(bar.offsetHeight).toBe(before);
  });

  it('d16-rk-eink-blaetterknopf-graue-flaeche / -partie-blaettertasten-graue-flaeche: bedienbar durchgezogen, gesperrt gestrichelt, beide weiß', () => {
    const [prev, next] = mount(SharedGameComponent, `<app-shared-game><div class="board-section"><div class="nav">
      <button data-t class="mat-mdc-icon-button nav-prev" disabled>a</button><button data-t class="mat-mdc-icon-button nav-next">b</button></div></div></app-shared-game>`);
    const width = next.offsetWidth;
    setEinkActive(true);
    const [p, n] = [getComputedStyle(prev), getComputedStyle(next)];
    expect(p.backgroundColor).toBe(WHITE);
    expect(n.backgroundColor).toBe(WHITE);
    expect(p.outlineStyle).toBe('dashed');
    expect(n.outlineStyle).toBe('solid');
    expect(n.outlineWidth).toBe('2px');
    expect(n.outlineColor).toBe(BLACK);
    expect(next.offsetWidth).toBe(width);
    next.focus({ focusVisible: true } as FocusOptions);
    expect(n.outlineWidth).toBe('3px');
  });

  it('d16-rk-eink-menue-fokusrahmen-abgeschnitten: Fokusrahmen am Menüeintrag liegt innen', () => {
    const [item] = mount(null, '<button data-t class="mat-mdc-menu-item">Profil</button>');
    setEinkActive(true);
    item.focus({ focusVisible: true } as FocusOptions);
    expect(getComputedStyle(item).outlineWidth).toBe('3px');
    expect(getComputedStyle(item).outlineOffset).toBe('-3px');
  });

  const SECONDARY: { id: string; cmp: Type<unknown> | null; html: string }[] = [
    { id: 'd16-rk-eink-kurse-nebentexte-grau (Kurskarte)', cmp: CourseCardComponent,
      html: `<app-course-card><div class="mat-mdc-card"><span data-t class="overview-card-meta">a</span></div><span data-t class="progress-label">b</span>
        <button data-t class="chapters-toggle">c</button><span data-t class="chapter-label">d<span data-t class="chapter-info-count">e</span></span></app-course-card>` },
    { id: 'd16-rk-eink-kurse-nebentexte-grau (Kursseite)', cmp: CourseDetailComponent,
      html: '<app-course-detail><p data-t class="progress-note">a</p><dl class="meta"><div><dt data-t>b</dt><dd>c</dd></div></dl></app-course-detail>' },
    { id: 'd16-rk-eink-kurse-nebentexte-grau (Kapitelzeile)', cmp: ChapterRowComponent,
      html: '<app-chapter-row><div class="chapter-row"><span data-t class="chapter-counts">a</span></div></app-chapter-row>' },
    { id: 'd16-rk-eink-kurse-nebentexte-grau (Katalog)', cmp: CatalogComponent,
      html: '<app-catalog><div class="item-row"><span data-t class="item-video">a</span><span data-t class="item-owner">b</span></div></app-catalog>' },
    { id: 'd16-rk-eink-ebook-filterchips-haarlinie (Trefferzahl)', cmp: EbookFilterPanelComponent,
      html: '<button class="eb-chip">a <span data-t class="eb-chip-count">3</span></button>' },
    { id: 'd16-rk-eink-leerzustand-nebentext-grau (Leerzustand)', cmp: null, html: '<div data-t class="empty-state">a</div>' },
    { id: 'd16-rk-eink-leerzustand-nebentext-grau (Revanche)', cmp: FriendRevengeComponent,
      html: '<app-friend-revenge><p data-t class="hint">a</p><span data-t class="themes">b</span><span data-t class="fail">c</span></app-friend-revenge>' },
    { id: 'd16-rk-eink-leerzustand-nebentext-grau (Freunde)', cmp: FriendsComponent,
      html: `<app-friends><span data-t class="chess-identities">a</span><span data-t class="themes">b</span><span data-t class="when">c</span>
        <span data-t class="status">d</span></app-friends>` },
  ];
  for (const c of SECONDARY) {
    it(`${c.id}: Nebentext deckend in #333, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      expect(els.length).toBeGreaterThan(0);
      const faded = (e: HTMLElement) => getComputedStyle(e).color !== GREY || getComputedStyle(e).opacity !== '1';
      for (const e of els) expect(faded(e)).withContext(name(e)).toBeTrue();
      setEinkActive(true);
      for (const e of els) {
        expect(getComputedStyle(e).color).withContext(name(e)).toBe(GREY);
        expect(getComputedStyle(e).opacity).withContext(name(e)).toBe('1');
      }
    });
  }
});
