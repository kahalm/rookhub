import { analysisHotkey } from './analysis-hotkeys';
import { AnalysisNode } from './analysis-tree';

describe('analysisHotkey', () => {
  const node = (parent: AnalysisNode | null = null): AnalysisNode => {
    const n = { parent, children: [] as AnalysisNode[] } as unknown as AnalysisNode;
    parent?.children.push(n);
    return n;
  };
  const key = (k: string, mod: Partial<KeyboardEvent> = {}) => ({ key: k, shiftKey: false, code: '', ctrlKey: false, metaKey: false, altKey: false, ...mod });

  it('blättert, springt an Anfang und Ende und markiert', () => {
    const root = node();
    expect(analysisHotkey(key('ArrowLeft'), null, root, true)).toEqual({ kind: 'prev' });
    expect(analysisHotkey(key('ArrowRight'), null, root, true)).toEqual({ kind: 'next' });
    expect(analysisHotkey(key('Home'), null, root, true)).toEqual({ kind: 'first' });
    expect(analysisHotkey(key('End'), null, root, true)).toEqual({ kind: 'last' });
    expect(analysisHotkey(key('*'), null, root, true)).toEqual({ kind: 'star' });
    expect(analysisHotkey(key('*'), null, root, false)).toBeNull();
    expect(analysisHotkey(key('*', { ctrlKey: true }), null, root, true)).toBeNull();
    expect(analysisHotkey(key('ArrowUp'), null, root, true)).withContext('ohne Nachbarlinie scrollt die Seite').toBeNull();
  });

  it('fragt bei mehreren Fortsetzungen, und die offene Wahl hat Vorrang', () => {
    const root = node(), a = node(root), b = node(root);
    const opened = analysisHotkey(key('ArrowRight'), null, root, true);
    expect(opened?.kind).toBe('choice');
    const choice = (opened as { choice: { options: readonly AnalysisNode[]; index: number } }).choice;
    expect((analysisHotkey(key('ArrowDown'), choice, root, true) as { choice: { index: number } }).choice.index).toBe(1);
    expect((analysisHotkey(key('Enter'), choice, root, true) as { node: AnalysisNode }).node).toBe(a);
    expect(analysisHotkey(key('Escape'), choice, root, true)).toEqual({ kind: 'choice', choice: null });
    expect(analysisHotkey(key('Home'), choice, root, true)).toEqual({ kind: 'first' });
    expect(analysisHotkey(key('ArrowRight', { shiftKey: true }), choice, root, true)).withContext('Umschalt+→ = Ende').toEqual({ kind: 'last' });
    expect((analysisHotkey(key('ArrowDown'), null, a, true) as { node: AnalysisNode }).node).toBe(b);
  });
});
