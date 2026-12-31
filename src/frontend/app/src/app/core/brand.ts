import { EnvironmentProviders, InjectionToken, inject, provideAppInitializer } from '@angular/core';

/** Quelltext der Software, auch wenn der Server einen eigenen Namen trägt. */
export const ROOKHUB_SOURCE_URL = 'https://github.com/kahalm/rookhub';
export const POWERED_BY = 'powered by RookHub';

/** Name und Farbe dieses Servers (docs/ops-eigener-name.md). Ohne Einstellung: RookHub, keine eigene Farbe. */
export interface Brand {
  name: string;
  color: string | null;
  /** Irgendetwas ist eigen (Name, Farbe oder Symbole): dann steht „powered by RookHub“ dabei. */
  custom: boolean;
}

/** Die Angaben schreibt `src/frontend/branding.sh` beim Start des Containers in die index.html — kein Aufruf nötig, geht offline. */
export function readBrand(doc: Document): Brand {
  const meta = (name: string) => doc.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content.trim() || null;
  const name = meta('rh-app-name');
  const raw = meta('rh-app-color');
  const color = raw && /^#[0-9a-f]{6}$/i.test(raw) ? raw : null;
  return { name: name ?? 'RookHub', color, custom: !!(name || color || meta('rh-app-icons')) };
}

export const BRAND = new InjectionToken<Brand>('BRAND', { providedIn: 'root', factory: () => readBrand(document) });

/** Schwarz oder Weiß, je nachdem, was auf der Farbe den höheren Kontrast hat (WCAG). */
export function inkOn(color: string): 'black' | 'white' {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 'black' : 'white';
}

/** Kopfzeile in der eigenen Farbe; die Regeln dazu stehen in styles.scss (`html.rh-branded`). */
export function applyBrand(brand: Brand, root: HTMLElement): void {
  if (!brand.color) return;
  root.classList.add('rh-branded');
  root.style.setProperty('--rh-brand', brand.color);
  root.style.setProperty('--rh-on-brand', inkOn(brand.color));
}

export function provideBrand(): EnvironmentProviders {
  return provideAppInitializer(() => applyBrand(inject(BRAND), document.documentElement));
}
