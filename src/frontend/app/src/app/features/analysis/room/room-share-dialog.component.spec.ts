import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { RoomShareData, RoomShareDialogComponent, roomLink } from './room-share-dialog.component';

describe('roomLink', () => {
  it('Schlüssel nur im Anker (geht nie an den Server), ohne Schlüssel = Zuschauer-Link', () => {
    expect(roomLink('https://rookhub.example', 'AbCdEfGhIj', 'k1')).toBe('https://rookhub.example/analysis/room/AbCdEfGhIj#key=k1');
    expect(roomLink('https://rookhub.example', 'AbCdEfGhIj', null)).toBe('https://rookhub.example/analysis/room/AbCdEfGhIj');
  });
});

describe('RoomShareDialogComponent', () => {
  function render(over: Partial<RoomShareData>): HTMLElement {
    TestBed.configureTestingModule({
      imports: [RoomShareDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: { token: 'AbCdEfGhIj', editKey: null, ...over } }],
    });
    const fixture = TestBed.createComponent(RoomShareDialogComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  // d15-rk-raum-teilen-mitmach-link-fehlt
  it('Bearbeiter ohne Schlüssel (anderes Gerät): keine Wahl, aber der Grund', () => {
    const el = render({ canEdit: true });
    expect(el.querySelector('mat-button-toggle-group')).toBeNull();
    expect(el.querySelector('.key-elsewhere')!.textContent).toContain('analysisRoom.share.keyElsewhere');
  });

  it('mit Schlüssel: Wahl Mitmachen/Zusehen, kein Hinweis', () => {
    const el = render({ canEdit: true, editKey: 'k1' });
    expect(el.querySelector('mat-button-toggle-group')).not.toBeNull();
    expect(el.querySelector('.key-elsewhere')).toBeNull();
  });

  it('Zuschauer: weder Wahl noch Hinweis; der Link endet mit „…“', () => {
    const el = render({ canEdit: false });
    expect(el.querySelector('mat-button-toggle-group')).toBeNull();
    expect(el.querySelector('.key-elsewhere')).toBeNull();
    expect(getComputedStyle(el.querySelector('.link-input')!).textOverflow).toBe('ellipsis');
  });
});
