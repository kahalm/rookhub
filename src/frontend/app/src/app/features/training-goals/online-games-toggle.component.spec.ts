import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { OnlineGamesToggleComponent } from './online-games-toggle.component';
import { OnlineGameSettings, TrainingGoalService } from './training-goals.service';

describe('OnlineGamesToggleComponent', () => {
  const setup = (settings: OnlineGameSettings, put = of({ ...settings, count: !settings.count })) => {
    const service = { getOnlineGames: () => of(settings), setOnlineGames: jasmine.createSpy('set').and.returnValue(put) };
    const snackbar = { warn: jasmine.createSpy('warn') };
    TestBed.configureTestingModule({
      imports: [OnlineGamesToggleComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: TrainingGoalService, useValue: service }, { provide: SnackbarService, useValue: snackbar }],
    });
    const fixture = TestBed.createComponent(OnlineGamesToggleComponent);
    const changed = jasmine.createSpy('changed');
    fixture.componentInstance.changed.subscribe(changed);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, el, service, snackbar, changed, button: () => el.querySelector('button')! };
  };

  it('ohne verknüpften Namen steht nichts da', () => {
    expect(setup({ count: true, linked: false, loading: false }).el.textContent!.trim()).toBe('');
  });

  it('Umschalten speichert sofort und meldet es der Seite', () => {
    const { fixture, button, service, changed } = setup({ count: true, linked: true, loading: false });
    expect(button().getAttribute('aria-checked')).toBe('true');
    button().click();
    fixture.detectChanges();
    expect(service.setOnlineGames).toHaveBeenCalledOnceWith(false);
    expect(button().getAttribute('aria-checked')).toBe('false');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('scheitert das Speichern, steht der Schalter wieder wie vorher', () => {
    const { fixture, button, snackbar, changed } = setup({ count: true, linked: true, loading: false }, throwError(() => new Error('x')));
    button().click();
    fixture.detectChanges();
    expect(button().getAttribute('aria-checked')).toBe('true');
    expect(snackbar.warn).toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('sagt, solange das Jahr noch geholt wird', () => {
    expect(setup({ count: true, linked: true, loading: true }).el.textContent).toContain('onlineGames.loading');
    TestBed.resetTestingModule();
    expect(setup({ count: false, linked: true, loading: true }).el.textContent).toContain('onlineGames.hint');
  });
});
