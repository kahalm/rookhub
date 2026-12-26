import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { BottomTabsComponent } from './bottom-tabs.component';

describe('BottomTabsComponent', () => {
  it('zeigt die Reiter, markiert den gewählten und meldet die Wahl', () => {
    TestBed.configureTestingModule({ imports: [BottomTabsComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const fixture = TestBed.createComponent(BottomTabsComponent);
    fixture.componentRef.setInput('tabs', [{ id: 'a', icon: 'chat', label: 'x.a' }, { id: 'b', icon: 'tune', label: 'x.b' }]);
    fixture.componentRef.setInput('selected', 'a');
    fixture.componentRef.setInput('label', 'x.label');
    const chosen: string[] = [];
    fixture.componentInstance.selectedChange.subscribe(id => chosen.push(id));
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button')];

    expect(el.querySelector('nav')!.getAttribute('aria-label')).toBe('x.label');
    expect(buttons.map(b => b.querySelector('span')!.textContent)).toEqual(['x.a', 'x.b']);
    expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    buttons[1].click();
    expect(chosen).toEqual(['b']);
    fixture.componentRef.setInput('selected', 'b');
    fixture.detectChanges();
    expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  });
});
