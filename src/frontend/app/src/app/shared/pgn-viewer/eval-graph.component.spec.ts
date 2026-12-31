import { TestBed } from '@angular/core/testing';
import { EvalGraphComponent, EvalGraphMark } from './eval-graph.component';

/** Der Prozentwert in „clamp(inset, 80%, …)“. */
const percent = (css: string) => parseFloat(/, ?([\d.]+)%/.exec(css)![1]);

describe('EvalGraphComponent', () => {
  function setup(series: (number | null)[], opts: { marks?: EvalGraphMark[]; currentIndex?: number } = {}) {
    TestBed.configureTestingModule({ imports: [EvalGraphComponent] });
    const fixture = TestBed.createComponent(EvalGraphComponent);
    fixture.componentRef.setInput('series', series);
    if (opts.marks) fixture.componentRef.setInput('marks', opts.marks);
    if (opts.currentIndex !== undefined) fixture.componentRef.setInput('currentIndex', opts.currentIndex);
    (fixture.nativeElement as HTMLElement).style.width = '400px';
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const lines = () => Array.from(el.querySelectorAll('polyline.line'))
      .map(l => (l.getAttribute('points') ?? '').split(' ').filter(Boolean));
    return { fixture, el, lines };
  }

  it('läuft durch jede gerechnete Stellung, Start bis Endstellung über die ganze Breite — dazwischen geglättet', () => {
    const { lines } = setup([50, 60, 40, 55]);
    expect(lines().length).toBe(1);
    const pts = lines()[0];
    expect(pts[0]).toBe('0,50');
    expect(pts[pts.length - 1]).toBe('1000,45');
    for (const p of ['333.33,40', '666.67,60']) expect(pts).toContain(p);
    expect(pts.length).toBe(3 * 8 + 1);   // 8 Zwischenschritte je Zug
  });

  // Gewünscht 2026-09-24: „extremst kantig" — geglättet, aber ohne eine Bewertung zu zeichnen, die keine Stellung hatte.
  it('geglättet ohne Überschwingen: zwischen zwei Stellungen bleibt die Kurve in deren Wertebereich', () => {
    const series = [50, 90, 90, 10, 55];
    const { lines } = setup(series);
    const ys = lines()[0].map(p => 100 - Number(p.split(',')[1]));   // zurück in „Höhe"
    for (let i = 0; i < series.length - 1; i++) {
      const lo = Math.min(series[i], series[i + 1]);
      const hi = Math.max(series[i], series[i + 1]);
      for (const y of ys.slice(i * 8, i * 8 + 9)) {
        expect(y).toBeGreaterThanOrEqual(lo - 1e-9);
        expect(y).toBeLessThanOrEqual(hi + 1e-9);
      }
    }
  });

  it('eine Lücke bricht die Linie, statt sie zu überbrücken', () => {
    const { lines } = setup([50, 60, null, 55, 45]);
    expect(lines().length).toBe(2);
    expect(lines()[0]).toEqual(['0,50', '250,40']);
    expect(lines()[1]).toEqual(['750,45', '1000,55']);
  });

  it('ein einzelner Punkt zwischen zwei Lücken wird als Punkt gezeigt, nicht als Linie', () => {
    const { el, lines } = setup([null, 60, null]);
    expect(lines().length).toBe(0);
    expect(el.querySelectorAll('.dot.lone').length).toBe(1);
  });

  it('Fläche: oberhalb der Mittellinie hell, unterhalb dunkel — geteilt am Schnittpunkt', () => {
    const { el } = setup([50, 70, 30]);
    const white = el.querySelector('polygon.area-white')!.getAttribute('points')!;
    const black = el.querySelector('polygon.area-black')!.getAttribute('points')!;
    // Weiß vorn bei Stellung 1 (70 % → y 30); zwischen 1 und 2 schneidet die Kurve die Mitte.
    expect(white).toContain('500,30');
    expect(white).not.toContain('1000,70');
    expect(black).toContain('1000,70');
    expect(black).not.toContain('500,30');
    const crossings = white.split(' ').map(p => p.split(',').map(Number)).filter(([x, y]) => y === 50 && x > 500 && x < 1000);
    expect(crossings.length).toBeGreaterThan(0);
  });

  it('Fehler und grobe Fehler als Punkt auf der Stellung NACH dem Zug', () => {
    const { el } = setup([50, 60, 20, 25], {
      marks: [{ ply: 1, kind: 'blunder', color: '#ca3431' }, { ply: 2, kind: 'mistake', color: '#e58f2a' }],
    });
    const blunder = el.querySelector('.dot.blunder') as HTMLElement;
    expect(blunder).not.toBeNull();
    expect(percent(blunder.style.left)).toBeCloseTo(66.667, 2);   // Stellung 2 von 3
    expect(percent(blunder.style.top)).toBe(80);                    // 100 − 20 %
    expect(el.querySelectorAll('.dot.mistake').length).toBe(1);
  });

  const edgeMarks: EvalGraphMark[] = [
    { ply: 0, kind: 'great', color: '#5b8fd6', symbol: '!' }, { ply: 1, kind: 'blunder', color: '#ca3431', symbol: '??' }];

  function expectInside(el: HTMLElement): void {
    const g = el.querySelector('.graph')!.getBoundingClientRect();
    const dots = Array.from(el.querySelectorAll('.dot'));
    expect(dots.length).toBe(2);
    for (const d of dots) {
      const r = d.getBoundingClientRect();
      expect(r.top).toBeGreaterThanOrEqual(g.top);
      expect(r.bottom).toBeLessThanOrEqual(g.bottom);
      expect(r.right).toBeLessThanOrEqual(g.right);
    }
  }

  it('Marken am oberen und unteren Anschlag liegen ganz in der Kurve (d15)', () => {
    const { el } = setup([50, 100, 0], { marks: edgeMarks });
    expectInside(el);
    expect(getComputedStyle(el.querySelector('.dot.blunder .symbol')!).display).toBe('none');
  });

  it('E-Ink: die Marke zeigt ihr Zeichen, weiß mit schwarzem Rand (d15)', () => {
    document.documentElement.classList.add('eink');
    try {
      const { el } = setup([50, 100, 0], { marks: edgeMarks });
      const dot = el.querySelector('.dot.blunder')!;
      expect(dot.textContent).toBe('??');
      expect(getComputedStyle(dot.querySelector('.symbol')!).display).not.toBe('none');
      expect(getComputedStyle(dot).backgroundColor).toBe('rgb(255, 255, 255)');
      expect(getComputedStyle(dot).borderTopColor).toBe('rgb(0, 0, 0)');
      expectInside(el);
    } finally { document.documentElement.classList.remove('eink'); }
  });

  it('kein Punkt auf einer Lücke', () => {
    const { el } = setup([50, 60, null], { marks: [{ ply: 1, kind: 'blunder', color: '#ca3431' }] });
    expect(el.querySelector('.dot.blunder')).toBeNull();
  });

  it('Brilliant, Great und Miss bekommen ihren Punkt — in der Farbe, die der Aufrufer mitgibt', () => {
    const { el } = setup([50, 60, 40, 55, 45], {
      marks: [
        { ply: 0, kind: 'brilliant', color: '#26c2a3' },
        { ply: 1, kind: 'great', color: '#5b8fd6' },
        { ply: 2, kind: 'miss', color: '#ee6b55' },
      ],
    });
    expect((el.querySelector('.dot.brilliant') as HTMLElement).style.backgroundColor).toBe('rgb(38, 194, 163)');
    expect((el.querySelector('.dot.great') as HTMLElement).style.backgroundColor).toBe('rgb(91, 143, 214)');
    expect((el.querySelector('.dot.miss') as HTMLElement).style.backgroundColor).toBe('rgb(238, 107, 85)');
    expect(percent((el.querySelector('.dot.great') as HTMLElement).style.left)).toBe(50);   // Stellung 2 von 4
  });

  it('Marke am aktuellen Zug (−1 = Startstellung ganz links)', () => {
    const { fixture, el } = setup([50, 60, 40, 55, 45], { currentIndex: 1 });
    expect(el.querySelector('line.cursor')!.getAttribute('x1')).toBe('500');
    fixture.componentRef.setInput('currentIndex', -1);
    fixture.detectChanges();
    expect(el.querySelector('line.cursor')!.getAttribute('x1')).toBe('0');
  });

  it('Klick springt zum nächstgelegenen Zug; links der ersten Marke ist die Startstellung (−1)', () => {
    const { fixture, el } = setup([50, 60, 40, 55, 45]);   // 4 Züge
    const emitted: number[] = [];
    fixture.componentInstance.moveClicked.subscribe(i => emitted.push(i));
    const graph = el.querySelector('.graph') as HTMLElement;
    const rect = el.getBoundingClientRect();
    const clickAt = (fraction: number) =>
      graph.dispatchEvent(new MouseEvent('click', { clientX: rect.left + fraction * rect.width, bubbles: true }));

    clickAt(0.05);   // nahe Stellung 0
    clickAt(0.3);    // Stellung 1 = nach Zug 0
    clickAt(1);      // Endstellung = nach Zug 3
    expect(emitted).toEqual([-1, 0, 3]);
  });

  it('ohne Züge: keine Marke, Klick tut nichts', () => {
    const { fixture, el } = setup([50]);
    const emitted: number[] = [];
    fixture.componentInstance.moveClicked.subscribe(i => emitted.push(i));
    (el.querySelector('.graph') as HTMLElement).click();
    expect(el.querySelector('line.cursor')).toBeNull();
    expect(emitted).toEqual([]);
  });
});
