import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PrepApiService } from '../../prep/prep-api.service';
import { CurrentPlayer, TreePlayerDialogComponent } from './tree-player-dialog.component';

describe('TreePlayerDialogComponent', () => {
  const HIT = { id: 7, name: 'Muster, Kim', fide: null, games: 1200, firstYear: 2001, lastYear: 2024, maxElo: 2400 };
  let search: jasmine.Spy, history: jasmine.Spy, close: jasmine.Spy, fixture: ComponentFixture<TreePlayerDialogComponent>;

  function make(current: CurrentPlayer | null = null): void {
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [TreePlayerDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), { provide: MAT_DIALOG_DATA, useValue: current },
        { provide: MatDialogRef, useValue: { close, _containerInstance: {} } }, { provide: PrepApiService, useValue: { search, history } }],
    });
    fixture = TestBed.createComponent(TreePlayerDialogComponent);
    settle();
  }
  function settle(ms = 0): void { fixture.detectChanges(); tick(ms); fixture.detectChanges(); }
  const players = () => [...fixture.nativeElement.querySelectorAll('.player')] as HTMLElement[];

  beforeEach(() => {
    search = jasmine.createSpy('search').and.resolveTo([HIT]);
    history = jasmine.createSpy('history').and.resolveTo([{ playerId: 3, name: 'Beispiel, Alex' }, { playerId: null, name: 'Offen' }, { playerId: 3, name: 'Beispiel, Alex' }]);
  });

  it('zeigt ohne Eingabe die Gegner früherer Vorbereitungen, jeden einmal', fakeAsync(() => {
    make();
    expect(players().map(p => p.textContent!.trim())).toEqual(['Beispiel, Alex']);
    expect(fixture.nativeElement.querySelector('.everyone')).toBeNull();
    players()[0].click();
    expect(close.calls.mostRecent().args[0]).toEqual({ id: 3, name: 'Beispiel, Alex' });
  }));

  it('sucht nach einer Pause ab zwei Zeichen und gibt den Treffer zurück', fakeAsync(() => {
    make();
    const c = fixture.componentInstance;
    c.onInput('m'); settle(250);
    expect(search).not.toHaveBeenCalled();
    c.onInput('mu'); tick(100); c.onInput('muster '); settle(250);
    expect(search).toHaveBeenCalledOnceWith('muster');
    expect(players().length).toBe(1);
    players()[0].click();
    expect(close.calls.mostRecent().args[0]).toEqual({ id: 7, name: 'Muster, Kim' });
  }));

  it('meldet eine gescheiterte Suche und sucht danach weiter', fakeAsync(() => {
    make({ id: 7, name: 'Muster, Kim', role: 'opponent' });
    search.and.rejectWith(new Error('weg'));
    fixture.componentInstance.onInput('mu'); settle(250);
    expect(fixture.nativeElement.querySelector('.err')).not.toBeNull();
    search.and.resolveTo([]);
    fixture.componentInstance.onInput('mus'); settle(250);
    expect(fixture.nativeElement.querySelector('.err')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('prep.noHits');
    expect([...fixture.nativeElement.querySelectorAll('mat-dialog-actions button')].map((b: HTMLElement) => b.textContent!.trim()))
      .withContext('Abbrechen links, Aktion rechts').toEqual(['common.cancel', 'repertoire.mergedTree.player.useEveryone']);
    fixture.nativeElement.querySelector('.everyone').click();
    expect(close.calls.mostRecent().args[0]).toBe('everyone');
  }));

  it('der Hinweis nennt die Farbe zur Rolle des gewählten Spielers', fakeAsync(() => {
    make({ id: 7, name: 'Muster, Kim', role: 'model' });
    expect(fixture.nativeElement.querySelector('.hint').textContent).toContain('player.hintModel');
    TestBed.resetTestingModule();
    make();
    expect(fixture.nativeElement.querySelector('.hint').textContent.trim()).toBe('repertoire.mergedTree.player.hint');
  }));

  it('scheitert nur der Verlauf, bleibt die Suche', fakeAsync(() => {
    history.and.rejectWith(new Error('weg'));
    make();
    expect(fixture.nativeElement.querySelector('.err')).toBeNull();
    expect(fixture.nativeElement.querySelector('input')).not.toBeNull();
  }));
});
