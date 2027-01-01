import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { PositionSetupComponent } from './position-setup.component';
import { useRealTranslations } from '../../testing/real-translations';
import { inFrame } from '../../testing/phone-frame';
import { contrast, mountWithComponentStyles, parseColor, setDarkTheme } from '../../testing/contrast';

describe('PositionSetupComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [PositionSetupComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PositionSetupComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('sagt in der App-Sprache, was fehlt, statt der englischen Meldung von chess.js', async () => {
    await TestBed.configureTestingModule({
      imports: [PositionSetupComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const apply = (fen: string) => {
      const c = TestBed.createComponent(PositionSetupComponent).componentInstance;
      const sent: string[] = [];
      c.apply.subscribe(f => sent.push(f));
      (c as unknown as { ground: unknown }).ground = { getFen: () => fen, destroy: () => undefined };
      c.applyPosition();
      return { error: c.error, sent: sent.length };
    };
    expect(apply('8/8/8/8/8/8/8/8')).toEqual({ error: 'analysis.setup.needKings', sent: 0 });
    expect(apply('4k3/8/8/8/8/8/8/P3K3')).toEqual({ error: 'analysis.setup.pawnsOnEdge', sent: 0 });
    expect(apply('4k3/8/8/8/8/8/8/K3R3')).toEqual({ error: 'analysis.setup.wrongSideInCheck', sent: 0 });
    expect(apply('4k3/8/8/8/8/8/P7/4K3')).toEqual({ error: '', sent: 1 });
  });

  it('d7: „Brett leeren“/„Grundstellung“ stehen beschriftet im ⋮ statt als lose ✕; hideActions blendet die Knopfzeile aus', async () => {
    await TestBed.configureTestingModule({
      imports: [PositionSetupComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(PositionSetupComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toolIcons = Array.from(el.querySelectorAll('.ps-tools mat-icon')).map(i => i.textContent?.trim());
    expect(toolIcons).not.toContain('clear');
    expect(toolIcons).toContain('more_vert');
    expect(el.querySelector('.ps-actions')).withContext('Knopfzeile ohne hideActions').toBeTruthy();
    (el.querySelector('.ps-more') as HTMLElement).click();
    fixture.detectChanges();
    const clear = document.querySelector('.cdk-overlay-container .ps-clear') as HTMLElement;
    expect(clear?.textContent).toContain('analysis.setup.clear');
    expect(clear.querySelector('mat-icon')?.textContent?.trim()).toBe('layers_clear');
    expect(document.querySelector('.cdk-overlay-container .ps-startpos')?.textContent).toContain('analysis.setup.startpos');
    clear.click();
    fixture.componentRef.setInput('hideActions', true);
    fixture.detectChanges();
    expect(el.querySelector('.ps-actions')).toBeNull();
  });

  it('mit der Brettgröße des Analysebretts (Fensterhöhe) bleibt „Übernehmen“ bei 768 px Höhe über der Falz', async () => {
    await TestBed.configureTestingModule({
      imports: [PositionSetupComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(PositionSetupComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.style.setProperty('--ps-board-size', 'min(100%, max(20rem, calc((100vh - 17rem) * .75)))');
    el.style.setProperty('--ps-tools-size', 'var(--ps-board-size)');
    el.style.display = 'block';
    document.body.appendChild(el);
    try {
      inFrame(el, 1366, root => {
        root.style.width = '560px';
        const top = root.getBoundingClientRect().top;
        const actions = root.querySelector('.ps-actions')!.getBoundingClientRect();
        expect(root.querySelector('.ps-board-wrap')!.getBoundingClientRect().width).toBeCloseTo(372, 0);
        // Über dem Editor stehen 132 px (Kopfleiste, Überschrift).
        expect(132 + actions.bottom - top).toBeLessThanOrEqual(768);
        // Werkzeugzeile und Knöpfe stehen an den Kanten des Bretts, die Werkzeugzeile einzeilig.
        const board = root.querySelector('.ps-board')!.getBoundingClientRect();
        for (const sel of ['.ps-spares', '.ps-tools', '.ps-actions']) {
          const r = root.querySelector(sel)!.getBoundingClientRect();
          expect(r.left).withContext(sel).toBeCloseTo(board.left, 0);
          expect(r.right).withContext(sel).toBeCloseTo(board.right, 0);
        }
        expect(root.querySelector('.ps-actions button')!.getBoundingClientRect().left).toBeCloseTo(board.left, 0);
        expect(root.querySelector('.ps-tools')!.getBoundingClientRect().height).toBeLessThanOrEqual(56);
      }, 768);
    } finally { el.remove(); }
  });

  it('rastet ein: Brett und Figurenleisten an denselben Kanten, mittig; unter 300 px kleine Koordinaten, auf E-Ink unter 340 px keine', async () => {
    await TestBed.configureTestingModule({
      imports: [PositionSetupComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(PositionSetupComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display:block;width:366px';
    document.body.appendChild(el);
    try {
      fixture.detectChanges();
      for (const [room, drawn] of [[366, 360], [372, 368], [400, 400], [344, 344], [339, 336], [306, 304], [300, 296], [210, 208]]) {
        el.style.width = `${room}px`;
        await new Promise(r => setTimeout(r, 80));
        const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
        const host = el.getBoundingClientRect(), board = box('cg-container');
        expect(board.width).withContext(`${room} px`).toBeCloseTo(drawn, 1);
        expect(Math.abs((board.left - host.left) - (host.right - board.right))).withContext(`${room} px mittig`).toBeLessThanOrEqual(0.5);
        for (const sel of ['.ps-board', '.ps-spares', '.ps-tools', '.ps-actions']) {
          expect(Math.abs(box(sel).left - board.left)).withContext(`${room} px ${sel} links`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(box(sel).right - board.right)).withContext(`${room} px ${sel} rechts`).toBeLessThanOrEqual(0.5);
        }
        expect(el.querySelector('.cg-wrap')!.classList.contains('cg-small')).withContext(`${room} px`).toBe(drawn < 300);
        document.documentElement.classList.add('eink');
        expect(getComputedStyle(el.querySelector('coords')!).display === 'none').withContext(`${room} px E-Ink`).toBe(drawn < 340);
        document.documentElement.classList.remove('eink');
      }
    } finally { document.documentElement.classList.remove('eink'); el.remove(); }
  });

  for (const dark of [true, false]) {
    it(`Figurenleiste trägt schwarze und weiße Figuren: deckende Fläche mit mind. 3:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      const dispose = mountWithComponentStyles(PositionSetupComponent, '<div class="ps-spares"><div class="sp"></div></div>');
      try {
        const bg = parseColor(getComputedStyle(document.querySelector('.ps-spares')!).backgroundColor);
        expect(bg[3]).toBe(1);
        expect(contrast([0, 0, 0, 1], bg)).toBeGreaterThanOrEqual(3);
        expect(contrast([255, 255, 255, 1], bg)).toBeGreaterThanOrEqual(3);
      } finally { dispose(); setDarkTheme(was); }
    });
  }

  // d8-rk-stellung-korrigieren-mobil-symbolzeile [d7 nicht behoben]: im Handy-Dialog bleiben ≈ 318 px — Papierkorb,
  // „Weiß | Schwarz“, Drehen und ⋮ stehen in EINER Zeile (Kurztexte), breit bleiben die Langtexte.
  for (const lang of ['de', 'en', 'hr', 'hu']) {
    it(`d8 (${lang}): Werkzeugzeile bricht bei 318 px nicht um, Langtext als aria-label`, async () => {
      await TestBed.configureTestingModule({
        imports: [PositionSetupComponent],
        providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: lang })],
      }).compileComponents();
      const res = await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`));
      const tr = TestBed.inject(TranslateService);
      tr.setTranslation(lang, await res.json());
      tr.use(lang);
      const fixture = TestBed.createComponent(PositionSetupComponent);
      const el = fixture.nativeElement as HTMLElement;
      el.style.display = 'block';
      el.style.width = '318px';
      document.body.appendChild(el);
      try {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const items = Array.from(el.querySelectorAll<HTMLElement>('.ps-tools > button, .ps-tools > mat-button-toggle-group'));
        expect(items.length).toBe(4);
        const tops = items.map(i => i.getBoundingClientRect().top);
        expect(Math.max(...tops) - Math.min(...tops)).withContext(`Zeilen-Oberkanten ${tops.join(', ')}`).toBeLessThan(8);
        const toggles = Array.from(el.querySelectorAll<HTMLElement>('mat-button-toggle'));
        expect(toggles[0].querySelector<HTMLElement>('.ps-short')!.offsetWidth).toBeGreaterThan(0);
        expect(toggles[0].querySelector<HTMLElement>('.ps-long')!.offsetWidth).toBe(0);
        expect(toggles[0].querySelector('button')!.getAttribute('aria-label')).toBe(tr.instant('common.whiteToMove'));
        expect(toggles[1].querySelector('button')!.getAttribute('aria-label')).toBe(tr.instant('common.blackToMove'));

        el.style.width = '520px';
        await new Promise(r => requestAnimationFrame(() => r(null)));
        expect(toggles[0].querySelector<HTMLElement>('.ps-long')!.offsetWidth).withContext('breit: Langtext').toBeGreaterThan(0);
        expect(toggles[0].querySelector<HTMLElement>('.ps-short')!.offsetWidth).toBe(0);
      } finally {
        el.remove();
      }
    });
  }
});
