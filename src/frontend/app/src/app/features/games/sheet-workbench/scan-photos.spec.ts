import { fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { ScanPhotos } from './scan-photos';

describe('ScanPhotos', () => {
  it('lädt alle Seiten, wechselt Seiten und holt weitere Fotos erst bei Bedarf', fakeAsync(() => {
    const fetchView = jasmine.createSpy('fetchView').and.resolveTo(new Blob(['v']));
    const ph = new ScanPhotos({ fetchView, setPageSize: () => {} });
    void ph.load(2, () => Promise.resolve(new Blob(['p'])), () => true);
    flushMicrotasks();
    expect(ph.pageNumbers()).toEqual([1, 2]);
    expect(ph.pageUrl(2)).toMatch(/^blob:/);
    expect(ph.photoUrl()).toBe(ph.pageUrl(1));

    ph.viewCounts.set([0, 1]);
    ph.showPage(2);
    expect(ph.photoUrl()).toBe(ph.pageUrl(2));
    expect(ph.viewNumbers()).toEqual([0, 1]);
    void ph.showView(1);
    flushMicrotasks();
    expect(fetchView).toHaveBeenCalledOnceWith(2, 1);
    expect(ph.photoUrl()).not.toBe(ph.pageUrl(2));
    ph.showPage(1);
    expect(ph.shownView()).toBe(0);
    ph.dispose();
  }));

  it('merkt sich das gewählte Foto über Seiten hinweg (1.146.0), F schaltet reihum', fakeAsync(() => {
    const fetchView = jasmine.createSpy('fetchView').and.resolveTo(new Blob(['v']));
    const ph = new ScanPhotos({ fetchView, setPageSize: () => {} });
    void ph.load(3, () => Promise.resolve(new Blob(['p'])), () => true);
    flushMicrotasks();
    ph.viewCounts.set([1, 1, 0]);
    void ph.cycleView();
    flushMicrotasks();
    expect(ph.shownView()).toBe(1);
    expect(ph.viewUrl(1, 1)).toMatch(/^blob:/);
    ph.showPage(2);                       // Seite 2 hat auch ein zweites Foto → bleibt
    flushMicrotasks();
    expect(ph.shownView()).toBe(1);
    expect(fetchView).toHaveBeenCalledWith(2, 1);
    ph.showPage(3);                       // Seite 3 nicht → Hauptfoto, die Wahl bleibt gemerkt
    expect(ph.shownView()).toBe(0);
    expect(ph.cycleView()).toBeNull();
    ph.showPage(1);
    flushMicrotasks();
    expect(ph.shownView()).toBe(1);
    void ph.cycleView();                  // nach dem letzten wieder das Hauptfoto
    expect(ph.shownView()).toBe(0);
    ph.setViewSize(1, 1, 1200, 1600);
    expect(ph.viewSize(1, 1)).toEqual({ w: 1200, h: 1600 });
    ph.dispose();
  }));
});
