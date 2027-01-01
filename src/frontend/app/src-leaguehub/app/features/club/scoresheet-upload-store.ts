import { computed, signal } from '@angular/core';
import { ClubClient } from '../../core/club-api.service';
import { OpenScan, ScanRef, ScoresheetStatus } from '../../core/club.models';
import { loadErrorText, scanAvailability, scanLabel, scanStateText, scanTitle, shortDateTime, uploadErrorText, waitClock } from '../../core/club-format';
import { SecondsTicker, readingSeconds } from '@rh/features/games/scoresheet-timing';
import { anonKeys, rememberAnonKey } from './club-anon-keys';

const POLL_MS = 3000;

/** Was die Formular-Seite von außen braucht — so lässt sie sich ohne TestBed prüfen. */
export interface ScoresheetUploadStoreDeps {
  client: ClubClient;
  /** Token des Teilen-Links (ohne Konto) — sonst `null`. */
  share: string | null;
  /** Verwalter sehen zusätzlich die offenen Formulare ALLER. */
  isManager: boolean;
  openScans: () => Promise<OpenScan[]>;
  /** Rückfrage (ConfirmService) — `true` = ja. */
  /** `action` ist die Beschriftung des Bestätigen-Knopfs (nie „OK“, DESIGN 5.6). */
  confirm: (text: string, action: string) => Promise<boolean>;
  /** Welche Art die Seite gerade zeigt — beim Start auf „Partieformular" kommt erst der Status. */
  kind: () => 'pgn' | 'formular';
}

/**
 * Partieformulare hochladen (Hinzufügen-Seite, Art „Partieformular"): Status (geht Einlesen gerade?), Fotos je Seite,
 * Hochladen, die eigenen Formulare samt mitlaufender Uhr und Nachfragen, bis sie gelesen sind, und für Verwalter die
 * offenen Formulare anderer. Lebt so lange wie die Seite — das Nachfragen läuft auch, während „Partiedaten" offen ist.
 */
export class ScoresheetUploadStore {
  readonly client: ClubClient;
  readonly share: string | null;
  readonly isManager: boolean;
  readonly stateText = scanStateText;
  readonly when = shortDateTime;
  readonly title = scanTitle;
  readonly label = scanLabel;

  readonly status = signal<ScoresheetStatus | null>(null);
  /** Der Status-Abruf (geht Einlesen gerade?) kam nicht — eigener Text, kein Upload-Fehler. */
  readonly statusError = signal<string | null>(null);
  readonly availability = computed(() => { const s = this.status(); return s ? scanAvailability(s) : null; });
  readonly language = signal('auto');
  readonly side = signal<'auto' | 'white' | 'black'>('auto');
  readonly photo = signal<File | null>(null);
  /** Weitere Blätter desselben Formulars (Seite 2 und 3), `null` = Feld da, noch kein Foto gewählt. */
  readonly extraPhotos = signal<(File | null)[]>([]);
  readonly maxPages = 3;
  readonly maxPhotosPerPage = 4;
  readonly multiNote = signal<string | null>(null);
  /** Je weiterem Foto: gehört es zur Seite davor (dieselbe Seite noch einmal fotografiert, 0.736.0)? */
  readonly extraSame = signal<boolean[]>([]);
  /** Seite je Foto (das erste ist Seite 1) — geht als `layout` mit. */
  readonly layout = computed(() => {
    const pages = [1];
    for (const same of this.extraSame()) pages.push(same ? pages.at(-1)! : pages.at(-1)! + 1);
    return pages;
  });
  readonly photosOfLastPage = computed(() => { const l = this.layout(); return l.filter(p => p === l.at(-1)).length; });
  /** Beschriftung je weiterem Foto: „Seite N" (neue Seite) oder „weiteres Foto von Seite N" (2026-11-10, Formular 113: „Seite 1,
   *  Foto 2" las sich nicht als „gehört NICHT zur nächsten Seite"). */
  readonly extraLabels = computed(() =>
    this.layout().slice(1).map((page, i) => this.extraSame()[i] ? `weiteres Foto von Seite ${page}` : `Seite ${page}`));
  /** Je weiterem Foto: lässt sich „neue Seite" ↔ „dieselbe Seite" umschalten, ohne die Deckel zu sprengen? */
  readonly canToggle = computed(() => this.extraSame().map((_, i) => this.fits(this.flipped(i))));
  readonly uploading = signal(false);
  readonly scanError = signal<string | null>(null);
  readonly scans = signal<ScanRef[]>([]);

  readonly openScans = signal<OpenScan[]>([]);
  readonly othersOpen = computed(() => this.openScans().filter(o => !o.mine));
  /** Mitlaufende Uhr, solange ein Formular gelesen wird (Wunsch 2026-09-28: „ein Timer, der raufzählt"). */
  private readonly ticker = new SecondsTicker();
  readonly isOpen = (s: { status: string }) => s.status === 'pending' || s.status === 'running';
  clockOf(s: { createdAt: string }): string {
    return waitClock(readingSeconds(s.createdAt, this.ticker.now()));   // a1-l-formular-wartezeit
  }
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(private readonly deps: ScoresheetUploadStoreDeps) {
    this.client = deps.client;
    this.share = deps.share;
    this.isManager = deps.isManager;
  }

  /** Seite geht: kein Nachfragen mehr, Uhr aus. */
  dispose(): void {
    this.destroyed = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.ticker.stop();
  }

  async discardOther(o: OpenScan): Promise<void> {
    if (!(await this.deps.confirm(`${scanLabel(o.scan)} verwerfen? Foto und Lesung werden gelöscht.`, 'Verwerfen'))) return;
    try {
      await this.client.discard(String(o.scan.id));
      this.openScans.update(list => list.filter(x => x.scan.id !== o.scan.id));
    } catch {
      this.scanError.set('Verwerfen hat nicht geklappt.');
    }
  }

  scanLink(sc: ScanRef): unknown[] {
    return this.share ? ['/s', this.share, 'formular', sc.ref] : ['/verein/formular', sc.ref];
  }

  async loadStatus(): Promise<void> {
    try {
      this.status.set(await this.client.scoresheetStatus());
      this.statusError.set(null);
    } catch (err) {
      // Nach einem gelungenen Upload bleibt der bisherige Stand stehen — ein Fehler hier ist KEIN gescheiterter Upload.
      this.statusError.set(loadErrorText(err));
    }
  }

  retryStatus(): void {
    this.statusError.set(null);
    void this.loadStatus();
  }

  async loadScans(): Promise<void> {
    if (this.deps.kind() === 'formular' && !this.status()) await this.loadStatus();
    try {
      const keys = this.share ? anonKeys(this.share) : [];
      const list = await this.client.scans(keys);
      if (this.destroyed) return;
      // Ohne Konto: Schlüssel übernommener/verworfener Einlesungen vergessen.
      if (this.share) for (const k of keys) if (!list.some(s => s.ref === k)) rememberAnonKey(this.share, k, false);
      this.scans.set(list);
      if (this.isManager) {
        try { this.openScans.set(await this.deps.openScans()); } catch { /* Beiwerk */ }
        if (this.destroyed) return;
      }
      const open = list.some(s => this.isOpen(s.scan)) || this.othersOpen().some(o => this.isOpen(o.scan));
      this.ticker.run(open);
      if (open) this.schedulePoll();
    } catch {
      // Ein Abruf, der nicht durchkommt (Funkloch am Handy), darf das Nachfragen nicht beenden — sonst bleibt „wird gelesen"
      // stehen, obwohl das Formular längst fertig ist (gemeldet 2026-09-28: Uhr lief, Partie seit Minuten gelesen).
      if (this.scans().some(s => this.isOpen(s.scan))) this.schedulePoll();
    }
  }

  /** Zurück auf der Seite (Handy: App gewechselt, Bildschirm aus): gleich nachsehen statt auf den nächsten Takt zu warten. */
  onVisible(): void {
    if (document.visibilityState !== 'visible' || !this.pollTimer) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    void this.loadScans();
  }

  private schedulePoll(): void {
    if (this.pollTimer || this.destroyed) return;
    this.pollTimer = setTimeout(() => { this.pollTimer = null; void this.loadScans(); }, POLL_MS);
  }

  pickPhoto(ev: Event): void {
    this.photo.set((ev.target as HTMLInputElement).files?.[0] ?? null);
  }

  /** Mehrere Fotos auf einmal (0.738.0): ohne Hauptfoto wird das erste zum Hauptfoto. Seit 2026-11-10 (Formular 113: zwei
   *  Blätter aus der Galerie landeten als „dieselbe Seite") wird jedes weitere Foto zunächst die NÄCHSTE Seite, solange
   *  {@link maxPages} reicht, danach ein weiteres Foto der letzten Seite — je Foto umstellbar ({@link setSame}). Was über
   *  {@link maxPhotosPerPage} geht, bleibt weg (mit Hinweis). */
  pickMany(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    // offene leere Zeilen weg, sonst stünden die neuen Fotos hinter einer Lücke
    const keep = this.extraPhotos().map((f, i) => ({ f, same: this.extraSame()[i] })).filter(x => x.f != null);
    this.extraPhotos.set(keep.map(x => x.f));
    this.extraSame.set(keep.map(x => x.same));
    if (!this.photo()) this.photo.set(files.shift()!);
    let skipped = 0;
    for (const f of files) {
      const newPage = (this.layout().at(-1) ?? 1) < this.maxPages;
      if (!newPage && this.photosOfLastPage() >= this.maxPhotosPerPage) { skipped++; continue; }
      this.extraPhotos.set([...this.extraPhotos(), f]);
      this.extraSame.set([...this.extraSame(), !newPage]);
    }
    this.multiNote.set(skipped
      ? `${skipped} ${skipped === 1 ? 'Foto' : 'Fotos'} nicht übernommen – höchstens ${this.maxPages} Seiten mit je ${this.maxPhotosPerPage} Fotos.`
      : null);
  }

  /** `same`: ein weiteres Foto der Seite davor statt einer neuen Seite (0.736.0). */
  addExtra(same = false): void {
    if (same ? this.photosOfLastPage() >= this.maxPhotosPerPage : (this.layout().at(-1) ?? 1) >= this.maxPages) return;
    this.extraPhotos.set([...this.extraPhotos(), null]);
    this.extraSame.set([...this.extraSame(), same]);
  }

  /** Weiteres Foto <i>i</i>: `same` = dieselbe Seite wie das Foto davor, sonst eine neue Seite. Was die Deckel sprengte
   *  (mehr als {@link maxPages} Seiten oder {@link maxPhotosPerPage} Fotos je Seite), bleibt, wie es war. */
  setSame(i: number, same: boolean): void {
    if (this.extraSame()[i] === same) return;
    const next = this.flipped(i);
    if (this.fits(next)) this.extraSame.set(next);
  }

  /** Foto eine Stelle nach vorn: weiteres Foto <i>i</i> tauscht mit dem davor (bei 0 mit dem Hauptfoto) — die Gruppierung
   *  (neue Seite / dieselbe Seite) bleibt an ihrer Stelle, nur die Fotos wandern. Für verdrehte Reihenfolge aus der Galerie. */
  moveUp(i: number): void {
    const extras = [...this.extraPhotos()];
    const f = extras[i];
    if (!f) return;
    if (i === 0) {
      const main = this.photo();
      if (!main) return;
      extras[0] = main;
      this.photo.set(f);
    } else {
      if (!extras[i - 1]) return;
      [extras[i - 1], extras[i]] = [f, extras[i - 1]];
    }
    this.extraPhotos.set(extras);
  }

  private flipped(i: number): boolean[] {
    return this.extraSame().map((v, j) => j === i ? !v : v);
  }

  private fits(same: boolean[]): boolean {
    const pages = [1];
    for (const x of same) pages.push(x ? pages.at(-1)! : pages.at(-1)! + 1);
    return pages.at(-1)! <= this.maxPages && pages.every(p => pages.filter(q => q === p).length <= this.maxPhotosPerPage);
  }

  pickExtra(i: number, ev: Event): void {
    const list = [...this.extraPhotos()];
    list[i] = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.extraPhotos.set(list);
  }

  removeExtra(i: number): void {
    this.extraPhotos.set(this.extraPhotos().filter((_, j) => j !== i));
    this.extraSame.set(this.extraSame().filter((_, j) => j !== i));
  }

  /** `clearPhotoInput`: leert das Dateifeld des Hauptfotos nach dem Hochladen (das Feld gehört der Darstellung). */
  async upload(clearPhotoInput: () => void = () => undefined): Promise<void> {
    const file = this.photo();
    if (!file) return;
    const picked = this.extraPhotos().map((f, i) => ({ f, page: this.layout()[i + 1] })).filter(x => x.f != null);
    const files = [file, ...picked.map(x => x.f!)];
    const layout = [1, ...picked.map(x => x.page)];
    this.uploading.set(true);
    this.scanError.set(null);
    try {
      const sc = await this.client.upload(files, this.language(), this.side(), layout);
      if (this.share) rememberAnonKey(this.share, sc.ref);
      this.scans.set([sc, ...this.scans().filter(s => s.ref !== sc.ref)]);
      this.photo.set(null);
      this.extraPhotos.set([]);
      this.extraSame.set([]);
      this.multiNote.set(null);
      // UX-037: das Feld zeigte sonst weiter den Dateinamen, während „Formular einlesen" gesperrt blieb.
      clearPhotoInput();
      await this.loadStatus();
      this.schedulePoll();
    } catch (err) {
      this.scanError.set(uploadErrorText(err));
    } finally {
      this.uploading.set(false);
    }
  }

  async discard(sc: ScanRef): Promise<void> {
    // Ein gelesenes Formular kostet Arbeit — erst nachfragen; ein gescheitertes geht ohne Frage
    if (sc.scan.status === 'done'
      && !(await this.deps.confirm(`${scanLabel(sc.scan)} verwerfen? Foto und Lesung werden gelöscht.`, 'Verwerfen'))) return;
    try {
      await this.client.discard(sc.ref);
      if (this.share) rememberAnonKey(this.share, sc.ref, false);
      this.scans.set(this.scans().filter(s => s.ref !== sc.ref));
    } catch {
      this.scanError.set('Verwerfen hat nicht geklappt.');
    }
  }
}
