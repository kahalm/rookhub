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

/** Fester Lernbildschirm: lange Kommentare schieben Aufgabe und Knöpfe nicht aus dem Bild. */
describe('RepertoireTrainerComponent Seitenspalte mit langem Kommentar', () => {
  let frame: HTMLIFrameElement | undefined;
  afterEach(() => { frame?.remove(); frame = undefined; });

  async function render(width: number, height: number, absaetze: number, brett = false, aufgabe = 40): Promise<Document> {
    frame?.remove();
    frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
    document.body.appendChild(frame);
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%COMP%/g, 'rt').replace(/%NS%/g, '');
    const doc = frame.contentDocument!;
    const loaded = new Promise(r => frame!.addEventListener('load', r, { once: true }));
    doc.open();
    doc.write(`<!doctype html><html><head><style>
        :root { --page-max-width: 1240px; } body { margin: 0; } * { box-sizing: border-box; }
        app-puzzle-board { display: block; aspect-ratio: 1; } ${css}
      </style></head><body><div _nghost-rt class="${brett ? 'two-boards' : ''}"><div class="trainer"><div style="height:100px"></div><div class="play">
        <div class="board-col"><app-puzzle-board id="brett"></app-puzzle-board><div class="board-nav" style="height:44px"></div></div>
        <div class="side ${brett ? 'two' : ''}"><div class="side-info"><div class="info-head"><div class="counts">Linie 1</div></div><div class="info-left"><div class="comments-row"><div class="side-comments panel" id="text">
          <div class="ctx-comment">${'<p>Ein langer Absatz zum Zug, der über mehrere Zeilen geht und Platz braucht.</p>'.repeat(absaetze)}</div></div></div><div class="move-panel panel" id="zuege" style="height:120px"></div></div>${brett ? '<app-variation-board id="zweites"></app-variation-board>' : ''}</div>
        <div class="side-task"><div class="comment-hold"><button id="weiter" style="height:${aufgabe}px">Weiter</button></div></div></div>
      </div></div></div></body></html>`);
    doc.close();
    await loaded;
    doc.querySelectorAll('body *').forEach(e => e.setAttribute('_ngcontent-rt', ''));
    return doc;
  }
  const rect = (doc: Document, id: string) => doc.getElementById(id)!.getBoundingClientRect();

  for (const [width, height] of [[1280, 640], [1400, 900], [820, 1100], [390, 844], [480, 640]]) {
    it(`${width} × ${height} px: „Weiter“ bleibt sichtbar und steht mit kurzem wie langem Text gleich`, async () => {
      const kurz = rect(await render(width, height, 12), 'weiter').top;
      const doc = await render(width, height, 40);
      const knopf = rect(doc, 'weiter');
      expect(knopf.bottom).toBeLessThanOrEqual(height);
      expect(Math.abs(knopf.top - kurz)).toBeLessThanOrEqual(1);
      expect(rect(doc, 'text').top).withContext('Text beginnt über der Leiste').toBeLessThan(knopf.top);
      if (width >= 900) expect(doc.querySelector('.side')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(doc.querySelector('.board-nav')!.getBoundingClientRect().bottom + 1);
    });
  }

  it('ohne zweites Brett: der Kommentar ist so hoch wie sein Text und rollt erst, wenn die Spalte voll ist', async () => {
    for (const [absaetze, rollt] of [[1, false], [5, false], [40, true]] as const) {
      const doc = await render(1288, 720, absaetze), feld = doc.getElementById('text')!, [text, zuege, weiter] = ['text', 'zuege', 'weiter'].map(id => rect(doc, id));
      expect(feld.scrollHeight > feld.clientHeight).withContext(`${absaetze} Absätze`).toBe(rollt);
      if (rollt) expect(text.height).toBeGreaterThan(200);
      expect([zuege.top >= text.bottom, zuege.bottom <= weiter.top, weiter.bottom <= 720]).toEqual([true, true, true]);
    }
  });

  it('neben dem zweiten Brett: kurze Kommentare jeder Länge stehen ganz da (die Rollleiste nahm sich sonst Breite und damit eine Zeile)', async () => {
    for (const absaetze of [1, 2, 3]) {
      const feld = (await render(1568, 745, absaetze, true)).getElementById('text')!;
      expect(getComputedStyle(feld).scrollbarGutter).toBe('stable');
      expect(feld.scrollHeight).withContext(`${absaetze} Absätze`).toBeLessThanOrEqual(feld.clientHeight);
    }
  });

  it('zweites Brett bleibt gleich groß, wenn der Kasten „Linie fertig“ höher ist als „Weiter“', async () => {
    for (const [w, h] of [[1288, 724], [1568, 745], [1920, 911]]) {
      const klein = rect(await render(w, h, 1, true), 'zweites'), gross = rect(await render(w, h, 1, true, 250), 'zweites');
      expect([gross.width, gross.height, gross.top]).withContext(`${w} × ${h}`).toEqual([klein.width, klein.height, klein.top]);
    }
  });

  // Das Brett hing an der Kommentarzeile: mit kurzem Kommentar blieben ihm 75 px Höhe. `mindestens` = Kantenlänge (100 px gehen an Leiste und Zeile).
  for (const [w, h, mindestens] of [[1280, 720, 260], [1568, 745, 290], [1920, 950, 390]]) {
    it(`${w} × ${h}: zweites Brett mit kurzem wie langem Kommentar mindestens ${mindestens} px groß, neben Kommentar und Zügen`, async () => {
      for (const absaetze of [1, 40]) {
        const doc = await render(w, h, absaetze, true), [text, zuege, brett, weiter] = ['text', 'zuege', 'zweites', 'weiter'].map(id => rect(doc, id));
        expect(Math.min(brett.width, brett.height - 100)).toBeGreaterThanOrEqual(mindestens);
        expect(brett.left).toBeGreaterThanOrEqual(Math.max(text.right, zuege.right));
        expect([text.width >= 200, text.height >= 72, zuege.top >= text.bottom, zuege.bottom <= weiter.top]).toEqual([true, true, true, true]);
        const feld = doc.getElementById('text')!;
        expect(feld.scrollHeight > feld.clientHeight).withContext('rollt nur, wenn der Platz nicht reicht').toBe(absaetze > 1);
        expect([brett.right <= w, brett.bottom <= h, weiter.bottom <= h, weiter.right <= brett.left]).toEqual([true, true, true, true]);
      }
    });
  }
});

/**
 * App-Vollbild quer ab 900 px: die Seitenspalte steht NEBEN dem Brett. Gemessen am Boox quer (1280 × 960) rutschte sie
 * darunter — für sie waren 360 px reserviert, mit Abstand und Seitenpolster brauchte sie 376 px. Muster wie oben (iframe).
 */
describe('RepertoireTrainerComponent App-Vollbild quer', () => {
  let frame: HTMLIFrameElement | undefined;
  afterEach(() => { frame?.remove(); frame = undefined; });

  async function render(width: number, height: number, host = ''): Promise<{ board: DOMRect; side: DOMRect; overflow: number }> {
    frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
    document.body.appendChild(frame);
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%COMP%/g, 'rt').replace(/%NS%/g, '');
    const doc = frame.contentDocument!;
    const loaded = new Promise(r => frame!.addEventListener('load', r, { once: true }));
    doc.open();
    doc.write(`<!doctype html><html><head><style>
        :root { --page-max-width: 1240px; } body { margin: 0; } app-puzzle-board { display: block; aspect-ratio: 1; }
        ${css}
      </style></head><body class="app-fullscreen"><div _nghost-rt class="${host}"><div class="trainer"><div class="play">
        <div class="board-col"><app-puzzle-board></app-puzzle-board><div class="board-nav" style="height:44px"></div></div><div class="side">${'<p>Text der Seitenspalte, der umbrechen darf.</p>'.repeat(4)}</div>
      </div></div></div></body></html>`);
    doc.close();
    await loaded;
    doc.querySelectorAll('[_nghost-rt] *').forEach(e => e.setAttribute('_ngcontent-rt', ''));
    return { board: doc.querySelector('app-puzzle-board')!.getBoundingClientRect(), side: doc.querySelector('.side')!.getBoundingClientRect(),
      overflow: doc.documentElement.scrollWidth - doc.documentElement.clientWidth };
  }

  // Brettbreite = min(Höhe − 16 − 52 für die Leiste darunter, Breite − 360)
  for (const [w, h, size] of [[1280, 960, 892], [1024, 768, 664], [1366, 768, 700], [1920, 1080, 1012]]) {
    it(`${w} × ${h}: Spalte neben dem ${size}-px-Brett, mindestens 300 px breit, ganz im Schirm`, async () => {
      const { board, side, overflow } = await render(w, h);
      expect(Math.round(board.width)).toBe(size);
      expect(board.bottom + 52).withContext('Leiste im Bild').toBeLessThanOrEqual(h);
      expect(side.top).toBeLessThan(board.top + 1);
      expect(side.left).toBeGreaterThanOrEqual(board.right);
      expect(side.width).toBeGreaterThanOrEqual(300);
      expect(side.right).toBeLessThanOrEqual(w);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  // Mit zweitem Brett bleiben 600 px daneben; die Höhe nutzt das große Brett trotzdem aus.
  for (const [w, h, size] of [[1288, 724, 656], [1920, 1080, 1012], [1280, 960, 680], [2560, 1440, 1372]]) {
    it(`${w} × ${h} mit zweitem Brett: großes Brett ${size} px`, async () => {
      const { board, side, overflow } = await render(w, h, 'two-boards');
      expect(Math.round(board.width)).toBe(size);
      expect(side.width).toBeGreaterThanOrEqual(560);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
