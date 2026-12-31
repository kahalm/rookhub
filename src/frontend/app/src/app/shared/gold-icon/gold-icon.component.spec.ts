import { TestBed } from '@angular/core/testing';
import { GoldIconComponent } from './gold-icon.component';
import { GOLD_ICONS, GoldIconName } from './gold-icons';

describe('GoldIconComponent', () => {
  function render(name: GoldIconName, size?: number): HTMLElement {
    const f = TestBed.createComponent(GoldIconComponent);
    f.componentRef.setInput('name', name);
    if (size) f.componentRef.setInput('size', size);
    f.detectChanges();
    document.body.appendChild(f.nativeElement);
    return f.nativeElement as HTMLElement;
  }

  it('jedes Symbol hat gültige Pfade innerhalb des Rasters 128 × 128', () => {
    for (const name of Object.keys(GOLD_ICONS) as GoldIconName[]) {
      const el = render(name);
      const paths = Array.from(el.querySelectorAll('path'));
      expect(paths[0].getTotalLength()).withContext(name).toBeGreaterThan(100);
      for (const p of paths) {
        const b = p.getBBox();
        expect(Math.min(b.x, b.y)).withContext(name).toBeGreaterThanOrEqual(0);
        expect(Math.max(b.x + b.width, b.y + b.height)).withContext(name).toBeLessThanOrEqual(128);
      }
      el.remove();
    }
  });

  it('eigener Verlauf je Instanz, Größe einstellbar, für Vorleser unsichtbar', () => {
    // TestBed nimmt beim zweiten createComponent das erste Element aus dem Dokument — darum gleich messen.
    const a = render('rook'), widthA = a.getBoundingClientRect().width;
    const b = render('rook', 40);
    const id = (e: HTMLElement) => e.querySelector('linearGradient')!.id;
    expect(id(a)).not.toBe(id(b));
    expect(a.querySelector('path')!.getAttribute('stroke')).toBe(`url(#${id(a)})`);
    expect(widthA).toBe(56);
    expect(b.getBoundingClientRect().width).toBe(40);
    expect(a.getAttribute('aria-hidden')).toBe('true');
    a.remove(); b.remove();
  });
});
