import { test, expect } from '@playwright/test';

test.describe('App shell', () => {
  test('loads without errors and renders transport controls', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');

    await expect(page).toHaveTitle('WebDAW');
    await expect(page.getByRole('button', { name: 'New Project' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Project' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Project' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '+ Track' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Toggle piano roll' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Toggle step sequencer' })).toHaveCount(0);
    await expect(page.getByRole('listbox', { name: 'Track list' }).getByText(/Drop audio files here/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('toggles light/dark and high contrast themes', async ({ page }) => {
    await page.goto('/');

    const root = page.locator('html');
    await expect(root).toHaveClass(/dark-theme/);

    await page.getByRole('button', { name: 'Toggle Light/Dark Mode' }).click();
    await expect(root).toHaveClass(/light-theme/);

    await page.getByRole('button', { name: 'Toggle Light/Dark Mode' }).click();
    await expect(root).toHaveClass(/dark-theme/);

    await page.getByRole('button', { name: 'Toggle High Contrast Mode' }).click();
    await expect(root).toHaveClass(/high-contrast-theme/);
  });
});
