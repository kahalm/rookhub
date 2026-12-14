import { test, expect, uniqueUser, registerViaApi } from './fixtures/auth.fixture';
import fs from 'fs';
import path from 'path';

test.describe('Auth', () => {
  test('login page shows form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('mat-card')).toBeVisible();
    await expect(page.locator('mat-card').getByRole('button', { name: /log in|anmelden/i })).toBeVisible();
  });

  test('login with valid credentials redirects to dashboard', async ({ page, testUser }) => {
    await page.goto('/login');

    const form = page.locator('mat-card');
    const inputs = form.locator('input');
    await inputs.first().fill(testUser.username);
    await inputs.nth(1).fill(testUser.password);

    await form.getByRole('button', { name: /log in|anmelden/i }).click();
    await page.waitForURL('**/dashboard', { timeout: 10_000 });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test('login with wrong credentials shows error', async ({ page }) => {
    await page.goto('/login');

    const form = page.locator('mat-card');
    const inputs = form.locator('input');
    await inputs.first().fill('nonexistent_user_xyz');
    await inputs.nth(1).fill('WrongPass1!');

    await form.getByRole('button', { name: /log in|anmelden/i }).click();

    // Meldung im Formular (role=alert) statt Snackbar (UX-019); beim falschen Passwort mit dem Weg „Passwort vergessen?“.
    const alert = form.getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert.getByRole('link', { name: /forgot|vergessen/i })).toHaveAttribute('href', '/forgot-password');
  });

  test('register redirects to dashboard', async ({ page }) => {
    const user = uniqueUser();
    await page.goto('/register');

    const form = page.locator('mat-card');
    const inputs = form.locator('input');
    await inputs.nth(0).fill(user.username);
    await inputs.nth(1).fill(user.email);
    await inputs.nth(2).fill(user.password);

    await form.getByRole('button', { name: /create account|konto anlegen/i }).click();
    await page.waitForURL('**/dashboard**', { timeout: 10_000 });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test('register with existing username shows error', async ({ page, testUser }) => {
    await page.goto('/register');

    const form = page.locator('mat-card');
    const inputs = form.locator('input');
    await inputs.nth(0).fill(testUser.username); // already registered
    await inputs.nth(1).fill('duplicate@test.local');
    await inputs.nth(2).fill('Test1234!');

    await form.getByRole('button', { name: /create account|konto anlegen/i }).click();

    // Meldung im Formular (role=alert) statt Snackbar (8fc16963); beim vergebenen Namen mit dem Weg zur Anmeldung.
    const alert = form.getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert.getByRole('link', { name: /login|anmeldung/i })).toHaveAttribute('href', /^\/login/);
  });

  test('unauthorized access to /dashboard redirects to /login', async ({ page }) => {
    await page.goto('/dashboard');
    await page.waitForURL('**/login**', { timeout: 10_000 });
    await expect(page).toHaveURL(/\/login/);
  });

  test('logout redirects to /login', async ({ authedPage }) => {
    await authedPage.goto('/dashboard');
    await authedPage.waitForURL('**/dashboard', { timeout: 10_000 });

    // Navbar: EIN Menue-Knopf, das Konto ist ein Untermenue darin (Menue → Konto → Abmelden)
    await authedPage.getByRole('button', { name: 'Menu', exact: true }).click();
    await authedPage.getByRole('menuitem', { name: /account|konto/i }).click();

    // Click logout
    await authedPage.getByRole('menuitem', { name: /logout|abmelden/i }).click();
    await authedPage.waitForURL('**/login', { timeout: 10_000 });
    await expect(authedPage).toHaveURL(/\/login/);
  });

  test('navbar shows username after login', async ({ authedPage }) => {
    const { username } = JSON.parse(fs.readFileSync(path.join(__dirname, '.auth-state.json'), 'utf-8'));
    await authedPage.goto('/dashboard');
    await authedPage.waitForURL('**/dashboard', { timeout: 10_000 });

    // Welcome message contains username
    await expect(authedPage.locator('h1')).toContainText(username, { timeout: 10_000 });
  });
});
