import { test, expect } from '@playwright/test';

test.describe('App Landing', () => {
  test('loads the home page', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Dripl/);
  });

  test('has login and get started links', async ({ page }) => {
    await page.goto('/');
    const loginLink = page.getByRole('link', { name: /sign in/i });
    const getStartedLink = page.getByRole('link', { name: /get started/i });
    await expect(loginLink).toBeVisible();
    await expect(getStartedLink).toBeVisible();
  });
});

test.describe('Signup Page', () => {
  test('loads the signup form', async ({ page }) => {
    await page.goto('/signup');
    await expect(page.getByLabel('Full name')).toBeVisible();
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign up with email/i })).toBeVisible();
  });
});

test.describe('Login Page', () => {
  test('loads the login form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('shows the Google error and keeps both sign-in options visible on mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/login?error=google_unavailable');

    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('Google sign-in is temporarily unavailable');
    await expect(alert).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.getByRole('button', { name: 'Dismiss cookie notice' }).click();
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with email' })).toBeVisible();
    await expect(page.getByLabel('Email address')).toBeEditable();
  });
});

test.describe('Unhydrated account forms', () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, submit] of [
    ['/login', 'Sign in with email'],
    ['/signup', 'Sign up with email'],
  ] as const) {
    test(`${path} keeps credentials out of the URL before JavaScript loads`, async ({ page }) => {
      await page.goto(path);
      const form = page.locator('form');
      await expect(form).toHaveAttribute('method', 'post');
      await expect(form.getByLabel('Password')).toBeDisabled();
      await expect(form.getByRole('button', { name: submit })).toBeDisabled();
    });
  }
});
