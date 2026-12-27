import { test, expect } from '@playwright/test';

test.describe('Piano roll and step sequencer views', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '+ Track' }).click();
  });

  test('switches between arrange view, piano roll, and step sequencer', async ({ page }) => {
    const pianoRollToggle = page.getByRole('button', { name: 'Toggle piano roll' });
    const stepSeqToggle = page.getByRole('button', { name: 'Toggle step sequencer' });

    await pianoRollToggle.click();
    await expect(page.getByLabel('Piano roll track')).toBeVisible();
    await expect(page.getByLabel('Track synth')).toBeVisible();
    await expect(page.getByRole('button', { name: /Draw/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Select/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Erase/i })).toBeVisible();

    await pianoRollToggle.click();
    await expect(page.getByRole('listbox', { name: 'Track list' })).toBeVisible();

    await stepSeqToggle.click();
    await expect(page.getByRole('grid', { name: 'Drum step sequencer' })).toBeVisible();

    await stepSeqToggle.click();
    await expect(page.getByRole('listbox', { name: 'Track list' })).toBeVisible();
  });

  test('toggles steps, accents, and step count in the step sequencer', async ({ page }) => {
    await page.getByRole('button', { name: 'Toggle step sequencer' }).click();
    const grid = page.getByRole('grid', { name: 'Drum step sequencer' });
    await expect(grid).toBeVisible();

    // Default is 6 lanes x 16 steps = 96 cells
    await expect(grid.getByRole('gridcell')).toHaveCount(96);

    const kickStep1 = page.getByRole('gridcell', { name: /^Kick step 1(,|$)/ });
    await expect(kickStep1).toHaveAttribute('aria-selected', 'false');

    await kickStep1.click();
    await expect(kickStep1).toHaveAttribute('aria-selected', 'true');
    await expect(kickStep1).toHaveAttribute('aria-label', 'Kick step 1, velocity 100');

    // Clicking again toggles it off
    await kickStep1.click();
    await expect(kickStep1).toHaveAttribute('aria-selected', 'false');

    // Shift-click creates an accented step (velocity 127)
    const snareStep5 = page.getByRole('gridcell', { name: /^Snare step 5(,|$)/ });
    await snareStep5.click({ modifiers: ['Shift'] });
    await expect(snareStep5).toHaveAttribute('aria-selected', 'true');
    await expect(snareStep5).toHaveAttribute('aria-label', 'Snare step 5, velocity 127');

    // Pattern length change updates cell count
    await page.getByLabel('Step count').selectOption('32');
    await expect(grid.getByRole('gridcell')).toHaveCount(192);

    // Toggled step persists after switching away and back
    await page.getByRole('button', { name: 'Toggle step sequencer' }).click();
    await page.getByRole('button', { name: 'Toggle step sequencer' }).click();
    await expect(page.getByRole('gridcell', { name: /^Snare step 5(,|$)/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('shows drum kit picker when track synth is set to Drum Machine', async ({ page }) => {
    await page.getByRole('button', { name: 'Toggle piano roll' }).click();
    await page.getByLabel('Track synth').selectOption('drum');

    await page.getByRole('button', { name: 'Toggle step sequencer' }).click();
    const kitSelect = page.getByLabel('Drum kit');
    await expect(kitSelect).toBeVisible();
    await expect(kitSelect).toHaveValue('');

    await kitSelect.selectOption('factory-808');
    await expect(kitSelect).toHaveValue('factory-808');
  });
});
