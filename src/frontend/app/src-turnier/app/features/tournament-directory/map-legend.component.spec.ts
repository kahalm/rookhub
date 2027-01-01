import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { MapLegendComponent } from './map-legend.component';
import { PinColourBy, legendOf } from './pin-palette';
import { einkPinImage } from './pin-eink';
import { contrast, parseColor, resolveColor, setDarkTheme } from '@rh/testing/contrast';
import { coarsePointerRules, coarseRuleFor } from '@rh/testing/coarse-pointer-rules';
import { isEinkActive, setEinkActive } from '@rh/core/eink';

describe('MapLegendComponent', () => {
  let fixture: ComponentFixture<MapLegendComponent>;
  let host: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MapLegendComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    fixture = TestBed.createComponent(MapLegendComponent);
    host = fixture.nativeElement;
  });

  const rows = () => [...host.querySelectorAll('.legend li')].map(n => n.textContent?.trim());
  const open = () => { host.querySelector<HTMLButtonElement>('.legend-toggle')!.click(); fixture.detectChanges(); };

  it('steht zugeklappt und klappt per Knopf auf und wieder zu', () => {
    fixture.detectChanges();
    const toggle = host.querySelector<HTMLButtonElement>('.legend-toggle')!;
    expect(host.querySelector('.legend')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    open();
    expect(rows().length).toBeGreaterThan(0);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('.chevron.open')).not.toBeNull();

    open();
    expect(host.querySelector('.legend')).toBeNull();
  });

  it('listet die Klassen des gewählten Merkmals, dann „gemerkt" und „ungefähr"', () => {
    fixture.componentRef.setInput('colourBy', 'kind');
    fixture.detectChanges();
    open();

    expect(rows()[0]).toContain('tournamentDirectory.kind.');
    expect(rows().at(-2)).toContain('tournamentDirectory.map.legend.bookmarked');
    expect(rows().at(-1)).toContain('tournamentDirectory.map.legend.approximate');
    expect(rows().join()).not.toContain('tournamentDirectory.map.legend.mixed');
  });

  it('erklärt „gemischt" nur, wenn es auf der Karte vorkommt', () => {
    fixture.componentRef.setInput('mixed', true);
    fixture.detectChanges();
    open();

    expect(rows().join()).toContain('tournamentDirectory.map.legend.mixed');
  });

  it('zeigt die Wahl in der Auswahl und meldet eine neue nach draußen', () => {
    const picked: PinColourBy[] = [];
    fixture.componentInstance.colourPicked.subscribe(c => picked.push(c));
    fixture.detectChanges();
    fixture.componentRef.setInput('colourBy', 'gender');
    fixture.detectChanges();
    const select = host.querySelector<HTMLSelectElement>('.colour-by select')!;
    expect(select.value).toBe('gender');

    select.value = 'kind';
    select.dispatchEvent(new Event('change'));

    expect(picked).toEqual(['kind']);
  });

  // P15/4e: der gemerkte Zustand kommt VOR dem ersten Zeichnen an. [value] am <select> griff, bevor
  // die @for-Optionen standen — die Auswahl zeigte „Bedenkzeit", die Pins waren nach 'gender' gefärbt.
  it('zeigt eine schon beim ersten Zeichnen gesetzte Wahl in der Auswahl', () => {
    fixture.componentRef.setInput('colourBy', 'gender');
    fixture.detectChanges();

    const select = host.querySelector<HTMLSelectElement>('.colour-by select')!;
    expect(select.value).toBe('gender');
    expect(select.selectedOptions[0].value).toBe('gender');
  });

  // d13-t-kartenpins-eink-nur-farbe: Muster statt Farben, Legende gleich offen und mit denselben gezeichneten Pins.
  it('E-Ink: anfangs offen, je Zeile der gezeichnete Pin der Karte statt eines Farbpunkts', () => {
    const before = isEinkActive();
    setEinkActive(true);
    try {
      fixture = TestBed.createComponent(MapLegendComponent);
      host = fixture.nativeElement;
      fixture.componentRef.setInput('mixed', true);
      fixture.detectChanges();
      expect(host.querySelector('.legend-toggle')!.getAttribute('aria-expanded')).toBe('true');
      expect(host.querySelector('.legend i')).toBeNull();
      const images = [...host.querySelectorAll<HTMLImageElement>('.legend img')].map(i => i.getAttribute('src')!);
      expect(images.length).toBe(legendOf('speed').length + 3);
      expect(new Set(images).size).withContext('jede Zeile ein eigenes Bild').toBe(images.length);
      legendOf('speed').forEach((c, i) => expect(images[i]).toBe(einkPinImage({ pattern: c.pattern })));
      open();
      expect(host.querySelector('.legend')).toBeNull();
    } finally { setEinkActive(before); }
  });

  // d16-t-kartenlegende-klein-geschrieben
  it('Legendentexte beginnen groß (gepflegte Sprachen)', async () => {
    const load = async (lang: string) =>
      (await (await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`))).json())
        .tournamentDirectory.map.legend;
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      for (const text of Object.values(await load(lang))) expect(text as string).withContext(lang).toMatch(/^\p{Lu}/u);
    }
  });

  // d16-t-karten-bedienelemente-tippziele: auch im E-Ink-Modus, dessen eigene Regel spezifischer ist
  it('Finger: Auswahl und Legendenknopf 44 px hoch', () => {
    fixture.detectChanges();
    expect(coarseRuleFor('.colour-by', 'select')?.style.minHeight).toBe('44px');
    const toggle = coarsePointerRules().filter(r => r.selectorText.includes('.legend-toggle'));
    expect(toggle.map(r => r.style.minHeight)).toEqual(['44px']);
    expect(toggle[0].selectorText).toContain('.eink');
  });

  // d15-t-legende-gemerkt-dunkel: der dunkle Ring war im Dunkeln auf der dunklen Fläche nicht zu sehen
  it('„gemerkt“ hebt sich auch im Dunkeln ab: weiße Füllung gegen Ring und Fläche', () => {
    const was = setDarkTheme(true);
    try {
      fixture.detectChanges();
      open();
      const s = getComputedStyle(host.querySelector('.legend i.marked')!);
      const fill = parseColor(s.backgroundColor);
      expect(contrast(fill, parseColor(s.borderTopColor))).toBeGreaterThanOrEqual(3);
      expect(contrast(fill, resolveColor('var(--mat-sys-surface)'))).toBeGreaterThanOrEqual(3);
      expect(s.boxShadow).not.toBe('none');
    } finally { setDarkTheme(was); }
  });
});
