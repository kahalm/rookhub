import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { ViewStateService } from '../../../core/view-state.service';
import { MergedTreePrefsService } from './merged-tree-prefs.service';

describe('MergedTreePrefsService', () => {
  const scope = (exclude: number[]) => ({ color: 'w' as const, include: [], exclude });

  function make(saved: unknown, save: jasmine.Spy = jasmine.createSpy('save').and.returnValue(of(true))) {
    TestBed.configureTestingModule({
      providers: [MergedTreePrefsService, { provide: ViewStateService, useValue: { get: () => of(saved), save } }],
    });
    const svc = TestBed.inject(MergedTreePrefsService);
    let loaded: unknown = 'nichts';
    svc.load().subscribe(v => (loaded = v));
    return { svc, save, loaded };
  }

  it('liest den Stand und schreibt Änderungen', () => {
    const { svc, save, loaded } = make({ color: 'b', include: [2], exclude: [] });
    expect(loaded).toEqual({ color: 'b', include: [2], exclude: [] });
    svc.save(scope([1]));
    expect(save).toHaveBeenCalledOnceWith('repertoire.mergedTree', scope([1]));
    expect(svc.notSaved()).toBeFalse();
  });

  it('merkt sich den Spieler neben der Auswahl und lässt ihn wieder weg', () => {
    const player = { id: 7, name: 'Muster, Kim', allYears: true, role: 'model' as const };
    const { svc, save, loaded } = make({ color: 'b', include: [], exclude: [], player });
    expect(loaded).toEqual({ color: 'b', include: [], exclude: [] });
    expect(svc.player()).toEqual(player);
    svc.save(scope([1]));
    expect(save.calls.mostRecent().args[1]).toEqual({ ...scope([1]), player });
    svc.player.set(null);
    svc.save(scope([1]));
    expect(save.calls.mostRecent().args[1]).toEqual(scope([1]));
  });

  it('unbrauchbarer Spieler zählt als keiner', () => {
    expect(make({ color: 'w', player: { id: 'x', name: 'Muster' } }).svc.player()).toBeNull();
  });

  it('nichts gespeichert: Vorgabe, Speichern erlaubt', () => {
    const { svc, save, loaded } = make(null);
    expect(loaded).toBeNull();
    svc.save(scope([1]));
    expect(save).toHaveBeenCalled();
  });

  it('nicht lesbar: überschreibt den fremden Stand nie, sondern sagt es', () => {
    const { svc, save, loaded } = make(undefined);
    expect(loaded).toBeNull();
    expect(svc.notSaved()).withContext('ohne Änderung kein Hinweis').toBeFalse();
    svc.save(scope([1]));
    expect(save).not.toHaveBeenCalled();
    expect(svc.notSaved()).toBeTrue();
  });

  it('speichert nacheinander, dazwischen nur den jüngsten Stand', () => {
    const first = new Subject<boolean>();
    const save = jasmine.createSpy('save').and.returnValues(first, of(true));
    const { svc } = make(null, save);
    svc.save(scope([1]));
    svc.save(scope([1, 2]));
    svc.save(scope([3]));
    expect(save).toHaveBeenCalledTimes(1);
    first.next(true);
    expect(save.calls.allArgs().map(a => a[1])).toEqual([scope([1]), scope([3])]);
  });

  it('gescheitertes Speichern zeigt den Hinweis, das nächste gelungene nimmt ihn weg', () => {
    const { svc } = make(null, jasmine.createSpy('save').and.returnValues(of(false), of(true)));
    svc.save(scope([1]));
    expect(svc.notSaved()).toBeTrue();
    svc.save(scope([2]));
    expect(svc.notSaved()).toBeFalse();
  });
});
