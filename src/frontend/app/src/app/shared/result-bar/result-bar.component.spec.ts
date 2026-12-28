import { TestBed } from '@angular/core/testing';
import { ResultBarComponent } from './result-bar.component';

describe('ResultBarComponent', () => {
  function shown(width: number, white: number, draws: number, black: number): string[] {
    const f = TestBed.createComponent(ResultBarComponent);
    for (const [k, v] of Object.entries({ white, draws, black, label: 'Ergebnis' })) f.componentRef.setInput(k, v);
    const host = f.nativeElement as HTMLElement;
    host.style.width = `${width}px`;
    document.body.append(host);
    f.detectChanges();
    const out = (Array.from(host.querySelectorAll('.part')) as HTMLElement[]).map(p => p.innerText.trim());
    expect([host.getAttribute('role'), host.getAttribute('aria-label')]).toEqual(['img', 'Ergebnis']);
    f.destroy();
    return out;
  }

  it('zeigt jede Zahl, die hineinpasst, mit Prozentzeichen erst bei Platz', () => {
    expect(shown(402, 48, 33, 19).map(t => t.replace(/\s/g, ''))).toEqual(['48%', '33%', '19%']);
    expect(shown(102, 60, 21, 19).map(t => t.replace(/\s/g, ''))).toEqual(['60%', '21', '19']);
    expect(shown(102, 80, 12, 8).map(t => t.replace(/\s/g, ''))).withContext('zu schmal').toEqual(['80%', '', '']);
  });
});
