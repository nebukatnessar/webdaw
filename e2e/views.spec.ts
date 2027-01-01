import { test, expect } from '@playwright/test';

test.describe('Instrument effects, piano roll, and drum machine step sequencer', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '+ Track' }).click();
  });

  test('switches between arrange view and piano roll without hidden synth selector or main-window step sequencer', async ({ page }) => {
    const pianoRollToggle = page.getByRole('button', { name: 'Toggle piano roll' });

    await expect(page.getByRole('button', { name: 'Toggle step sequencer' })).toHaveCount(0);

    await pianoRollToggle.click();
    await expect(page.getByLabel('Piano roll track')).toBeVisible();
    await expect(page.getByLabel('Track synth')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Draw/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Select/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Erase/i })).toBeVisible();
    await expect(page.getByLabel('Active track instruments')).toContainText('No MIDI instrument');

    await pianoRollToggle.click();
    await expect(page.getByRole('listbox', { name: 'Track list' })).toBeVisible();
  });

  test('adds synths as track effects (not on master) and connects them to the piano roll', async ({ page }) => {
    // Master channel should not offer instruments
    await page.getByRole('button', { name: 'Master effects' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    const masterMenu = page.getByRole('menu', { name: 'Available effects' });
    await expect(masterMenu.getByRole('menuitem', { name: 'Reverb' })).toBeVisible();
    await expect(masterMenu.getByRole('menuitem', { name: 'Drum Machine' })).toHaveCount(0);
    await expect(masterMenu.getByRole('menuitem', { name: 'Monarc Bass' })).toHaveCount(0);
    await page.getByRole('button', { name: '✕', exact: true }).click();

    // Add Monarc Bass and FM Synth to Track 1
    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Monarc Bass' }).click();
    await expect(page.getByRole('heading', { name: 'Monarc Bass' })).toBeVisible();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'FM Synth' }).click();
    await expect(page.getByRole('heading', { name: 'FM Synth' })).toBeVisible();
    await page.getByRole('button', { name: '✕', exact: true }).click();

    // Both synths now listen to the track's piano roll
    await page.getByRole('button', { name: 'Toggle piano roll' }).click();
    await expect(page.getByLabel('Active track instruments')).toContainText('Monarc Bass');
    await expect(page.getByLabel('Active track instruments')).toContainText('FM Synth');
  });

  test('adds Drum Machine as an effect, opens Step Sequencer popup, edits pattern, and toggles sequencer vs piano roll mode', async ({ page }) => {
    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();

    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Drum Machine' }).click();
    await expect(page.getByRole('heading', { name: 'Drum Machine' })).toBeVisible();

    // By default step sequencer play button is OFF (listens to piano roll)
    const drumSeqPlayBtn = page.getByRole('button', { name: 'Play step sequencer' });
    await expect(drumSeqPlayBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText(/listening to this track.*piano roll/i)).toBeVisible();

    // Open the Step Sequencer popup from the Drum Machine UI
    await page.getByRole('button', { name: /Open Step Sequencer/i }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();

    const grid = dialog.getByRole('grid', { name: 'Drum step sequencer' });
    await expect(grid).toBeVisible();

    // Default is 6 lanes x 16 steps = 96 cells
    await expect(grid.getByRole('gridcell')).toHaveCount(96);

    const kickStep1 = dialog.getByRole('gridcell', { name: /^Kick step 1(,|$)/ });
    await expect(kickStep1).toHaveAttribute('aria-selected', 'false');

    await kickStep1.click();
    await expect(kickStep1).toHaveAttribute('aria-selected', 'true');
    await expect(kickStep1).toHaveAttribute('aria-label', 'Kick step 1, velocity 100');

    // Clicking again toggles it off
    await kickStep1.click();
    await expect(kickStep1).toHaveAttribute('aria-selected', 'false');

    // Shift-click creates an accented step (velocity 127)
    const snareStep5 = dialog.getByRole('gridcell', { name: /^Snare step 5(,|$)/ });
    await snareStep5.click({ modifiers: ['Shift'] });
    await expect(snareStep5).toHaveAttribute('aria-selected', 'true');
    await expect(snareStep5).toHaveAttribute('aria-label', 'Snare step 5, velocity 127');

    // Pattern length change updates cell count
    await dialog.getByLabel('Step count').selectOption('32');
    await expect(grid.getByRole('gridcell')).toHaveCount(192);

    // Drum kit picker works inside the popup
    const kitSelect = dialog.getByLabel('Drum kit');
    await expect(kitSelect).toHaveValue('');
    await kitSelect.selectOption('factory-808');
    await expect(kitSelect).toHaveValue('factory-808');

    // Toggle step sequencer Play button ON inside the popup
    const popupSeqPlayBtn = dialog.getByRole('button', { name: 'Play step sequencer' });
    await popupSeqPlayBtn.click();
    await expect(popupSeqPlayBtn).toHaveAttribute('aria-pressed', 'true');

    // Close the popup — EffectsDialog stays open underneath with synced state
    await dialog.getByRole('button', { name: 'Close step sequencer' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Drum Machine' })).toBeVisible();
    await expect(page.getByLabel('Drum kit')).toHaveValue('factory-808');
    await expect(drumSeqPlayBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/playing pattern beats in time with tracks/i)).toBeVisible();

    // While sequencer play is ON, Drum Machine does NOT listen to piano roll
    await page.getByRole('button', { name: '✕', exact: true }).click();
    await page.getByRole('button', { name: 'Toggle piano roll' }).click();
    await expect(page.getByLabel('Active track instruments')).toContainText('No MIDI instrument');

    // Turn sequencer play back OFF -> Drum Machine listens to piano roll again, and pattern persists
    await page.getByRole('button', { name: 'Toggle piano roll' }).click();
    await track1.getByRole('button', { name: 'FX' }).click();
    await page.getByRole('button', { name: 'Play step sequencer' }).click();
    await expect(page.getByRole('button', { name: 'Play step sequencer' })).toHaveAttribute('aria-pressed', 'false');

    // Reopen Step Sequencer popup to confirm pattern + stepCount persisted
    await page.getByRole('button', { name: /Open Step Sequencer/i }).click();
    await expect(dialog.getByRole('grid', { name: 'Drum step sequencer' }).getByRole('gridcell')).toHaveCount(192);
    await expect(dialog.getByRole('gridcell', { name: /^Snare step 5(,|$)/ })).toHaveAttribute('aria-selected', 'true');
    await dialog.getByRole('button', { name: 'Close step sequencer' }).click();
    await page.getByRole('button', { name: '✕', exact: true }).click();

    await page.getByRole('button', { name: 'Toggle piano roll' }).click();
    await expect(page.getByLabel('Active track instruments')).toContainText('Drum Machine');
  });

  test('always keeps a track selected when tracks exist', async ({ page }) => {
    const trackList = page.getByRole('listbox', { name: 'Track list' });
    const track1 = trackList.getByRole('option', { name: 'Track Track 1' });
    await expect(track1).toHaveAttribute('aria-selected', 'true');

    // Ctrl+clicking the sole selected track must not leave zero tracks selected
    await track1.click({ modifiers: ['Control'] });
    await expect(track1).toHaveAttribute('aria-selected', 'true');

    // Add Track 2, select it, and remove it — Track 1 must remain/become selected
    await page.getByRole('button', { name: '+ Track' }).click();
    const track2 = trackList.getByRole('option', { name: 'Track Track 2' });
    await track2.getByText('Track 2').click();
    await expect(track2).toHaveAttribute('aria-selected', 'true');

    await track2.getByRole('button', { name: 'Track options for Track 2' }).click();
    await page.getByRole('button', { name: 'Remove selected tracks' }).click();
    await expect(track2).toBeHidden();
    await expect(track1).toHaveAttribute('aria-selected', 'true');
  });

  test('creates a MIDI item at the time selection and opens Piano Roll for that item on double-click', async ({ page }) => {
    // Drag a time selection on the ruler (e.g. from bar 2 to bar 3)
    const ruler = page.locator('[class*="ruler"]').first();
    const box = await ruler.boundingBox();
    expect(box).not.toBeNull();
    // Default zoom: 1 bar = 4 beats * 20 px/beat = 80px. Drag from x=80 (beat 4) to x=160 (beat 8).
    await page.mouse.move(box!.x + 80, box!.y + 10);
    await page.mouse.down();
    await page.mouse.move(box!.x + 160, box!.y + 10, { steps: 5 });
    await page.mouse.up();

    await page.getByRole('button', { name: '+ MIDI Item' }).click();

    const midiClip = page.locator('[data-clip][data-clip-kind="midi"]');
    await expect(midiClip).toHaveCount(1);

    // Double-click the MIDI item to open the Piano Roll scoped to that item
    await midiClip.dblclick();
    await expect(page.getByLabel('Active MIDI item')).toBeVisible();
    await expect(page.getByLabel('Active MIDI item')).toContainText('MIDI');

    // Return to Arrange view via Back to Arrange button
    await page.getByRole('button', { name: 'Back to Arrange' }).click();
    await expect(page.getByRole('listbox', { name: 'Track list' })).toBeVisible();
    await expect(midiClip).toHaveCount(1);
  });
});
