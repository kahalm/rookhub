import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BoardFullscreenButtonComponent } from './board-fullscreen-button.component';
import { coarsePointerRules } from '../../testing/coarse-pointer-rules';

describe('BoardFullscreenButtonComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BoardFullscreenButtonComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
  });

  it('„Brett & Figuren“ (1.090.0) steht links neben dem Vollbild-Knopf, look=false blendet ihn aus', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLElement[];
    expect(buttons.map(b => b.classList.contains('board-look-btn') ? 'look' : 'fs')).toEqual(['look', 'fs']);

    fixture.componentRef.setInput('look', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.board-look-btn')).toBeNull();
    expect(fixture.nativeElement.querySelector('.board-fs-btn')).not.toBeNull();
  });

  it('zeigt den Knopf erst, wenn ein Ziel-Element gesetzt ist', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.board-fs-btn')).toBeNull();

    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.board-fs-btn')).not.toBeNull();
  });

  it('schickt das übergebene Element ins Vollbild und schluckt den Klick', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    const target = document.createElement('div');
    const request = spyOn(target, 'requestFullscreen').and.returnValue(Promise.resolve());
    fixture.componentRef.setInput('target', target);
    fixture.detectChanges();

    const event = new MouseEvent('click', { cancelable: true, bubbles: true });
    const stop = spyOn(event, 'stopPropagation');
    fixture.nativeElement.querySelector('.board-fs-btn').dispatchEvent(event);

    expect(request).toHaveBeenCalled();
    // Ohne stopPropagation zieht chessground unter dem Knopf eine Figur an.
    expect(stop).toHaveBeenCalled();
    expect(event.defaultPrevented).toBeTrue();
  });

  it('custom (1.036.0): schaltet nicht selbst, meldet request — auch ohne Ziel und ohne Element-Vollbild', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    const target = document.createElement('div');
    const native = spyOn(target, 'requestFullscreen').and.returnValue(Promise.resolve());
    (fixture.componentInstance as { supported: boolean }).supported = false;   // wie iOS-Safari
    fixture.componentRef.setInput('custom', true);
    fixture.detectChanges();
    let requests = 0;
    fixture.componentInstance.request.subscribe(() => requests++);
    const btn = fixture.nativeElement.querySelector('.board-fs-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    fixture.componentRef.setInput('target', target);
    fixture.detectChanges();
    btn.click();
    expect(requests).toBe(1);
    expect(native).not.toHaveBeenCalled();
  });

  it('folgt dem Vollbild-Zustand (auch wenn per Esc verlassen wird)', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    const target = document.createElement('div');
    let current: Element | null = null;
    spyOnProperty(document, 'fullscreenElement', 'get').and.callFake(() => current);
    fixture.componentRef.setInput('target', target);
    fixture.detectChanges();
    expect(fixture.componentInstance.active).toBeFalse();
    expect(fixture.componentInstance.label).toBe('common.fullscreen');

    current = target;
    document.dispatchEvent(new Event('fullscreenchange'));
    fixture.detectChanges();
    expect(fixture.componentInstance.active).toBeTrue();
    expect(fixture.componentInstance.label).toBe('common.fullscreenExit');
    expect(fixture.nativeElement.querySelector('.board-fs-btn mat-icon').textContent.trim()).toBe('close_fullscreen');

    current = null;                       // Esc
    document.dispatchEvent(new Event('fullscreenchange'));
    fixture.detectChanges();
    expect(fixture.componentInstance.active).toBeFalse();
  });

  it('schwebt im App-Vollbild oben rechts statt über dem Brett Höhe zu kosten', () => {
    // Der Knopf steht normal IM Fluss (schmale Zeile über dem Brett) …
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const btn = host.querySelector('.board-fs-btn') as HTMLElement;
    document.body.appendChild(host);

    expect(getComputedStyle(btn).position).toBe('static');
    expect(host.getBoundingClientRect().height).toBeGreaterThan(0);

    // … und verlässt ihn im App-Vollbild (Host-Klasse auf einem Vorfahren), damit das Brett
    // nach oben rutscht.
    const appRoot = document.createElement('div');
    appRoot.className = 'app-fullscreen';
    document.body.appendChild(appRoot);
    appRoot.appendChild(host);
    fixture.detectChanges();

    expect(getComputedStyle(btn).position).toBe('fixed');
    expect(host.getBoundingClientRect().height).toBe(0);

    appRoot.remove();
  });

  it('meldet den Ereignis-Hörer beim Zerstören ab', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();

    fixture.destroy();

    // Nach dem Abmelden darf ein Vollbild-Wechsel die zerstörte Komponente nicht mehr anfassen.
    expect(() => document.dispatchEvent(new Event('fullscreenchange'))).not.toThrow();
  });

  // Codereview UX-007: 22 × 22 px bei 45 % Deckkraft — am Handy kaum zu treffen.
  it('hat bei grobem Zeiger eine Trefferfläche von 44 px Breite, die nicht aufs Brett ragt', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();   // erzeugt die Komponente → ihre Stile hängen im Dokument

    const coarse = coarsePointerRules().filter(r =>
      r.selectorText.includes('.board-fs-btn') && !r.selectorText.includes('app-fullscreen'));
    const after = coarse.find(r => r.selectorText.includes('::after') && !r.selectorText.includes('calc-rail'));
    expect(after).toBeDefined();
    const width = 22 - parseFloat(after!.style.left) - parseFloat(after!.style.right);
    const height = 22 - parseFloat(after!.style.top) - parseFloat(after!.style.bottom);
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThan(22);
    expect(parseFloat(after!.style.bottom)).toBeGreaterThanOrEqual(-2);   // endet an der Brettkante (margin-bottom 2 px)
    // Rechtsbündig am Zeilenende: ein Überstand nach rechts machte Seiten mit randlosem Brett (Teilen-Seiten
    // am Handy) breiter als das Fenster — waagerechter Überlauf.
    expect(parseFloat(after!.style.right)).toBeGreaterThanOrEqual(0);
    const btn = coarse.find(r => !r.selectorText.includes('::after'));
    expect(btn?.style.position).toBe('relative');

    // Leiste neben dem Kalkulationsbrett: Knopf mittig in schmaler Spalte → symmetrisch, sonst ragte die
    // Fläche links übers Brett.
    const rail = coarse.find(r => r.selectorText.includes('::after') && r.selectorText.includes('calc-rail'));
    expect(rail).toBeDefined();
    expect(parseFloat(rail!.style.left)).toBe(parseFloat(rail!.style.right));
    expect(22 - parseFloat(rail!.style.left) - parseFloat(rail!.style.right)).toBeGreaterThanOrEqual(44);
  });

  // Codereview UX-046: Brett- und App-Vollbild zeigten beide „fullscreen“, wenige Zentimeter auseinander.
  it('zeigt ein eigenes Symbol, nicht das „fullscreen“ des App-Vollbilds in der Kopfzeile', () => {
    const fixture = TestBed.createComponent(BoardFullscreenButtonComponent);
    fixture.componentRef.setInput('target', document.createElement('div'));
    fixture.detectChanges();
    const icon = (fixture.nativeElement.querySelector('.board-fs-btn mat-icon').textContent || '').trim();
    expect(icon).toBe('open_in_full');
    expect(['fullscreen', 'fullscreen_exit']).not.toContain(icon);
  });
});
