import { TestBed } from '@angular/core/testing';
import { BOARD_LAYOUT_KEY, BoardLayoutService } from './board-layout.service';

describe('BoardLayoutService', () => {
  const service = (width: number) => {
    TestBed.resetTestingModule();
    (window.matchMedia as unknown as jasmine.Spy).and.callFake((q: string) => ({ matches: width >= Number(/min-width: (\d+)px/.exec(q)?.[1] ?? Infinity), media: q,
      addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    return TestBed.inject(BoardLayoutService);
  };
  beforeEach(() => { spyOn(window, 'matchMedia'); localStorage.removeItem(BOARD_LAYOUT_KEY); });
  afterEach(() => localStorage.removeItem(BOARD_LAYOUT_KEY));

  it('Vorgabe ist alles neben dem Brett, die Wahl gilt sofort und bleibt gemerkt', () => {
    const s = service(1400);
    expect(s.layout()).toBe('beside');
    s.choose('columns');
    expect(s.layout()).toBe('columns');
    expect(service(1400).layout()).toBe('columns');
  });

  it('bietet nur an, was ins Fenster passt; ein zu breites Layout fällt auf die Vorgabe zurück, ohne die Wahl zu vergessen', () => {
    localStorage.setItem(BOARD_LAYOUT_KEY, 'columns');
    expect(service(1000).available().map(l => l.id)).toEqual(['beside', 'below']);
    expect(service(1000).layout()).toBe('beside');
    expect(service(800).available().map(l => l.id)).toEqual(['beside']);
    expect(service(1400).layout()).toBe('columns');
  });
});
