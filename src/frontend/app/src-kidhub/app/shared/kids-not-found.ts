/**
 * „Seite nicht gefunden“ der Kinderseite (U1): die geteilte `NotFoundComponent` bleibt, wie sie ist; die Huelle gibt ihr
 * KidHubs Aussehen — weisse Karte, Eule, Pillen (Hauptknopf gruen, mindestens 52 px, Nebenknopf 44 px; DESIGN 8.3).
 * Die Eule steht als `content` mit leerem Ersatztext da, Vorleser sagen sie nicht an.
 */
const PAGE = 'app-not-found .not-found';

export const KID_NOT_FOUND_STYLES = `
  :host ::ng-deep ${PAGE} {
    box-sizing: border-box; max-width: 480px; margin: 24px auto; padding: 22px 18px; border-radius: 28px;
    background: var(--kid-card); box-shadow: 0 6px 0 var(--kid-shadow);
  }
  @media (max-width: 511.98px) { :host ::ng-deep ${PAGE} { margin-inline: 16px; } }
  :host ::ng-deep ${PAGE}::before { content: '🦉'; content: '🦉' / ''; display: block; font-size: 3.4rem; line-height: 1.1; }
  :host ::ng-deep ${PAGE} h1 { margin: 8px 0; font-size: 1.6rem; font-weight: 900; color: var(--kid-title); }
  :host ::ng-deep ${PAGE} p { margin: 0 0 18px; font-size: 1.1rem; }
  :host ::ng-deep ${PAGE} .nf-failed { color: var(--kid-bad-fg); }
  :host ::ng-deep ${PAGE} .nf-actions { gap: 12px; }
  :host ::ng-deep ${PAGE} .mat-mdc-unelevated-button {
    --mat-button-filled-container-color: var(--kid-green-strong);
    --mat-button-filled-label-text-color: #fff;
    --mat-button-filled-container-shape: 999px;
    --mat-button-filled-container-height: 52px;
    --mat-button-filled-label-text-size: 1.2rem;
    --mat-button-filled-label-text-weight: 800;
    padding-inline: 28px;
  }
  :host ::ng-deep ${PAGE} .mat-mdc-unelevated-button:not(:disabled) { box-shadow: 0 5px 0 var(--kid-shadow); }
  :host ::ng-deep ${PAGE} a.mat-mdc-button:not(.mat-mdc-unelevated-button) {
    --mat-button-text-container-shape: 999px;
    --mat-button-text-label-text-color: var(--kid-title);
    --mat-button-text-label-text-weight: 800;
    min-height: 44px; padding: 6px 16px; border: 2px solid var(--kid-title); background: var(--kid-card);
    box-shadow: 0 3px 0 var(--kid-shadow);
  }
`;
