import { applyBrand, inkOn, readBrand } from './brand';

describe('brand (eigener Name je Server)', () => {
  const doc = (head: string) => new DOMParser().parseFromString(`<html><head>${head}</head><body></body></html>`, 'text/html');

  it('ohne Angaben: RookHub, nichts eigen', () => {
    expect(readBrand(doc(''))).toEqual({ name: 'RookHub', color: null, custom: false });
  });

  it('liest Name und Farbe; eine ungültige Farbe zählt nicht', () => {
    expect(readBrand(doc('<meta name="rh-app-name" content="Turm &amp; Co"><meta name="rh-app-color" content="#0f766e">')))
      .toEqual({ name: 'Turm & Co', color: '#0f766e', custom: true });
    expect(readBrand(doc('<meta name="rh-app-color" content="red; }">'))).toEqual({ name: 'RookHub', color: null, custom: false });
    expect(readBrand(doc('<meta name="rh-app-icons" content="1">')).custom).toBeTrue();
  });

  it('Schriftfarbe nach Kontrast', () => {
    expect(['#0f766e', '#000000', '#ffffff', '#f6c84b', '#c62828'].map(inkOn)).toEqual(['white', 'white', 'black', 'black', 'white']);
  });

  it('färbt nur mit eigener Farbe', () => {
    const el = document.createElement('div');
    applyBrand({ name: 'X', color: null, custom: true }, el);
    expect(el.className).toBe('');
    applyBrand({ name: 'X', color: '#0f766e', custom: true }, el);
    expect([el.className, el.style.getPropertyValue('--rh-brand'), el.style.getPropertyValue('--rh-on-brand')]).toEqual(['rh-branded', '#0f766e', 'white']);
  });
});
