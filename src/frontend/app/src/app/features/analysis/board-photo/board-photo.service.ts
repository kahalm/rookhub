import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Corners } from '../../../shared/chess/board-homography';

export interface BoardPhotoStatus {
  /** Eingeschaltet und eingerichtet — sonst gibt es den Knopf nicht. */
  available: boolean;
  /** `null` = frei, sonst `monthlyBudget` (alle Konten zusammen) oder `dailyLimit` (dieses Konto). */
  blocked: string | null;
  dailyLimit: number;
  usedToday: number;
  unlimited: boolean;
}

/** Ein Feld, das man prüfen soll (`BoardPhotoUncertainDto`). */
export interface BoardPhotoUncertain {
  square: string;
  reason: 'outside' | 'hidden' | 'disagree' | 'unsure' | 'edge' | 'duplicate';
  /** FEN-Buchstaben, `.` = leer. */
  alternatives: string[];
}

export interface BoardPhotoResult {
  /** Figurenteil der FEN. */
  placement: string;
  uncertain: BoardPhotoUncertain[];
  warnings: { code: string; squares: string[] }[];
}

/** „Stellung aus Bild“: `/api/board-photo` (docs/api/stellung-aus-bild.md). */
@Injectable({ providedIn: 'root' })
export class BoardPhotoService {
  private readonly http = inject(HttpClient);

  status(): Observable<BoardPhotoStatus> { return this.http.get<BoardPhotoStatus>('/api/board-photo/status'); }

  /** @param corners a1, a8, h8, h1 in Pixeln von `image`. */
  read(image: Blob, corners: Corners): Observable<BoardPhotoResult> {
    const form = new FormData();
    form.append('file', image, 'board.jpg');
    form.append('corners', corners.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(','));
    return this.http.post<BoardPhotoResult>('/api/board-photo', form);
  }
}
