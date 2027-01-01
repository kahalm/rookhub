import { RepertoireTrainerComponent } from './repertoire-trainer.component';

/**
 * Kopfleiste des Trainers zwischen Handy und Tablet quer (Sichtprüfung der 0.996.0, behoben in 0.999.1): bei
 * 600–768 px passen Zurück, Name, Moduswahl, Reihenfolge-Knopf und ⋮ nicht in eine Zeile — der Name (flex 1,
 * min-width 0) gab allen Platz ab und stand als „S…“ da (gemessen bei 620 px: 28 px für den Namen). Dort gehen
 * Reihenfolge-Knopf und ⋮ gemeinsam in eine zweite Zeile. Karma läuft 1 400 px breit, deshalb in einem iframe mit
 * ECHTER Breite (Muster `shared/navbar/nav-edge.spec.ts`) und mit den kompilierten Komponentenstilen; die
 * Bedienelemente sind Platzhalter in den am Build gemessenen Größen.
 */
describe('RepertoireTrainerComponent Kopfleiste bei 600–768 px', () => {
  let frame: HTMLIFrameElement | undefined;
  afterEach(() => { frame?.remove(); frame = undefined; });

  const SCOPE = 'rt';
  function componentCss(): string {
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%COMP%/g, SCOPE).replace(/%NS%/g, '');
    const leftover = /%[A-Z_]+%/.exec(css);
    if (leftover) throw new Error(`Platzhalter ${leftover[0]} im Stiltext nicht aufgelöst`);
    return css;
  }

  type Parts = { order?: boolean; more?: 'normal' | 'solo' | false };

  /** Die Leiste wie im Trainer: Zurück (98 px, bis 768 px nur der Pfeil mit 44 px), Name, Moduswahl (152 px), Reihenfolge-Knopf (229 px = längste deutsche
   *  Beschriftung), ⋮ (40 px). */
  async function render(width: number, parts: Parts = {}): Promise<Document> {
    const { order = true, more = 'normal' } = parts;
    frame?.remove();
    frame = document.createElement('iframe');
    frame.style.width = `${width}px`;
    frame.style.height = '400px';
    frame.style.border = '0';
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const loaded = new Promise(r => frame!.addEventListener('load', r, { once: true }));
    // `.stub` steht VOR den Komponentenstilen und ist schwächer als jede ihrer Regeln (die Moduswahl bekommt am Handy
    // ihr `flex: 1 1 100%`, das ⋮ sein `margin-left: auto`) — die Platzhalter geben nur Größe und „schrumpft nicht“ vor.
    doc.open();
    doc.write(`<!doctype html><html><head><style>
        :root { --page-max-width: 1240px; } body { margin: 0; } * { box-sizing: border-box; }
        .stub { display: block; flex: none; border: 0; padding: 0; }
        ${componentCss()}
      </style></head><body><div class="trainer"><div class="bar" id="bar">
        <a class="stub" id="back" style="width:${width <= 768 ? 44 : 98}px;height:40px"></a>
        <span class="title" id="title"><span class="rep-name" id="name">Schwarz: Caro-Kann (ui-sweep)</span></span>
        <div class="stub mode-toggle" id="mode" style="min-width:152px;height:42px"></div>
        ${order ? '<button class="stub order-btn" id="order" style="width:229px;height:40px"></button>' : ''}
        ${more ? `<button class="stub more${more === 'solo' ? ' more-solo' : ''}" id="more" style="width:40px;height:40px"></button>` : ''}
      </div></div></body></html>`);
    doc.close();
    await loaded;
    doc.querySelectorAll('body *').forEach(e => e.setAttribute(`_ngcontent-${SCOPE}`, ''));
    return doc;
  }

  const rect = (doc: Document, id: string) => doc.getElementById(id)!.getBoundingClientRect();
  const middle = (r: DOMRect) => r.top + r.height / 2;

  for (const width of [600, 620, 700, 768]) {
    it(`${width} px: Reihenfolge-Knopf und ⋮ stehen gemeinsam in der zweiten Zeile, der Name behält die erste`, async () => {
      const doc = await render(width);
      const [bar, title, mode, order, more] = ['bar', 'title', 'mode', 'order', 'more'].map(id => rect(doc, id));

      // erste Zeile: Zurück, Name, Moduswahl — der Name füllt, was übrig ist (statt auf „S…“ zu schrumpfen)
      expect(Math.abs(middle(title) - middle(mode))).withContext('Name und Moduswahl in einer Zeile').toBeLessThanOrEqual(2);
      expect(title.width).withContext('Platz für den Namen').toBeGreaterThanOrEqual(bar.width - 44 - 152 - 2 * 12 - 1);
      expect(title.width).withContext('vorher blieben dem Namen hier 28–190 px').toBeGreaterThan(250);
      // zweite Zeile: Knopf links, ⋮ rechts — beide zusammen, keiner allein
      expect(order.top).withContext('Knopf unter der ersten Zeile').toBeGreaterThanOrEqual(mode.bottom);
      expect(Math.abs(middle(order) - middle(more))).withContext('Knopf und ⋮ in einer Zeile').toBeLessThanOrEqual(1);
      expect(Math.abs(order.left - bar.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(more.right - bar.right)).toBeLessThanOrEqual(1);
      // die Umbruch-Leerzeile hat keine Höhe: Abstand wie am Handy (8 px), nicht doppelt
      expect(Math.round(order.top - mode.bottom)).withContext('Zeilenabstand').toBe(8);
      expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth);
    });
  }

  for (const width of [769, 900, 1240]) {
    it(`${width} px: alles in einer Zeile (wie bisher)`, async () => {
      const doc = await render(width);
      const [bar, title, mode, order, more] = ['bar', 'title', 'mode', 'order', 'more'].map(id => rect(doc, id));
      for (const r of [title, order, more]) expect(Math.abs(middle(r) - middle(mode))).toBeLessThanOrEqual(2);
      expect(bar.height).toBeLessThanOrEqual(44);
      expect(more.left).toBeGreaterThan(order.right);
      expect(title.width).withContext('Name bei ' + width).toBeGreaterThanOrEqual(140);
    });
  }

  it('700 px, Leerzustand/Gegner-Sitzung (kein Knopf, ⋮ mit more-solo): eine Zeile, keine leere zweite', async () => {
    const doc = await render(700, { order: false, more: 'solo' });
    const [bar, mode, more] = ['bar', 'mode', 'more'].map(id => rect(doc, id));
    expect(Math.abs(middle(more) - middle(mode))).toBeLessThanOrEqual(2);
    expect(bar.height).withContext('keine Leerzeile').toBeLessThanOrEqual(44);
  });

  it('700 px, während des ersten Ladens (Knopf noch nicht da): das ⋮ steht schon rechts in der zweiten Zeile — kein Sprung, wenn der Knopf kommt', async () => {
    const loading = await render(700, { order: false });
    const moreLoading = rect(loading, 'more');
    const modeLoading = rect(loading, 'mode');
    expect(moreLoading.top).toBeGreaterThanOrEqual(modeLoading.bottom);
    const loadedDoc = await render(700);
    const moreLoaded = rect(loadedDoc, 'more');
    expect(Math.round(moreLoading.left)).toBe(Math.round(moreLoaded.left));
    expect(Math.round(moreLoading.top)).toBe(Math.round(moreLoaded.top));
  });

  it('700 px, offline (weder Knopf noch ⋮): eine Zeile', async () => {
    const doc = await render(700, { order: false, more: false });
    expect(rect(doc, 'bar').height).toBeLessThanOrEqual(44);
  });

  it('390 px (Handy): ⋮ in der Titelzeile, Moduswahl darunter, der Reihenfolge-Knopf steht im ⋮', async () => {
    const doc = await render(390);
    const [bar, title, mode, order, more] = ['bar', 'title', 'mode', 'order', 'more'].map(id => rect(doc, id));
    expect(mode.top).toBeGreaterThanOrEqual(title.bottom - 1);
    expect(order.height).withContext('nicht in der Leiste').toBe(0);
    expect(Math.abs(middle(title) - middle(more))).toBeLessThanOrEqual(1);
    expect(Math.abs(more.right - bar.right)).toBeLessThanOrEqual(1);
    expect(Math.round(bar.bottom - mode.bottom)).withContext('keine dritte Zeile').toBe(0);
  });
});

/** Aufbau wie die Brettansicht: der Inhalt der Spalte ändert weder Brett noch Aufgabe, nur der Text rollt. */
describe('RepertoireTrainerComponent Aufbau neben dem Brett', () => {
  let frame: HTMLIFrameElement | undefined;
  afterEach(() => { frame?.remove(); frame = undefined; });

  interface Options { absaetze?: number; zwei?: boolean; aufgabe?: number; voll?: boolean; hand?: number }
  async function render(width: number, height: number, { absaetze = 1, zwei = false, aufgabe = 40, voll = false, hand = 0 }: Options = {}): Promise<Document> {
    frame?.remove();
    frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
    document.body.appendChild(frame);
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%COMP%/g, 'rt').replace(/%NS%/g, '');
    const doc = frame.contentDocument!;
    const loaded = new Promise(r => frame!.addEventListener('load', r, { once: true }));
    // Im Browser liegen Kopf der App (64 px) und Fuß (28 px) darum, im Vollbild nicht.
    doc.open();
    doc.write(`<!doctype html><html><head><style>
        :root { --page-max-width: 1240px; } body { margin: 0; } app-puzzle-board, app-variation-board i { display: block; aspect-ratio: 1; margin-top: 24px; } app-note-line { height: 44px; }
        ${css}
      </style></head><body class="${voll ? 'app-fullscreen' : ''}"><div style="height:${voll ? 0 : 64}px"></div>
      <div _nghost-rt class="${zwei ? 'two-boards' : ''} ${hand ? 'hand' : ''}" style="--hand:${hand}px"><div class="trainer in-line"><div class="bar" style="height:${voll ? 0 : 42}px;margin-bottom:${voll ? 0 : 12}px"></div><div class="play">
        <div class="board-col"><div class="boards ${zwei ? 'beside' : ''}"><div class="board-wrap"><app-puzzle-board id="brett"></app-puzzle-board></div>${zwei ? '<app-variation-board><i id="zweites"></i></app-variation-board>' : ''}</div>
          <div class="board-nav" id="leiste" style="height:44px"></div><app-note-line id="zeile" style="display:${voll ? 'none' : 'block'}"></app-note-line></div>
        <div class="side" id="spalte"><div class="side-task"><div class="comment-hold"><button id="weiter" style="height:${aufgabe}px">Weiter</button></div></div>
          <div class="learn-text"><div style="height:44px;flex:none"></div><div class="text-box" id="text">${'<p>Ein langer Absatz zum Zug, der über mehrere Zeilen geht und Platz braucht.</p>'.repeat(absaetze)}</div></div></div>
      </div></div></div></body></html>`);
    doc.close();
    await loaded;
    doc.querySelectorAll('[_nghost-rt] *').forEach(e => e.setAttribute('_ngcontent-rt', ''));
    return doc;
  }
  const rect = (doc: Document, id: string) => doc.getElementById(id)!.getBoundingClientRect();
  const overflow = (doc: Document) => doc.documentElement.scrollWidth - doc.documentElement.clientWidth;

  for (const [w, h] of [[1000, 800], [1288, 724], [1920, 945], [2560, 1300]]) for (const zwei of [false, true]) {
    it(`${w} × ${h}, ${zwei ? 'zwei Bretter' : 'ein Brett'}: Brett und Aufgabe bleiben stehen, egal was in der Spalte steht; nur der Text rollt`, async () => {
      const kurz = await render(w, h, { zwei }), vorher = ['brett', 'weiter', 'spalte'].map(id => { const r = rect(kurz, id); return [r.left, r.top, r.width]; });
      const doc = await render(w, h, { zwei, absaetze: 60 }), text = doc.getElementById('text')!;
      expect(['brett', 'weiter', 'spalte'].map(id => { const r = rect(doc, id); return [r.left, r.top, r.width]; })).toEqual(vorher);
      expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
      expect([rect(doc, 'zeile').bottom <= h, rect(doc, 'text').bottom <= h, overflow(doc)]).toEqual([true, true, 0]);
      expect(rect(doc, 'spalte').left).toBeGreaterThanOrEqual(rect(doc, zwei ? 'zweites' : 'brett').right);
      expect(rect(doc, 'spalte').width).toBeGreaterThanOrEqual(300);
      const hoch = rect(await render(w, h, { zwei, aufgabe: 250 }), 'brett');
      expect([hoch.width, hoch.top]).withContext('hohe Aufgabe (Fehlzug)').toEqual([vorher[0][2], vorher[0][1]]);
    });
  }

  it('zwei Bretter sind gleich groß und stehen auf einer Höhe', async () => {
    for (const [w, h] of [[1288, 724], [1920, 945]]) {
      const doc = await render(w, h, { zwei: true }), a = rect(doc, 'brett'), b = rect(doc, 'zweites');
      for (const [x, y] of [[b.width, a.width], [b.top, a.top], [b.left, a.right + 16]]) expect(x).withContext(`${w} × ${h}`).toBeCloseTo(y, 0);
    }
  });

  it('am Griff gezogen: genau so breit, in den Grenzen des Fensters', async () => {
    expect(rect(await render(1920, 945, { hand: 500 }), 'brett').width).toBe(500);
    const gross = await render(1288, 724, { hand: 2000 });
    expect([rect(gross, 'leiste').bottom <= 724 + 80, overflow(gross)]).toEqual([true, 0]);
  });

  it('820 × 1100: Aufgabe unter dem Brett bleibt im Bild, auch mit langem Text', async () => {
    const kurz = rect(await render(820, 1100), 'weiter').top, doc = await render(820, 1100, { absaetze: 60 });
    expect([rect(doc, 'weiter').bottom <= 1100, rect(doc, 'weiter').top, overflow(doc)]).toEqual([true, kurz, 0]);
  });

  // Gemessen am Boox quer (1280 × 960) rutschte die Spalte im Vollbild unter das Brett.
  for (const [w, h, ein, zwei] of [[1280, 960, 836, 436], [1024, 768, 644, 314], [1366, 768, 676, 467], [1920, 1080, 988, 672], [2560, 1440, 1348, 982]]) {
    it(`App-Vollbild ${w} × ${h}: ein Brett ${ein} px, zwei Bretter je ${zwei} px, die Spalte daneben im Bild`, async () => {
      for (const [b, size] of [[false, ein], [true, zwei]] as [boolean, number][]) {
        const doc = await render(w, h, { voll: true, zwei: b }), side = rect(doc, 'spalte');
        expect(Math.round(rect(doc, 'brett').width)).toBe(size);
        expect([rect(doc, 'leiste').bottom <= h, side.width >= 300, side.right <= w, side.left >= rect(doc, b ? 'zweites' : 'brett').right, overflow(doc)]).toEqual([true, true, true, true, 0]);
      }
    });
  }
});
