import { LANG_KEY, chosenLanguage, normalizeLanguage } from './locale.service';
import { localStore, writeRaw } from './local-json-store';
import { THEME_KEY, chosenTheme, isTheme } from './theme.service';

/**
 * Sprache und Design beim Umzug auf die neue Adresse (`HandoffService.jumpToNewAddress`): Cookie und localStorage der alten
 * Domain sieht die neue nicht. Mit geht nur eine GETROFFENE Wahl, nie die Browsersprache oder die Vorgabe.
 */
const LANG_PARAM = 'mlang';
const THEME_PARAM = 'mtheme';

/** Alte Adresse: die Wahl an die Zieladresse haengen. */
export function carryPreferences(target: URL): void {
  const lang = chosenLanguage();
  const theme = chosenTheme();
  if (lang) target.searchParams.set(LANG_PARAM, lang);
  if (theme) target.searchParams.set(THEME_PARAM, theme);
}

/**
 * Neue Adresse, in `main.ts` VOR dem Start von Angular (Datumsformat und Design stehen sonst schon): aus der Adresse
 * raeumen und uebernehmen, was in den festen Listen steht und hier noch nicht gewaehlt ist.
 */
export function takeCarriedPreferences(): void {
  const url = new URL(location.href);
  const lang = url.searchParams.get(LANG_PARAM);
  const theme = url.searchParams.get(THEME_PARAM);
  if (lang === null && theme === null) return;
  url.searchParams.delete(LANG_PARAM);
  url.searchParams.delete(THEME_PARAM);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  if (normalizeLanguage(lang) && !chosenLanguage()) writeRaw(localStore(), LANG_KEY, lang!);
  if (isTheme(theme) && !chosenTheme()) writeRaw(localStore(), THEME_KEY, theme);
}
