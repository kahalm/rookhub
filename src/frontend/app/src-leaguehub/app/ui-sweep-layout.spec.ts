import { contrast, parseColor } from '@rh/testing/contrast';
import { flexAlign } from '@rh/testing/flex-align';

/**
 * UI-Sweep 2026-10-10: Gestaltungs-Funde, die nur mit den GLOBALEN Regeln (styles.scss + leaguehub.scss) und echter
 * Viewport-Breite prüfbar sind — gemessen wie in `touch-targets.spec.ts` in einem iframe mit denselben Styles.
 */
describe('LeagueHub: Gestaltung nach dem UI-Sweep 2026-10-10', () => {
  let frame: HTMLIFrameElement | undefined;

  function pageStyles(): string {
    return Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map(n =>
      n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : `<style>${n.textContent}</style>`).join('\n');
  }

  async function render(width: number, body: string, dark = false): Promise<Document> {
    frame = document.createElement('iframe');
    frame.style.width = `${width}px`;
    frame.style.height = '900px';
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const loaded = new Promise(r => frame!.addEventListener('load', r, { once: true }));
    doc.open();
    doc.write(`<!doctype html><html${dark ? ' class="dark-theme"' : ''}><head>${pageStyles()}</head><body>${body}</body></html>`);
    doc.close();
    await loaded;
    return doc;
  }

  afterEach(() => { frame?.remove(); frame = undefined; });

  const box = (doc: Document, id: string) => doc.getElementById(id)!.getBoundingClientRect();
  const style = (doc: Document, id: string) => doc.defaultView!.getComputedStyle(doc.getElementById(id)!);
  /** Zeilen, über die der Text des ersten Textknotens läuft. */
  const lines = (doc: Document, id: string) => {
    const r = doc.createRange();
    r.selectNodeContents(doc.getElementById(id)!.firstChild!);
    return new Set(Array.from(r.getClientRects()).map(x => Math.round(x.top))).size;
  };

  // l-upload-box: im dunklen Modus war der Kasten hell (umgekehrte Farben) — jetzt Kartenfläche mit rotem Balken links.
  it('Aufforderung zum Hochladen: dunkle Kartenfläche mit rotem Balken links, nicht hell', async () => {
    const doc = await render(1000, `<section class="cta" id="cta"><h2 id="h">Hast du gegen Spieler aus der Liga gespielt?</h2>
      <p id="p">Text</p></section><article class="fixture" id="fx"></article>`, true);
    const cta = style(doc, 'cta');
    expect(cta.backgroundColor).toBe(style(doc, 'fx').backgroundColor);
    expect(cta.borderLeftWidth).toBe('4px');
    const [r, g, b] = cta.backgroundColor.match(/\d+/g)!.map(Number);
    expect(r + g + b).withContext('dunkle Fläche').toBeLessThan(200);
    expect(style(doc, 'h').color).not.toBe(style(doc, 'p').color);         // Überschrift hell, Text gedämpft
  });

  // l-fixture-head: die Paarung stand als 13-px-Grauzeile da (eine fremde .match-Regel) — jetzt eine Überschrift.
  it('Begegnung: Paarung als Überschrift, die Abgleich-Zeile der Formular-Prüfung bleibt klein', async () => {
    const doc = await render(1000, `<article class="fixture"><h2 class="match" id="m">Schwaz – Spg Kufstein/Wörgl</h2>
      <p class="when">Runde 3 · Sa 07.11.2026</p><p class="venue" id="v"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"></svg>Vereinslokal, Hubert-Danzl-Straße 1, Schwaz</p></article>
      <span class="match" id="note">nicht erkannt</span>`);
    expect(parseFloat(style(doc, 'm').fontSize)).toBeGreaterThanOrEqual(18);
    expect(Number(style(doc, 'm').fontWeight)).toBeGreaterThanOrEqual(600);
    expect(style(doc, 'note').fontSize).toBe('13px');
    expect(box(doc, 'v').height).toBeLessThan(40);                           // ganze Zeile, nicht abgeschnitten
  });

  // l-names-mobile / d16: langer Name bricht um statt mit „…“ zu enden, darunter „2302 · 259 Partien", Prozent rechts.
  it('am Handy: Kandidatenname vollständig, Elo und Partien klein darunter', async () => {
    const doc = await render(390, `<div class="cands" style="width:300px"><div class="cand first">
      <span class="name" id="n"><button type="button" class="pl" id="plb"><span class="pl-t">Neuschmied-Oberhauser, Siegfried Maximilian</span></button>
        <span class="g muted" id="g">(259)</span><span class="hit" id="hit">gespielt</span></span>
      <span class="elo" id="elo">2302</span><span class="meta" id="meta">2302 · 259 Partien</span>
      <span class="pct" id="pct">40 %</span><span class="bar"><i style="width:40%"></i></span></div></div>`);
    expect(style(doc, 'g').display).toBe('none');
    expect(style(doc, 'elo').display).toBe('none');
    expect(style(doc, 'meta').display).toBe('block');
    const name = doc.querySelector('.pl-t') as HTMLElement;
    expect(name.scrollWidth).withContext('Name ganz sichtbar').toBeLessThanOrEqual(name.clientWidth);
    expect(doc.defaultView!.getComputedStyle(name).textOverflow).toBe('clip');
    expect(box(doc, 'n').height).toBeGreaterThan(30);                        // umgebrochen …
    expect(box(doc, 'hit').bottom).toBeLessThan(box(doc, 'n').top + 30);     // … und „gespielt“ in der ersten Zeile
    expect(box(doc, 'hit').right).toBeLessThanOrEqual(box(doc, 'pct').left);
    expect(box(doc, 'meta').top).toBeGreaterThanOrEqual(box(doc, 'n').bottom - 1);
    expect(box(doc, 'pct').left).toBeGreaterThan(box(doc, 'n').right - 1);
    const pl = box(doc, 'plb');                                             // die Trefferfläche bleibt (UX-069)
    expect(doc.elementFromPoint(pl.left + 10, pl.top - 5)?.closest('#plb')).not.toBeNull();
  });

  // l-nav-mobile: Konto-Knopf statt Name + Abmelden, Reiter in EINER Zeile, je ≥ 44 px.
  it('am Handy: ein Konto-Knopf im Kopf, die Reiter in einer scrollbaren Zeile', async () => {
    const tabs = ['Prognosen', 'Vereinspartien', 'Partien hinzufügen', 'Konto-Vorschläge', 'Übertragungen', 'Vereine'];
    const doc = await render(390, `<header class="top"><div class="wrap top-row"><a class="brand">LeagueHub</a><nav class="account">
      <span class="who desk" id="who">patrik</span><button class="btn-sec desk" id="out">Abmelden</button>
      <button class="btn-sec acct-btn mob" id="acct"><svg viewBox="0 0 24 24" width="16" height="16"></svg>▾</button></nav></div>
      <nav class="wrap tabs" id="tabs">${tabs.map((t, i) => `<a id="t${i}">${t}</a>`).join('')}</nav></header>`);
    expect(style(doc, 'who').display).toBe('none');
    expect(style(doc, 'out').display).toBe('none');
    expect(style(doc, 'acct').display).not.toBe('none');
    expect(box(doc, 'acct').height).toBeGreaterThanOrEqual(44);
    const tops = tabs.map((_, i) => Math.round(box(doc, `t${i}`).top));
    expect(new Set(tops).size).withContext('eine Zeile').toBe(1);
    for (let i = 0; i < tabs.length; i++) expect(box(doc, `t${i}`).height).toBeGreaterThanOrEqual(44);
    const nav = doc.getElementById('tabs')!;
    expect(nav.scrollWidth).toBeGreaterThan(nav.clientWidth);              // waagrecht scrollbar statt umbrechen
    expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });

  // l-footer: Version und Links auf einer Grundlinie.
  it('Fußzeile: Version und Links auf derselben Grundlinie', async () => {
    for (const w of [390, 1000]) {
      const doc = await render(w, `<footer class="wrap foot"><span id="v">v0.740.0</span><a href="#" id="i">Impressum</a>
        <a href="#" id="d">Datenschutz</a></footer>`);
      const range = (id: string) => { const r = doc.createRange(); r.selectNodeContents(doc.getElementById(id)!); return r.getBoundingClientRect(); };
      expect(Math.abs(range('v').bottom - range('i').bottom)).withContext(`${w} px`).toBeLessThan(2);
      expect(style(doc, 'v').fontSize).toBe('12px');
      frame!.remove();
    }
  });

  // l-account-btns: drei gleich breite Knöpfe; z1-l-konten-knoepfe: am Handy 44 px hoch, 8 px Abstand.
  it('Konto-Vorschläge: drei gleich breite Knöpfe ≥ 44 px am Handy', async () => {
    const doc = await render(390, `<div class="sugg-actions"><button class="btn-sec sa-btn" id="a">Unsicher</button>
      <button class="btn-pri sa-btn" id="b">Gesichert</button><button class="btn-sec sa-btn sa-reject" id="c">Verwerfen</button></div>`);
    const w = ['a', 'b', 'c'].map(id => Math.round(box(doc, id).width));
    expect(Math.max(...w) - Math.min(...w)).toBeLessThanOrEqual(1);
    for (const id of ['a', 'b', 'c']) expect(box(doc, id).height).toBeGreaterThanOrEqual(44);
    expect(box(doc, 'b').left - box(doc, 'a').right).toBeGreaterThanOrEqual(8);
  });

  // l-club-table / l-club-mobile: breit einzeilige Namen und Eröffnung mit „…", am Handy eine Karte je Partie.
  it('Vereinspartien: breit Tabelle mit einzeiligen Namen, am Handy Karte mit Aktionen rechts', async () => {
    const row = `<div class="roster-scroll club-scroll"><table class="rtable club-table"><thead><tr><th>Jahr</th><th>Weiß</th>
      <th>Schwarz</th><th>Ergebnis</th><th class="hide-s">Eröffnung</th><th class="acts"></th></tr></thead><tbody>
      <tr class="game"><td class="num">2026</td><td class="side" id="w">Mitteregger, Gottfried <span class="small">1840</span></td>
      <td class="side">Erlacher, Herbert</td><td class="num">½</td>
      <td class="hide-s small opening" id="o">Caro-Kann-Verteidigung: Vorstoßvariante, Kurzvariante mit 4.Sf3 und 5.Le2 und noch viel mehr</td>
      <td class="acts"></td>
      <td class="card-cell" id="card"><div class="gc-head"><span class="gc-names"><span class="gc-side">Mitteregger, Gottfried</span>
        <span class="gc-vs">–</span><span class="gc-side">Erlacher, Herbert</span></span><b class="gc-result" id="res">½</b></div>
        <div class="gc-foot"><div class="gc-meta muted small" id="meta">2026 · 1.d4 Sf6 2.Sc3 d5 3.Lf4 Lf5 4.e3 e6 5.Sf3 c5</div>
        <div class="row-acts gc-acts" id="acts"><button class="btn-link" id="view">Nachspielen</button><button class="btn-link more-btn" id="more">⋮</button></div></div>
      </td></tr></tbody></table></div>`;
    let doc = await render(1240, `<main class="wrap mid">${row}</main>`);
    expect(style(doc, 'card').display).toBe('none');
    expect(lines(doc, 'w')).toBe(1);
    expect(style(doc, 'o').textOverflow).toBe('ellipsis');
    expect(lines(doc, 'o')).toBe(1);
    frame!.remove();

    doc = await render(390, `<main class="wrap">${row}</main>`);
    expect(style(doc, 'card').display).toBe('block');
    expect(style(doc, 'w').display).toBe('none');
    const card = box(doc, 'card');
    expect(card.right - box(doc, 'res').right).toBeLessThan(12);            // Ergebnis rechts
    expect(card.right - box(doc, 'acts').right).toBeLessThan(12);           // Aktionen rechtsbündig
    const scroll = doc.querySelector('.club-scroll') as HTMLElement;
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    // d6-l-vereinspartien-handy-ueberlauf: die lange Zugfolge kürzt mit „…", die Karte bleibt im Container,
    // „Nachspielen" und ⋮ ganz sichtbar.
    const sb = scroll.getBoundingClientRect();
    expect(card.right).toBeLessThanOrEqual(sb.right + 0.5);
    for (const id of ['view', 'more', 'res']) expect(box(doc, id).right).withContext(id).toBeLessThanOrEqual(card.right + 0.5);
    const meta = doc.getElementById('meta')!;
    expect(meta.scrollWidth).toBeGreaterThan(meta.clientWidth);
  });

  // l-clubs-table: Region schmal, Quelle als graue zweite Zeile.
  it('Vereine: Name einzeilig, Quelle der Region als zweite Zeile', async () => {
    const doc = await render(1000, `<table class="rtable clubs-tbl"><tbody><tr><td class="club-name" id="n">SK Weilheim</td>
      <td class="hide-s nowrap">Weilheim</td><td class="hide-s region">Bayern<span class="region-src" id="src">Ligamanager + Schachkreis Zugspitze</span></td>
      <td class="num">1</td></tr></tbody></table>`);
    expect(lines(doc, 'n')).toBe(1);
    expect(style(doc, 'src').display).toBe('block');
  });

  // d16-l-vereine-trennpunkt-zeilenende
  it('Vereine am Handy: „anonym …“ in der zweiten Zeile, kein Trennpunkt am Zeilenende', async () => {
    const doc = await render(390, `<table class="rtable clubs-tbl"><tbody><tr><td class="club-name"><div style="width:180px">SK Testdorf
      <span class="small show-s rh-dots" id="m"><span id="r">Tirol (chess-results)</span><span id="a">anonym „Testdorf“</span></span></div></td></tr></tbody></table>`);
    expect(style(doc, 'm').display).toBe('flex');
    expect(box(doc, 'a').top).toBeGreaterThanOrEqual(box(doc, 'r').bottom - 1);
    expect(box(doc, 'a').left).toBe(box(doc, 'm').left);                     // der Punkt liegt links außerhalb und ist abgeschnitten
    const wide = await render(1000, `<table class="rtable clubs-tbl"><tr><td><span class="show-s rh-dots" id="m">x</span></td></tr></table>`);
    expect(style(wide, 'm').display).toBe('none');
  });

  // l-filepicker: das native Feld ist unsichtbar, sichtbar ist der deutsche Knopf.
  it('Dateiauswahl: natives Feld unsichtbar, „Datei wählen“ sichtbar', async () => {
    const doc = await render(1000, `<label class="field">PGN-Datei<input type="file" class="file-native" id="f">
      <span class="file-pick"><span class="btn-sec file-btn" id="b"><svg viewBox="0 0 24 24" width="16" height="16"></svg>Datei wählen</span><span class="file-name">Keine Datei gewählt</span></span></label>`);
    expect(box(doc, 'f').width).toBeLessThanOrEqual(1);
    expect(box(doc, 'b').width).toBeGreaterThan(40);
  });

  // ── UI-Sweep 2026-10-11, Runde d2 „Erster Blick und Scrollen" ─────────────────────────────────────────────────────
  const shown = (doc: Document, id: string) => style(doc, id).display !== 'none';

  it('am Handy: Werbesatz nur abgemeldet; Auswahl der Prognosen zugeklappt bis „Ändern"', async () => {
    const doc = await render(390, `<p class="wrap lede anon" id="anon">Satz</p><p class="wrap lede" id="in">Satz</p>
      <div class="pick-bar" id="bar"><span class="pick-sum">Landesliga · R2 · Testdorf</span><button class="btn-sec pick-change">Ändern ▾</button></div>
      <div class="pick-area" id="closed"><form class="pick" id="form"></form><div class="stand"><span id="at">Stand</span>
        <div class="lineups-toggle" id="lu"><button class="btn-link">Alle Aufstellungen</button></div></div></div>
      <div class="pick-area open" id="open"><form class="pick" id="form2"></form></div>`);
    expect(shown(doc, 'anon')).toBeTrue();
    expect(shown(doc, 'in')).toBeFalse();
    expect(shown(doc, 'bar')).toBeTrue();
    // z1-l-prognosen-vorlauf-laptop: zugeklappt bleibt nur „Alle Aufstellungen" aus der Datenstand-Zeile
    expect(shown(doc, 'form')).toBeFalse();
    expect(shown(doc, 'at')).toBeFalse();
    expect(shown(doc, 'lu')).toBeTrue();
    expect(shown(doc, 'open')).toBeTrue();
    expect(shown(doc, 'form2')).toBeTrue();
    const wide = await render(1000, `<p class="wrap lede anon" id="in">Satz</p><p class="wrap lede" id="in2">Satz</p><div class="pick-bar" id="bar"></div><div class="pick-area" id="closed">
      <header class="top" id="top"></header><form class="pick" id="form"></form><div class="stand"><label class="all-leagues" id="all">alle Ligen</label><span id="at">Stand</span>
      <div class="lineups-toggle" id="lu"><button class="btn-link">Alle Aufstellungen</button></div></div></div>`);
    expect(shown(wide, 'in')).toBeTrue();
    expect(shown(wide, 'in2')).toBeFalse();                                  // z3-l-kopf-lede-laptop: angemeldet auch breit weg
    expect(style(wide, 'top').paddingTop).toBe('20px');
    expect(shown(wide, 'bar')).toBeFalse();
    expect(shown(wide, 'form')).toBeTrue();
    // Schalter, Datenstand und Aufstellungen in einer Zeile
    expect(Math.abs(box(wide, 'all').top - box(wide, 'at').top)).toBeLessThan(12);
    expect(Math.abs(box(wide, 'lu').top - box(wide, 'at').top)).toBeLessThan(12);
  });

  it('großer Bildschirm: Bretter zweispaltig, mehrere Konto-Vorschläge eines Spielers nebeneinander (.multi, z2-l-konten-spalten)', async () => {
    const li = (id: string) => `<li class="board" id="${id}"><span class="bno">1</span></li>`;
    const doc = await render(1400, `<main class="wrap mid"><ol class="boards">${li('b1')}${li('b2')}${li('b3')}</ol>
      <article class="sugg-group multi"><lh-account-suggestions><ul class="sugg-list"><li id="s1">a</li><li id="s2">b</li></ul></lh-account-suggestions></article></main>`);
    expect(box(doc, 'b2').top).toBe(box(doc, 'b1').top);
    expect(box(doc, 'b3').top).toBeGreaterThan(box(doc, 'b1').top);
    expect(box(doc, 's2').top).toBe(box(doc, 's1').top);
    const laptop = await render(1000, `<main class="wrap"><ol class="boards">${li('b1')}${li('b2')}</ol></main>`);
    expect(box(laptop, 'b2').top).toBeGreaterThan(box(laptop, 'b1').top);
  });

  it('lange Tabellen: Kopf klebt; Vereinspartien und Übertragungen ohne eigenen Scroll-Wrapper ab 641 px', async () => {
    const doc = await render(1000, `<div class="roster-scroll club-scroll" id="w1"><table class="rtable"><thead><tr><th id="th">Jahr</th></tr></thead></table></div>
      <div class="roster-scroll bc-scroll" id="w2"></div><div class="roster-scroll" id="w3"></div>`);
    expect(style(doc, 'th').position).toBe('sticky');
    // z1-l-uebertragungen-kopf: die Unterlinie klebt als Schatten mit
    expect(style(doc, 'th').boxShadow).toContain('inset');
    expect(style(doc, 'w1').overflowX).toBe('visible');
    expect(style(doc, 'w2').overflowX).toBe('visible');
    expect(style(doc, 'w3').overflowX).toBe('auto');
    // Übertragungen bleiben am Handy eine Tabelle — auch dort ohne Scroll-Wrapper, damit der Kopf klebt
    const mobile = await render(390, `<div class="roster-scroll bc-scroll" id="w2"></div><div class="roster-scroll club-scroll" id="w1"></div>`);
    expect(style(mobile, 'w2').overflowX).toBe('visible');
    expect(style(mobile, 'w1').overflowX).toBe('auto');
  });

  // z1-l-farbquadrat: das Farbzeichen je Brett ist ein rundes Steinchen, kein Kästchen
  it('Begegnung: Farbe des Gegners als rundes Steinchen', async () => {
    const doc = await render(390, `<ol class="boards"><li class="board"><span class="bno">1</span><span class="sq w" id="sq"></span></li></ol>`);
    expect(style(doc, 'sq').borderTopLeftRadius).toBe('50%');
  });

  it('Farblegende: bei 390 px jeder Eintrag in genau einer Zeile', async () => {
    const entry = (id: string, c: string, t: string) => `<span id="${id}"><span class="sq mini ${c}"></span><span id="${id}t">${t}</span></span>`;
    const doc = await render(390, `<main class="wrap"><article class="fixture"><p class="sq-legend rh-dots muted small" id="l">
      ${entry('a', 'w', 'Eigene Mannschaft hat Weiß')}${entry('b', 's', 'Eigene Mannschaft hat Schwarz')}</p></article></main>`);
    for (const id of ['a', 'b']) {
      expect(lines(doc, id + 't')).withContext(id).toBe(1);
      expect(box(doc, id).height).withContext(id).toBeLessThan(30);
      expect(box(doc, id).right).toBeLessThanOrEqual(box(doc, 'l').right + 1);
    }
  });

  // d16-rk-prep-eroeffnungsbaum-brett-handy-links
  it('Eröffnungsbaum: bei 390 px steht das Brett mittig über den Zügen', async () => {
    const doc = await render(390, `<div class="tree-body" id="b"><div class="tree-board" id="t" style="height:100px"></div><div class="tree-moves" id="m">1. e4</div></div>`);
    const [b, t] = [box(doc, 'b'), box(doc, 't')];
    expect(t.width).toBe(280);
    expect(Math.abs((t.left - b.left) - (b.right - t.right))).toBeLessThanOrEqual(1);
    expect(box(doc, 'm').top).toBeGreaterThanOrEqual(t.bottom);
  });

  it('Aufklapper Meldeliste und Stapel-Upload: ▸ in --red statt Browser-Dreieck, ganze Zeile ≥ 44 px', async () => {
    const doc = await render(1000, `<a id="red" style="color: var(--red)">x</a>
      <details class="roster"><summary id="r">Alle Gemeldeten</summary></details><details class="batch" open><summary id="b">Stapel</summary></details>`);
    for (const id of ['r', 'b']) {
      const before = doc.defaultView!.getComputedStyle(doc.getElementById(id)!, '::before');
      expect(style(doc, id).listStyleType).withContext(id).toBe('none');
      expect(before.content).withContext(id).toBe('"▸"');
      expect(before.color).withContext(id).toBe(style(doc, 'red').color);
      expect(box(doc, id).height).withContext(id).toBeGreaterThanOrEqual(44);
    }
  });

  // d16-Nachprüfung: mit display: flex an der summary traf ein Tipp auf die Mitte der ZWEIZEILIGEN Zeile (Handy) nicht mehr
  // die Zeile, die Meldeliste ließ sich am Handy nicht aufklappen. Die Zeile ist deshalb ein Block mit dem ▸ im Polster.
  it('Aufklapper Meldeliste: auch zweizeilig bei 390 px trifft die Zeilenmitte die Zeile, der ▸ steht im Polster', async () => {
    const doc = await render(390, `<main class="wrap"><article class="fixture"><details class="roster">
      <summary id="r">Alle Gemeldeten von Musterstadt-Beispielhausen mit Einsatz-Wahrscheinlichkeit</summary></details></article></main>`);
    const r = box(doc, 'r');
    expect(lines(doc, 'r')).toBeGreaterThanOrEqual(2);
    expect(r.height).toBeGreaterThanOrEqual(44);
    for (const [x, y] of [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 6, r.top + r.height / 2], [r.right - 6, r.bottom - 6]]) {
      expect(doc.elementFromPoint(x, y)?.id).withContext(x + '/' + y).toBe('r');
    }
    expect(style(doc, 'r').display).toBe('block');
    (doc.getElementById('r') as HTMLElement).click();
    expect((doc.querySelector('details.roster') as HTMLDetailsElement).open).toBeTrue();
  });

  // z1-l-hinzufuegen-hinweisschrift: der Hinweis im Feld ist Textschrift, nicht fett wie die Beschriftung
  it('Partien hinzufügen: Hinweis im Feld in normaler Schrift', async () => {
    const doc = await render(1000, `<label class="field" id="f">… oder eine ChessBase-Datenbank<input type="file">
      <span class="small muted" id="h">Alle Dateien der Datenbank auswählen …</span></label>`);
    expect(Number(style(doc, 'h').fontWeight)).toBe(400);
    expect(Number(style(doc, 'f').fontWeight)).toBeGreaterThanOrEqual(600);
  });

  // z1-l-korrigieren-luecke: die Zugliste schließt mit dem Spaltabstand an die Zugkarte an, auch neben einem hohen Brett
  it('Korrigieren: keine Lücke zwischen Zugkarte und Zugliste neben dem Brett', async () => {
    const doc = await render(1000, `<div class="scan-wrap"><div class="scan-layout">
      <section class="panel scan-board" style="height:600px"></section>
      <section class="panel scan-check" id="chk" style="height:150px"></section>
      <section class="panel scan-moves" id="mv" style="height:100px"></section></div></div>`);
    expect(box(doc, 'mv').top - box(doc, 'chk').bottom).toBeLessThanOrEqual(16);
  });

  // z1-l-verein-plus: „+ Hinzufügen" am Handy, nur „+" erst ≤ 380 px (dann groß)
  it('Vereinspartien: Hinzufügen-Knopf am Handy mit Kurzbeschriftung, ≤ 380 px nur „+"', async () => {
    const btn = `<div class="stand"><a class="btn-pri add-games" id="a"><span class="add-plus" id="p">+</span><span class="add-label" id="l">Partien hinzufügen</span><span class="add-short" id="s">Hinzufügen</span></a></div>`;
    const wide = await render(1000, btn);
    expect(shown(wide, 'p')).toBeFalse();
    expect(shown(wide, 's')).toBeFalse();
    expect(box(wide, 'l').width).toBeGreaterThan(40);
    const phone = await render(390, btn);
    expect(shown(phone, 'p')).toBeTrue();
    expect(shown(phone, 's')).toBeTrue();
    expect(box(phone, 'l').width).toBeLessThanOrEqual(1);
    expect(box(phone, 'a').height).toBeGreaterThanOrEqual(44);
    const small = await render(360, btn);
    expect(shown(small, 's')).toBeFalse();
    expect(style(small, 'a').fontSize).toBe('22px');
    expect(box(small, 'a').height).toBeGreaterThanOrEqual(44);
  });

  // z2-l-konten-spalten: ab 1280 px zwei Spieler nebeneinander; wer mehrere Vorschläge hat, nimmt die volle Breite.
  it('Konto-Vorschläge breit: Spieler in zwei Spalten, mehrere Vorschläge über die volle Breite', async () => {
    const group = (id: string, n: number) => `<article class="sugg-group${n > 1 ? ' multi' : ''}" id="${id}"><h3>Spieler</h3>
      <lh-account-suggestions><ul class="sugg-list">${'<li>chess.com: konto · Nutzername aus dem Namen</li>'.repeat(n)}</ul></lh-account-suggestions></article>`;
    const body = `<main class="wrap mid"><section class="sugg-page"><div class="sugg-groups" id="gs">${group('a', 1)}${group('b', 1)}${group('c', 2)}</div></section></main>`;
    const doc = await render(1366, body);
    expect(box(doc, 'b').top).toBe(box(doc, 'a').top);
    expect(box(doc, 'b').left).toBeGreaterThan(box(doc, 'a').right);
    expect(box(doc, 'c').width).toBeGreaterThan(box(doc, 'gs').width - 2);
    const lis = doc.querySelectorAll('#c li');
    expect(lis[1].getBoundingClientRect().top).toBe(lis[0].getBoundingClientRect().top);
    frame!.remove();
    const phone = await render(390, body);
    expect(box(phone, 'b').top).toBeGreaterThan(box(phone, 'a').bottom - 1);
  });

  // z3-l-konten-raster-loecher: Einzelkarte vor einem Mehrfach-Spieler — die nächste Einzelkarte rückt ins Loch rechts (dense)
  it('Konto-Vorschläge breit: kein Loch neben einer Einzelkarte vor einem Mehrfach-Spieler', async () => {
    const group = (id: string, n: number) => `<article class="sugg-group${n > 1 ? ' multi' : ''}" id="${id}"><h3>Spieler</h3>
      <lh-account-suggestions><ul class="sugg-list">${'<li>chess.com: konto</li>'.repeat(n)}</ul></lh-account-suggestions></article>`;
    const doc = await render(1366, `<main class="wrap mid"><div class="sugg-groups">${group('a', 1)}${group('m', 2)}${group('b', 1)}</div></main>`);
    expect(box(doc, 'b').top).toBe(box(doc, 'a').top);
    expect(box(doc, 'm').top).toBeGreaterThan(box(doc, 'a').top);
  });

  // z3-l-verein-aktion-grundlinie: „Nachspielen" und ⋮ auf der Grundlinie des Zeilentexts
  it('Vereinspartien breit: alle Zellen einer Partie auf einer Grundlinie', async () => {
    const doc = await render(1240, `<main class="wrap mid"><div class="club-scroll"><table class="rtable club-table"><tbody>
      <tr class="game"><td id="y">2026</td><td class="acts" id="a"><div class="row-acts"><button class="btn-link">Nachspielen</button></div></td></tr>
      </tbody></table></div></main>`);
    expect(style(doc, 'y').verticalAlign).toBe('baseline');
    expect(style(doc, 'a').verticalAlign).toBe('baseline');
  });

  // z3-l-register-datenschutz-rot + z3-l-privacy-karte-rechts-leer
  it('Registrieren: Datenschutz-Link grau; Rechtsseiten-Karte endet mit der Textspalte, linksbündig', async () => {
    const doc = await render(1366, `<lh-root><main class="wrap"><app-register><div class="mat-mdc-card"><p class="privacy-note"><a id="p" href="#">Datenschutz</a></p></div></app-register>
      <app-privacy><div class="legal-container" id="lc"><div class="mat-mdc-card" id="card">Text</div></div></app-privacy></main></lh-root>
      <span id="m" style="color: var(--muted)">m</span><span id="r" style="color: var(--red)">r</span>`, true);
    expect(style(doc, 'p').color).toBe(style(doc, 'm').color);
    expect(style(doc, 'p').color).not.toBe(style(doc, 'r').color);
    expect(parseFloat(style(doc, 'card').maxWidth)).toBeLessThan(700);
    expect(flexAlign(style(doc, 'lc').justifyContent)).toBe('flex-start');
  });

  // z2-l-register-hinweis: der Hinweis der Masken nicht im Fehlerrot, sondern in --focus
  it('Masken-Hinweis (Registrieren und Login) neutral in --focus statt Rot', async () => {
    const doc = await render(1000, `<style>.site-note, .auth-required { border-left: 3px solid gray; }</style>
      <lh-root><app-register><div class="mat-mdc-card"><p class="site-note" id="n">Hinweis</p></div></app-register>
      <app-login><div class="mat-mdc-card"><p class="auth-required" id="l">Hinweis</p></div></app-login></lh-root>
      <span id="f" style="color: var(--focus)">f</span><span id="r" style="color: var(--red)">r</span>`, true);
    for (const id of ['n', 'l']) {
      expect(style(doc, id).borderLeftColor).toBe(style(doc, 'f').color);
      expect(style(doc, id).borderLeftColor).not.toBe(style(doc, 'r').color);
    }
  });

  // z2-l-verein-steuerzeilen: breit keine eigene Zählerzeile; am Handy bleibt sie.
  it('Vereinspartien: breit Anzahl/PGN neben der Überschrift und Hinzufügen in der Suchzeile, am Handy die Zählerzeile', async () => {
    const body = `<main class="wrap"><section class="club-intro"><div class="club-head" id="hd"><h2 id="h2">Vereinspartien</h2>
      <span class="small muted cg-wide" id="hc">170 Partien</span><button class="btn-link pgn-dl cg-wide" id="hp">PGN herunterladen</button></div></section>
      <form class="club-search" id="fs"><input type="search" /><button class="btn-sec">Suchen</button><a class="btn-pri search-add cg-wide" id="sa">Partien hinzufügen</a></form>
      <div class="stand club-stand" id="st"><span class="cg-narrow" id="sc">170 Partien</span><button class="btn-link pgn-dl cg-narrow">PGN herunterladen</button>
      <a class="btn-pri add-games cg-narrow" id="ad"><span class="add-plus">+</span><span class="add-label">Partien hinzufügen</span><span class="add-short">Hinzufügen</span></a>
      <span class="update-msg" role="status"></span></div></main>`;
    const doc = await render(1366, body);
    expect(shown(doc, 'st')).toBeFalse();
    expect(shown(doc, 'hc')).toBeTrue();
    expect(box(doc, 'hp').top).toBeLessThan(box(doc, 'h2').bottom);
    expect(box(doc, 'sa').top).toBeLessThan(box(doc, 'fs').top + 10);         // in der Suchzeile
    frame!.remove();
    const phone = await render(390, body);
    expect(shown(phone, 'st')).toBeTrue();
    expect(shown(phone, 'sc')).toBeTrue();
    expect(shown(phone, 'hc')).toBeFalse();
    expect(shown(phone, 'sa')).toBeFalse();
  });

  // z2-l-korrigieren-kopfzeile: „Speichern ↓" rechtsbündig, nicht am Ende von 70ch
  it('Korrigieren: „Speichern ↓" steht breit ganz rechts in der Rücklink-Zeile', async () => {
    const doc = await render(1366, `<main class="wrap"><section class="club-intro" id="ci"><p class="back-row"><a class="back-link">← Vereinspartien</a>
      <button type="button" class="btn-link to-save" id="ts">Speichern ↓</button></p>
      <div class="scan-head"><h2 id="h">Vereinspartie korrigieren</h2><p class="muted game-title" id="gt">Schwaz – Gegner (2026) · 0–1</p></div></section></main>`);
    expect(box(doc, 'ci').right - box(doc, 'ts').right).toBeLessThan(4);
    expect(box(doc, 'gt').top).toBeLessThan(box(doc, 'h').bottom);           // Partietitel in der Zeile der Überschrift
  });

  // Falz-Runde 16.10.: am Handy begann das Brett bei 50 % — Rücklink-Zeile entfällt, Kopf in zwei Zeilen
  it('Korrigieren am Handy: „←" vor der Überschrift, „Speichern ↓" in der Zeile des Partietitels', async () => {
    const doc = await render(390, `<main class="wrap"><section class="club-intro" id="ci"><p class="back-row"><a class="back-link" id="bl">← <span class="back-lbl">Vereinspartien</span></a>
      <button type="button" class="btn-link to-save" id="ts">Speichern ↓</button></p>
      <div class="scan-head"><h2 id="h">Vereinspartie korrigieren</h2><button type="button" class="chk-btn" id="i">i</button>
      <p class="muted game-title" id="gt">Schwaz – Frolik, Michael (2026) · 0-1</p></div></section></main>`);
    const bl = box(doc, 'bl'), h = box(doc, 'h'), gt = box(doc, 'gt'), ts = box(doc, 'ts');
    expect(Math.abs((bl.top + bl.bottom) / 2 - (h.top + h.bottom) / 2)).toBeLessThan(6);   // Pfeil in der Titelzeile
    expect(bl.width).toBeLessThan(40);                                                     // nur der Pfeil sichtbar
    expect(ts.top).toBeGreaterThanOrEqual(h.bottom - 2);                                   // „Speichern ↓" unter dem Titel …
    expect(ts.top).toBeLessThan(gt.bottom);                                                // … neben dem Partietitel
    expect(box(doc, 'ci').height).toBeLessThan(110);                                       // vorher eigene Rücklink-Zeile + Titel + Partietitel
    expect(doc.getElementById('bl')!.textContent).toContain('Vereinspartien');            // Ziel für Vorleser
    // d3-l-korrigieren-mobil-kopf-schmal: der Partietitel steht UNTER der Überschrift, nicht als 5-zeilige Spalte daneben.
    expect(gt.top).toBeGreaterThanOrEqual(h.bottom - 2);
    expect(gt.width).toBeGreaterThan(200);
    expect(Math.abs(ts.top - gt.top)).withContext('„Speichern ↓" in der Zeile des Partietitels').toBeLessThan(12);
  });


  // Falz-Runde 16.10.: /verein am Handy 41,6 % Vorlauf → engere Abstände zwischen Satz-, Such- und Zählerzeile
  it('Vereinspartien am Handy: Satz-, Such- und Zählerzeile mit 8 px Abstand', async () => {
    const doc = await render(390, `<main class="wrap"><section class="club-intro"><p class="muted info-line" id="il">„Schwaz“ steht für ein Mitglied ohne Namen.</p></section>
      <form class="club-search" id="cs"><input type="search"><button class="btn-sec">Suchen</button></form>
      <div class="stand club-stand" id="st"><span>170 Partien</span><a class="btn-pri add-games" id="ag"><span class="add-plus">+</span><span class="add-label">Partien hinzufügen</span><span class="add-short">Hinzufügen</span></a></div></main>`);
    expect(style(doc, 'il').marginBottom).toBe('8px');
    expect(style(doc, 'cs').marginBottom).toBe('8px');
    expect(style(doc, 'st').marginTop).toBe('0px');
    expect(style(doc, 'st').marginBottom).toBe('10px');
    expect(box(doc, 'ag').height).toBeGreaterThanOrEqual(44);                             // Tippziel bleibt 44 px
  });

  // z2-l-uebertragungen-meta: am Handy „Zeitraum · Ort" unter dem Titel, die Spalten fallen weg
  it('Übertragungen: am Handy Meta-Zeile statt Zeitraum-/Ort-Spalte', async () => {
    const body = `<main class="wrap"><table class="rtable bc-list"><tbody><tr><td id="t"><a>28th Bavarian International Open</a>
      <span class="bc-meta muted small" id="m">01.11.–09.11.2025 · Bad Wiessee</span></td>
      <td class="muted nowrap hide-s" id="d">01.11.–09.11.2025</td><td class="muted hide-s">Bad Wiessee</td><td class="num">29</td></tr></tbody></table></main>`;
    const phone = await render(390, body);
    expect(shown(phone, 'm')).toBeTrue();
    expect(shown(phone, 'd')).toBeFalse();
    frame!.remove();
    const wide = await render(1000, body);
    expect(shown(wide, 'm')).toBeFalse();
    expect(shown(wide, 'd')).toBeTrue();
  });

  it('Teilen-Link am Handy: Aufforderung höchstens 160 px, Knöpfe nebeneinander', async () => {
    const doc = await render(390, `<main class="wrap"><section class="cta" id="cta"><div class="cta-head"><h2>In der Runde gespielt? Partien hochladen</h2>
      <button class="chk-btn">i</button></div><div class="cta-actions"><a class="btn-pri" id="a1">Formular fotografieren</a><a class="btn-sec" id="a2">PGN</a></div></section>
      <article class="fixture" id="fx"></article>
      <p class="stand share-stand" id="st"><span class="desk-only">Stand der Daten: 27.09.2026, 21:00 · </span>Link gültig bis 14.11.2026</p></main>`);
    expect(box(doc, 'cta').height).toBeLessThanOrEqual(130);
    expect(box(doc, 'st').top).toBeGreaterThanOrEqual(box(doc, 'fx').bottom + 8);   // d13: hinter der Begegnung, kein negativer Abstand
    expect(box(doc, 'a2').top).toBe(box(doc, 'a1').top);
    expect(box(doc, 'st').height).toBeLessThan(30);
  });

  // d13-l-teilen-link-vorlauf-zu-hoch: ab 641 px stehen die Knöpfe neben dem Titel (Karte ≤ 70 px), der Erklärtext darunter
  it('Teilen-Link breit: Aufforderung in einer Zeile, aufgeklappter Erklärtext darunter', async () => {
    const doc = await render(1366, `<main class="wrap mid"><section class="cta" id="cta"><div class="cta-head" id="hd"><h2>In der Runde gespielt? Partien hochladen</h2>
      <button class="chk-btn">i</button></div><p class="cta-info" id="info">Ein Foto genügt.</p>
      <div class="cta-actions" id="act"><a class="btn-pri">Formular fotografieren</a><a class="btn-sec">PGN</a></div></section></main>`);
    const mid = (id: string) => (box(doc, id).top + box(doc, id).bottom) / 2;
    expect(Math.abs(mid('act') - mid('hd'))).toBeLessThan(2);
    expect(box(doc, 'act').left).toBeGreaterThan(box(doc, 'hd').right);
    expect(box(doc, 'info').top).toBeGreaterThanOrEqual(box(doc, 'act').bottom);
    doc.getElementById('info')!.remove();
    expect(box(doc, 'cta').height).toBeLessThanOrEqual(70);
  });

  // d13-l-hochladen-vorlauf-handy: „←“ vor „Partien hinzufügen“, das Ziel bleibt für Vorleser im Text
  it('Hochladen über den Teilen-Link: am Handy Rücklink und Überschrift in einer Zeile, breit untereinander', async () => {
    const body = `<main class="wrap"><section class="club-intro" id="ci"><div class="add-head"><p><a class="back-link" id="bl">← <span class="back-lbl" id="lbl">Zur Begegnung</span></a></p>
      <h2 id="h">Partien hinzufügen</h2></div></section></main>`;
    const phone = await render(390, body);
    expect(box(phone, 'bl').height).toBeGreaterThanOrEqual(44);
    expect(box(phone, 'bl').width).toBeGreaterThanOrEqual(44);
    expect(box(phone, 'h').left).toBeGreaterThanOrEqual(box(phone, 'bl').right - 1);
    expect(box(phone, 'h').top).toBeLessThan(box(phone, 'bl').bottom);
    expect(box(phone, 'ci').height).toBeLessThanOrEqual(60);
    expect(box(phone, 'lbl').width).toBeLessThanOrEqual(1);
    expect(phone.getElementById('bl')!.textContent).toContain('Zur Begegnung');
    frame!.remove();
    const desk = await render(1000, body);
    expect(box(desk, 'h').top).toBeGreaterThan(box(desk, 'bl').bottom);
    expect(box(desk, 'lbl').width).toBeGreaterThan(50);
  });

  // d13-l-ligapaarung-auswahl-abgeschnitten: das Auswahlfeld stieß an „Weiß“ und war am Handy samt Pfeil abgeschnitten
  it('Importübersicht: Auswahl der Ligapaarung endet innerhalb der Zelle, am Handy in eigener Zeile', async () => {
    const body = (w: number) => `<div class="review-scroll" style="width:${w}px"><table class="rtable review-table"><tbody><tr id="tr"><td class="chk"><input type="checkbox"></td>
      <td class="num nr">1</td><td class="num yr" id="yr">2026</td><td class="small event" id="ev">Landesliga<select class="pairing-pick" id="sel">
      <option>2026/27 · 1. Klasse · Runde 2 · Brett 3 — Binder, Moriz – Hengl, Philip</option></select></td><td class="side white" id="w">Schwaz</td>
      <td class="side black">Hengl, Philip</td><td class="num res" id="res">1-0</td><td class="st">wird importiert</td></tr></tbody></table></div>`;
    const desk = await render(1366, body(1200));
    expect(box(desk, 'sel').width).toBeGreaterThanOrEqual(270);
    expect(box(desk, 'sel').right).toBeLessThanOrEqual(box(desk, 'ev').right - 4);
    expect(style(desk, 'sel').borderRadius).toBe('6px');
    frame!.remove();
    const phone = await render(390, body(340));
    expect(box(phone, 'sel').right).toBeLessThanOrEqual(box(phone, 'tr').right);
    expect(box(phone, 'sel').width).toBeGreaterThan(300);
    expect(box(phone, 'sel').height).toBeGreaterThanOrEqual(44);
    expect(box(phone, 'ev').top).toBeGreaterThanOrEqual(box(phone, 'yr').bottom);
    expect(box(phone, 'res').top).toBeLessThan(box(phone, 'ev').top);
    expect(box(phone, 'w').top).toBeGreaterThanOrEqual(box(phone, 'ev').bottom);
  });

  // d16-l-ligapaarung-auswahl-datum-gekappt: die Breite von d13 war nur bis zur Brettnummer bemessen
  it('Importübersicht breit: die Ligapaarung zeigt auch das Datum, kürzt die Namen mit …', async () => {
    const label = '2026/27 · 1. Klasse · Runde 2 · Brett 5 (10.10.2026)';
    const doc = await render(1366, `<div class="review-scroll" style="width:1200px"><table class="rtable review-table"><tbody><tr>
      <td class="small event" id="ev"><select class="pairing-pick" id="sel"><option>${label} — Binder, Moriz – Hengl, Philip</option></select></td>
      <td class="side white">Schwaz</td></tr></tbody></table></div>`);
    const s = style(doc, 'sel');
    const ctx = doc.createElement('canvas').getContext('2d')!;
    ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const inner = box(doc, 'sel').width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 2;
    expect(inner).toBeGreaterThanOrEqual(ctx.measureText(label).width);
    expect(s.textOverflow).toBe('ellipsis');
    expect(box(doc, 'sel').right).toBeLessThanOrEqual(box(doc, 'ev').right - 4);
  });

  // d13-l-geteilte-partie-brett-klein: auf /partie/{token} wächst das Brett mit der Fensterhöhe; Listen behalten 320 px
  it('Geteilte Partie: Brett nach Fensterhöhe (≥ 320 px), in Listen weiter 320 px, am Handy unverändert', async () => {
    const replay = (id: string) => `<div class="replay-body"><div class="replay-board" id="${id}" style="height:40px"></div><div class="replay-moves"></div></div>`;
    const body = `<main class="wrap mid"><lh-shared-game-page><article class="fixture">${replay('shared')}</article></lh-shared-game-page>${replay('list')}</main>`;
    const desk = await render(1920, body);
    frame!.style.height = '1080px';
    expect(box(desk, 'shared').width).toBeGreaterThanOrEqual(600);
    expect(box(desk, 'list').width).toBe(320);
    frame!.style.width = '1366px';
    frame!.style.height = '768px';
    const board = Math.round(box(desk, 'shared').width);            // 768 − 300 = 468: Brett samt Knopfleiste über der Falz …
    expect(board).toBeLessThanOrEqual(468);
    expect(board).toBeGreaterThanOrEqual(455);                     // … mit Bildlaufleiste im Testfenster begrenzen die 55 % ein paar px früher
    frame!.style.height = '500px';
    expect(Math.round(box(desk, 'shared').width)).toBe(320);
    frame!.remove();
    const phone = await render(390, body);
    expect(box(phone, 'shared').width).toBeLessThanOrEqual(340);
  });

  // u1-l-fuss-schwebt: auf kurzen Seiten hing die Fußzeile mitten im Bild — jetzt unten am Fenster (wie ClubHub)
  it('kurze Seite: Fußzeile an der Fensterunterkante, Inhalt und Fuß behalten ihre Breite', async () => {
    const doc = await render(1400, `<lh-root id="r"><header class="top"><div class="wrap top-row">LeagueHub</div></header>
      <lh-claim-prompt class="wrap"></lh-claim-prompt><main class="wrap" id="m"><p>Nicht freigeschaltet</p></main>
      <footer class="wrap foot" id="f"><span>v1</span><a>Impressum</a></footer></lh-root>`);
    expect(Math.abs(box(doc, 'f').bottom - doc.defaultView!.innerHeight)).toBeLessThan(1);
    expect(box(doc, 'm').width).toBe(780);
    expect(box(doc, 'f').width).toBe(780);
    expect(box(doc, 'f').left).toBe(box(doc, 'm').left);
  });

  it('lange Seite: Fußzeile folgt dem Inhalt (kein Überlappen)', async () => {
    const doc = await render(1400, `<lh-root><main class="wrap" id="m"><div style="height:1500px"></div></main>
      <footer class="wrap foot" id="f"><span>v1</span></footer></lh-root>`);
    expect(box(doc, 'f').top).toBeGreaterThanOrEqual(box(doc, 'm').bottom);
  });

  // u1-l-prognose-bretter: ab 2400 px die mittleren Seiten auf die zweite Seitenbreite, die Bretter vierspaltig; darunter
  // unverändert (1 240 px, zwei Spalten)
  it('Prognose: ab 2400 px vier Bretter nebeneinander auf 1 880 px, darunter zwei auf 1 240 px', async () => {
    const boards = Array.from({ length: 8 }, (_, i) => `<li class="board" id="b${i + 1}"><span class="bno">${i + 1}</span></li>`).join('');
    const body = `<main class="wrap mid" id="m"><ol class="boards">${boards}</ol></main>`;
    const ultra = await render(2560, body);
    expect(box(ultra, 'm').width).toBe(1880);
    expect(box(ultra, 'b4').top).toBe(box(ultra, 'b1').top);
    expect(box(ultra, 'b5').top).toBeGreaterThan(box(ultra, 'b1').top);
    frame!.remove();
    const desk = await render(1920, body);
    expect(box(desk, 'm').width).toBe(1240);
    expect(box(desk, 'b2').top).toBe(box(desk, 'b1').top);
    expect(box(desk, 'b3').top).toBeGreaterThan(box(desk, 'b1').top);
  });

  // UI-Sweep 2026-11-10 (d10-l-prognose-brett1-alternativen-gestreckt): zweispaltig ist Brett 1 so hoch wie Brett 2 (mit
  // „jemand anderer“) — die Kandidaten bleiben trotzdem oben gepackt, gleicher Abstand wie daneben.
  it('Prognose zweispaltig: Kandidaten des kürzeren Bretts nicht auseinandergezogen', async () => {
    const cand = (id: string, n: string) => `<div class="cand" id="${id}"><span class="name">${n}</span><span class="elo">1800</span><span class="pct">50 %</span></div>`;
    const body = `<main class="wrap mid"><ol class="boards">
      <li class="board"><span class="bno">1</span><span class="sq w"></span><div class="cands">${cand('a1', 'Spieler A')}${cand('a2', 'Spieler B')}${cand('a3', 'Spieler C')}</div></li>
      <li class="board"><span class="bno">2</span><span class="sq s"></span><div class="cands">${cand('b1', 'Spieler B')}${cand('b2', 'Spieler C')}${cand('b3', 'Spieler D')}
        <p style="margin:0;height:60px">jemand anderer: 2 %</p></div></li></ol></main>`;
    const doc = await render(1400, body);
    const gapA = box(doc, 'a2').top - box(doc, 'a1').top;
    const gapB = box(doc, 'b2').top - box(doc, 'b1').top;
    expect(Math.abs(gapA - gapB)).toBeLessThan(1);
  });

  // UI-Sweep 2026-12-25 (d14)
  const longReplay = `<div class="replay-body"><div class="replay-board" id="rb"><div style="height:392px"></div></div><div class="replay-moves rh-scroll-hint-y" id="mv"><ol>${
    Array.from({ length: 46 }, (_, i) => `<li id="m${i}"><span class="muted">${i + 1}.</span> <button type="button" class="mv">Sf3</button> <button type="button" class="mv" id="b${i}">Sf6</button></li>`).join('')}</ol></div></div>`;

  it('Nachspielen: eine Zeile je Vollzug untereinander, breit im Rollkasten, am Handy ohne', async () => {
    const desk = await render(1000, longReplay);
    for (let i = 1; i < 46; i++) expect(box(desk, `m${i}`).top).toBeGreaterThanOrEqual(box(desk, `m${i - 1}`).bottom - 0.5);
    expect(Math.abs(box(desk, 'b0').top - box(desk, 'm0').top)).toBeLessThan(6);      // Schwarz in derselben Zeile
    expect(Math.abs(box(desk, 'mv').bottom - box(desk, 'rb').bottom)).toBeLessThanOrEqual(1);
    expect(desk.getElementById('mv')!.scrollHeight).toBeGreaterThan(desk.getElementById('mv')!.clientHeight);
    frame!.remove();
    const phone = await render(390, longReplay);
    expect(phone.getElementById('mv')!.scrollHeight).toBe(phone.getElementById('mv')!.clientHeight);
    expect(box(phone, 'm45').bottom).toBeLessThanOrEqual(box(phone, 'mv').bottom + 1);
  });

  // d16-l-nachspielen-schatten-volle-breite: der Kasten reichte bis an den Seitenrand, sein Schatten lag unter leerer Fläche
  it('Nachspielen breit: Zugliste höchstens so breit wie ihre Züge', async () => {
    const doc = await render(1366, longReplay);
    const em = parseFloat(style(doc, 'mv').fontSize);
    expect(box(doc, 'mv').width).toBeLessThanOrEqual(20 * em + 0.5);
    expect(box(doc, 'mv').right).toBeGreaterThanOrEqual(box(doc, 'b0').right);
  });

  it('Geteilte Partie: Zugliste endet mit der Brettspalte, auch bei großem Brett', async () => {
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      const doc = await render(w, `<main class="wrap mid"><lh-shared-game-page>${longReplay.replace('height:392px', 'aspect-ratio:1;border-bottom:72px solid')}</lh-shared-game-page></main>`);
      frame!.style.height = `${h}px`;
      expect(Math.abs(box(doc, 'mv').bottom - box(doc, 'rb').bottom)).toBeLessThanOrEqual(1);
      expect(box(doc, 'mv').height).toBeGreaterThanOrEqual(box(doc, 'rb').width - 1);
      frame!.remove();
    }
  });

  it('Nachspielen: Blätterknöpfe nie breiter als das auf 8 px eingerastete Brett', async () => {
    const nav = (id: string, w: number) => `<div style="width:${w}px"><div class="replay-nav" id="${id}"><button>◀</button><button>▶</button></div></div>`;
    const doc = await render(1000, nav('a', 468) + nav('b', 640));
    expect(box(doc, 'a').width).toBe(464);
    expect(box(doc, 'b').width).toBe(640);
    // mittig wie das Brett (.cg-square { margin: 0 auto }): der Rest verteilt sich links und rechts gleich
    const col = doc.getElementById('a')!.parentElement!.getBoundingClientRect();
    expect(box(doc, 'a').left - col.left).toBe(2);
    expect(col.right - box(doc, 'a').right).toBe(2);
  });

  // d15-l-gesamtzeile-erw-versalien: nur die Gesamtzeile schrieb „ERW. 35 %“
  it('Trefferquoten: „erw. 35 %“ in der Gesamtzeile ohne Versalien, ihr Titel weiter in Versalien', async () => {
    const doc = await render(1000, `<table class="src-tbl stats-tbl"><tbody><tr class="src-group total"><th scope="row" id="t">Gesamt</th>
      <td class="num">40 %<span class="exp" id="e">erw. 35 %</span></td></tr></tbody></table>`);
    expect(style(doc, 'e').textTransform).toBe('none');
    expect(style(doc, 'e').letterSpacing).toMatch(/^(normal|0px)$/);
    expect(style(doc, 't').textTransform).toBe('uppercase');
  });

  it('Formularliste: langer Status bricht um, die Knöpfe bleiben in derselben Zeile rechts', async () => {
    const doc = await render(1000, `<ul class="scan-list" style="width:700px"><li id="li"><span>formular.jpg</span><span class="muted" id="st">${
      'gelesen, wartet auf die Prüfung durch einen Verwalter '.repeat(3)}</span><button class="btn" id="go">Prüfen</button><button class="btn-link" id="x">Verwerfen</button></li></ul>`);
    expect(box(doc, 'go').top).toBeLessThan(box(doc, 'st').bottom);
    expect(box(doc, 'x').top).toBeLessThan(box(doc, 'st').bottom);
    expect(box(doc, 'x').left).toBeGreaterThan(box(doc, 'st').right);
  });

  it('Weiterscroll-Schatten: Deckfläche in der grauen Zeile der Vereinspartien wie die Zeile, sonst Kartenfläche', async () => {
    const doc = await render(1000, `<table class="club-table"><tbody><tr class="edit-row"><td id="td"><div class="replay-moves" id="a"></div></td></tr></tbody></table>
      <div class="replay-moves" id="b"></div>`);
    const bg = (id: string) => style(doc, id).getPropertyValue('--rh-scroll-bg').trim();
    const root = doc.defaultView!.getComputedStyle(doc.documentElement);
    expect(bg('a')).toBe(root.getPropertyValue('--paper').trim());
    expect(bg('b')).toBe(root.getPropertyValue('--surface').trim());
  });

  it('Formularliste wie im Fund: „Verwerfen“ endet überall rechts, am Handy neben dem Status', async () => {
    const list = (w: number) => `<ul class="scan-list" id="ul" style="width:${w}px">${['0:00 · über Teilen-Link', 'seit 63 Tagen 16 Std. · mit Konto'].map((t, i) =>
      `<li><span id="t${i}">Formular vom 25.12., 21:59</span><span class="muted" id="s${i}">wartet aufs Einlesen · ${t} · 25.12., 21:59</span><button class="btn-link" id="x${i}">Verwerfen</button></li>`).join('')}</ul>`;
    const desk = await render(1000, list(710));
    expect(Math.abs(box(desk, 'x0').right - box(desk, 'x1').right)).toBeLessThan(1);
    for (const i of [0, 1]) expect(box(desk, `x${i}`).top).toBeLessThan(box(desk, `t${i}`).bottom);
    frame!.remove();
    const phone = await render(390, list(322));
    for (const i of [0, 1]) {
      expect(box(phone, `x${i}`).top).toBeLessThan(box(phone, `s${i}`).bottom);
      expect(box(phone, `x${i}`).right).toBeLessThanOrEqual(box(phone, 'ul').right + 1);
    }
  });

  it('Import-Übersicht: Häkchen-Zelle ohne eigenen Block, Prüfkasten behält seine Fläche; Filterleiste so breit wie ihr Inhalt', async () => {
    const doc = await render(1000, `<table class="rtable review-table"><tbody><tr><td class="chk" id="td"><input type="checkbox"></td></tr></tbody></table>
      <section class="chk" id="sec"><p>Text</p></section><div class="review-head" id="rh"><div class="seg" id="seg"><button>Alle</button><button>Offen</button></div></div>`);
    expect(style(doc, 'td').backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(style(doc, 'td').borderTopLeftRadius).toBe('0px');
    expect(style(doc, 'sec').borderTopLeftRadius).toBe('6px');
    expect(box(doc, 'seg').width).toBeLessThan(box(doc, 'rh').width / 2);
  });

  // UI-Sweep 2026-12-30 (d15)
  it('Import-Übersicht am Handy: Filter 2 × 2, einzeilig, je ≥ 44 px', async () => {
    const labels = ['Alle', 'Nicht importiert', 'Noch nicht vorhanden', 'Nicht erkannt'];
    const doc = await render(390, `<main class="wrap"><section class="panel"><div class="review-head"><div class="seg" id="seg">${
      labels.map((l, i) => `<button type="button" id="f${i}">${l}&nbsp;(12)</button>`).join('')}</div></div></section></main>`);
    void doc.body.offsetWidth;
    await doc.fonts.ready;
    expect(box(doc, 'f1').top).toBe(box(doc, 'f0').top);
    expect(box(doc, 'f3').top).toBe(box(doc, 'f2').top);
    expect(box(doc, 'f2').top).toBeGreaterThanOrEqual(box(doc, 'f0').bottom);
    for (const i of [0, 1, 2, 3]) {
      expect(lines(doc, `f${i}`)).withContext(labels[i]).toBe(1);
      expect(box(doc, `f${i}`).height).toBeGreaterThanOrEqual(44);
    }
    expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });

  it('Spielerkarte: Weiterscroll-Schatten auf deckender Fläche, eingebettet ohne', async () => {
    const doc = await render(1000, '<dialog class="card" id="c" open></dialog><dialog class="card inline" id="i" open></dialog><article class="fixture" id="fx"></article>');
    expect(style(doc, 'c').backgroundAttachment).toBe('local, scroll');
    expect(style(doc, 'c').backgroundColor).toBe(style(doc, 'fx').backgroundColor);
    expect(style(doc, 'c').backgroundImage).toContain('radial-gradient');
    expect(style(doc, 'i').backgroundImage).toBe('none');
    expect(style(doc, 'i').backgroundColor).toBe(style(doc, 'fx').backgroundColor);
  });

  /** Senkrechte Mitte des Textes in einem Element. */
  const textMid = (doc: Document, id: string) => {
    const r = doc.createRange();
    r.selectNodeContents(doc.getElementById(id)!);
    const b = r.getBoundingClientRect();
    return (b.top + b.bottom) / 2;
  };

  it('Vereinspartien: „Partien hinzufügen“ in der Suchzeile senkrecht mittig beschriftet', async () => {
    const doc = await render(1000, `<main class="wrap mid"><div class="club-search"><input type="search"><button class="btn-sec">Suchen</button>
      <a class="btn-pri search-add cg-wide" id="add" href="#">Partien hinzufügen</a></div></main>`);
    const b = box(doc, 'add');
    expect(Math.abs(textMid(doc, 'add') - (b.top + b.bottom) / 2)).toBeLessThanOrEqual(1);
  });

  it('Vereinspartien am Handy: aufgeklappte Zeilen (colspan) zerlegen die Karten nicht', async () => {
    const extra = (c: string) => `<tr class="${c}"><td colspan="9" id="${c}">Inhalt</td></tr>`;
    const doc = await render(390, `<main class="wrap"><div class="roster-scroll club-scroll" id="s"><table class="rtable club-table"><tbody>
      <tr class="game"><td class="num">2026</td><td class="card-cell" id="card"><div class="gc-head"><span class="gc-names" id="names"><span class="gc-side">Muster, Anna</span>
        <span class="gc-vs">–</span><span class="gc-side">Beispiel, Bernd</span></span><b class="gc-result" id="res">1–0</b></div>
        <div class="gc-foot"><div class="gc-meta muted small">2026 · 1.d4 Sf6 2.Sc3 d5 3.Lf4 Lf5 4.e3 e6 5.Sf3 c5</div>
        <div class="row-acts gc-acts" id="acts"><button class="btn-link">Nachspielen</button><button class="btn-link more-btn">⋮</button></div></div></td></tr>
      ${extra('dup-row')}${extra('prov-row')}${extra('edit-row')}</tbody></table></div></main>`);
    const s = box(doc, 's');
    for (const id of ['card', 'dup-row', 'prov-row', 'edit-row']) expect(Math.abs(box(doc, id).width - s.width)).withContext(id).toBeLessThanOrEqual(1);
    expect(box(doc, 'res').left).toBeGreaterThanOrEqual(box(doc, 'names').right);
    expect(box(doc, 'acts').right).toBeLessThanOrEqual(box(doc, 'card').right);
    expect(doc.getElementById('s')!.scrollWidth).toBeLessThanOrEqual(doc.getElementById('s')!.clientWidth);
  });

  it('Partieformular: erster Satz ohne zusätzlichen Absatzabstand über sich', async () => {
    const doc = await render(1000, '<section class="panel" id="p"><p class="small muted info-inline scan-intro" id="i">Claude liest das Foto.</p></section>');
    expect(box(doc, 'i').top - box(doc, 'p').top).toBeLessThanOrEqual(18);
  });

  it('Karten: das erste Element hat keinen eigenen Abstand nach oben, spätere Überschriften behalten ihn (d16)', async () => {
    for (const [w, cls] of [[1000, 'panel'], [1000, 'panel club-edit'], [390, 'panel club-edit']] as const) {
      for (const first of ['<p class="small muted draft-note" id="i">Entwurf</p>', '<h3 class="club-h3" id="i">Verein</h3>']) {
        const doc = await render(w, `<section class="${cls}" id="p">${first}<p id="t" style="margin:0">Text</p><h3 class="club-h3" id="h">Gruppen</h3></section>`);
        expect(box(doc, 'i').top - box(doc, 'p').top).withContext(`${cls} ${w}`).toBeLessThanOrEqual(18);
        expect(box(doc, 'h').top - box(doc, 't').bottom).toBeCloseTo(16, 0);
        frame!.remove();
      }
    }
  });

  it('Feld mit Link-Zeile: Beschriftung 4 px über dem Feld, außerhalb behält die Zeile ihren Abstand (d16)', async () => {
    const doc = await render(1000, `<div class="field"><span id="l">… oder eine öffentliche Lichess-Studie</span><div class="linkrow" id="r"><input></div></div>
      <div class="linkrow" id="out"><input></div>`);
    expect(box(doc, 'r').top - box(doc, 'l').bottom).toBeLessThanOrEqual(5);
    expect(style(doc, 'r').marginBottom).toBe('0px');
    expect(style(doc, 'out').marginTop).toBe('8px');
  });

  it('Stapel-Upload: Kommentarfeld so breit wie die übrigen Felder der Karte (d16)', async () => {
    const doc = await render(1000, `<div style="width:748px"><details class="batch" open><summary>Mehrere Partien</summary>
      <label class="field"><select id="s"><option>x</option></select></label><label class="field">Kommentar<textarea id="t"></textarea></label></details></div>`);
    expect(box(doc, 't').width).toBeCloseTo(box(doc, 's').width, 0);
    expect(box(doc, 't').width).toBeGreaterThan(700);
  });

  it('Korrigieren: Fehler- und Sperrkarte in der Breite der übrigen Seiten, die Werkbank breit (d16)', async () => {
    const page = (inner: string) => `<lh-root><header class="wrap wide" id="top">x</header><main class="wrap wide" id="m"><lh-club-scan-page>${inner}</lh-club-scan-page></main></lh-root>`;
    const width = async (w: number, inner: string) => { const doc = await render(w, page(inner)); const r = [box(doc, 'top').width, box(doc, 'm').width]; frame!.remove(); return r; };
    expect(await width(1900, '<section class="gate">Partie nicht gefunden</section>')).toEqual([1240, 1240]);
    expect(await width(1900, '<lh-access-gate><section class="gate">Gesperrt</section></lh-access-gate>')).toEqual([1240, 1240]);
    expect(await width(1900, '<app-sheet-workbench></app-sheet-workbench>')).toEqual([1440, 1440]);
    expect(await width(2560, '<section class="gate">Partie nicht gefunden</section>')).withContext('wie .wrap.mid im Breitbild').toEqual([1880, 1880]);
  });

  it('Vereinspartien am Handy: leere Abzeichen-Plätze kürzen die Zugfolge der Karte nicht, in der Tabelle halten sie die Flucht (d16)', async () => {
    const slot = '<span class="gb gb-slot" style="display:inline-block;width:36px"></span>';
    const badges = (id: string, inner: string) => `<lh-game-badges class="cols" id="${id}" style="gap:4px">${inner}</lh-game-badges>`;
    const card = (i: number, inner: string) => `<div class="gc-foot"><div class="gc-meta muted small" id="meta${i}">2026 · 1.d4 Sf6 2.Sc3 d5 3.Lf4 Lf5 4.e3 e6 5.Sf3 c5</div>
      ${badges('b' + i, inner)}<div class="row-acts gc-acts" id="acts${i}"><button class="btn-link">Nachspielen</button></div></div>`;
    // Ohne Inline-display am Platzhalter: die Regel der Seite muss gewinnen
    const doc = await render(390, `<style>.gb-slot[class] { display: inline-block; width: 36px; }</style><main class="wrap">
      ${card(0, slot + slot).replaceAll('display:inline-block;', '')}${card(1, '<button class="gb">+</button>' + slot).replaceAll('display:inline-block;', '')}</main>
      <table class="club-table"><tr><td class="analysis-cell"><span class="gb gb-slot" id="cell"></span></td></tr></table>`);
    expect(box(doc, 'acts0').left - box(doc, 'meta0').right).toBeLessThanOrEqual(10);
    expect(style(doc, 'b0').display).toBe('none');
    expect(style(doc, 'b1').display).not.toBe('none');
    expect(box(doc, 'acts1').left - box(doc, 'b1').left).withContext('nur das echte Abzeichen').toBeLessThan(60);
    expect(box(doc, 'cell').width).toBe(36);
  });

  it('Reiter: die Linie beginnt und endet mit der Inhaltskante, der aktive Unterstrich liegt auf ihr (d16)', async () => {
    const doc = await render(1366, `<nav class="wrap mid tabs" id="tabs"><a id="a" class="on">Prognosen</a><a>Vereinspartien</a></nav>
      <main class="wrap mid"><div id="c">Inhalt</div></main>`);
    const s = style(doc, 'tabs'), nav = box(doc, 'tabs'), c = box(doc, 'c');
    expect(s.borderBottomWidth).toBe('0px');
    expect(s.backgroundPositionX).toBe('16px');
    expect(s.backgroundSize).toBe('calc(100% - 32px) 1px');
    expect(nav.left + 16).toBeCloseTo(c.left, 0);
    expect(nav.right - 16).toBeCloseTo(c.right, 0);
    expect(box(doc, 'a').bottom).toBeCloseTo(nav.bottom, 0);
    const el = doc.getElementById('tabs')!;
    expect(el.scrollHeight).toBeLessThanOrEqual(el.clientHeight);
  });

  // vorher --line, rund 1,3:1 — man sah kaum, wo ein Feld anfängt
  for (const dark of [false, true]) {
    it(`Feldrahmen mindestens 3:1 gegen Karte und Seite (${dark ? 'dunkel' : 'hell'}, d16)`, async () => {
      const doc = await render(1000, `<div class="account"><label class="club-switch"><select></select></label></div><div class="pick"><select></select></div>
        <div class="linkrow"><input></div><div class="club-search"><input></div><label class="field"><input></label><label class="field"><select></select></label>
        <label class="field"><textarea></textarea></label><input class="bc-search"><table class="review-table"><tr><td><select class="pairing-pick"></select></td></tr></table>
        <lh-root><app-login><div class="mat-mdc-card"><i id="mask" style="color:var(--mat-sys-outline)"></i></div></app-login>
          <app-privacy><div class="mat-mdc-card"><i id="legal" style="color:var(--mat-sys-outline)"></i></div></app-privacy></lh-root>
        <i id="line" style="color:var(--line)"></i><i id="paper" style="color:var(--paper)"></i><i id="surface" style="color:var(--surface)"></i>`, dark);
      const fields = Array.from(doc.querySelectorAll('input, select, textarea')).map(f => doc.defaultView!.getComputedStyle(f).borderTopColor);
      expect(fields.length).toBe(9);
      for (const color of [...fields, style(doc, 'mask').color]) {
        for (const ground of ['paper', 'surface']) {
          expect(contrast(parseColor(color), parseColor(style(doc, ground).color))).withContext(`${color} auf ${ground}`).toBeGreaterThanOrEqual(3);
        }
      }
      expect(style(doc, 'legal').color).withContext('Trennlinien der Rechtsseiten bleiben zart').toBe(style(doc, 'line').color);
    });
  }

  it('Verein bearbeiten: Felder und Gruppensuche enden an derselben Kante', async () => {
    const doc = await render(1200, `<main class="wrap mid"><section class="panel club-edit"><form><label class="field">Name <input id="n"></label></form>
      <label class="field group-search">Gruppe hinzufügen <input type="search" id="g"></label></section></main>`);
    expect(Math.abs(box(doc, 'n').right - box(doc, 'g').right)).toBeLessThanOrEqual(1);
    expect(box(doc, 'n').width).toBeLessThanOrEqual(570);
  });

  it('Vereine-Tabelle: „Bearbeiten“ auf der Linie des Zeilentexts', async () => {
    const doc = await render(1200, `<table class="rtable clubs-tbl"><tbody><tr><td class="club-name">SK Testdorf</td><td id="d">30.12.2026</td>
      <td><button type="button" class="btn-link" id="e">Bearbeiten</button></td></tr></tbody></table>`);
    expect(Math.abs(textMid(doc, 'd') - textMid(doc, 'e'))).toBeLessThanOrEqual(1);
  });
});
