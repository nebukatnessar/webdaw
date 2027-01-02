import { test, expect } from '@playwright/test';

test.describe('NAM Player track effect', () => {
  test('serves NAM worklet and WASM binary', async ({ request }) => {
    const workletRes = await request.get('/nam/nam-worklet.js');
    expect(workletRes.status()).toBe(200);

    const wasmRes = await request.get('/nam/nam-engine.wasm');
    expect(wasmRes.status()).toBe(200);
    const bytes = await wasmRes.body();
    expect(bytes.length).toBeGreaterThan(100_000);
  });

  test('renders controls, validates .nam uploads, and persists settings', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '+ Track' }).click();

    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'NAM' }).click();

    await expect(page.getByRole('heading', { name: 'NAM Player' })).toBeVisible();
    const enabledToggle = page.getByLabel('Enabled');
    await expect(enabledToggle).toBeChecked();

    await expect(page.getByLabel('Loaded NAM model')).toHaveText('No model loaded');
    await expect(page.getByLabel('Loaded cabinet IR')).toHaveText('No IR loaded');

    // Invalid JSON file shows a clear error alert
    const fileInput = page.getByLabel('NAM model file');
    await fileInput.setInputFiles({
      name: 'broken.nam',
      mimeType: 'application/json',
      buffer: Buffer.from('not valid json'),
    });
    await expect(page.getByRole('alert')).toContainText(/not valid JSON/i);

    // Valid JSON missing required fields shows a validation alert
    await fileInput.setInputFiles({
      name: 'incomplete.nam',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: '0.5.4' })),
    });
    await expect(page.getByRole('alert')).toContainText(/missing "architecture" or "weights"/i);

    // Adjust gain sliders, normalize, and IR mix
    const inputGain = page.getByLabel('Input Gain (dB)');
    await inputGain.fill('6');
    await expect(inputGain).toHaveValue('6');

    const outputGain = page.getByLabel('Output Gain (dB)');
    await outputGain.fill('-3');
    await expect(outputGain).toHaveValue('-3');

    const normalize = page.getByLabel('Normalize loudness (-18 dB)');
    await expect(normalize).toBeChecked();
    await normalize.uncheck();
    await expect(normalize).not.toBeChecked();

    const irMix = page.getByLabel('IR Mix');
    await irMix.fill('0.75');
    await expect(irMix).toHaveValue('0.75');

    // Settings persist when switching between effect tabs
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'Gate' }).click();
    await page.locator('li', { hasText: 'NAM' }).click();
    await expect(inputGain).toHaveValue('6');
    await expect(outputGain).toHaveValue('-3');
    await expect(normalize).not.toBeChecked();
    await expect(irMix).toHaveValue('0.75');

    // Valid .nam structure updates model name and enables the effect
    await fileInput.setInputFiles({
      name: 'test-amp.nam',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: '0.5.4',
        architecture: 'WaveNet',
        config: {},
        weights: [],
      })),
    });
    await expect(page.getByLabel('Loaded NAM model')).toHaveText('test-amp');
    await expect(enabledToggle).toBeChecked();

    // Clearing the model resets the displayed name
    await page.getByRole('button', { name: 'Clear Model' }).click();
    await expect(page.getByLabel('Loaded NAM model')).toHaveText('No model loaded');
  });

  test('serves bundled .nam profiles and loads them via the built-in selector', async ({ page, request }) => {
    const bundledFiles = [
      'american-clean.nam',
      'ac-crunch.nam',
      'british-2203.nam',
      'modern-metal.nam',
      'bass.nam',
    ];
    for (const file of bundledFiles) {
      const res = await request.get(`/nam/models/${file}`);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.architecture).toBeTruthy();
    }

    await page.goto('/');
    await page.getByRole('button', { name: '+ Track' }).click();

    const track1 = page.getByRole('listbox', { name: 'Track list' }).getByRole('option', { name: 'Track Track 1' });
    await track1.getByRole('button', { name: 'FX' }).click();
    await page.getByRole('button', { name: '+ Add' }).click();
    await page.getByRole('menu', { name: 'Available effects' }).getByRole('menuitem', { name: 'NAM' }).click();

    const presetSelect = page.getByLabel('Built-in NAM model');
    const irToggle = page.getByLabel('Cabinet IR');
    await expect(irToggle).toBeChecked();

    await presetSelect.selectOption('builtin:british-2203');
    await expect(page.getByLabel('Loaded NAM model')).toHaveText('British 2203');
    // Built-in full-rig capture auto-disables the separate cabinet IR to avoid double-cabbing
    await expect(irToggle).not.toBeChecked();
    // Model loads cleanly into the NAM WASM worklet
    await expect(page.getByText(/48000 Hz/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
