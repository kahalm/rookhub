import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, shareReplay, throwError } from 'rxjs';
import { EndgameGuide } from './endgame-guide';

/** Sprache des Inhalts: Deutsch oder, für alle übrigen Sprachen, Englisch. */
export const guideLang = (lang: string | null | undefined): 'de' | 'en' => lang === 'de' ? 'de' : 'en';

/** Lädt den Text der Anleitungen beim ersten Öffnen, je Sprache eine Datei. */
@Injectable({ providedIn: 'root' })
export class EndgameGuideService {
  private readonly http = inject(HttpClient);
  private readonly loads = new Map<'de' | 'en', Observable<EndgameGuide>>();

  load(file: 'de' | 'en'): Observable<EndgameGuide> {
    let load = this.loads.get(file);
    if (!load) {
      load = this.http.get<EndgameGuide>(`/assets/endgames/guide.${file}.json`).pipe(
        catchError(e => { this.loads.delete(file); return throwError(() => e); }),   // ein Fehler bleibt nicht gemerkt
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.loads.set(file, load);
    }
    return load;
  }
}
