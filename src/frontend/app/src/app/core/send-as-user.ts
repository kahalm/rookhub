import { HttpContextToken } from '@angular/common/http';

/**
 * Konto, unter dem ein Request hinaus darf (Offline-Warteschlange: der Eintrag gehört diesem Konto). Ist gerade ein anderes
 * oder keines angemeldet, sendet der `authInterceptor` ihn nicht und antwortet mit 401. `null` = gleich welches.
 */
export const SEND_AS_USER = new HttpContextToken<number | null>(() => null);
