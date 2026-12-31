import { TestBed } from '@angular/core/testing';
import { createRoot, playUci } from '../analysis-tree';
import { RoomLauncherService } from './room-launcher.service';
import { StartRoomButtonComponent } from './start-room-button.component';
import { provideTranslateService } from '@ngx-translate/core';

describe('StartRoomButtonComponent', () => {
  it('öffnet den Eröffnen-Dialog mit Baum, Stelle und Namensvorschlag', () => {
    const launcher = { open: jasmine.createSpy('open') };
    TestBed.configureTestingModule({
      imports: [StartRoomButtonComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: RoomLauncherService, useValue: launcher }],
    });
    const root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const e4 = playUci(root, 'e2e4')!;
    const fixture = TestBed.createComponent(StartRoomButtonComponent);
    fixture.componentRef.setInput('root', root);
    fixture.componentRef.setInput('current', e4);
    fixture.componentRef.setInput('title', 'Anna – Ben');
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(launcher.open).toHaveBeenCalledWith({ title: 'Anna – Ben', root, current: e4 });

    // Gesperrt steht der Grund sichtbar darunter, frei nicht.
    const reason = () => (fixture.nativeElement as HTMLElement).querySelector('.reason')?.textContent;
    fixture.componentRef.setInput('disabledReason', 'Erst übernehmen.');
    fixture.detectChanges();
    expect(reason()).toBeUndefined();
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(reason()).toBe('Erst übernehmen.');
  });
});
