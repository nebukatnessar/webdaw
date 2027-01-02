import { test, expect } from '@playwright/test';

test.describe('Transport and tracks', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('updates BPM and grid division', async ({ page }) => {
    const bpmInput = page.getByLabel('BPM');
    await expect(bpmInput).toHaveValue('120');
    await bpmInput.fill('140');
    await expect(bpmInput).toHaveValue('140');

    const gridSelect = page.getByLabel('Grid');
    await expect(gridSelect).toHaveValue('1');
    await gridSelect.selectOption('0.25');
    await expect(gridSelect).toHaveValue('0.25');
  });

  test('toggles repeat and snap controls', async ({ page }) => {
    const repeatBtn = page.getByRole('button', { name: 'Toggle repeat' });
    const snapBtn = page.getByRole('button', { name: 'Toggle snap' });

    await expect(repeatBtn).not.toHaveClass(/active/);
    await repeatBtn.click();
    await expect(repeatBtn).toHaveClass(/active/);

    await expect(snapBtn).toHaveClass(/active/);
    await snapBtn.click();
    await expect(snapBtn).not.toHaveClass(/active/);
  });

  test('adds tracks, toggles arm/mute/solo, and enables record when armed', async ({ page }) => {
    const addTrackBtn = page.getByRole('button', { name: '+ Track' });
    const recordBtn = page.getByRole('button', { name: 'Record', exact: true });
    const trackList = page.getByRole('listbox', { name: 'Track list' });

    await expect(recordBtn).toBeDisabled();

    await addTrackBtn.click();
    await expect(trackList.getByText(/Drop audio files here/i)).toBeHidden();
    const track1 = trackList.getByRole('option', { name: 'Track Track 1' });
    await expect(track1).toBeVisible();

    await addTrackBtn.click();
    const track2 = trackList.getByRole('option', { name: 'Track Track 2' });
    await expect(track2).toBeVisible();

    // Selecting Track 1 and arming enables the Record button
    await track1.click();
    const armBtn = track1.getByRole('button', { name: 'Arm selected tracks for recording' });
    await armBtn.click();
    await expect(armBtn).toHaveClass(/armed/);
    await expect(recordBtn).toBeEnabled();

    // Mute and Solo toggle on the selected track
    const muteBtn = track1.getByRole('button', { name: 'Mute selected tracks' });
    await muteBtn.click();
    await expect(muteBtn).toHaveClass(/toggled/);

    const soloBtn = track1.getByRole('button', { name: 'Solo selected tracks' });
    await soloBtn.click();
    await expect(soloBtn).toHaveClass(/toggled/);

    // Clicking Mute/Solo/Arm on an unselected track jumps selection to it and toggles it
    const track2Mute = track2.getByRole('button', { name: 'Mute selected tracks' });
    await track2Mute.click();
    await expect(track2).toHaveAttribute('aria-selected', 'true');
    await expect(track1).toHaveAttribute('aria-selected', 'false');
    await expect(track2Mute).toHaveClass(/toggled/);
    // Track 1 stays muted (was not toggled by clicking Track 2)
    await expect(muteBtn).toHaveClass(/toggled/);

    // Clicking Arm on Track 1 jumps selection back to Track 1 and unarms Track 1
    await armBtn.click();
    await expect(track1).toHaveAttribute('aria-selected', 'true');
    await expect(armBtn).not.toHaveClass(/armed/);

    // Clicking Solo on Track 2 jumps selection to Track 2 and solos Track 2
    const track2Solo = track2.getByRole('button', { name: 'Solo selected tracks' });
    await track2Solo.click();
    await expect(track2).toHaveAttribute('aria-selected', 'true');
    await expect(track2Solo).toHaveClass(/toggled/);
    await expect(soloBtn).toHaveClass(/toggled/);
  });

  test('opens and manages dynamic track effects chain', async ({ page }) => {
    await page.getByRole('button', { name: '+ Track' }).click();
    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });

    await track1.getByRole('button', { name: 'FX' }).click();
    await expect(page.getByText('Effects - Track 1')).toBeVisible();
    await expect(page.getByText('No effects added')).toBeVisible();

    // Open available effects menu and verify all effects are listed
    await page.getByRole('button', { name: '+ Add' }).click();
    const menu = page.getByRole('menu', { name: 'Available effects' });
    for (const effect of ['Gate', 'NAM', 'Equalizer', 'Compressor', 'Delay', 'Reverb']) {
      await expect(menu.getByRole('menuitem', { name: effect })).toBeVisible();
    }

    // Add Compressor, then add a second Compressor instance
    await menu.getByRole('menuitem', { name: 'Compressor' }).click();
    await expect(page.locator('li', { hasText: 'Compressor' })).toBeVisible();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Compressor' }).click();
    await expect(page.locator('li', { hasText: 'Compressor #1' })).toBeVisible();
    await expect(page.locator('li', { hasText: 'Compressor #2' })).toBeVisible();

    // Add Delay and move it up in the chain
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Delay' }).click();
    await expect(page.locator('li', { hasText: 'Delay' })).toBeVisible();
    await page.getByRole('button', { name: 'Move Delay up' }).click();

    const listItems = page.locator('ul li');
    await expect(listItems.nth(0)).toContainText('Compressor #1');
    await expect(listItems.nth(1)).toContainText('Delay');
    await expect(listItems.nth(2)).toContainText('Compressor #2');

    // Remove Delay
    await page.getByRole('button', { name: 'Remove Delay' }).click();
    await expect(page.locator('li', { hasText: 'Delay' })).toBeHidden();

    await page.getByRole('button', { name: '✕', exact: true }).click();
    await expect(page.getByText('Effects - Track 1')).toBeHidden();
  });

  test('removes a track via the track options menu', async ({ page }) => {
    await page.getByRole('button', { name: '+ Track' }).click();
    const trackList = page.getByRole('listbox', { name: 'Track list' });
    const track1 = trackList.getByRole('option', { name: 'Track Track 1' });
    await track1.click();

    await track1.getByRole('button', { name: 'Track options for Track 1' }).click();
    await page.getByRole('button', { name: 'Remove selected tracks' }).click();

    await expect(track1).toBeHidden();
    await expect(trackList.getByText(/Drop audio files here/i)).toBeVisible();
  });
});
