import { isDeleteConfirmKey } from './confirm-dialog.component';

/**
 * „Bestätigen benennt die Handlung“ (DESIGN 5.6): Jede Rückfrage gibt eine Knopf-Beschriftung mit, sonst steht dort
 * nur „OK“ (Durchklicken 31.12.2026: 40 Stellen). Ausnahme sind Lösch-Schlüssel, die „Löschen“ von selbst bekommen.
 * Die Quelltexte aller Projekte liefert karma.conf.js aus, wie bei i18n-usage.spec.ts.
 */
type Served = { __karma__?: { files?: Record<string, unknown> } };

/** Aufrufe von `confirm.ask(…)` ohne Beschriftung, mit Zeilennummer. */
export function unlabelledAsks(src: string): string[] {
  const out: string[] = [];
  const re = /\bconfirm\w*\.ask\(/gi;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < src.length && depth; i++) depth += src[i] === '(' ? 1 : src[i] === ')' ? -1 : 0;
    const call = src.slice(re.lastIndex, i - 1);
    if (!call.trim() || call.trim() === '…') continue;   // Kommentar „ConfirmService.ask(…)“
    const keys = [...call.matchAll(/'([\w.]+\.[\w.]+)'/g)].map(k => k[1]);
    if (/\bconfirm:|\{ confirm \}|,\s*label\s*$/.test(call) || (keys.length > 0 && keys.every(isDeleteConfirmKey))) continue;
    out.push(`${src.slice(0, m.index).split('\n').length}: ${call.replace(/\s+/g, ' ').slice(0, 80)}`);
  }
  return out;
}

describe('Rückfragen nennen die Handlung statt „OK“', () => {
  it('erkennt Aufrufe ohne Beschriftung', () => {
    expect(unlabelledAsks("this.confirm.ask('a.stopConfirm')").length).toBe(1);
    expect(unlabelledAsks('this.confirm.ask(`Region (${x(1)}) ändern?`)').length).toBe(1);
    expect(unlabelledAsks("this.confirm.ask('a.stopConfirm', undefined, { confirm: 'Beenden' })")).toEqual([]);
    expect(unlabelledAsks("this.confirm.ask('a.deleteConfirm', { n: 1 })")).toEqual([]);
  });

  it('alle Projekte', async () => {
    const urls = Object.keys((globalThis as Served).__karma__?.files ?? {})
      .filter(u => /^\/base\/src[\w-]*\/.+\.ts$/.test(u) && !u.endsWith('.spec.ts') && !u.includes('/environments/changelog'));
    expect(urls.length).toBeGreaterThan(100);
    const found = await Promise.all(urls.map(async u => unlabelledAsks(await (await fetch(u)).text()).map(x => `${u}:${x}`)));
    expect(found.flat()).toEqual([]);
  }, 60_000);
});
