import { test, expect } from '@playwright/test';

test.describe('Dynamic channel effects chain', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('starts empty per track and keeps track effect chains independent', async ({ page }) => {
    await page.getByRole('button', { name: '+ Track' }).click();
    await page.getByRole('button', { name: '+ Track' }).click();

    const trackList = page.getByRole('listbox', { name: 'Track list' });
    const track1 = trackList.getByRole('option', { name: 'Track Track 1' });
    const track2 = trackList.getByRole('option', { name: 'Track Track 2' });

    // Track 1 starts empty; add Reverb
    await track1.getByRole('button', { name: 'FX' }).click();
    await expect(page.getByText('Effects - Track 1')).toBeVisible();
    await expect(page.getByText('No effects added')).toBeVisible();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Reverb' }).click();
    await expect(page.locator('li', { hasText: 'Reverb' })).toBeVisible();

    await page.getByRole('button', { name: '✕', exact: true }).click();

    // Track 2 should still have an empty chain
    await track2.getByRole('button', { name: 'FX' }).click();
    await expect(page.getByText('Effects - Track 2')).toBeVisible();
    await expect(page.getByText('No effects added')).toBeVisible();
  });

  test('supports multiple instances of the same effect with independent settings and bypass', async ({ page }) => {
    await page.getByRole('button', { name: '+ Track' }).click();
    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();

    // Add two Compressor instances
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Compressor' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Compressor' }).click();

    const comp1Item = page.locator('li', { hasText: 'Compressor #1' });
    const comp2Item = page.locator('li', { hasText: 'Compressor #2' });
    await expect(comp1Item).toBeVisible();
    await expect(comp2Item).toBeVisible();

    // Configure Compressor #1: threshold = -40, bypassed
    await comp1Item.click();
    const thresholdSlider = page.locator('input[type="range"]').first();
    const enabledToggle = page.getByLabel('Enabled');
    await thresholdSlider.fill('-40');
    await expect(thresholdSlider).toHaveValue('-40');
    await enabledToggle.uncheck();
    await expect(enabledToggle).not.toBeChecked();

    // Configure Compressor #2: should still have default -24 and be enabled; set to -10
    await comp2Item.click();
    await expect(thresholdSlider).toHaveValue('-24');
    await expect(enabledToggle).toBeChecked();
    await thresholdSlider.fill('-10');
    await expect(thresholdSlider).toHaveValue('-10');

    // Switch back to Compressor #1 and verify its independent settings persisted
    await comp1Item.click();
    await expect(thresholdSlider).toHaveValue('-40');
    await expect(enabledToggle).not.toBeChecked();

    // Remove Compressor #1; remaining instance drops the #2 suffix and keeps -10
    await page.getByRole('button', { name: 'Remove Compressor #1' }).click();
    await expect(page.locator('li', { hasText: 'Compressor #1' })).toBeHidden();
    await expect(page.locator('li', { hasText: 'Compressor' })).toBeVisible();
    await expect(thresholdSlider).toHaveValue('-10');
    await expect(enabledToggle).toBeChecked();
  });

  test('persists track effect order and settings across dialog close and reopen', async ({ page }) => {
    await page.getByRole('button', { name: '+ Track' }).click();
    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Gate' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Delay' }).click();

    await page.getByRole('button', { name: 'Move Delay up' }).click();
    await page.getByRole('button', { name: '✕', exact: true }).click();

    // Reopen dialog and verify order persists
    await track1.getByRole('button', { name: 'FX' }).click();
    const items = page.locator('ul li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Delay');
    await expect(items.nth(1)).toContainText('Gate');
  });

  test('manages dynamic effects chain on the master channel', async ({ page }) => {
    await page.getByRole('button', { name: 'Master effects' }).click();
    await expect(page.getByText('Effects - Master')).toBeVisible();
    await expect(page.getByText('No effects added')).toBeVisible();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Equalizer' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Reverb' }).click();

    await page.getByRole('button', { name: 'Move Reverb up' }).click();
    await page.getByRole('button', { name: '✕', exact: true }).click();

    // Reopen master effects and verify order persists
    await page.getByRole('button', { name: 'Master effects' }).click();
    const items = page.locator('ul li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Reverb');
    await expect(items.nth(1)).toContainText('Equalizer');
  });
});
