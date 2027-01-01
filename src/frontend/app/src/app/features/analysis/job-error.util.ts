import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

/**
 * Der Server schreibt den Grund einer Pause oder eines Fehlschlags als deutschen Text in den Auftrag (`lastError`,
 * gespeichert, deshalb kein Code). Gegenstück mit denselben literalen Werten: `JobErrorTextTests` in der API.
 */
const FIXED: Readonly<Record<string, string>> = {
  'Kein Lichess-Token hinterlegt': 'analysisJobs.error.noToken',
  'Engine nicht (mehr) registriert': 'analysisJobs.error.engineGone',
  'Haus-Engine nicht mehr freigegeben': 'analysisJobs.error.houseWithdrawn',
  'Keine Hintergrund-Engine konfiguriert': 'analysisJobs.error.noEngine',
  'Durch Zugkorrektur der Partie ersetzt': 'analysisJobs.error.replaced',
  'Lichess nicht erreichbar': 'analysisJobs.error.lichessUnreachable',
  'Broker nicht erreichbar': 'analysisJobs.error.brokerUnreachable',
  'Broker antwortete nicht': 'analysisJobs.error.brokerSilent',
  'Engine lieferte Ausgabe einer anderen Stellung — verworfen, Provider wird neu synchronisiert': 'analysisJobs.error.foreignOutput',
  'Stream vor der Zieltiefe beendet': 'analysisJobs.error.endedEarly',
  'Stream vorzeitig beendet — wird fortgesetzt': 'analysisJobs.error.endedResume',
  'Engine lieferte keine Daten': 'analysisJobs.error.noData',
  'Unerwarteter Fehler im Lauf': 'analysisJobs.error.unexpected',
};

const PATTERNS: readonly [RegExp, string][] = [
  [/^Broker antwortete (?<code>\d+) — andere Engine$/, 'analysisJobs.error.brokerOther'],
  [/^Broker antwortete (?<code>\d+) in (?<n>\d+) Läufen$/, 'analysisJobs.error.brokerRuns'],
  [/^Broker antwortete (?<code>\d+)$/, 'analysisJobs.error.broker'],
  [/^Stellung abgewiesen: (?<error>[^]*)$/, 'analysisJobs.error.rejected'],
  [/^Engine-Ausgabe passte in (?<runs>\d+) Läufen auf (?<engines>\d+) Engines nicht zur Stellung\b/, 'analysisJobs.error.foreignRuns'],
  [/^Engine lieferte in (?<n>\d+) Läufen sofort keine Bewertung$/, 'analysisJobs.error.noEval'],
  [/^Engine rechnete lange an Tiefe (?<depth>\d+) — wird fortgesetzt$/, 'analysisJobs.error.slowDepth'],
  [/^Engine blieb in (?<n>\d+) Läufen stehen$/, 'analysisJobs.error.stuckRuns'],
  [/^Engine blieb bei Tiefe (?<depth>\d+) stehen$/, 'analysisJobs.error.stuckDepth'],
];

/** Übersetzungsschlüssel zum Servertext, null für einen unbekannten Text. */
export function jobErrorKey(text: string): { key: string; params?: Record<string, string> } | null {
  if (Object.hasOwn(FIXED, text)) return { key: FIXED[text] };
  for (const [pattern, key] of PATTERNS) {
    const m = pattern.exec(text);
    if (m) return { key, params: { ...m.groups } };
  }
  return null;
}

/** `lastError` eines Auftrags in der Oberflächensprache; ein unbekannter Text bleibt stehen. Unrein wie `translate`. */
@Pipe({ name: 'jobError', standalone: true, pure: false })
export class JobErrorPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);

  transform(text: string | null | undefined): string {
    if (!text) return '';
    const hit = jobErrorKey(text);
    return hit ? this.translate.instant(hit.key, hit.params) : text;
  }
}
