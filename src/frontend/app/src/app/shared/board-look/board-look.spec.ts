import { Injector, runInInjectionContext, signal } from '@angular/core';
import { BOARD_THEMES, PIECE_SETS, boardThemeColors, knownBoardTheme, knownPieceSet } from './board-look';
import { injectBoardLook } from './inject-board-look';
import { BoardLook, PreferencesService } from '../../core/preferences.service';

describe('board-look (Brett-Designs + Figurensätze)', () => {
  it('Listen tragen die bekannten Schlüssel', () => {
    expect(BOARD_THEMES.map(t => t.key)).toContain('brown');
    expect(PIECE_SETS.map(p => p.key)).toContain('cburnett');
  });

  it('boardThemeColors: bekannte Designs, Unbekanntes fällt auf brown zurück', () => {
    expect(boardThemeColors('blue')).toEqual({ light: '#d4e3ed', dark: '#5882a1' });
    expect(boardThemeColors('_crazy')).toEqual({ light: '#f0d9b5', dark: '#b58863' });
    expect(boardThemeColors(null)).toEqual({ light: '#f0d9b5', dark: '#b58863' });
  });

  it('knownPieceSet/knownBoardTheme: nur echte Schlüssel, sonst Standard', () => {
    expect(knownPieceSet('merida')).toBe('merida');
    expect(knownPieceSet('_crazy')).toBe('cburnett');
    expect(knownBoardTheme('marble')).toBe('marble');
    expect(knownBoardTheme('')).toBe('brown');
  });
});

describe('injectBoardLook', () => {
  it('liest das Signal der Nutzer-Einstellung und folgt einer Änderung', () => {
    const look = signal<BoardLook>({ boardTheme: 'green', pieceSet: 'celtic' });
    const injector = Injector.create({ providers: [{ provide: PreferencesService, useValue: { boardLook: look } }] });
    const read = runInInjectionContext(injector, () => injectBoardLook());
    expect(read()).toEqual({ boardTheme: 'green', pieceSet: 'celtic' });
    look.set({ boardTheme: 'wood', pieceSet: 'fantasy' });
    expect(read()).toEqual({ boardTheme: 'wood', pieceSet: 'fantasy' });
  });

  it('fällt auf brown/cburnett zurück, wenn der Dienst nicht gebaut werden kann (Specs ohne HttpClient)', () => {
    const injector = Injector.create({ providers: [{ provide: PreferencesService, useFactory: () => { throw new Error('no http'); }, deps: [] }] });
    const read = runInInjectionContext(injector, () => injectBoardLook());
    expect(read()).toEqual({ boardTheme: 'brown', pieceSet: 'cburnett' });
  });
});
