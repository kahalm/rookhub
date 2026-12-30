import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { SanPipe } from './san.pipe';
import { setSanNotation } from './san-notation';
import { SpokenMovesDirective } from './spoken-moves.directive';

@Component({
  standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [SanPipe, SpokenMovesDirective],
  template: `<button appSpokenMoves><span>{{ san() | san }}</span><span>+0,3</span><i aria-hidden="true">x</i>
    <small aria-label="Zeit 0:45">45</small></button>`,
})
class HostComponent { readonly san = signal('Nf3'); }

describe('SpokenMovesDirective', () => {
  afterEach(() => setSanNotation('language'));

  function render(lang: string) {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    TestBed.inject(TranslateService).use(lang);
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return { fixture, button: fixture.nativeElement.querySelector('button') as HTMLButtonElement };
  }

  it('Figurensymbole: aria-label mit den Buchstaben der Sprache und allem, was der Knopf zeigt', () => {
    setSanNotation('figurine');
    const { fixture, button } = render('de');
    expect(button.textContent).toContain('♘f3');
    expect(button.getAttribute('aria-label')).toBe('Sf3 +0,3 Zeit 0:45');
    fixture.componentInstance.san.set('Rb8');
    fixture.detectChanges();
    expect(button.getAttribute('aria-label')).toBe('Tb8 +0,3 Zeit 0:45');
    setSanNotation('english');
    fixture.detectChanges();
    expect(button.hasAttribute('aria-label')).toBeFalse();
  });

  it('ungarisch: B ist der Turm', () => {
    setSanNotation('figurine');
    const { fixture, button } = render('hu');
    fixture.componentInstance.san.set('Rb8');
    fixture.detectChanges();
    expect(button.getAttribute('aria-label')).toBe('Bb8 +0,3 Zeit 0:45');
  });

  it('sonst kein aria-label', () => {
    expect(render('de').button.hasAttribute('aria-label')).toBeFalse();
  });
});
