import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { ShareUnavailableComponent } from './share-unavailable.component';

@Component({
  standalone: true,
  imports: [ShareUnavailableComponent],
  template: `<app-share-unavailable textKey="x.text" [titleKey]="title" [showHome]="home"><a class="extra">E</a></app-share-unavailable>`,
})
class HostComponent { title: string | null = null; home = true; }

describe('ShareUnavailableComponent (d12, ein Zustand für ungültige Teilen-Links)', () => {
  function render(title: string | null, home: boolean) {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' })] });
    const f = TestBed.createComponent(HostComponent);
    f.componentInstance.title = title; f.componentInstance.home = home;
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('Symbol, Satz und Knopfreihe: eigener Knopf vor „Zur Startseite“', () => {
    const el = render(null, true);
    expect(el.querySelector('mat-icon')?.textContent).toContain('link_off');
    expect(el.querySelector('h1')).toBeNull();
    expect(el.querySelector('p')?.textContent).toContain('x.text');
    const links = Array.from(el.querySelectorAll('.gate-actions a')).map(a => a.className);
    expect(links[0]).toContain('extra');
    expect(el.querySelector('.gate-actions a.to-home')?.getAttribute('href')).toBe('/');
  });

  it('mit Titel als h1; showHome=false lässt die Startseite weg', () => {
    const el = render('x.title', false);
    expect(el.querySelector('h1')?.textContent).toContain('x.title');
    expect(el.querySelector('a.to-home')).toBeNull();
  });
});
