import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { ShortcutService } from './shortcut.service';

describe('ShortcutService', () => {
  let service: ShortcutService, openDialogs: unknown[], open: jasmine.Spy, closed: Subject<void>;

  beforeEach(() => {
    closed = new Subject(); openDialogs = [];
    open = jasmine.createSpy('open').and.callFake(() => ({ close: () => closed.next(), afterClosed: () => closed }));
    TestBed.configureTestingModule({ providers: [{ provide: MatDialog, useValue: { openDialogs, open } }] });
    service = TestBed.inject(ShortcutService);
  });

  const press = (target: Element = document.body, key = '?') => {
    const e = new KeyboardEvent('keydown', { key, cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    service.onKey(e);
    return e.defaultPrevented;
  };

  it('fragt die offene Seite und eingebaute Leseansichten; ohne Auskunft bleibt es offen', () => {
    expect(service.here()).toBeNull();
    service.page = {};
    expect(service.here()).toBeNull();
    service.page = { shortcuts: () => ['skip', 'next'] };
    let gone = () => {};
    service.offer(document.body, () => ['next', 'engine'], { onDestroy: (f: () => void) => gone = f } as unknown as DestroyRef);
    expect([...service.here()!]).toEqual(['skip', 'next', 'engine']);
    gone();
    expect([...service.here()!]).toEqual(['skip', 'next']);
  });

  it('unter einem Fenster zählt nur, was darin steht', () => {
    service.page = { shortcuts: () => ['skip'] };
    const overlay = document.createElement('div'), inside = overlay.appendChild(document.createElement('div'));
    overlay.className = 'cdk-overlay-container';
    const ref = { onDestroy: () => {} } as unknown as DestroyRef;
    service.offer(document.body, () => ['engine'], ref);
    service.offer(inside, () => ['next'], ref);
    openDialogs.push({});
    expect([...service.here()!]).toEqual(['next']);
  });

  it('? öffnet und schließt die Übersicht, nicht beim Tippen und nicht im Menü', async () => {
    const input = document.createElement('input'), menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    expect([press(input), press(menu), press(document.body, 's')]).toEqual([false, false, false]);
    expect(press()).toBeTrue();
    await import('./shortcut-overview.component');
    await new Promise(r => setTimeout(r));
    expect(open).toHaveBeenCalledTimes(1);
    press();
    await service.open();
    expect(open).withContext('nach dem Schließen wieder').toHaveBeenCalledTimes(2);
  });
});
