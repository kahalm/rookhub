import { ChangeDetectionStrategy, Component, OnInit, WritableSignal, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';
import { firstValueFrom } from 'rxjs';
import { MemberPhotoComponent } from '../../shared/member-photo.component';
import { SessionPhotosComponent } from '../../shared/session-photos.component';
import { hasClubAccess } from '../../core/club-access';
import { ClubApiService, apiErrorText } from '../../core/club-api.service';
import { Group, SessionBase, SessionDetail, SessionInput, Status } from '../../core/club.models';
import { dateNeighbours, dayText, nameHead, nameTail, parseDay, shortDate, trainingDate, weekdayDate, weekdayText } from '../../core/club-format';
import { ClubGateComponent } from '../../shared/club-gate.component';

/** Hat inzwischen jemand anders gespeichert (409)? */
function isConflict(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.status === 409;
}

/** „7 von 12 da" */
export function tallyText(present: number, total: number): string {
  return `${present} von ${total} da`;
}

/**
 * Die Anwesenheitsliste (Wunsch 2026-09-30: „am Freitag abhaken, wer da ist"). Sie geht für den jüngsten Trainingstag der
 * Gruppe auf — am Freitag für heute, am Montag darauf für den vergangenen Freitag —, jede Zeile ist EIN großer Tipp: da
 * oder nicht (ein „entschuldigt" gibt es bewusst nicht). Beim Speichern gilt, wer nicht abgehakt ist, als gefehlt; so
 * stimmt die Quote. Unter den Kindern stehen die TRAINER (alle der Kartei, in jeder Gruppe) und werden genauso abgehakt.
 * Dazu das Thema der Einheit und, ausführlicher, was gemacht wurde — beides steht danach im Trainingstagebuch der Gruppe.
 *
 * Je Gruppe und Tag gibt es eine Einheit. Deshalb holt die Seite vor dem ersten Tipp, was für den Tag schon erfasst ist
 * (`sessionByDate`) — eine leer geöffnete Liste überschriebe sonst die erfasste. Scheitert das, bleibt die Liste gesperrt
 * (Fehlerkarte mit „Erneut laden“); eine geladene Einheit wird mit ihrer Kennung gespeichert (`PUT`), eine neue per `POST`
 * — der Server lehnt ein `POST` auf einen belegten Tag mit 409 ab (Codereview F4-013).
 *
 * Zwei Trainer können dieselbe Einheit offen haben: jedes `PUT` trägt den geladenen Stand mit (`base`), der Server übernimmt
 * nur, was hier geändert wurde. Haben beide dasselbe verschieden geändert, sagt er es (409) — die Eingaben bleiben stehen,
 * „Neuen Stand laden“ holt den Tag neu.
 *
 * BLÄTTERN (Wunsch 2026-10-02): zwei Knöpfe führen zur Einheit davor und danach — über die Tage, an denen die Gruppe
 * eine Einheit hat (`sessionDates`), plus den Tag, für den die Liste von selbst aufgeht. Wer mit ungespeicherten Haken
 * blättert (oder das Datum ändert), wird vorher gefragt. Einen Knopf „Alle da" gibt es nicht mehr (Wunsch: „das gibt's
 * eigentlich nie").
 *
 * GESICHTER (Wunsch 2026-10-03): hat mindestens einer auf der Liste ein Bild am Blatt, steht in jeder Zeile zwischen
 * Kästchen und Namen das Porträt — der Kreis, der im Formular ums Gesicht gezogen wurde; ohne Bild der Anfangsbuchstabe.
 */
@Component({
  selector: 'ch-attendance-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SessionPhotosComponent, MemberPhotoComponent, ClubGateComponent],
  template: `
    @if (!allowed) {
      <!-- UI-Sweep 2026-10-11 (r2-c-gate-deadend): gemeinsame Sperrkarte mit Weg zur Startseite -->
      <ch-gate area="Die Anwesenheit erfassen nur Trainer und die Vereinsleitung." />
    } @else if (group(); as g) {
      <!-- Zählstand rechts in der Titelzeile statt eigener Zeile über der Liste (z2-c-attendance-lead). -->
      <div class="att-head">
        <h1>Wer ist da?</h1>
        @if (g.members.length || g.coaches.length) {
          <p class="tally"><strong aria-live="polite">{{ tally() }}</strong></p>
        }
      </div>
      <!-- Gruppe/Datum und Blätterzeile in EINER Zeile, „Was wurde gemacht?" unter der Liste (d2-c-attendance-lead: die
           Abhakliste begann erst bei 70 % der Höhe). -->
      <div class="roll-meta">
      <!-- UI-Sweep 2026-11-10 (d10-c-anwesenheit-datum-langform): nur der Wochentag, das Datum steht als TT.MM.JJJJ im Feld darunter. -->
      <p class="kid-meta"><a [routerLink]="['/gruppen', g.id]">{{ g.name }}</a><span>{{ weekday(date()) }}</span></p>
      <nav class="pager" aria-label="Einheiten blättern">
        <button type="button" class="btn slim prev" [disabled]="!around().prev || busy()" (click)="changeDate(around().prev ?? '')">
          <span aria-hidden="true">‹</span> {{ around().prev ? short(around().prev!) : 'keine frühere' }}</button>
        <button type="button" class="btn slim next" [disabled]="!around().next || busy()" (click)="changeDate(around().next ?? '')">
          {{ around().next ? short(around().next!) : 'keine spätere' }} <span aria-hidden="true">›</span></button>
      </nav>
      </div>
      <div class="roll-head">
        <!-- TT.MM.JJJJ statt <input type="date">: das zeigt das Format des Browsers (en-US 10/09/2026 = der 10. September?).
             Der Kalender bleibt erreichbar — der Knopf öffnet ein verstecktes natives Datumsfeld. -->
        <!-- Feldnamen nur für Vorleser, sichtbar bleibt der Platzhalter (z2-c-attendance-lead). -->
        <label class="field"><span class="sr-only">Tag der Einheit</span>
          <span class="day-input">
            <input name="date" inputmode="numeric" autocomplete="off" placeholder="TT.MM.JJJJ" [value]="day(date())"
              (change)="typeDate($any($event.target))" (keydown.enter)="$any($event.target).blur()">
            <button type="button" class="day-pick" aria-label="Kalender öffnen" title="Kalender öffnen" (click)="pickDate(picker)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
            </button>
            <input #picker type="date" class="day-native" tabindex="-1" aria-hidden="true" [value]="date()" (change)="changeDate(picker.value, picker)">
          </span>
          @if (dateError()) { <span class="hint err">So nicht lesbar — bitte als TT.MM.JJJJ, z. B. 09.10.2026.</span> }
        </label>
        <label class="field"><span class="sr-only">Thema</span>
          <input name="topic" autocomplete="off" maxlength="200" placeholder="Thema, z. B. Gabel" [value]="topic()" (input)="edit(topic, $any($event.target).value)"></label>
      </div>
      @if (session()) { <p class="muted small existing">Für diesen Tag ist schon eine Einheit erfasst — du änderst sie.</p> }

      @if (loadFailed(); as lf) {
        <!-- Codereview F4-013: ohne den Stand des Tages bleibt die Liste gesperrt — eine leer geöffnete überschriebe sonst
             die erfasste Einheit. Speichern und Fotos gibt es erst nach einem erfolgreichen Laden. -->
        <section class="empty load-failed" role="alert">
          <p>{{ lf }}</p>
          <button type="button" class="btn primary retry" (click)="retryDate()">Erneut laden</button>
        </section>
      } @else if (!g.members.length && !g.coaches.length) {
        <div class="empty">
          <p>In dieser Gruppe ist noch kein Kind.</p>
          <a class="btn primary" routerLink="/kind/neu" [queryParams]="{ gruppe: g.id }">Kind anlegen</a>
        </div>
      } @else {
        <ul class="roll">
          @for (m of g.members; track m.id) {
            <li [class.present]="marks()[m.id] === 'present'">
              <button type="button" class="tick" [attr.aria-pressed]="marks()[m.id] === 'present'" [disabled]="loading()" (click)="toggle(m.id)">
                <span class="box" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
                @if (hasPhotos()) { <ch-member-photo [memberId]="m.id" [version]="m.photoVersion" [name]="m.firstName" /> }
                <span class="tick-name"><b>{{ head(m) }}</b>{{ tail(m) }}</span>
              </button>
            </li>
          } @empty { <li class="roll-note muted">In dieser Gruppe ist noch kein Kind.</li> }
          @if (g.coaches.length) {
            <li class="roll-group">Trainer</li>
            @for (m of g.coaches; track m.id) {
              <li class="coach" [class.present]="marks()[m.id] === 'present'">
                <button type="button" class="tick" [attr.aria-pressed]="marks()[m.id] === 'present'" [disabled]="loading()" (click)="toggle(m.id)">
                  <span class="box" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
                  @if (hasPhotos()) { <ch-member-photo [memberId]="m.id" [version]="m.photoVersion" [name]="m.firstName" /> }
                  <span class="tick-name"><b>{{ head(m) }}</b>{{ tail(m) }}</span>
                </button>
              </li>
            }
          }
        </ul>
        <label class="field done"><span>Was wurde gemacht?</span>
          <textarea name="notes" maxlength="2000" rows="3" placeholder="z. B. Gabel wiederholt, Arbeitsblatt 3, zum Schluss Simultan"
            [value]="notes()" (input)="edit(notes, $any($event.target).value)"></textarea></label>
        <section class="photos-section">
          <h2>Fotos</h2>
          @if (session(); as s) {
            <ch-session-photos [sessionId]="s.id" [photos]="s.photos" [editable]="true" (deleted)="photoDeleted($event)" />
          }
          <label class="btn slim upload" [class.disabled]="busy() || loading()">
            {{ uploading() ? uploading() : 'Fotos hinzufügen' }}
            <input type="file" accept="image/*" multiple hidden [disabled]="busy() || loading()" (change)="addPhotos($any($event.target))">
          </label>
          @if (!session()) { <p class="muted small photo-hint">Beim ersten Foto wird die Einheit gespeichert.</p> }
          <p class="err status-line" role="alert">{{ photoError() ?? '' }}</p>
        </section>
        @if (roomAvailable) {
          <!-- Gemeinsam analysieren (1.085.0): der Raum lebt in RookHub; dort öffnet er mit Link + QR-Code für die Gruppe. -->
          <section class="room-section">
            <h2>Gemeinsam analysieren</h2>
            <p class="muted small">Ein Brett für alle: die Kinder scannen den QR-Code und ziehen mit, du leitest — und kannst die Engine für alle sperren.</p>
            <button type="button" class="btn slim start-room" (click)="startRoom()">Analyseraum starten</button>
          </section>
        }
        <div class="save-bar">
          <button type="button" class="btn primary save" [disabled]="busy() || loading()" (click)="save()">Anwesenheit speichern</button>
          <span class="ok" role="status">{{ saved() ?? '' }}</span>
          <span class="err" role="alert">{{ error() ?? '' }}</span>
          @if (conflict()) { <button type="button" class="btn slim reload-day" [disabled]="busy()" (click)="retryDate()">Neuen Stand laden</button> }
          @if (session(); as s) { <button type="button" class="btn danger slim delete-session" [disabled]="busy()" (click)="remove(s)">Einheit löschen</button> }
        </div>
      }
    } @else if (error()) {
      <section class="gate"><h1>Gruppe nicht gefunden</h1><p>{{ error() }}</p><p class="gate-actions"><a class="btn" routerLink="/gruppen">Zu den Gruppen</a></p></section>
    } @else {
      <p class="muted">Lade …</p>
    }
  `,
})
export class AttendancePageComponent implements OnInit {
  private readonly api = inject(ClubApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly handoff = inject(HandoffService);
  /** RookHub bekannt (nicht auf localhost): dort entsteht der Analyseraum. */
  readonly roomAvailable = !!this.handoff.accountHomeUrl;

  readonly allowed = hasClubAccess(this.auth);
  readonly group = signal<Group | null>(null);
  readonly date = signal('');
  readonly session = signal<SessionDetail | null>(null);
  /** Kind → Status; ohne Eintrag gilt es als nicht da. */
  readonly marks = signal<Record<number, Status>>({});
  readonly topic = signal('');
  /** „Was wurde gemacht?" — ausführlicher als das Thema. */
  readonly notes = signal('');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** Der Stand des Tages ließ sich nicht laden — die Liste bleibt gesperrt, bis „Erneut laden“ klappt (F4-013). */
  readonly loadFailed = signal<string | null>(null);
  /** Jemand anders hat dieselbe Stelle geändert — dann gibt es „Neuen Stand laden“. */
  readonly conflict = signal(false);
  readonly saved = signal<string | null>(null);
  /** „Foto 2 von 5 …" während des Hochladens, sonst leer. */
  readonly uploading = signal('');
  readonly photoError = signal<string | null>(null);
  /** „Heute" — als Feld, damit ein Test den Wochentag festlegen kann. */
  now: () => Date = () => new Date();
  /** Zählt die Tageswechsel — eine Antwort für einen inzwischen verlassenen Tag wird verworfen. */
  private epoch = 0;
  /** Die Tage, an denen die Gruppe eine Einheit hat — zum Blättern. */
  readonly sessionDates = signal<string[]>([]);
  /** Der Tag, für den die Liste von selbst aufgeht (jüngster Trainingstag) — das Ende des Blätterns nach vorn. */
  readonly home = signal('');
  /** Haken, Thema oder Text geändert und noch nicht gespeichert — vor dem Blättern wird dann gefragt. */
  readonly dirty = signal(false);
  readonly around = computed(() => dateNeighbours(this.sessionDates(), this.date(), this.home()));

  /** Alle auf der Liste: die Kinder der Gruppe und darunter die Trainer. */
  readonly listed = computed(() => { const g = this.group(); return g ? [...g.members, ...g.coaches] : []; });
  /** Porträts nur, wenn es auf der Liste überhaupt ein Bild gibt — sonst stünde in jeder Zeile bloß ein Buchstabe. */
  readonly hasPhotos = computed(() => this.listed().some(m => m.photoVersion != null));
  readonly present = computed(() => this.listed().filter(m => this.marks()[m.id] === 'present').length);
  readonly tally = computed(() => tallyText(this.present(), this.listed().length));
  readonly weekday = weekdayText;
  readonly short = shortDate;
  readonly day = dayText;
  /** Der getippte Tag war so nicht lesbar — das Feld zeigt wieder den Tag, auf dem man steht. */
  readonly dateError = signal(false);
  readonly head = nameHead;
  readonly tail = nameTail;

  ngOnInit(): void {
    if (!this.allowed) return;
    void this.init(Number(this.route.snapshot.paramMap.get('id')), this.route.snapshot.queryParamMap.get('datum'));
  }

  private async init(groupId: number, wanted: string | null): Promise<void> {
    try {
      const g = await this.api.group(groupId);
      this.group.set(g);
      this.home.set(trainingDate(g.weekday, this.now()));
      void this.loadDates(g.id);
      await this.loadDate(wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? wanted : this.home());
    } catch (err) {
      this.error.set(apiErrorText(err, 'Die Gruppe konnte nicht geladen werden.'));
    }
  }

  /** Ohne die Tage gibt es nur kein Blättern — die Liste selbst bleibt benutzbar. */
  private async loadDates(groupId: number): Promise<void> {
    try {
      this.sessionDates.set(await this.api.sessionDates(groupId));
    } catch { /* still */ }
  }

  /**
   * Auf einen anderen Tag wechseln — über die Blätter-Knöpfe oder das Datumsfeld. Mit ungespeicherten Änderungen erst
   * nach Rückfrage; bei „nein" zeigt das Datumsfeld wieder den Tag, auf dem man steht.
   */
  changeDate(value: string, input?: HTMLInputElement): void {
    this.dateError.set(false);
    if (!value || value === this.date()) return;
    if (!this.dirty()) {
      this.open(value);
      return;
    }
    void firstValueFrom(this.confirm.ask('Die Änderungen an dieser Einheit sind noch nicht gespeichert. Trotzdem zu einem anderen Tag wechseln?', undefined, { confirm: 'Wechseln' }))
      .then(ok => {
        if (ok) this.open(value);
        else if (input) input.value = input.type === 'date' ? this.date() : dayText(this.date());
      });
  }

  /** Ins Datumsfeld getippt (TT.MM.JJJJ): lesbar → wie ein gewählter Tag, sonst zurück auf den Tag, auf dem man steht. */
  typeDate(input: HTMLInputElement): void {
    const iso = parseDay(input.value);
    if (!iso) {
      input.value = dayText(this.date());
      this.dateError.set(true);
      return;
    }
    input.value = dayText(iso);                                          // „9.10.26" steht danach als „09.10.2026" da
    this.changeDate(iso, input);
  }

  /** Der Kalender-Knopf öffnet die Auswahl des versteckten nativen Datumsfelds (ohne showPicker: Klick darauf). */
  pickDate(picker: HTMLInputElement): void {
    const native = picker as HTMLInputElement & { showPicker?: () => void };
    try {
      if (native.showPicker) { native.showPicker(); return; }
    } catch { /* z. B. nicht aus einer Nutzeraktion heraus — dann der Klick */ }
    picker.click();
  }

  /** Den Tag öffnen und in die Adresse schreiben (`?datum=`), damit Neuladen und „Zurück" auf ihm bleiben. */
  private open(date: string): void {
    void this.loadDate(date);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { datum: date === this.home() ? null : date }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Was für diesen Tag schon erfasst ist — solange das lädt, ist die Liste gesperrt. */
  private async loadDate(date: string): Promise<void> {
    const g = this.group();
    if (!g) return;
    const mine = ++this.epoch;
    this.date.set(date);
    this.loading.set(true);
    this.saved.set(null);
    this.error.set(null);
    this.conflict.set(false);
    this.loadFailed.set(null);
    try {
      const s = await this.api.sessionByDate(g.id, date);
      if (mine !== this.epoch) return;
      this.apply(s);
    } catch (err) {
      if (mine !== this.epoch) return;
      this.apply(null);
      this.loadFailed.set(apiErrorText(err, 'Der Stand für diesen Tag konnte nicht geladen werden.'));
    } finally {
      if (mine === this.epoch) this.loading.set(false);
    }
  }

  /** „Erneut laden“ auf der Fehlerkarte, „Neuen Stand laden“ nach einem Widerspruch. */
  retryDate(): void {
    void this.loadDate(this.date());
  }

  private apply(s: SessionDetail | null): void {
    this.session.set(s);
    this.topic.set(s?.topic ?? '');
    this.notes.set(s?.notes ?? '');
    const marks: Record<number, Status> = {};
    for (const a of s?.attendance ?? []) if (a.status === 'present' || a.status === 'absent') marks[a.memberId] = a.status;
    this.marks.set(marks);
    this.dirty.set(false);
  }

  /** Ein Tipp auf die Zeile: da ↔ nicht da. */
  toggle(memberId: number): void {
    this.mark(memberId, this.marks()[memberId] === 'present' ? 'absent' : 'present');
  }

  /** Thema bzw. „Was wurde gemacht?" ändern — danach gilt die Einheit nicht mehr als gespeichert. */
  edit(field: WritableSignal<string>, value: string): void {
    field.set(value);
    this.saved.set(null);
    this.dirty.set(true);
  }

  private mark(memberId: number, status: Status): void {
    this.marks.update(m => ({ ...m, [memberId]: status }));
    this.saved.set(null);
    this.dirty.set(true);
  }

  /**
   * Fotos hochladen, eines nach dem anderen (der nginx lässt 15 MB je Anfrage durch). Gibt es die Einheit noch nicht,
   * wird sie vorher gespeichert — ein Foto hängt an einer Einheit.
   */
  async addPhotos(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || this.busy() || this.loading() || this.loadFailed()) return;
    this.photoError.set(null);
    if (!this.session()) {
      await this.save();
      if (!this.session()) return;                                       // Speichern hat nicht geklappt — steht schon da
    }
    const s = this.session()!;
    const failed: string[] = [];
    let n = 0;
    for (const file of files) {
      this.uploading.set(`Foto ${++n} von ${files.length} …`);
      try {
        const photo = await this.api.uploadPhoto(s.id, file);
        this.session.update(cur => cur ? { ...cur, photos: [...cur.photos, photo] } : cur);
      } catch (err) {
        failed.push(apiErrorText(err, file.name));
      }
    }
    this.uploading.set('');
    if (failed.length) this.photoError.set(`Nicht hochgeladen: ${failed.join(' · ')}`);
  }

  photoDeleted(id: number): void {
    this.session.update(cur => cur ? { ...cur, photos: cur.photos.filter(p => p.id !== id) } : cur);
  }

  /** „Analyseraum starten“: RookHubs `/analysis/room/new` in einem neuen Tab, angemeldet über den Einmal-Code — der Trainer
   *  legt den Raum mit seinem Konto an (Besitzer: darf Engine sperren und leiten), die Anwesenheitsliste bleibt offen. */
  startRoom(): void {
    // Namensvorschlag (1.103.0): „Gruppe · TT.MM.JJJJ“ — RookHub belegt damit das Namensfeld vor.
    const title = [this.group()?.name?.trim(), this.date() ? this.day(this.date()) : null].filter(Boolean).join(' · ');
    void this.handoff.jumpToAccountHome(title ? `analysis/room/new?title=${encodeURIComponent(title)}` : 'analysis/room/new', true);
  }

  async save(): Promise<void> {
    const g = this.group();
    if (!g || this.loading() || this.loadFailed()) return;
    this.busy.set(true);
    this.error.set(null);
    this.conflict.set(false);
    this.saved.set(null);
    try {
      const input: SessionInput = {
        date: this.date(), topic: this.topic().trim() || null, notes: this.notes().trim() || null,
        // Jeder auf der Liste (Kinder der Gruppe + Trainer) bekommt einen Eintrag: wer nicht abgehakt ist, hat gefehlt.
        attendance: this.listed().map(m => ({ memberId: m.id, status: this.marks()[m.id] ?? 'absent' })),
      };
      const current = this.session();
      const s = current ? await this.api.updateSession(g.id, current.id, { ...input, base: this.loadedState(current) }) : await this.create(g.id, input);
      this.apply(s);
      this.sessionDates.update(d => d.includes(s.date) ? d : [...d, s.date]);
      this.saved.set(`Gespeichert: ${tallyText(s.present, this.listed().length)}.`);
    } catch (err) {
      this.error.set(apiErrorText(err, 'Speichern hat nicht geklappt — die Liste ist noch nicht gesichert.'));
      this.conflict.set(isConflict(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Die Einheit, wie sie geladen bzw. zuletzt gespeichert wurde. */
  private loadedState(s: SessionDetail): SessionBase {
    return { date: s.date, topic: s.topic ?? null, notes: s.notes ?? null, attendance: s.attendance };
  }

  /** Neue Einheit anlegen. Hat sie inzwischen jemand anders angelegt (409), kommen die eigenen Haken und Texte dort dazu —
   *  ausgegangen sind sie von einer leeren Liste. */
  private async create(groupId: number, input: SessionInput): Promise<SessionDetail> {
    try {
      return await this.api.saveSession(groupId, input);
    } catch (err) {
      const other = isConflict(err) ? await this.api.sessionByDate(groupId, input.date) : null;
      if (!other) throw err;
      return this.api.updateSession(groupId, other.id, { ...input, base: { date: input.date, topic: null, notes: null, attendance: [] } });
    }
  }

  async remove(s: SessionDetail): Promise<void> {
    const g = this.group();
    if (!g || !(await firstValueFrom(this.confirm.ask(`Die Einheit vom ${weekdayDate(s.date)} samt Anwesenheit löschen?`, undefined, { confirm: 'Löschen' })))) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.deleteSession(s.id);
      void this.router.navigate(['/gruppen', g.id]);
    } catch (err) {
      this.error.set(apiErrorText(err, 'Löschen hat nicht geklappt.'));
    } finally {
      this.busy.set(false);
    }
  }
}
