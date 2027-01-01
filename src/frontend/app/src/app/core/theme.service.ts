import { Injectable, OnDestroy } from '@angular/core';
import {
  onSharedPreferenceChange, readSharedPreference, seedSharedPreference, writeSharedPreference,
} from './shared-preference';
import { isEinkActive, onEinkChange } from './eink';

export type AppTheme = 'light' | 'dark' | 'system';

export const THEME_KEY = 'rookhub_app_theme';

/** Geteilt mit der Turnierseite — Mechanismus in `shared-preference.ts`. */
const COOKIE_KEY = 'rookhub_theme';

@Injectable({ providedIn: 'root' })
export class ThemeService implements OnDestroy {
  // Default = dark; eine gespeicherte Nutzerwahl (siehe Konstruktor) hat Vorrang.
  private _preference: AppTheme = 'dark';
  private _systemDark = false;
  private mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  private readonly onSystemChange = (e: MediaQueryListEvent) => { this._systemDark = e.matches; this.apply(); };
  private readonly unlisten: (() => void)[] = [];

  get preference(): AppTheme { return this._preference; }
  /** Im E-Ink-Modus immer hell (docs/DESIGN.md 3.6) — die gespeicherte Wahl bleibt und gilt wieder, sobald er aus ist. */
  get isDark(): boolean {
    if (isEinkActive()) return false;
    return this._preference === 'dark' || (this._preference === 'system' && this._systemDark);
  }

  constructor() {
    if (this.mediaQuery) {
      this._systemDark = this.mediaQuery.matches;
      this.mediaQuery.addEventListener('change', this.onSystemChange);
      this.unlisten.push(() => this.mediaQuery.removeEventListener('change', this.onSystemChange));
    }

    // Das geteilte Cookie hat Vorrang vor dem geraetelokalen Wert: es ist der Modus, den der
    // Nutzer zuletzt auf EINER der beiden Seiten gewaehlt hat.
    this._preference = chosenTheme() ?? this._preference;
    seedSharedPreference(COOKIE_KEY, readLocal());

    // Wechselt man zwischen zwei offenen Tabs der beiden Seiten hin und her, soll die
    // Umschaltung mitkommen — Cookies melden sich nicht von selbst.
    this.unlisten.push(onSharedPreferenceChange(COOKIE_KEY, () => this._preference, value => {
      if (!isTheme(value)) return;
      this._preference = value;
      this.apply();
    }));

    this.unlisten.push(onEinkChange(() => this.apply()));
    this.apply();
  }

  /**
   * In der App lebt der Dienst so lange wie die Seite. Endet sein Injector doch (Test-Abbau), räumt er auf: Listener ab und
   * die `dark-theme`-Klasse weg. Sonst setzte ein toter Dienst die Klasse beim nächsten E-Ink-Wechsel wieder, und
   * spätere Specs liefen je nach Reihenfolge im dunklen Thema (Fund 01.12.2026).
   */
  ngOnDestroy(): void {
    this.unlisten.splice(0).forEach(off => off());
    document.documentElement?.classList.remove('dark-theme');
  }

  setPreference(pref: AppTheme): void {
    this._preference = pref;
    try { localStorage.setItem(THEME_KEY, pref); } catch {}
    writeSharedPreference(COOKIE_KEY, pref);
    this.apply();
  }

  toggle(): void {
    const next: Record<AppTheme, AppTheme> = { system: 'light', light: 'dark', dark: 'system' };
    this.setPreference(next[this._preference]);
  }

  private apply(): void {
    try { document.documentElement.classList.toggle('dark-theme', this.isDark); } catch {}
  }
}

/** Die GETROFFENE Wahl: geteilt, sonst am Geraet; `null` = nie gewaehlt. */
export function chosenTheme(): AppTheme | null { return readCookie() ?? readLocal(); }

export function isTheme(value: string | null | undefined): value is AppTheme {
  return value === 'light' || value === 'dark' || value === 'system';
}

function readLocal(): AppTheme | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return isTheme(value) ? value : null;
  } catch { return null; }
}

function readCookie(): AppTheme | null {
  const value = readSharedPreference(COOKIE_KEY);
  return isTheme(value) ? value : null;
}
