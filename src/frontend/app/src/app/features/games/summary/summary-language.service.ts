import { Injectable, inject, signal } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { LocaleService, SUPPORTED_LANGS } from '../../../core/locale.service';
import { PreferencesService } from '../../../core/preferences.service';

/**
 * Überschrift des Abschnitts mit der ganzen Partie je Sprache (1.150.0) — so schreibt sie der Watcher, daran erkennt die Seite den
 * verschmolzenen Abschnitt („Die Partie“). Handgespiegelt von `SummaryLanguages.GameHeadings` der API (beide Seiten mit LITERALEN
 * Werten im Test: summary-language.service.spec.ts ↔ SummaryRedThreadTests).
 */
export const SUMMARY_GAME_HEADINGS: Readonly<Record<string, string>> = {
  de: 'Die Partie', en: 'The game', hr: 'Partija', es: 'La partida', fr: 'La partie', it: 'La partita', pt: 'A partida',
  nl: 'De partij', sv: 'Partiet', pl: 'Partia', cs: 'Partie', ro: 'Partida', hu: 'A játszma', el: 'Η παρτίδα', tr: 'Oyun',
  ru: 'Партия', uk: 'Партія', ar: 'المباراة', fa: 'بازی', hi: 'खेल', id: 'Partai', vi: 'Ván đấu', zh: '对局', ja: '対局', ko: '대국',
};

/** Kürzel in Speicherform (klein, ohne Region) — `null`, wenn es keine der 25 Oberflächensprachen ist. */
export function normSummaryLang(lang: string | null | undefined): string | null {
  const l = (lang ?? '').trim().split(/[-_]/)[0].toLowerCase();
  return (SUPPORTED_LANGS as readonly string[]).includes(l) ? l : null;
}

/**
 * Name der Sprache `code` in der Oberflächensprache `ui` („Englisch“ auf Deutsch, „English“ auf Englisch) — für „Auf Englisch
 * anfordern“. `Intl.DisplayNames` kann auch Chrome 111 (Boox); fehlt es, die Eigenbezeichnung aus der Sprachliste.
 */
export function languageName(code: string, ui: string, fallback?: string): string {
  try {
    const name = new Intl.DisplayNames([ui], { type: 'language' }).of(code);
    if (name && name !== code) return name;
  } catch { /* alter Browser oder unbekannte Sprache */ }
  return fallback ?? code;
}

/**
 * Sprache der Partie-Zusammenfassungen (1.150.0, Patrik 2026-12-12: „ja, in Sprache des Spielers“): Einstellung im Profil
 * („Sprache der Partie-Zusammenfassung“, Feld `summaryLanguage` von `GET/PUT /api/profile`), ohne Wahl die Oberflächensprache. Sie
 * bestimmt überall, in welcher Sprache eine Zusammenfassung gezeigt, angefordert und über einen Teilen-Link gelesen wird. Gäste:
 * immer die Oberflächensprache. Nichts im localStorage — die Wahl liegt nur im Profil (das je Konto ohnehin einmal geladen wird).
 */
@Injectable({ providedIn: 'root' })
export class SummaryLanguageService {
  private readonly prefs = inject(PreferencesService);
  private readonly locale = inject(LocaleService);
  /** In dieser Sitzung gewählt (`undefined` = noch nicht) — schlägt das zwischengespeicherte Profil. */
  private readonly chosen = signal<string | null | undefined>(undefined);

  /** Die Einstellung: Sprachkürzel oder `null` (wie die Oberfläche); Gäste und Fehler `null`. */
  setting(): Observable<string | null> {
    const c = this.chosen();
    if (c !== undefined) return of(c);
    // Specs mit einem Teil-Ersatz des PreferencesService (nur Brett-Vorlieben) haben kein Profil: dann wie die Oberfläche.
    if (typeof this.prefs.serverProfile !== 'function') return of(null);
    return this.prefs.serverProfile().pipe(map(p => normSummaryLang(p?.summaryLanguage)), catchError(() => of(null)));
  }

  /** Die Sprache, in der Zusammenfassungen gezeigt und angefordert werden. */
  effective(): Observable<string> {
    return this.setting().pipe(map(s => s ?? this.locale.current));
  }

  /** Wählen (`null` = wie die Oberfläche) und ins Profil schreiben. */
  set(lang: string | null): void {
    const l = normSummaryLang(lang);
    this.chosen.set(l);
    this.prefs.saveToServer({ summaryLanguage: l ?? '' });
  }

  /** Name einer Sprache in der aktuellen Oberflächensprache. */
  name(code: string): string {
    return languageName(code, this.locale.current, this.locale.languages.find(l => l.code === code)?.label);
  }
}
