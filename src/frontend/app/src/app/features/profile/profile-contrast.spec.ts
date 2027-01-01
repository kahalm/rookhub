import { Component, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { parseColor, resolveColor, setDarkTheme, textContrast } from '../../testing/contrast';
import { EngineCardComponent } from './engine-card.component';
import { OfflineSettingsCardComponent } from './offline-settings-card.component';
import { DeleteAccountCardComponent } from './delete-account-card.component';
import { ProfileComponent } from './profile.component';
import { AnalyzeChoiceCardComponent } from './analyze-choice-card.component';
import { ApiTokensComponent } from './api-tokens.component';
import { ChangePasswordCardComponent } from './change-password-card.component';
import { SharedLinksCardComponent } from './shared-links-card.component';
import { ThemeCardComponent } from './theme-card.component';

@Component({
  standalone: true, imports: [MatCardModule, MatFormFieldModule, MatInputModule],
  template: '<mat-card><mat-card-content><mat-form-field><input matInput><mat-hint>Hinweis</mat-hint></mat-form-field></mat-card-content></mat-card>',
})
class HintInCard {}

/**
 * UI-Sweep a1 (a1-rk-profile-hell-blass): Hinweistexte und Zwischentitel auf /profile standen mit festen
 * Hellgrau-Werten (#bdbdbd ≈ 1,8:1, #e0e0e0 ≈ 1,2:1) auf der hellen Karte. Sie leiten sich jetzt aus der
 * Textfarbe ab (color-mix mit currentColor) bzw. aus Tokens — lesbar in hell UND dunkel.
 * Gelesen werden die KOMPILIERTEN Komponenten-Styles.
 */
function css(cmp: Type<unknown>): string {
  return (((cmp as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
}

// d16-rk-feldhinweis-volle-textfarbe: Material gibt mat-hint keine Farbe, in einer Karte erbte er die volle Textfarbe.
describe('Feldhinweis in einer Karte (DESIGN 5.6)', () => {
  for (const dark of [false, true]) {
    it(`${dark ? 'dunkel' : 'hell'}: gedämpft wie die Erklärzeilen, mindestens 4,5:1`, () => {
      TestBed.configureTestingModule({ imports: [HintInCard], providers: [provideNoopAnimations()] });
      const was = setDarkTheme(dark);
      const fixture = TestBed.createComponent(HintInCard);
      fixture.detectChanges();
      document.body.appendChild(fixture.nativeElement);
      try {
        const hint = (fixture.nativeElement as HTMLElement).querySelector('mat-hint')!;
        expect(parseColor(getComputedStyle(hint).color)).toEqual(resolveColor('var(--mat-sys-on-surface-variant)'));
        expect(textContrast(hint)).toBeGreaterThanOrEqual(4.5);
      } finally {
        fixture.nativeElement.remove();
        fixture.destroy();
        setDarkTheme(was);
      }
    });
  }
});

describe('Profil-Karten: Kontrast im hellen Design (a1-rk-profile-hell-blass)', () => {
  const CARDS: [string, Type<unknown>][] = [
    ['Externe Engine', EngineCardComponent],
    ['Offline', OfflineSettingsCardComponent],
    ['Konto löschen', DeleteAccountCardComponent],
    ['Profil', ProfileComponent],
  ];

  for (const [name, cmp] of CARDS) {
    it(`${name}: keine festen Hellgrau-Werte und kein weißes rgba`, () => {
      const s = css(cmp).toLowerCase();
      for (const grey of ['#bdbdbd', '#ccc', '#e0e0e0', '#9e9e9e', '#757575', 'rgba(255,255,255', 'rgba(255, 255, 255']) {
        expect(s).withContext(`${name} enthält ${grey}`).not.toContain(grey);
      }
    });
  }

  it('Hinweise mischen die Textfarbe (≥ 55 % Deckkraft)', () => {
    const pick = (cmp: Type<unknown>, cls: string) => {
      const m = css(cmp).match(new RegExp(`\\.${cls}[^{]*\\{[^}]*color:\\s*color-mix\\(in srgb,\\s*var\\(--rh-ink\\)\\s*(\\d+)%`));
      return m ? Number(m[1]) : NaN;
    };
    expect(pick(EngineCardComponent, 'engine-hint')).toBeGreaterThanOrEqual(55);
    expect(pick(OfflineSettingsCardComponent, 'offline-hint')).toBeGreaterThanOrEqual(55);
    expect(pick(DeleteAccountCardComponent, 'danger-hint')).toBeGreaterThanOrEqual(55);
    expect(pick(ProfileComponent, 'discord-hint')).toBeGreaterThanOrEqual(55);
    expect(pick(SharedLinksCardComponent, 'hint')).toBeGreaterThanOrEqual(55);
    expect(pick(SharedLinksCardComponent, 'meta')).toBeGreaterThanOrEqual(55);
    expect(pick(ApiTokensComponent, 'meta')).toBeGreaterThanOrEqual(55);
  });

  // d15-rk-profil-teilen-leersatz-farbe: --rh-text-secondary ist nirgends definiert, die Zeile stand in voller Textfarbe.
  it('Teilen-Links und API-Tokens nennen keine undefinierte Farbvariable', () => {
    for (const cmp of [SharedLinksCardComponent, ApiTokensComponent]) expect(css(cmp)).not.toContain('--rh-text-secondary');
  });

  it('Zwischentitel h5 der Engine-Karte erben die Textfarbe; Titel/Elo über Tokens', () => {
    expect(css(EngineCardComponent)).toMatch(/\.engine-section h5[^{]*\{[^}]*color:\s*inherit/);
    expect(css(ProfileComponent)).toMatch(/\.title[^{]*\{[^}]*color:\s*var\(--rh-warn\)/);
    expect(css(ProfileComponent)).toMatch(/\.elo[^{]*\{[^}]*color:\s*var\(--rh-success\)/);
  });

  // d6-rk-profil-ueberschrift-partie-analysieren: „Partie analysieren“ war als einziger Abschnittstitel ohne Farbregel (weiß).
  it('alle Abschnittstitel (h4) der Profilkarten stehen in der Akzentfarbe', () => {
    const SECTIONS: [string, Type<unknown>, string][] = [
      ['Erscheinungsbild', ThemeCardComponent, 'theme-section'],
      ['Discord', ProfileComponent, 'discord-section'],
      ['API-Tokens', ApiTokensComponent, 'tokens-section'],
      ['Meine Teilen-Links', SharedLinksCardComponent, 'shared-links'],
      ['Externe Engine', EngineCardComponent, 'engine-section'],
      ['Partie analysieren', AnalyzeChoiceCardComponent, 'analyze-choice-section'],
      ['Offline', OfflineSettingsCardComponent, 'offline-section'],
      ['Passwort ändern', ChangePasswordCardComponent, 'changepwd-section'],
    ];
    for (const [name, cmp, cls] of SECTIONS) {
      expect(css(cmp)).withContext(name).toMatch(new RegExp(`\\.${cls} h4 ?\\{[^}]*color: var\\(--rh-accent\\)`));
    }
  });
});
