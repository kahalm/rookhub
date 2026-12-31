import { of, throwError } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { ActivityPresetsCardComponent } from './activity-presets-card.component';

function make() {
  const service = {
    listPresets: jasmine.createSpy('listPresets').and.returnValue(of([])),
    addPreset: jasmine.createSpy('addPreset').and.returnValue(of({ id: 1, label: 'X', kind: 'OfflineStudy', theme: null })),
    updatePreset: jasmine.createSpy('updatePreset').and.returnValue(of({ id: 1, label: 'Y', kind: 'OfflineStudy', theme: null })),
    deletePreset: jasmine.createSpy('deletePreset').and.returnValue(of({})),
  } as any;
  const snackbar = { info: jasmine.createSpy('info') } as any;
  const translate = { instant: (k: string) => k } as any;
  return { c: new ActivityPresetsCardComponent(service, snackbar, translate, {} as any), service, snackbar };
}

describe('ActivityPresetsCardComponent', () => {
  it('loads presets on init', () => {
    const { c, service } = make();
    c.ngOnInit();
    expect(service.listPresets).toHaveBeenCalled();
  });

  it('savePreset ignores an empty label', () => {
    const { c, service } = make();
    c.presetEdit = { label: '   ', kind: 'OfflineStudy', theme: null };
    c.savePreset();
    expect(service.addPreset).not.toHaveBeenCalled();
  });

  it('savePreset sends nothing while a save is running (Enter twice)', () => {
    const { c, service } = make();
    c.presetEdit = { label: 'Taktik', kind: 'OfflinePuzzle', theme: null };
    c.savingPreset = true;
    c.savePreset();
    expect(service.addPreset).not.toHaveBeenCalled();
  });

  it('savePreset appends the created preset and resets the form', () => {
    const { c, service } = make();
    c.presetEdit = { label: 'Taktik 15m', kind: 'OfflinePuzzle', theme: null };
    c.savePreset();
    expect(service.addPreset).toHaveBeenCalled();
    expect(c.presets.length).toBe(1);
    expect(c.editingPresetId).toBeNull();
    expect(c.presetEdit.label).toBe('');
  });

  // Codereview A10-006: der Server antwortet einheitlich mit { message } (vorher { error }).
  it('savePreset shows the server message of a 400', () => {
    const { c, service, snackbar } = make();
    service.addPreset.and.returnValue(throwError(() => ({ status: 400, error: { message: 'Label too long.' } })));
    c.presetEdit = { label: 'Taktik', kind: 'OfflinePuzzle', theme: null };
    c.savePreset();
    expect(snackbar.info).toHaveBeenCalledWith('Label too long.', jasmine.anything());
    expect(c.savingPreset).toBeFalse();
  });

  async function render() {
    const { TestBed } = await import('@angular/core/testing');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { provideNoopAnimations } = await import('@angular/platform-browser/animations');
    const { TrainingGoalService } = await import('./training-goals.service');
    const { SnackbarService } = await import('../../core/snackbar.service');
    const { ConfirmService } = await import('../../shared/confirm-dialog/confirm-dialog.component');
    TestBed.configureTestingModule({
      imports: [ActivityPresetsCardComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }), provideNoopAnimations(),
        { provide: TrainingGoalService, useValue: { listPresets: () => of([]) } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: ConfirmService, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(ActivityPresetsCardComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('gesperrtes „Vorlage anlegen“ nennt den Grund, bis ein Name dasteht', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const add = el.querySelector('.actions button') as HTMLButtonElement;
    expect(add.disabled).toBeTrue();
    expect(el.querySelector('.actions .why')!.textContent).toBe('repertoire.dialog.needName');
    const name = el.querySelector('.preset-label-field input') as HTMLInputElement;
    name.value = 'Buch lesen';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(add.disabled).toBeFalse();
    expect(el.querySelector('.actions .why')).toBeNull();
  });

  it('d12: Erklärsatz hinter dem ? statt als fetter Untertitel', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    expect(el.querySelector('mat-card-subtitle')).toBeNull();
    expect(el.querySelector('mat-card-title app-help-hint')).not.toBeNull();
  });

  it('Handy: „Vorlage anlegen“ steht einzeilig in einer Zeile über die ganze Formularbreite', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector('.actions button')!.lastChild!.textContent = 'Vorlage anlegen';
    for (const width of [358, 390]) {
      inFrame(el, width, root => {
        const form = root.querySelector('.preset-form')!.getBoundingClientRect(), actions = root.querySelector('.preset-form .actions')!;
        expect(actions.getBoundingClientRect().width).withContext(String(width)).toBeCloseTo(form.width, 0);
        const button = actions.querySelector('button')!;
        expect(getComputedStyle(button).whiteSpace).toBe('nowrap');
        expect(button.getBoundingClientRect().right).withContext(String(width)).toBeLessThanOrEqual(form.right);
      });
    }
  });
});
