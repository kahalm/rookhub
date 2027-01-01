import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { MoveLinesDialogComponent } from './move-lines-dialog.component';

describe('MoveLinesDialogComponent', () => {
  async function close(button: string, text?: string): Promise<unknown> {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), provideNoopAnimations()] });
    const ref = TestBed.inject(MatDialog).open(MoveLinesDialogComponent, { data: { count: 2, chapters: ['Gabel'] } });
    ref.componentRef!.changeDetectorRef.detectChanges();
    const el = ref.componentRef!.location.nativeElement as HTMLElement;
    if (text !== undefined) { const i = el.querySelector('input')!; i.value = text; i.dispatchEvent(new Event('input')); ref.componentRef!.changeDetectorRef.detectChanges(); }
    const done = firstValueFrom(ref.afterClosed());
    el.querySelector<HTMLButtonElement>(button)!.click();
    return done;
  }

  it('Zuordnen gibt das Kapitel zurück, leer heißt „ohne Kapitel“', async () => {
    expect(await close('.go', ' Gabel ')).toEqual({ chapter: 'Gabel' });
    TestBed.resetTestingModule();
    expect(await close('.go')).toEqual({ chapter: null });
  });

  it('Abbrechen gibt kein Kapitel zurück', async () => { expect(await close('[mat-dialog-close], [mat-button]', 'Gabel')).toBeFalsy(); });
});
