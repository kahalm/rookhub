import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TeamPlayersDialogComponent } from './team-players-dialog.component';
import { TournamentPlayer } from '@rh/core/models';

describe('TeamPlayersDialogComponent', () => {
  async function render(players: Partial<TournamentPlayer>[], onPlayer?: () => void, live?: { linked: boolean; link: string[]; query: Record<string, string> }): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [TeamPlayersDialogComponent],
      providers: [
        provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: { teamName: 'Reinter Snina', players, onPlayer, live } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TeamPlayersDialogComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  // d7-t-teamdialog-titel-codes: das Fenster zeigte Rohcodes wie „Z56“ in der Spalte „Titel“
  it('zeigt nur echte Titel; Rohcodes wie „Z56“ erscheinen nicht', async () => {
    const el = await render([
      { boardNumber: 1, title: 'Z56', name: 'Eins', elo: 2100 },
      { boardNumber: 2, title: 'fm', name: 'Zwei', elo: 2300 },
    ]);
    expect(el.textContent).not.toContain('Z56');
    expect(el.querySelectorAll('th').length).toBe(4);
    expect(Array.from(el.querySelectorAll('td.mat-column-title')).map(td => td.textContent!.trim())).toEqual(['', 'FM']);
  });

  // d12-t-mannschaftsfenster-namen-unterstrichen: Spielernamen wie in der Startliste — Akzentfarbe, unterstrichen erst bei Hover
  it('Spielernamen ohne dauerhafte Unterstreichung', async () => {
    const el = await render([{ boardNumber: 1, title: null, name: 'Eins', elo: 2100 }], () => {});
    const link = el.querySelector('button.player-link') as HTMLElement;
    expect(link).not.toBeNull();
    expect(getComputedStyle(link).textDecorationLine).toBe('none');
  });

  // d8-t-dialog-titel-fett / d8-t-team-dialog-tabelle-kasten-dunkel
  it('Titel als mat-dialog-title, Tabelle im Dialoginhalt ohne eigenen Grund', async () => {
    const el = await render([{ boardNumber: 1, title: null, name: 'Eins', elo: 2100 }]);
    expect(el.querySelector('h2[mat-dialog-title]')?.textContent).toContain('Reinter Snina');
    expect(el.querySelector('.dialog-title, .dialog-actions')).toBeNull();
    expect(el.querySelector('mat-dialog-content table')).not.toBeNull();
    expect(el.querySelector('mat-dialog-content')?.classList).toContain('rh-scroll-hint');
    expect(el.querySelector('mat-dialog-actions button')).not.toBeNull();
    expect(getComputedStyle(el.querySelector('table')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  // d14-t-mannschaftsfenster-hinweis-ist-link: der Zustandssatz war selbst der Link
  it('ohne Übertragung: Satz als Hinweis, daneben ein Knopf mit seiner Handlung', async () => {
    const el = await render([], undefined, { linked: false, link: ['/tournaments', '7', 'live'], query: {} });
    const why = el.querySelector('mat-dialog-actions > .why')!;
    expect(why.textContent).toBe('tournaments.live.noBroadcastShort');
    expect(why.tagName).toBe('SPAN');
    const links = [...el.querySelectorAll('mat-dialog-actions a')];
    expect(links.map(a => a.textContent!.trim())).toEqual(['tournaments.live.link']);
    expect(links[0].getAttribute('href')).toBe('/tournaments/7/live');
  });

  it('mit Übertragung nur „Live-Bretter“; Stand unbekannt: weder Satz noch Link', async () => {
    let el = await render([], undefined, { linked: true, link: ['/tournaments', '7', 'live'], query: { team: 'A' } });
    expect(el.querySelector('mat-dialog-actions .why')).toBeNull();
    expect([...el.querySelectorAll('mat-dialog-actions a')].map(a => a.className.includes('live-team'))).toEqual([true]);
    TestBed.resetTestingModule();
    el = await render([]);
    expect(el.querySelector('mat-dialog-actions .why, mat-dialog-actions a')).toBeNull();
  });

  it('ohne echten Titel fehlt die Spalte „Titel“', async () => {
    const el = await render([
      { boardNumber: 1, title: 'Z56', name: 'Eins', elo: 2100 },
      { boardNumber: 2, title: 'Z55', name: 'Zwei', elo: 2000 },
    ]);
    expect(el.querySelector('.mat-column-title')).toBeNull();
    expect(el.querySelectorAll('th').length).toBe(3);
    expect(el.textContent).not.toContain('Z5');
  });

  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [TeamPlayersDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TeamPlayersDialogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  // d15-t-mannschaftsfenster-zahlen-links
  it('Brettnummer und Elo rechtsbündig, Kopf wie Zellen', async () => {
    const el = await render([{ boardNumber: 1, title: null, name: 'Eins', elo: 2100 }]);
    for (const col of ['boardNumber', 'elo']) {
      const cells = [...el.querySelectorAll(`.mat-column-${col}`)];
      expect(cells.length).toBe(2);
      for (const c of cells) expect(getComputedStyle(c).textAlign).withContext(col).toBe('right');
    }
  });
});
