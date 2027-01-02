import { TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ChessBoardComponent } from '../pgn-viewer/chess-board.component';
import { SecondBoardComponent } from './second-board.component';

describe('SecondBoardComponent', () => {
  it('nennt den Zug in den Figurenbuchstaben der Oberflächensprache', () => {
    TestBed.overrideComponent(SecondBoardComponent, { remove: { imports: [ChessBoardComponent] }, add: { schemas: [NO_ERRORS_SCHEMA] } });
    TestBed.configureTestingModule({ imports: [SecondBoardComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    TestBed.inject(TranslateService).use('de');
    const fixture = TestBed.createComponent(SecondBoardComponent);
    fixture.componentRef.setInput('fen', '8/8/8/8/8/8/8/8 w - - 0 1');
    fixture.componentRef.setInput('title', 'Variante: 4.Ba4');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.name').textContent).toBe('Variante: 4.La4');
  });
});
