import { Component, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { LEGAL_SITE } from '@rh/core/legal-site';
import { PrivacyComponent } from '@rh/features/legal/privacy.component';
import { ForgotPasswordComponent } from '@rh/features/auth/forgot-password.component';
import { LoginComponent } from '@rh/features/auth/login.component';
import { RegisterComponent } from '@rh/features/auth/register.component';
import { clubhubConfig } from './app.config';
import { contrast, parseColor, resolveColor, setDarkTheme } from '@rh/testing/contrast';
import { flexAlign } from '@rh/testing/flex-align';

/** Der Löschknopf der geteilten Seite „Konto löschen" als echter Material-Knopf. */
@Component({
  standalone: true,
  imports: [MatButtonModule],
  template: `<a mat-flat-button color="warn" class="delete-now" href="#">Konto in RookHub löschen</a>`,
})
class DeleteButtonComponent {}

/**
 * Regeln aus clubhub.scss (das Karma für ClubHub mitlädt), die an keiner eigenen Komponente hängen: die Karteireiter
 * der App-Hülle, RookHubs Anmelde-Maske in ClubHub-Farben und der Abstand über der klebenden Speichern-Leiste.
 * Geprüft wird an nachgebautem Markup — dieselben Klassen wie in den Vorlagen.
 */
describe('clubhub.scss', () => {
  let host: HTMLElement;

  function mount(html: string): HTMLElement {
    host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    return host;
  }

  /** Vor Längenmessungen: die Webschriften (Zilla Slab/Atkinson) müssen geladen sein — sonst misst der Test mit der
   *  Ersatzschrift, die breiter läuft und Zeilen umbricht (CI: mal 206 px, mal 233 px für dasselbe Markup). */
  async function fontsLoaded(): Promise<void> {
    void host.offsetHeight;                         // Layout anstoßen, damit benutzte Schriften angefordert werden
    await document.fonts.ready;
    await new Promise<void>(r => requestAnimationFrame(() => r()));
  }

  afterEach(() => host?.remove());

  const rootVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  it('Karteireiter: aktiver und inaktiver haben dieselbe Schrift, dieselben Polster und dieselbe Grundlinie', () => {
    const el = mount(`<header class="top"><nav class="wrap tabs"><a class="on">Kartei</a><a>Gruppen</a></nav></header>`);
    const [on, off] = Array.from(el.querySelectorAll<HTMLElement>('.tabs a'));
    const style = (a: HTMLElement) => {
      const s = getComputedStyle(a);
      return [s.fontSize, s.fontWeight, s.fontFamily, s.paddingTop, s.paddingBottom, s.lineHeight];
    };
    expect(style(on)).toEqual(style(off));
    const textBottom = (a: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(a.firstChild!);
      return Math.round(range.getBoundingClientRect().bottom);
    };
    expect(textBottom(on)).toBe(textBottom(off));                                       // vorher 3 px höher
    expect(getComputedStyle(on).backgroundColor).not.toBe(getComputedStyle(off).backgroundColor);
  });

  it('Anmelde-Maske: Karte, Knopf und Fokus in ClubHub-Farben, Überschrift in Zilla Slab', () => {
    const el = mount(`<app-login><div class="auth-container"><div class="mat-mdc-card">
      <p class="auth-required">Hinweis</p></div></div></app-login>`);
    const card = el.querySelector<HTMLElement>('.mat-mdc-card')!;
    const cs = getComputedStyle(card);
    expect(cs.getPropertyValue('--mat-sys-primary').trim()).toBe(rootVar('--primary'));
    expect(cs.getPropertyValue('--mat-sys-on-primary').trim()).toBe(rootVar('--primary-ink'));
    expect(cs.getPropertyValue('--mat-card-elevated-container-color').trim()).toBe(rootVar('--card'));
    expect(cs.getPropertyValue('--mat-card-title-text-font')).toContain('Zilla Slab');
    expect(cs.getPropertyValue('--mat-button-filled-container-shape').trim()).toBe('8px');
    // Hauptknopf wie .btn (z1-c-login-btn): 44 px hoch, 16 px fett.
    expect(cs.getPropertyValue('--mat-button-filled-container-height').trim()).toBe('44px');
    expect(cs.getPropertyValue('--mat-button-filled-label-text-size').trim()).toBe('16px');
    expect(cs.getPropertyValue('--mat-button-filled-label-text-weight').trim()).toBe('700');
    expect(cs.borderTopStyle).toBe('solid');
    // Der Hinweis-Kasten trägt die Primärfarbe als Kante statt Hellblau.
    const probe = document.createElement('span');
    probe.style.color = 'var(--primary)';
    card.appendChild(probe);
    expect(getComputedStyle(card.querySelector('.auth-required')!).borderLeftColor).toBe(getComputedStyle(probe).color);
  });

  // Design-Durchsicht d14 (d14-c-feldrahmen-kontrast): vorher --line, 1,3–1,4:1 — man sah kaum, wo das Feld anfängt.
  for (const dark of [false, true]) {
    it(`Feldrahmen heben sich mit mindestens 3:1 von Karte und Seite ab (${dark ? 'dunkel' : 'hell'})`, () => {
      const before = setDarkTheme(dark);
      try {
        const el = mount(`<label class="field"><input></label><label class="field"><select></select></label>
          <label class="field"><textarea></textarea></label><input class="bare-input">
          <app-login><div class="mat-mdc-card"></div></app-login>`);
        const outline = getComputedStyle(el.querySelector('.mat-mdc-card')!).getPropertyValue('--mat-sys-outline').trim();
        const borders = Array.from(el.querySelectorAll('input, select, textarea'))
          .map(f => parseColor(getComputedStyle(f).borderTopColor));
        expect(borders.length).toBe(4);
        for (const line of [...borders, resolveColor(outline)]) {
          for (const ground of ['--card', '--paper']) {
            expect(contrast(line, resolveColor(`var(${ground})`))).withContext(ground).toBeGreaterThanOrEqual(3);
          }
        }
      } finally { setDarkTheme(before); }
    });
  }

  // UI-Sweep 2026-10-11 (d2-c-auth-centered): die 80vh-Zentrierung liess am Handy 240–280 px leer über der Karte.
  it('Anmelde-Masken: keine 80vh-Zentrierung — die Karte steht direkt unter dem Kopf', () => {
    const el = mount(`<ch-root><main class="wrap"><app-forgot-password><div class="auth-container">
      <div class="mat-mdc-card"></div></div></app-forgot-password></main></ch-root>`);
    const box = getComputedStyle(el.querySelector('.auth-container')!);
    expect(box.minHeight).toBe('0px');
    expect(box.paddingTop).toBe('8px');
  });

  // d16-c-anmeldekarten-links-einheitlich: Kartenaktionen standen in Textfarbe und 4 px rechts neben Hauptknopf und Textlinks.
  const AUTH_PAGES: [string, Type<unknown>, number][] = [
    ['app-login', LoginComponent, 2], ['app-register', RegisterComponent, 2], ['app-forgot-password', ForgotPasswordComponent, 2],
  ];
  for (const dark of [false, true]) {
    for (const [tag, type, count] of AUTH_PAGES) {
      it(`${tag} (${dark ? 'dunkel' : 'hell'}): alle Links in der Primärfarbe, der erste je Zeile an der Kante des Hauptknopfs`, () => {
        const before = setDarkTheme(dark);
        try {
          TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
            provideTranslateService({ fallbackLang: 'de' })] });
          mount(`<ch-root><main class="wrap"><${tag}></${tag}></main></ch-root>`);
          const f = TestBed.createComponent(type);
          f.detectChanges();
          host.querySelector(tag)!.appendChild(f.nativeElement);
          const edge = host.querySelector('button[type="submit"]')!.getBoundingClientRect().left;
          const links = Array.from(host.querySelectorAll<HTMLElement>('.mat-mdc-card a'));
          expect(links.length).toBe(count);
          const box = (a: HTMLElement) => {
            const range = document.createRange();
            range.selectNodeContents(a.querySelector('.mdc-button__label') ?? a);
            return range.getBoundingClientRect();
          };
          for (const a of links) {
            const label = a.textContent!.trim();
            expect(parseColor(getComputedStyle(a).color)).withContext(label).toEqual(resolveColor('var(--primary)'));
            const firstInRow = a === a.parentElement!.querySelector('a');
            if (firstInRow && !a.closest('.no-email')) {
              expect(Math.abs(box(a).left - edge)).withContext(label).toBeLessThanOrEqual(1);
            }
          }
          if (tag === 'app-register') expect(getComputedStyle(links[0]).fontSize).toBe(getComputedStyle(links[1]).fontSize);
        } finally { setDarkTheme(before); }
      });
    }
  }

  // UI-Sweep 2026-10-11 (d2-c-legal-line): Karte 660 px statt 760 (vorher 90–95 Zeichen). Runde z2
  // (z2-rk-legal-zeilenlaenge): 660 px ergaben bei 17 px noch ~80 Zeichen — jetzt Textspalte 33em + Polster, ≤ ~75.
  it('Rechtsseiten: Karte = 33em-Textspalte + 32 px Polster, höchstens ~75 Zeichen je Zeile', () => {
    const el = mount(`<ch-root><main class="wrap"><app-privacy><div class="legal-container"><div class="mat-mdc-card">
      </div></div></app-privacy></main></ch-root>`);
    const card = getComputedStyle(el.querySelector('.mat-mdc-card')!);
    const fs = parseFloat(card.fontSize);
    const max = parseFloat(card.maxWidth);
    expect(max).toBeCloseTo(33 * fs + 32, 0);
    expect(max).toBeLessThan(660);
    // z3-c-recht-kartenkante: dieselbe Einheit wie die Textspalte (16-px-Material-Schrift) — 560 px, rechts wie links 16 px.
    expect(fs).toBe(16);
    expect(max).toBe(560);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `${card.fontWeight} ${card.fontSize} ${card.fontFamily}`;
    const sample = 'Der Knopf unten öffnet in deinem Profil die Karte „Konto löschen“ – bist du nicht angemeldet, meldest du dich zuerst an.';
    expect((max - 32) / (ctx.measureText(sample).width / sample.length)).withContext('Zeichen je Zeile').toBeLessThanOrEqual(76);
  });

  // UI-Sweep 2026-10-12 (z3-c-gruppen-karte-polster): der Absatz unter dem Gruppennamen bringt keinen Standardrand mit.
  it('Gruppenkarte: Infozeile ohne Rand unten — Polster oben und unten gleich', () => {
    const el = mount(`<ul class="groups"><li class="group"><div><h2>Anfänger</h2><p class="kid-meta">Freitag</p></div></li></ul>`);
    const meta = getComputedStyle(el.querySelector('.kid-meta')!);
    expect(meta.marginTop).toBe('4px');
    expect(meta.marginBottom).toBe('0px');
  });

  it('Gruppenkarte am Handy einspaltig (die Handy-Regel greift trotz .groups > .group)', async () => {
    const restore = await narrow(390);
    try {
      const el = mount(`<ul class="groups"><li class="group"><div><h2>Anfänger</h2></div><div>Aktion</div></li></ul>`);
      expect(getComputedStyle(el.querySelector('.group')!).gridTemplateColumns.split(' ').length).toBe(1);
    } finally { restore(); }
  });

  // d14-c-datenschutz-gruppenzeile-als-karte: die Fristen-Tabelle hat Zeilen mit der Klasse „group“
  it('Gruppenzeile einer Tabelle (Datenschutz) wird nicht zur Karte', () => {
    const el = mount(`<table style="width:500px"><tbody><tr class="group"><th colspan="2">Konto</th></tr><tr><td>a</td><td>b</td></tr></tbody></table>`);
    const row = getComputedStyle(el.querySelector('tr.group')!);
    expect(row.display).toBe('table-row');
    expect(row.borderTopWidth).toBe('0px');
    expect(row.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  // UI-Sweep 2026-10-12 (z3-c-fuss-umbruch): die Links bilden eine Gruppe mit demselben Abstand wie die Fußzeile.
  it('Fußzeile: Linkgruppe umbricht geschlossen und übernimmt den Abstand der Fußzeile', () => {
    const el = mount(`<footer class="wrap foot"><span>v1</span><span class="foot-links"><a>Impressum</a><a>Datenschutz</a></span></footer>`);
    const foot = getComputedStyle(el.querySelector('.foot')!);
    const links = getComputedStyle(el.querySelector('.foot-links')!);
    expect(links.display).toBe('flex');
    expect(links.flexWrap).toBe('wrap');
    expect(links.columnGap).toBe(foot.columnGap);
  });

  // UI-Sweep d3 (d3-c-footer-links-tippziel-klein): am Handy waren die Fußlinks ≈ 17 px hoch.
  it('Fußzeile am Handy: jeder Link ist ein 44-px-Tippziel, Version und Links bleiben in einer Zeile', async () => {
    const restore = await narrow(390);
    try {
      const el = mount(`<footer class="wrap foot"><span>v0.807.0</span><span class="foot-links"><a>Konto verknüpfen</a>
        <a>Impressum</a><a>Datenschutz</a></span></footer>`);
      await fontsLoaded();
      const links = Array.from(el.querySelectorAll<HTMLElement>('.foot-links a'));
      for (const a of links) expect(a.getBoundingClientRect().height).withContext(a.textContent!).toBeGreaterThanOrEqual(44);
      const tops = [el.querySelector('.foot > span')!, ...links].map(n => Math.round(n.getBoundingClientRect().top));
      expect(new Set(tops).size).withContext('eine Zeile').toBe(1);
    } finally {
      restore();
    }
  });

  // d16-c-fusslinks-tablet-tippziel: am Touch-Tablet (960 px) griff die Handy-Abfrage nicht. Karma hat keinen groben
  // Zeiger — geprüft wird, an welcher Abfrage die 44-px-Regel hängt.
  it('Fußzeile: die 44-px-Tippziele gelten auch für groben Zeiger, nicht nur am Handy', () => {
    const media = Array.from(document.styleSheets)
      .flatMap(sh => { try { return Array.from(sh.cssRules); } catch { return []; } })
      .filter((r): r is CSSMediaRule => r instanceof CSSMediaRule)
      .filter(m => Array.from(m.cssRules).some(r => r instanceof CSSStyleRule && r.selectorText.includes('.foot-links a')
        && r.style.minHeight === '44px'));
    expect(media.length).toBe(1);
    expect(media[0].conditionText.split(',').map(q => q.trim())).toEqual(['(pointer: coarse)', '(max-width: 640px)']);
  });

  // UI-Sweep d3 (d3-c-gruppe-textlinks-tippziel-klein): .btn-link war ≈ 30 px hoch — die Trefferfläche (::after) misst ≥ 44 px,
  // die sichtbare Zeile bleibt gleich hoch.
  it('Textknopf .btn-link: Trefferfläche mindestens 44 px hoch, ohne die Zeile zu strecken', () => {
    const el = mount(`<ul class="notes"><li>Lena <button type="button" class="btn-link danger">aus der Gruppe nehmen</button></li></ul>`);
    const btn = el.querySelector<HTMLElement>('.btn-link')!;
    const after = getComputedStyle(btn, '::after');
    expect(getComputedStyle(btn).position).toBe('relative');
    expect(after.position).toBe('absolute');
    expect(parseFloat(after.height)).toBeGreaterThanOrEqual(44);
    expect(btn.getBoundingClientRect().height).toBeLessThan(44);
  });

  it('Anmelde-Maske außerhalb der Anmeldung bleibt unberührt', () => {
    const el = mount(`<div class="mat-mdc-card"></div>`);
    expect(getComputedStyle(el.querySelector('.mat-mdc-card')!).getPropertyValue('--mat-card-title-text-font').trim()).toBe('');
  });

  it('mit klebender Speichern-Leiste scrollt ein fokussiertes Feld über die Leiste statt darunter', () => {
    mount(`<form class="sheet form"><input><div class="actions form-save"><button class="btn primary">Kind anlegen</button></div></form>`);
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
    const bar = host.querySelector<HTMLElement>('.form-save')!;
    expect(pad).toBeGreaterThanOrEqual(bar.getBoundingClientRect().height);
  });
  /** Viewport des Test-Dokuments (Karma-iframe) schmal stellen; Rückgabe = zurücksetzen (Muster turnier-navbar.spec). */
  async function narrow(width: number): Promise<() => void> {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma läuft nicht im iframe — der Viewport lässt sich nicht verstellen');
    const prev = frame!.style.width;
    frame!.style.width = `${width}px`;
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    return () => { frame!.style.width = prev; };
  }

  // UI-Sweep d2-c-form-save-bar: am Handy EINE Reihe Knöpfe statt zwei (111 px)
  it('Speichern-Leiste beim Anlegen am Handy: eine Reihe, höchstens 64 px, „+ Weiteres" kurz', async () => {
    const restore = await narrow(390);
    try {
      mount(`<main class="wrap"><form class="sheet form"><input><div class="actions form-save">
        <button class="btn primary">Kind anlegen</button>
        <button class="btn save-next" aria-label="Weiteres Kind anlegen"><span class="long">Weiteres Kind anlegen</span><span class="short">+ Weiteres</span></button>
        <button class="btn cancel">Abbrechen</button></div></form></main>`);
      const bar = host.querySelector<HTMLElement>('.form-save')!;
      expect(bar.getBoundingClientRect().height).toBeLessThanOrEqual(64);
      const tops = Array.from(bar.querySelectorAll<HTMLElement>('.btn')).map(b => Math.round(b.getBoundingClientRect().top));
      expect(new Set(tops).size).withContext('alle Knöpfe in einer Reihe').toBe(1);
      expect(getComputedStyle(bar.querySelector('.long')!).display).toBe('none');
      expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth + 1);
      const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
      expect(pad).toBeGreaterThanOrEqual(bar.getBoundingClientRect().height);
    } finally {
      restore();
    }
  });

  const rect = (sel: string) => host.querySelector(sel)!.getBoundingClientRect();

  // d15-c-code-textknoepfe-kleben
  it('zwei Textknöpfe nebeneinander: 8 px Abstand, Trefferflächen überlappen nicht, umgebrochen auf derselben Kante', () => {
    mount(`<p id="p" class="small" style="width: 500px"><span class="link-pair"><button type="button" class="btn-link" id="a">Neuen Code erzeugen</button>
      <button type="button" class="btn-link danger" id="b">Code verwerfen</button></span></p>`);
    const reach = (id: string) => Math.abs(parseFloat(getComputedStyle(host.querySelector(id)!, '::after').left));
    const gap = rect('#b').left - rect('#a').right;
    expect(gap).toBeGreaterThanOrEqual(8);
    expect(gap).toBeGreaterThanOrEqual(reach('#a') + reach('#b'));
    host.querySelector<HTMLElement>('#p')!.style.width = '180px';
    expect(rect('#b').left).toBeCloseTo(rect('#a').left, 0);
    const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
    expect(mid(rect('#b')) - mid(rect('#a'))).toBeGreaterThanOrEqual(44);
  });

  // d15-c-gruppen-titel-wiederholt-reiter
  it('Gruppenliste am Handy: Titel nur für Vorleser, Kopf ohne Knopf nimmt keinen Platz; ab 641 px sichtbar', async () => {
    const html = `<div class="page-head groups-head" id="leer"><h1>Gruppen</h1></div>
      <div class="page-head groups-head" id="voll"><h1>Gruppen</h1><button type="button" class="btn primary">Gruppe anlegen</button></div>`;
    let restore = await narrow(390);
    try {
      mount(html);
      expect(rect('#leer h1').width).toBeLessThanOrEqual(1);
      expect(rect('#leer').height).toBe(0);
      expect(getComputedStyle(host.querySelector('#leer')!).marginBottom).toBe('0px');
      expect(rect('#voll').height).toBeGreaterThanOrEqual(44);
    } finally { restore(); }
    restore = await narrow(800);
    try { expect(rect('#leer h1').height).toBeGreaterThan(20); } finally { restore(); }
  });

  // d15-c-gruppe-anlegen-formular-klebt
  it('Anlegeformular steht 12 px über der ersten Gruppenkarte', () => {
    mount(`<form class="sheet form new-group"><input></form><p class="err status-line"></p>
      <ul class="groups"><li class="group"><h2>Anfänger</h2></li></ul>`);
    expect(rect('.groups').top - rect('.new-group').bottom).toBeCloseTo(12, 0);
  });

  // d15-c-gemeinsam-analysieren-klebt
  it('Abschnitt „Gemeinsam analysieren“: 16–24 px unter dem Fotohinweis', () => {
    mount(`<section class="photos-section"><h2>Fotos</h2><p class="muted small photo-hint">Beim ersten Foto wird die Einheit gespeichert.</p></section>
      <section class="room-section"><h2>Gemeinsam analysieren</h2></section>`);
    const gap = rect('.room-section h2').top - rect('.photo-hint').bottom;
    expect(gap).toBeGreaterThanOrEqual(16);
    expect(gap).toBeLessThanOrEqual(24);
  });

  // d15-c-karteiblatt-abschnitt-luft-unten
  it('Karteiblatt: endet ein Abschnitt mit einem Satz, bleiben unten 16 px', () => {
    mount(`<article class="sheet"><section><h2>Kontakte</h2><p class="muted">Noch kein Kontakt eingetragen.</p></section></article>`);
    expect(rect('.sheet section').bottom - rect('.sheet p').bottom).toBeCloseTo(16, 0);
  });

  // d16-c-verknuepfung-abstand-unter-kopflinie: 33 px (Polster + Absatzrand) statt 16 px wie im Formularzustand.
  it('Karteiblatt: beginnt ein Abschnitt mit einem Satz, stehen 16 px unter der Kopflinie', () => {
    mount(`<article class="sheet"><header class="sheet-head"><h1>Verknüpfung</h1></header>
      <section><p class="linked">Dein Konto ist verknüpft.</p><button class="btn">Verknüpfung lösen</button></section></article>`);
    expect(rect('.sheet p').top - rect('.sheet-head').bottom).toBeCloseTo(16, 0);
  });

  // d15-c-verknuepfen-hinweis-am-kartenrand
  it('Konto verknüpfen: Hinweis steht näher am Knopf als am unteren Kartenrand', async () => {
    const restore = await narrow(390);
    try {
      mount(`<section class="sheet"><form class="form"><div class="code-row"><label class="field code-field"><span>Code</span><input class="code-input"></label>
        <button type="button" class="btn primary">Konto verknüpfen</button></div><p class="err need">Bitte zuerst den Code eingeben.</p></form>
        <p class="err status-line"></p></section>`);
      const above = rect('.need').top - rect('.btn').bottom;
      const below = rect('.sheet').bottom - rect('.need').bottom;
      expect(above).toBeGreaterThanOrEqual(6);
      expect(below).toBeGreaterThanOrEqual(14);
      expect(below).toBeGreaterThan(above);
    } finally { restore(); }
  });

  for (const dark of [false, true]) {
    // d15-c-platzhalter-kontrast-dunkel
    it(`Platzhalter in Feldern mindestens 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const before = setDarkTheme(dark);
      try {
        const el = mount(`<label class="field"><input placeholder="x"></label><label class="field"><textarea placeholder="x"></textarea></label><input class="bare-input" placeholder="x">`);
        for (const f of Array.from(el.querySelectorAll('input, textarea'))) {
          const s = getComputedStyle(f, '::placeholder');
          expect(s.opacity).toBe('1');
          expect(contrast(parseColor(s.color), resolveColor('var(--card)'))).toBeGreaterThanOrEqual(4.5);
        }
      } finally { setDarkTheme(before); }
    });

    // d15-c-404-knopf-material
    it(`Seite nicht gefunden (${dark ? 'dunkel' : 'hell'}): Knopf in Primärfarbe, Radius 8, 44 px`, () => {
      const before = setDarkTheme(dark);
      try {
        const el = mount(`<ch-root><main class="wrap"><app-not-found><div class="nf-actions"></div></app-not-found></main></ch-root>`);
        const s = getComputedStyle(el.querySelector('.nf-actions')!);
        const v = (name: string) => s.getPropertyValue(`--mat-button-filled-${name}`).trim();
        expect(v('container-color')).toBe(rootVar('--primary'));
        expect(v('label-text-color')).toBe(rootVar('--primary-ink'));
        expect(v('container-shape')).toBe('8px');
        expect(v('container-height')).toBe('44px');
        expect(v('label-text-font')).toContain('Atkinson Hyperlegible');
      } finally { setDarkTheme(before); }
    });
  }

  // d15-c-rechtsseiten-innenrand-rechts: mit der echten Seite — der Test oben misst nur die leere Karte.
  it('Rechtsseiten: Text endet rechts so weit vor dem Kartenrand, wie er links beginnt', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      provideTranslateService({ fallbackLang: 'de' }), ...clubhubConfig.providers.filter(p => (p as { provide?: unknown })?.provide === LEGAL_SITE)] });
    mount('<ch-root><main class="wrap" style="width: 820px"><app-privacy></app-privacy></main></ch-root>');
    const f = TestBed.createComponent(PrivacyComponent);
    f.detectChanges();
    host.querySelector('app-privacy')!.appendChild(f.nativeElement);
    const card = rect('mat-card');
    const p = rect('mat-card-content > p');
    expect(Math.abs((p.left - card.left) - (card.right - p.right))).toBeLessThanOrEqual(2);
  });

  // UI-Sweep d2-c-kartei-lead: Suche, Gruppenchips und Archiv in einer Zeile (ab 641 px)
  it('Kartei: Suche, Chips und Archiv in einer Zeile, das Label „Suchen" nur für Vorleser', () => {
    mount(`<main class="wrap" style="width: 900px"><div class="tools with-chips">
      <label class="field search"><span class="sr-only">Suchen</span><input type="search" placeholder="Name suchen"></label>
      <div class="filter-chips"><button class="chip-btn">Alle</button><button class="chip-btn">Anfänger <span class="n">2</span></button></div>
      <label class="check"><input type="checkbox"> Archiv</label></div></main>`);
    const label = host.querySelector<HTMLElement>('.sr-only')!;
    expect(label.getBoundingClientRect().height).toBeLessThanOrEqual(1);
    if (window.innerWidth > 640) {
      const mid = (sel: string) => { const r = host.querySelector(sel)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
      expect(Math.abs(mid('.filter-chips') - mid('.search input'))).toBeLessThan(12);
      expect(Math.abs(mid('.check') - mid('.search input'))).toBeLessThan(12);
    }
  });

  // Falz-Runde 16.10.: Kartei am Handy mit Trainingsstreifen — Vorlauf 54–70 % (zwei Streifen, Titelzeile, zwei Werkzeugzeilen,
  // Registerbuchstabe in eigener Zeile). Jetzt: EIN schlanker Streifen, Suche + Anlege-Knöpfe in Zeile 1, Chips + Archiv +
  // Zähler in Zeile 2, Buchstabe links neben der Karte. Kopf der App (≈ 132 px bis zum Inhalt) + dieser Block ≤ 338 px.
  it('Kartei am Handy: erste Karte höchstens 206 px unter dem Seitenanfang, auch mit Trainingsstreifen', async () => {
    const restore = await narrow(390);
    try {
      mount(`<main class="wrap"><p class="today"><strong>Heute ist Freitag – Anwesenheit abhaken:</strong>
        <span class="today-links"><a class="btn">Anfänger</a><a class="btn">Fortgeschrittene</a></span></p>
        <div class="kartei-top"><div class="page-head kartei-head"><h1>Kartei</h1><div class="actions">
          <a class="btn primary"><span class="long">Kind anlegen</span><span class="short">+ Kind</span></a>
          <a class="btn"><span class="long">Trainer anlegen</span><span class="short">+ Trainer</span></a></div></div>
        <div class="tools with-chips"><label class="field search"><span class="sr-only">Suchen</span><input type="search" placeholder="Name suchen"></label>
          <div class="filter-chips"><button class="chip-btn all">Alle<span class="n handy"> 3</span></button><button class="chip-btn">Anfänger <span class="n">2</span></button>
            <button class="chip-btn">Fortgeschrittene <span class="n">0</span></button><button class="chip-btn archive">Archiv</button></div>
          <label class="check"><input type="checkbox"> Archiv</label><p class="count">3 Kinder</p></div></div>
        <section class="register"><h2 class="letter">F</h2><ul class="cards"><li class="kid"><a class="kid-main">Felix</a></li></ul></section></main>`);
      await fontsLoaded();
      const top = host.querySelector('main')!.getBoundingClientRect().top;
      const kid = host.querySelector('li.kid')!.getBoundingClientRect();
      expect(kid.top - top).toBeLessThanOrEqual(206);
      expect(kid.left - host.querySelector('.register')!.getBoundingClientRect().left).withContext('Buchstabe links daneben').toBeGreaterThan(20);
      const r = (sel: string) => host.querySelector(sel)!.getBoundingClientRect();
      expect(Math.abs(r('.search input').top - r('.kartei-head .actions').top)).withContext('Suche + Knöpfe in Zeile 1').toBeLessThan(10);
      expect(r('.kartei-top h1').height).withContext('Titel nur für Vorleser').toBeLessThanOrEqual(1);
      expect(r('.chip-btn.archive').top).withContext('Archiv in Zeile 2').toBeGreaterThan(r('.search input').bottom - 2);
      expect(r('.filter-chips').top).withContext('Chips in Zeile 2').toBeGreaterThan(r('.search input').bottom - 2);
      expect(r('.filter-chips').width).withContext('Chips nicht zusammengequetscht').toBeGreaterThan(150);
      expect(r('.today').height).withContext('ein schlanker Streifen').toBeLessThan(100);
      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
    } finally {
      restore();
    }
  });

  // d4-c-kartei-filterchips-abgeschnitten: die wischbare Chipzeile endete ohne Scrollleiste an einer harten Kante.
  it('Kartei am Handy: wischbare Chipzeile läuft rechts mit Verlauf aus, der letzte Chip lässt sich ganz ins Bild wischen', async () => {
    const restore = await narrow(390);
    try {
      mount(`<main class="wrap"><div class="kartei-top"><div class="page-head kartei-head"><h1>Kartei</h1><div class="actions">
          <a class="btn primary"><span class="long">Kind anlegen</span><span class="short">+ Kind</span></a></div></div>
        <div class="tools with-chips"><label class="field search"><input type="search"></label>
          <div class="filter-chips"><button class="chip-btn all">Alle</button><button class="chip-btn">Anfänger <span class="n">2</span></button>
            <button class="chip-btn">Fortgeschrittene <span class="n">0</span></button></div>
          <label class="check"><input type="checkbox"> Archiv</label><p class="count">3 Kinder</p></div></div></main>`);
      const chips = host.querySelector<HTMLElement>('.filter-chips')!;
      const cs = getComputedStyle(chips);
      const mask = cs.getPropertyValue('mask-image') || cs.getPropertyValue('-webkit-mask-image');
      expect(mask).toContain('linear-gradient');
      expect(cs.overflowX).toBe('auto');
      expect(chips.scrollWidth).withContext('die Zeile läuft wirklich über').toBeGreaterThan(chips.clientWidth);
      chips.scrollLeft = chips.scrollWidth;
      const last = host.querySelector<HTMLElement>('.filter-chips .chip-btn:last-child')!.getBoundingClientRect();
      expect(last.right).withContext('am Ende steht der letzte Chip vor dem Verlauf').toBeLessThanOrEqual(chips.getBoundingClientRect().right - 27);
    } finally {
      restore();
    }
  });

  // d5-c-kartei-filterchip-hinter-archiv: Häkchen „Archiv" und Zähler teilten sich Zeile 2 mit den Chips — für die wischbare
  // Chipzeile blieben ≈ 210 px, vom dritten Chip nur ein „F". Jetzt nimmt sie die ganze Zeile; „Archiv" ist der letzte Chip,
  // die Kinderzahl steht im Chip „Alle".
  it('Kartei am Handy: Chipzeile über die volle Breite, „Archiv" als Chip, Zahl im Chip „Alle"', async () => {
    const restore = await narrow(390);
    try {
      mount(`<main class="wrap"><div class="kartei-top"><div class="page-head kartei-head"><h1>Kartei</h1><div class="actions">
          <a class="btn primary"><span class="long">Kind anlegen</span><span class="short">+ Kind</span></a>
          <a class="btn"><span class="long">Trainer anlegen</span><span class="short">+ Trainer</span></a></div></div>
        <div class="tools with-chips"><label class="field search"><input type="search" placeholder="Name suchen"></label>
          <div class="filter-chips"><button class="chip-btn all">Alle<span class="n handy"> 3</span></button>
            <button class="chip-btn">Anfänger <span class="n">2</span></button>
            <button class="chip-btn fort">Fortgeschrittene <span class="n">0</span></button><button class="chip-btn archive">Archiv</button></div>
          <label class="check"><input type="checkbox"> Archiv</label><p class="count">3 Kinder</p></div></div></main>`);
      await fontsLoaded();
      const r = (sel: string) => host.querySelector(sel)!.getBoundingClientRect();
      const chips = r('.filter-chips');
      // rechter Zeilenrand = Inhaltskante von .wrap (bei 390 px ohne Scrollleiste 374 px; Karma-iframe zieht ggf. eine ab)
      const wrap = host.querySelector<HTMLElement>('main.wrap')!;
      const edge = wrap.getBoundingClientRect().right - parseFloat(getComputedStyle(wrap).paddingRight);
      expect(chips.right).withContext('Chipzeile endet am Zeilenrand').toBeCloseTo(edge, -0.5);
      const fort = r('.chip-btn.fort');
      const visible = Math.min(fort.right, chips.right - 28) - fort.left;
      expect(visible).withContext('„Fortgeschrittene" mindestens zur Hälfte vor dem Verlauf').toBeGreaterThanOrEqual(fort.width / 2);
      expect(getComputedStyle(host.querySelector('.check')!).display).withContext('Häkchen am Handy weg').toBe('none');
      expect(getComputedStyle(host.querySelector('.tools .count')!).display).withContext('Zähler am Handy weg').toBe('none');
      expect(getComputedStyle(host.querySelector('.chip-btn.archive')!).display).withContext('Archiv-Chip sichtbar').not.toBe('none');
      expect(getComputedStyle(host.querySelector('.chip-btn.all .n')!).display).not.toBe('none');
      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
    } finally {
      restore();
    }
  });

  it('Kartei ab 641 px: Häkchen „Archiv" und Zähler wie bisher, kein Archiv-Chip, keine Zahl im Chip „Alle"', async () => {
    const restore = await narrow(1366);
    try {
      mount(`<main class="wrap"><div class="tools with-chips"><label class="field search"><input type="search"></label>
        <div class="filter-chips"><button class="chip-btn all">Alle<span class="n handy"> 3</span></button><button class="chip-btn archive">Archiv</button></div>
        <label class="check"><input type="checkbox"> Archiv</label><p class="count">3 Kinder</p></div></main>`);
      expect(getComputedStyle(host.querySelector('.chip-btn.archive')!).display).toBe('none');
      expect(getComputedStyle(host.querySelector('.chip-btn.all .n')!).display).toBe('none');
      expect(getComputedStyle(host.querySelector('.check')!).display).toBe('flex');
      expect(getComputedStyle(host.querySelector('.count')!).display).not.toBe('none');
    } finally {
      restore();
    }
  });

  // Falz-Runde 16.10.: Laptop (1366 × 768) mit Trainingsstreifen 43,5 % — der Streifen beginnt bei ≈ 137 px, also bis zur
  // ersten Karte ≤ 170 px (40 % = 307 px).
  it('Kartei am Laptop: erste Karte höchstens 170 px unter dem Seitenanfang, auch mit Trainingsstreifen', async () => {
    const restore = await narrow(1366);
    try {
      mount(`<main class="wrap"><p class="today"><strong>Heute ist Freitag: Anfänger trainiert.</strong><a class="btn">Anwesenheit abhaken</a></p>
        <div class="kartei-top"><div class="page-head kartei-head"><h1>Kartei</h1><div class="actions">
          <a class="btn primary"><span class="long">Kind anlegen</span><span class="short">+ Kind</span></a>
          <a class="btn"><span class="long">Trainer anlegen</span><span class="short">+ Trainer</span></a></div></div>
        <div class="tools with-chips"><label class="field search"><span class="sr-only">Suchen</span><input type="search" placeholder="Name suchen"></label>
          <div class="filter-chips"><button class="chip-btn all">Alle</button><button class="chip-btn">Anfänger <span class="n">2</span></button></div>
          <label class="check"><input type="checkbox"> Archiv</label><p class="count">2 Kinder</p></div></div>
        <section class="register"><h2 class="letter">F</h2><ul class="cards"><li class="kid"><a class="kid-main">Felix</a></li></ul></section></main>`);
      const top = host.querySelector('.today')!.getBoundingClientRect().top;               // Streifen beginnt bei ≈ 137 px
      expect(host.querySelector('li.kid')!.getBoundingClientRect().top - top).toBeLessThanOrEqual(170);
      expect(host.querySelector('.kartei-top h1')!.getBoundingClientRect().height).withContext('Titel sichtbar').toBeGreaterThan(20);
    } finally {
      restore();
    }
  });

  // UI-Sweep 2026-10-11 (r2-c-privacy-style)
  it('Datenschutzseite: ClubHub-Karte, Slab-Köpfe in Kopflinienfarbe, Links in Primärfarbe, kein Extra-Rand im .wrap', () => {
    const el = mount(`<ch-root><main class="wrap"><app-privacy><div class="legal-container"><div class="mat-mdc-card">
      <h2>Verantwortlicher</h2><a href="#x">Link</a></div></div></app-privacy></main></ch-root>`);
    const card = el.querySelector<HTMLElement>('.mat-mdc-card')!;
    const cs = getComputedStyle(card);
    expect(cs.getPropertyValue('--mat-sys-primary').trim()).toBe(rootVar('--primary'));
    expect(cs.getPropertyValue('--mat-card-title-text-font')).toContain('Zilla Slab');
    expect(getComputedStyle(el.querySelector('.legal-container')!).paddingLeft).toBe('0px');
    const probe = (v: string) => {
      const p = document.createElement('span');
      p.style.color = `var(${v})`;
      card.appendChild(p);
      return getComputedStyle(p).color;
    };
    const h2 = getComputedStyle(el.querySelector('h2')!);
    expect(h2.fontFamily).toContain('Zilla Slab');
    expect(h2.color).toBe(probe('--rule'));
    expect(getComputedStyle(el.querySelector('a')!).color).toBe(probe('--primary'));
  });

  // UI-Sweep d6 (d6-c-privacy-mobile-zu-lang): zugeklappte Abschnitte am Handy — Kopf wie die übrigen Slab-Köpfe, Linie in --line.
  it('Datenschutz-Aufklapper: Überschrift im summary in Zilla Slab und --rule, Trennlinie in --line', () => {
    const el = mount(`<ch-root><main class="wrap"><app-privacy><div class="legal-container"><div class="mat-mdc-card">
      <details class="legal-fold" style="border-top: 1px solid red"><summary><h2>Speicherdauer</h2></summary><p>Text</p></details>
      </div></div></app-privacy></main></ch-root>`);
    const card = el.querySelector<HTMLElement>('.mat-mdc-card')!;
    const probe = (v: string) => {
      const p = document.createElement('span');
      p.style.color = `var(${v})`;
      card.appendChild(p);
      return getComputedStyle(p).color;
    };
    const h2 = getComputedStyle(el.querySelector('summary h2')!);
    expect(h2.fontFamily).toContain('Zilla Slab');
    expect(h2.color).toBe(probe('--rule'));
    const fold = el.querySelector<HTMLElement>('details.legal-fold')!;
    fold.style.borderTopColor = '';
    expect(getComputedStyle(fold).borderTopColor).toBe(probe('--line'));
  });

  // d16-c-datenschutz-letzte-trennlinie: die Komponente setzt die untere Linie über :last-of-type (Spezifität 0,3,1).
  it('Datenschutz-Aufklapper: Linie unter dem letzten Abschnitt so zart wie die übrigen', () => {
    const el = mount(`<style>[data-c] details.legal-fold { border-top: 1px solid red; }
      [data-c] details.legal-fold:last-of-type { border-bottom: 1px solid red; }</style>
      <app-privacy data-c><div class="mat-mdc-card"><details class="legal-fold"><summary>A</summary></details>
      <details class="legal-fold"><summary>B</summary></details></div></app-privacy>`);
    const last = getComputedStyle(el.querySelectorAll('details.legal-fold')[1]);
    expect(last.borderBottomWidth).toBe('1px');
    expect(parseColor(last.borderBottomColor)).toEqual(resolveColor('var(--line)'));
    expect(parseColor(last.borderTopColor)).toEqual(resolveColor('var(--line)'));
  });

  // UI-Sweep 2026-10-11 (d1-x-account-delete-warn-ignored)
  for (const dark of [false, true]) {
    it(`Konto löschen (${dark ? 'dunkel' : 'hell'}): Knopf in --bad statt Primärgrün, Form wie .btn (Radius 8, ≥ 44 px), lesbar`, () => {
      document.documentElement.classList.toggle('dark-theme', dark);
      try {
        const el = mount(`<ch-root><main class="wrap"><app-account-deletion><div class="legal-container"><div class="mat-mdc-card">
          </div></div></app-account-deletion></main></ch-root>`);
        TestBed.configureTestingModule({ imports: [DeleteButtonComponent] });
        const fixture = TestBed.createComponent(DeleteButtonComponent);
        fixture.detectChanges();
        el.querySelector('.mat-mdc-card')!.appendChild(fixture.nativeElement);
        const btn = el.querySelector<HTMLElement>('.delete-now')!;
        const s = getComputedStyle(btn);
        const probe = document.createElement('span');
        probe.style.color = 'var(--bad)';
        el.appendChild(probe);
        expect(s.backgroundColor).toBe(getComputedStyle(probe).color);
        expect(contrast(parseColor(s.color), parseColor(s.backgroundColor))).toBeGreaterThanOrEqual(4.5);
        expect(s.borderTopLeftRadius).toBe('8px');
        expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        // z2-c-loeschknopf-schrift: Beschriftung wie .btn
        const label = getComputedStyle(btn.querySelector('.mdc-button__label') ?? btn);
        expect(parseFloat(label.fontSize)).toBeGreaterThanOrEqual(16);
        expect(Number(label.fontWeight)).toBeGreaterThanOrEqual(700);
      } finally {
        document.documentElement.classList.remove('dark-theme');
        TestBed.resetTestingModule();
      }
    });
  }

  // Codereview F4-017: der Gefahrknopf beim Überfahren war dunkel weiß auf #f07b72 (≈ 2,7:1).
  for (const dark of [false, true]) {
    it(`.btn.danger:hover (${dark ? 'dunkel' : 'hell'}): Schrift --bad-ink auf --bad, ≥ 4,5:1`, () => {
      const rules = Array.from(document.styleSheets).flatMap(sh => { try { return Array.from(sh.cssRules); } catch { return []; } })
        .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === '.btn.danger:hover');
      expect(rules.length).withContext('Regel .btn.danger:hover').toBeGreaterThan(0);
      expect(rules.at(-1)!.style.color.replace(/\s/g, '')).toBe('var(--bad-ink)');
      document.documentElement.classList.toggle('dark-theme', dark);
      try {
        const el = mount(`<span class="ink"></span><span class="bg"></span>`);
        const ink = el.querySelector<HTMLElement>('.ink')!, bg = el.querySelector<HTMLElement>('.bg')!;
        ink.style.color = 'var(--bad-ink)';
        bg.style.color = 'var(--bad)';
        expect(contrast(parseColor(getComputedStyle(ink).color), parseColor(getComputedStyle(bg).color))).toBeGreaterThanOrEqual(4.5);
      } finally {
        document.documentElement.classList.remove('dark-theme');
      }
    });
  }

  // a1-c-disabled-button-contrast: gesperrte Knöpfe waren pauschal 50 % durchsichtig (hell ≈ 2,4:1).
  for (const dark of [false, true]) {
    it(`gesperrte Knöpfe (${dark ? 'dunkel' : 'hell'}): volle Deckkraft, Schrift ≥ 4,5:1, Rahmen gestrichelt ≥ 3:1`, () => {
      document.documentElement.classList.toggle('dark-theme', dark);
      try {
        const el = mount(`<div class="sheet"><button class="btn" disabled>keine spätere ›</button>
          <button class="btn primary" disabled>Speichern</button><button class="btn danger" disabled>Trennen</button>
          <label class="btn slim upload disabled">Bild wählen</label></div>`);
        const card = parseColor(getComputedStyle(el.querySelector('.sheet')!).backgroundColor);
        for (const btn of Array.from(el.querySelectorAll<HTMLElement>('.btn'))) {
          const s = getComputedStyle(btn);
          const label = btn.textContent!.trim();
          expect(Number(s.opacity)).withContext(`${label}: Deckkraft`).toBe(1);
          expect(s.borderTopStyle).withContext(`${label}: Rahmen`).toBe('dashed');
          expect(contrast(parseColor(s.color), parseColor(s.backgroundColor))).withContext(`${label}: Schrift`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(parseColor(s.borderTopColor), card)).withContext(`${label}: Rahmen`).toBeGreaterThanOrEqual(3);
        }
      } finally {
        document.documentElement.classList.remove('dark-theme');
      }
    });
  }

  // a1-c-groups-meta-separator: Zeitplan (Freitext), Kinderzahl und „zuletzt" liefen ohne Trenner ineinander.
  // b1-c-meta-trenner-zeilenende: als ::after (0.763.1) hing der Punkt am Zeilenende (am Handy allein in einer Zeile),
  // als gewöhnliches ::before (a1) am Zeilenanfang. Jetzt: ::before absolut in der Lücke, am Zeilenanfang weggeschnitten.
  it('Metazeile: „·" als ::before in der Lücke vor der nächsten Angabe, nicht vor Chips, nie am Zeilenende', () => {
    const el = mount(`<p class="kid-meta"><span>Freitag, 17:00–18:00 neue Mittelschule Schwaz</span><span>2 Kinder</span>
      <span>zuletzt Fr 25.09.</span><span class="chip">im Archiv</span></p>
      <p class="kid-meta att"><a href="#">Anfänger</a><span>Freitag, 25.09.2026</span></p>`);
    const before = (n: Element) => getComputedStyle(n, '::before');
    const meta = el.querySelector('.kid-meta:not(.att)')!;
    const [first, second, third, chip] = Array.from(meta.children);
    expect(before(first).content).withContext('erste Angabe ohne Trenner').toBe('none');
    expect(before(second).content).toBe('"·"');
    expect(before(third).content).toBe('"·"');
    expect(before(chip).content).withContext('vor dem Chip kein Trenner').toBe('none');
    for (const n of [first, second, third, chip]) expect(getComputedStyle(n, '::after').content).toBe('none');
    // Der Punkt nimmt keinen Platz (absolut) und sitzt links vor seiner Angabe, also in der Lücke.
    expect(before(second).position).toBe('absolute');
    expect(getComputedStyle(second).position).toBe('relative');
    expect(parseFloat(getComputedStyle(meta).columnGap)).toBeGreaterThanOrEqual(12);
    expect(getComputedStyle(meta).overflowX).toBe('clip');
    expect(before(el.querySelector('.att > span')!).content).withContext('Anwesenheit: Trenner nach dem Link').toBe('"·"');

    // Umbruch (390-px-Handy, Liste mit schmaler Spalte): die umgebrochene Angabe beginnt an der Kante der Metazeile —
    // ihr Punkt läge links außerhalb und wird vom Clip abgeschnitten; am Ende der Zeile davor steht nichts.
    (meta as HTMLElement).style.width = '260px';
    const metaLeft = meta.getBoundingClientRect().left;
    const wrapped = Array.from(meta.children).filter(n => n !== first && Math.abs(n.getBoundingClientRect().left - metaLeft) < 1);
    expect(wrapped.length).withContext('mindestens eine Angabe bricht um').toBeGreaterThan(0);
    const dotWidth = 6;                                                     // „·" in 15 px ≈ 4 px, plus 5 px Abstand
    expect(parseFloat(before(wrapped[0]).marginRight) + dotWidth).toBeLessThanOrEqual(parseFloat(getComputedStyle(meta).columnGap) + 1);
  });

  // a1-c-fold-lead-group-detail-laptop: die Knöpfe rutschten unter Titel und lange Metazeile (Vorlauf 42 %).
  it('Seitenkopf: Knöpfe bleiben rechts neben Titel und umbrechender Metazeile', () => {
    const el = mount(`<main class="wrap"><div class="page-head"><div><h1>Anfänger</h1><p class="kid-meta">
      <span>Freitag, 17:00–18:00 neue Mittelschule Schwaz, Turnsaal hinten links</span><span>Zugriff: claude-dev-trainer, tina</span></p></div>
      <div class="actions"><a class="btn primary">Anwesenheit abhaken</a><a class="btn">Kind anlegen</a></div></div></main>`);
    const left = el.querySelector('.page-head > div')!.getBoundingClientRect();
    const actions = el.querySelector('.page-head > .actions')!.getBoundingClientRect();
    expect(actions.top).withContext('eine Reihe').toBeLessThan(left.bottom);
    expect(actions.left).toBeGreaterThanOrEqual(left.right);
    expect(el.querySelector('.actions')!.getBoundingClientRect().height).withContext('Knöpfe nicht umgebrochen').toBeLessThan(60);
  });

  // a1-c-legal-card-vs-header-width: die 560-px-Karte stand mittig, Wortmarke und Reiter ≈ 150 px weiter links.
  it('Rechtsseiten: Karte linksbündig an der Spaltenkante', () => {
    const el = mount(`<ch-root><main class="wrap"><app-privacy><div class="legal-container"><div class="mat-mdc-card" style="width: 100%">
      </div></div></app-privacy></main></ch-root>`);
    const box = el.querySelector('.legal-container')!;
    expect(flexAlign(getComputedStyle(box).justifyContent)).toBe('flex-start');
    expect(el.querySelector('.mat-mdc-card')!.getBoundingClientRect().left).toBeCloseTo(box.getBoundingClientRect().left, 0);
  });

  // a1-c-wide-matrix-ultrawide: ab 2400 px nur Seiten mit Anwesenheitsmatrix 1880 px breit, sonst 860 px; darunter unverändert.
  it('Breitbild-Stufe: Gruppenseite mit Matrix ab 2400 px breit, andere Seiten und kleinere Fenster unverändert', () => {
    const css = Array.from(document.styleSheets).map(sheet => {
      try { return Array.from(sheet.cssRules).map(r => r.cssText).join('\n'); } catch { return ''; }
    }).join('\n');
    const widthAt = (w: number, matrix: boolean) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position: fixed; left: ${-w - 50}px; top: 0; width: ${w}px; height: 900px; border: 0;`;
      document.body.appendChild(frame);
      try {
        const doc = frame.contentDocument!;
        doc.open();
        doc.write(`<!doctype html><html><head><style>${css}</style></head><body><ch-root><main class="wrap">`
          + (matrix ? '<div class="matrix-scroll"></div><section class="diary"><p>x</p></section>' : '<p>Kartei</p>')
          + `</main></ch-root></body></html>`);
        doc.close();
        return {
          wrap: doc.querySelector('main.wrap')!.getBoundingClientRect().width,
          diary: doc.querySelector('.diary')?.getBoundingClientRect().width ?? 0,
        };
      } finally {
        frame.remove();
      }
    };
    expect(widthAt(3440, true).wrap).toBeCloseTo(1880, 0);
    expect(widthAt(3440, true).diary).withContext('Verlauf ≈ 75 Zeichen').toBeLessThanOrEqual(46 * 17 + 1);
    expect(widthAt(3440, false).wrap).withContext('Seite ohne Matrix').toBeCloseTo(860, 0);
    expect(widthAt(1920, true).wrap).withContext('1920 px wie bisher').toBeCloseTo(860, 0);
  });

  // b1-c-ultrawide-matrix-formular-gestreckt: ab 2400 px ist die Matrix nur so breit wie ihre Spalten (≥ 828 px wie
  // darunter), die Klappkästen „Kinder verwalten"/„Gruppe ändern" und die Statuszeile bleiben 828 px; unter 2400 px gleich.
  it('Breitbild-Stufe: Matrix so breit wie ihre Spalten, Formular-Klappkästen bleiben schmal', () => {
    const css = Array.from(document.styleSheets).map(sheet => {
      try { return Array.from(sheet.cssRules).map(r => r.cssText).join('\n'); } catch { return ''; }
    }).join('\n');
    const measure = (w: number, sessions: number) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position: fixed; left: ${-w - 50}px; top: 0; width: ${w}px; height: 900px; border: 0;`;
      document.body.appendChild(frame);
      try {
        const doc = frame.contentDocument!;
        const heads = Array.from({ length: sessions }, (_, i) => `<th><a>Fr ${10 + i}.09.</a></th>`).join('');
        const cells = Array.from({ length: sessions }, () => '<td><span class="cell present">✓</span></td>').join('');
        doc.open();
        doc.write(`<!doctype html><html><head><style>${css}</style></head><body><ch-root><main class="wrap">`
          + `<div class="matrix-scroll"><table class="matrix"><thead><tr><th class="name">Kind</th>${heads}<th class="rate">da</th></tr></thead>`
          + `<tbody><tr><th class="name">Auer Anna</th>${cells}<td class="rate">1 von 1</td></tr></tbody></table></div>`
          + `<p class="err status-line">Fehler</p><details class="sheet manage-group" open><summary>Gruppe ändern</summary><section>x</section></details>`
          + `</main></ch-root></body></html>`);
        doc.close();
        const width = (sel: string) => doc.querySelector(sel)!.getBoundingClientRect().width;
        return { matrix: width('.matrix-scroll'), sheet: width('details.sheet'), status: width('.status-line'), wrap: width('main.wrap') };
      } finally {
        frame.remove();
      }
    };
    const one = measure(3440, 1);
    expect(one.wrap).toBeCloseTo(1880, 0);
    expect(one.matrix).withContext('ein Termin: nicht mehr 1 848 px').toBeCloseTo(828, 0);
    expect(one.sheet).toBeCloseTo(828, 0);
    expect(one.status).toBeLessThanOrEqual(828);
    const many = measure(3440, 40);
    expect(many.matrix).withContext('viele Termine: wächst bis zur Seitenbreite').toBeCloseTo(1848, 0);
    const laptop = measure(1920, 1);
    expect([laptop.matrix, laptop.sheet]).withContext('unter 2400 px wie bisher').toEqual([828, 828]);
  });
});
