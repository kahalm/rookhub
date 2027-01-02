import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { PresentBarComponent } from './present-bar.component';
import { PresentCodeFormComponent } from './present-code-form.component';
import { PresentDialogComponent } from './present-dialog.component';
import { PRESENT_SHOW_DEFAULT, PresentFrame } from './present-frame';
import { PresentService } from './present.service';

function fakePresent() {
  return {
    link: signal<unknown>({ kind: 'window', trouble: () => false }), frozen: signal(false), show: signal(PRESENT_SHOW_DEFAULT), scoring: signal(false),
    counted: signal(false), hidden: signal<string | null>(null), inTask: signal(false), hasBoard: signal(true), frame: signal<PresentFrame | null>(null),
    setShow: jasmine.createSpy('setShow'), setScoring: jasmine.createSpy('setScoring'), release: jasmine.createSpy('release'), stop: jasmine.createSpy('stop'),
    toggleFrozen: jasmine.createSpy('toggleFrozen'), openWindow: jasmine.createSpy('openWindow').and.returnValue(false), pair: jasmine.createSpy('pair'),
  };
}

describe('Präsentation: Leiste, Dialog, Code', () => {
  let present: ReturnType<typeof fakePresent>, close: jasmine.Spy;
  const setup = (loggedIn = true) => {
    present = fakePresent(); close = jasmine.createSpy('close');
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' }), { provide: PresentService, useValue: present },
      { provide: AuthService, useValue: { isLoggedIn: loggedIn } }, { provide: SnackbarService, useValue: { success: () => {} } }, { provide: MatDialogRef, useValue: { close } }] });
  };

  it('Leiste: Lösung zeigen und Werten nur an einer Aufgabe, Woodpecker ohne Schalter', () => {
    setup();
    const f = TestBed.createComponent(PresentBarComponent), el = f.nativeElement as HTMLElement;
    f.detectChanges();
    expect(el.querySelector('.release, .score, .scoring')).toBeNull();
    present.inTask.set(true); present.hidden.set('a'); f.detectChanges();
    expect(el.querySelector('[role=status]')!.textContent).toContain('present.status.task');
    el.querySelector<HTMLElement>('.release')!.click(); el.querySelector<HTMLElement>('.score')!.click();
    expect(present.release).toHaveBeenCalled(); expect(present.setScoring).toHaveBeenCalledWith(true);
    present.counted.set(true); f.detectChanges();
    expect(el.querySelector('.score')).toBeNull();
    expect(el.querySelector('.scoring')!.textContent).toContain('present.scoringAlways');
  });

  it('Leiste: Schalter fürs Publikum und Einfrieren', () => {
    setup();
    const f = TestBed.createComponent(PresentBarComponent), el = f.nativeElement as HTMLElement;
    f.detectChanges();
    expect([...el.querySelectorAll('.show button')].map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false', 'false', 'false', 'false']);
    el.querySelectorAll<HTMLElement>('.show button')[2].click();
    expect(present.setShow).toHaveBeenCalledWith({ moves: true });
    el.querySelectorAll<HTMLElement>('.show button')[5].click();
    expect(present.setShow).toHaveBeenCalledWith({ lines: true });
    expect(el.querySelector('.stop')!.textContent).withContext('nicht mit „Raum beenden“ zu verwechseln').toContain('present.end');
    present.frozen.set(true); f.detectChanges();
    expect(el.querySelector('.freeze')!.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[role=status]')!.textContent).toContain('present.status.frozen');
  });

  it('Code: verbindet erst mit sechs Ziffern und sagt, was schiefging', () => {
    setup();
    const f = TestBed.createComponent(PresentCodeFormComponent), el = f.nativeElement as HTMLElement, button = () => el.querySelector('button')!;
    f.componentRef.setInput('code', '12345'); f.detectChanges();
    expect(button().disabled).toBeTrue();
    f.componentInstance.value.set('123 456'); f.detectChanges();
    present.pair.and.returnValue(throwError(() => ({ status: 404 })));
    button().click(); f.detectChanges();
    expect(present.pair).toHaveBeenCalledWith('123456');
    expect(el.querySelector('[role=alert]')!.textContent).toContain('present.codeUnknown');
    const connected = jasmine.createSpy('connected'); f.componentInstance.connected.subscribe(connected);
    present.pair.and.returnValue(of(undefined));
    button().click();
    expect(connected).toHaveBeenCalled();
  });

  it('Dialog: verhindertes Fenster wird gemeldet, der Dialog bleibt offen', () => {
    setup();
    const f = TestBed.createComponent(PresentDialogComponent);
    f.componentInstance.withCode.set(false);
    f.componentInstance.openWindow(); 
    expect(f.componentInstance.blocked()).toBeTrue();
    expect(close).not.toHaveBeenCalled();
    present.openWindow.and.returnValue(true);
    f.componentInstance.openWindow();
    expect(close).toHaveBeenCalled();
  });

  it('Dialog: nach „Anderer Bildschirm“ steht der Cursor im Codefeld', async () => {
    setup();
    const f = TestBed.createComponent(PresentDialogComponent), el = f.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      f.componentInstance.withCode.set(false); f.detectChanges();
      f.componentInstance.otherScreen(); f.detectChanges(); await f.whenStable();
      expect(el.querySelector('.code')).not.toBeNull();
      expect(document.activeElement).toBe(el.querySelector('.code'));
    } finally { f.destroy(); el.remove(); }
  });

  it('Dialog ohne Anmeldung: der andere Bildschirm führt zur Anmeldung', () => {
    setup(false);
    const f = TestBed.createComponent(PresentDialogComponent);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('present.screenLogin');
    f.componentInstance.otherScreen();
    expect(f.componentInstance.withCode()).toBeFalse();
    expect(close).toHaveBeenCalled();
  });
});
