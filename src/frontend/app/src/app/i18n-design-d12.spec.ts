/**
 * Design-Check d12 (Gruppe C): Texte, die eine Oberflächen-Regel tragen — bleiben sie so, fällt der Befund nicht zurück.
 */
async function load(lang: string): Promise<Record<string, unknown>> {
  for (const url of [`/i18n/${lang}.json`, `/base/public/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
    const res = await fetch(url);
    if (res.ok) return res.json();
  }
  throw new Error(`i18n/${lang}.json nicht gefunden`);
}
function at(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
}

describe('i18n Design-Check d12', () => {
  it('„anhören“ ohne eigenes ▶ — das Symbol kommt vom Knopf (alle Sprachen)', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu', 'fr', 'zh']) {
      const v = at(await load(lang), 'trainingVideos.notebook.listen') as string;
      expect(v).withContext(lang).not.toContain('▶');
    }
  });

  it('Deutsch: Reiter „Duelle“ und Inhalt sprechen dieselbe Sprache (kein „Challenge“)', async () => {
    const de = await load('de');
    for (const path of ['friends.challenges.emptyInbox', 'friends.challenges.emptySent', 'puzzles.challenge.sentCount',
      'puzzles.challenge.sentCountOne', 'puzzles.challenge.error', 'notifications.type.challenge_received',
      'notifications.type.challenge_resolved_solved', 'notifications.type.challenge_resolved_failed']) {
      const v = at(de, path);
      expect(v).withContext(path).toBeDefined();
      expect(v as string).withContext(path).not.toMatch(/Challenge/);
    }
    expect(JSON.stringify(de)).not.toMatch(/Puzzle-Challenge|offenen Challenges/);
  });

  it('Admin Puzzles: kein Tabellenname, kein „Deploy“ im sichtbaren Satz', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const v = at(await load(lang), 'admin.puzzles.backfillHint') as string;
      expect(v).withContext(lang).not.toMatch(/PuzzleTags|Deploy|deploy/);
    }
  });

  it('Puzzle-Einstellungen: „Optik je Puzzle“ statt „Modus“', async () => {
    expect(at(await load('de'), 'puzzles.settings.mode')).toBe('Optik je Puzzle');
    expect(at(await load('en'), 'puzzles.settings.mode')).toBe('Look per puzzle');
  });
});
