import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../../testing/real-translations';
import { JobErrorPipe, jobErrorKey } from './job-error.util';

/** Literale Werte, Gegenstück `JobErrorTextTests` in der API (docs/konventionen.md, handgespiegelte Listen). */
const SERVER_TEXTS: readonly [string, string, Record<string, string>?][] = [
  ['Kein Lichess-Token hinterlegt', 'noToken'],
  ['Engine nicht (mehr) registriert', 'engineGone'],
  ['Haus-Engine nicht mehr freigegeben', 'houseWithdrawn'],
  ['Keine Hintergrund-Engine konfiguriert', 'noEngine'],
  ['Durch Zugkorrektur der Partie ersetzt', 'replaced'],
  ['Lichess nicht erreichbar', 'lichessUnreachable'],
  ['Broker nicht erreichbar', 'brokerUnreachable'],
  ['Broker antwortete nicht', 'brokerSilent'],
  ['Engine lieferte Ausgabe einer anderen Stellung — verworfen, Provider wird neu synchronisiert', 'foreignOutput'],
  ['Stream vor der Zieltiefe beendet', 'endedEarly'],
  ['Stream vorzeitig beendet — wird fortgesetzt', 'endedResume'],
  ['Engine lieferte keine Daten', 'noData'],
  ['Unerwarteter Fehler im Lauf', 'unexpected'],
  ['Broker antwortete 404 — andere Engine', 'brokerOther', { code: '404' }],
  ['Broker antwortete 500 in 5 Läufen', 'brokerRuns', { code: '500', n: '5' }],
  ['Broker antwortete 503', 'broker', { code: '503' }],
  ['Stellung abgewiesen: no kings', 'rejected', { error: 'no kings' }],
  ['Engine-Ausgabe passte in 6 Läufen auf 2 Engines nicht zur Stellung — Stellung oder Prüfung fehlerhaft', 'foreignRuns', { runs: '6', engines: '2' }],
  ['Engine lieferte in 5 Läufen sofort keine Bewertung', 'noEval', { n: '5' }],
  ['Engine rechnete lange an Tiefe 27 — wird fortgesetzt', 'slowDepth', { depth: '27' }],
  ['Engine blieb in 5 Läufen stehen', 'stuckRuns', { n: '5' }],
  ['Engine blieb bei Tiefe 0 stehen', 'stuckDepth', { depth: '0' }],
];

describe('jobError', () => {
  it('ordnet jeden Servertext seinem Schlüssel zu, samt Zahlen', () => {
    for (const [text, key, params] of SERVER_TEXTS) {
      const hit = jobErrorKey(text);
      expect(hit?.key).withContext(text).toBe('analysisJobs.error.' + key);
      expect(hit?.params ?? {}).withContext(text).toEqual(params ?? {});
    }
  });

  it('zeigt jeden Text auf Englisch, einen unbekannten unverändert', async () => {
    TestBed.configureTestingModule({ providers: [JobErrorPipe, provideTranslateService({ fallbackLang: 'en' })] });
    await useRealTranslations('en');
    const pipe = TestBed.inject(JobErrorPipe);
    for (const [text] of SERVER_TEXTS) {
      expect(pipe.transform(text)).withContext(text).not.toMatch(/analysisJobs|Engine-Ausgabe|Läufen|Broker|Unerwartet|\{\{/);
    }
    expect(pipe.transform('Engine blieb bei Tiefe 28 stehen')).toBe('The engine got stuck at depth 28');
    expect(pipe.transform('etwas Neues')).toBe('etwas Neues');
    expect(pipe.transform(null)).toBe('');
  });
});
