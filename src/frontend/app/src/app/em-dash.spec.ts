import { SUPPORTED_LANGS } from './core/locale.service';

/**
 * Entscheidung des Betreibers 01.01.2027 (Fund d16-rk-en-gedankenstrich-gemischt, DESIGN.md 6): der Gedankenstrich ist in
 * allen Sprachen und Oberflächen der Halbgeviertstrich mit Leerzeichen davor und danach („ – “), nie „—“. Ein allein
 * stehendes „—“ als Platzhalter für „kein Wert“ bleibt erlaubt.
 */
describe('Gedankenstrich: überall „ – “, nie „ — “', () => {
  const EM = '—';
  /** Platzhalter: nur der Strich, oder der Strich als Eintrag „— (keins)“ einer Auswahl. */
  const placeholder = (v: string) => v === EM || /^— ?[(（]/.test(v);

  /** Marke im PGN eines eingelesenen Formulars, kein angezeigter Text (ScoresheetComments in der API). */
  const SHEET_MARK = "'sheet: —'";
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  /** Ohne Kommentare; `image/*` in einem accept ist kein Kommentaranfang. */
  const visible = (src: string) => src.replace(SHEET_MARK, '').replace(/(?<!\w)\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank).replace(/(^|\s)\/\/[^\n]*/g, blank);
  const dashes = (src: string) => visible(src).match(/[^\n]{0,30}(?:\s|&nbsp;)—[^\n]{0,20}|[^\n]{0,30}—\s[^\n]{0,20}/g) ?? [];

  /** Keine sichtbaren Texte bzw. feste Vergleichswerte. */
  const EXEMPT: Readonly<Record<string, string>> = {
    '/base/src/app/core/local-storage-keys.ts': 'Begründungen je Schlüssel, nur für Entwickler',
    '/base/src/app/features/analysis/job-error.util.ts': 'Servertexte aus der Datenbank als Vergleichswert, angezeigt wird die Übersetzung',
  };

  async function load(lang: string): Promise<string> {
    for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
      const res = await fetch(url);
      if (res.ok) return res.text();
    }
    throw new Error(`${lang}.json nicht ladbar`);
  }

  it('erkennt den Strich im Text, nicht aber im Kommentar oder als Platzhalter', () => {
    expect(dashes("a = 'weg — neu'").length).toBe(1);
    expect(dashes('<input accept="image/*"> Galerie — jedes */').length).toBe(1);
    expect(dashes("/* a — b */ x = '—'; // c — d\n<!-- e — f -->")).toEqual([]);
  });

  it('Sprachdateien, alle Sprachen', async () => {
    const bad: string[] = [];
    for (const lang of SUPPORTED_LANGS) {
      JSON.parse(await load(lang), (key, v) => {
        if (typeof v === 'string' && v.includes(EM) && !placeholder(v)) bad.push(`${lang} ${key}: ${v.slice(0, 60)}`);
        return v;
      });
    }
    expect(bad).toEqual([]);
  });

  it('feste Texte im Quelltext aller fünf Oberflächen', async () => {
    const served = (globalThis as { __karma__?: { files?: Record<string, unknown> } }).__karma__?.files ?? {};
    const urls = Object.keys(served).filter(u => /^\/base\/src(-\w+)?\/.+\.(ts|html)$/.test(u)
      && !/\.spec\.ts$|\/testing\/|\/environments\/changelog/.test(u) && !(u in EXEMPT));
    expect(urls.length).withContext('Quelltexte nicht ausgeliefert – files in karma.conf.js?').toBeGreaterThan(500);
    const bad = (await Promise.all(urls.map(async u => dashes(await (await fetch(u)).text()).map(hit => `${u}: ${hit.trim()}`)))).flat();
    expect(bad).toEqual([]);
  }, 60_000);
});
