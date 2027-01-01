import { Location } from '@angular/common';

/** Adresse der Liste (Teil, „alle“, Suche), aus der eine Stunde geöffnet wurde — reist im Router-State mit. */
export interface TrainingListState { trainingList?: string }

/** Der mitgereiste Stand; leer, wenn die Stunde nicht aus der Liste kam (Link, Partie, Notizbuch). */
export function trainingListState(location: Location): TrainingListState {
  const url = (location.getState() as TrainingListState | null)?.trainingList;
  return typeof url === 'string' && /^\/training-videos(\?|$)/.test(url) ? { trainingList: url } : {};
}
