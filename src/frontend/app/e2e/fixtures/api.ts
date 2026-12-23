import { AuthResponse, registerViaApi, uniqueUser } from './auth.fixture';

/** Adresse der API ohne /api (wie auth.fixture.ts). */
export const API_BASE = process.env.E2E_API_URL || 'http://localhost:5002';

export interface Api {
  auth: AuthResponse | null;
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body?: unknown): Promise<T>;
}

/** Dünner Client für das Anlegen von Testdaten. Ein String-Rumpf geht als text/plain, FormData als Datei-Upload. */
export function apiClient(auth: AuthResponse | null): Api {
  const call = async (method: string, path: string, body?: unknown) => {
    const raw = body instanceof FormData || typeof body === 'string';
    const res = await fetch(API_BASE + path, {
      method,
      headers: {
        ...(auth ? { Authorization: 'Bearer ' + auth.token } : {}),
        ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}),
        ...(typeof body === 'string' ? { 'content-type': 'text/plain' } : {}),
      },
      body: body === undefined ? undefined : raw ? body as FormData | string : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(method + ' ' + path + ' → HTTP ' + res.status + ' ' + text.slice(0, 300));
    return text ? JSON.parse(text) : null;
  };
  return {
    auth,
    get: p => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    put: (p, b) => call('PUT', p, b ?? {}),
  };
}

/** Ein frisches Konto. */
export async function newUserApi(): Promise<Api> {
  return apiClient(await registerViaApi(uniqueUser()));
}

/** Das Admin-Konto des E2E-Stacks (.env.e2e; anders über E2E_ADMIN_USERNAME/E2E_ADMIN_PASSWORD, wie global-setup.e2e.ts). */
export async function adminApi(): Promise<Api> {
  const username = process.env.E2E_ADMIN_USERNAME || 'e2e_admin';
  const password = process.env.E2E_ADMIN_PASSWORD || 'E2eAdmin123!';
  return apiClient(await apiClient(null).post<AuthResponse>('/api/auth/login', { username, password }));
}

/** Datei-Upload aus einem Text. */
export function upload(field: string, text: string, name: string): FormData {
  const fd = new FormData();
  fd.append(field, new Blob([text]), name);
  return fd;
}
