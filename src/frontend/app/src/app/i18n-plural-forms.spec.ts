import { SUPPORTED_LANGS } from './core/locale.service';

/**
 * Keine Klammer- oder Schrägstrichform für Einzahl/Mehrzahl in den Sprachdateien („Datei(en)“, „partita/e“) — DESIGN 5.13:
 * Schlüsselpaar `…` / `…One`. Nicht gemeint: Geschlecht („přijal(a)“), ungarisch „a(z)“, Erklärungen wie „(i)“ mit Leerzeichen.
 */
const ENDINGS = 'n|en|er|e|s|es|ar|na|nen|ες|ов|и';
const PLURAL_IN_BRACKETS = new RegExp(`\\p{L}\\((?:${ENDINGS})\\)`, 'u');
/** „{{count}} partita/e“: hinter der Anzahl ein Wort mit angehängter Endung (nicht „{{rate}} …/min“, „{{name}} …io/la“). */
const PLURAL_WITH_SLASH = /\{\{count\}\} \p{L}{3,}\/\p{L}{1,2}(?!\p{L})/u;
const isPluralForm = (s: string) => PLURAL_IN_BRACKETS.test(s) || PLURAL_WITH_SLASH.test(s);

type Tree = { [key: string]: string | Tree };

function* entries(tree: Tree, prefix = ''): Generator<[string, string]> {
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') yield [prefix + k, v];
    else yield* entries(v, `${prefix}${k}.`);
  }
}

async function load(lang: string): Promise<Map<string, string>> {
  for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
    const res = await fetch(url);
    if (res.ok) return new Map(entries(await res.json()));
  }
  throw new Error(`${lang}.json nicht ladbar`);
}

describe('i18n: Einzahl/Mehrzahl ohne Klammerform', () => {
  it('die Prüfung erkennt die alten Formen und lässt andere Klammern durch', () => {
    for (const s of ['{{count}} Datei(en)', '{{count}} Partie(n) …', '{{count}} file(s)', '{{count}} partita/e …']) {
      expect(isPluralForm(s)).withContext(s).toBeTrue();
    }
    for (const s of ['{{username}} přijal(a) žádost', 'a(z) „{{name}}”', 'das (i) daneben', '{{count}} d/tah', '{{rate}} pozisyon/dk', '{{name}} pogriješio/la']) {
      expect(isPluralForm(s)).withContext(s).toBeFalse();
    }
  });

  for (const lang of SUPPORTED_LANGS) {
    it(lang, async () => {
      const bad = [...await load(lang)].filter(([, v]) => isPluralForm(v)).map(([k, v]) => `${k}: ${v}`);
      expect(bad).toEqual([]);
    });

    it(`${lang}: die umgestellten Texte haben beide Formen`, async () => {
      const texts = await load(lang);
      for (const key of ['tournaments.live.extPending', 'admin.uploads.readQueued', 'admin.uploads.readSkipped']) {
        expect(texts.get(key)).withContext(key).toContain('{{count}}');
        // Fehlte die Einzahl hier, käme sie als einziger Satz auf Englisch.
        expect(texts.get(key + 'One')).withContext(key + 'One').toContain('{{count}}');
      }
    });
  }
});
