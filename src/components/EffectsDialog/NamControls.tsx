import { useState, useEffect, useRef } from 'react';
import type { EffectsTarget, NamSettings } from '../../types/daw';
import { getAudioContext } from '../../audio/engine';
import {
  BUNDLED_NAM_MODELS,
  getBundledNamModel,
  getDefaultNamSettings,
  getNamStatus,
  storeNamIr,
  storeNamModel,
  subscribeNamStatus,
} from '../../audio/nam';
import type { NamStatus } from '../../audio/nam';
import { useChannelEffect } from './useEffectInstance';

interface NamControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

export default function NamControls({ trackId, target, effectId }: NamControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const nodeKey = effectId;

  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'nam',
  );

  const [settings, setSettings] = useState<NamSettings>(
    storedSettings || getDefaultNamSettings(),
  );
  const [status, setStatus] = useState<NamStatus>(() => getNamStatus(nodeKey));
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const modelInputRef = useRef<HTMLInputElement>(null);
  const irInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (storedSettings) {
      setSettings(storedSettings);
    }
  }, [storedSettings]);

  useEffect(() => {
    setStatus(getNamStatus(nodeKey));
    return subscribeNamStatus((key, nextStatus) => {
      if (key === nodeKey) setStatus(nextStatus);
    });
  }, [nodeKey]);

  const writeSettings = (newSettings: NamSettings) => {
    setSettings(newSettings);
    updateSettings(newSettings);
  };

  const handleBundledModelChange = (modelId: string) => {
    setLocalError(null);
    if (!modelId) {
      writeSettings({
        ...settings,
        modelId: undefined,
        modelName: undefined,
      });
      return;
    }
    const preset = getBundledNamModel(modelId);
    if (!preset) return;
    writeSettings({
      ...settings,
      enabled: true,
      modelId: preset.id,
      modelName: preset.name,
      // Bundled full-rig captures already include a cabinet; disable any
      // previous custom IR so the signal isn't double-cabbed.
      ...(preset.includesCab ? { irEnabled: false, irId: undefined, irName: undefined } : {}),
    });
  };

  const handleModelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLocalError(null);
    setBusy(true);
    try {
      const json = await file.text();
      const { id, name } = await storeNamModel(file.name, json);
      writeSettings({
        ...settings,
        enabled: true,
        modelId: id,
        modelName: name,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearModel = () => {
    setLocalError(null);
    writeSettings({
      ...settings,
      modelId: undefined,
      modelName: undefined,
    });
  };

  const handleIrFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLocalError(null);
    setBusy(true);
    try {
      const bytes = await file.arrayBuffer();
      const { id, name } = await storeNamIr(getAudioContext(), file.name, bytes);
      writeSettings({
        ...settings,
        irEnabled: true,
        irId: id,
        irName: name,
      });
    } catch (err) {
      setLocalError(
        `Failed to decode IR file: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleClearIr = () => {
    setLocalError(null);
    writeSettings({
      ...settings,
      irId: undefined,
      irName: undefined,
    });
  };

  const selectedBundledModel = getBundledNamModel(settings.modelId);
  const errorMessage = localError || (status.state === 'error' ? status.error : null);
  const info = status.modelInfo;

  return (
    <div style={{ padding: '10px', fontFamily: 'sans-serif' }}>
      <h3 style={{ margin: '0 0 10px 0' }}>NAM Player</h3>

      <div style={{ marginBottom: '12px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => writeSettings({ ...settings, enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>

      {/* Model loader */}
      <div style={{ marginBottom: '12px', paddingBottom: '10px', borderBottom: '1px solid #333' }}>
        <label
          htmlFor="nam-bundled-model"
          style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}
        >
          Amp Model (.nam)
        </label>
        <select
          id="nam-bundled-model"
          aria-label="Built-in NAM model"
          disabled={busy}
          value={selectedBundledModel ? selectedBundledModel.id : ''}
          onChange={(e) => handleBundledModelChange(e.target.value)}
          style={{ width: '100%', padding: '4px', fontSize: '12px', marginBottom: '8px' }}
        >
          <option value="">
            {settings.modelId && !selectedBundledModel
              ? `Custom: ${settings.modelName ?? 'Loaded file'}`
              : '— Select built-in amp —'}
          </option>
          {BUNDLED_NAM_MODELS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <input
            ref={modelInputRef}
            type="file"
            accept=".nam,.json"
            aria-label="NAM model file"
            onChange={(e) => void handleModelFile(e)}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => modelInputRef.current?.click()}
          >
            Load .nam
          </button>
          {settings.modelId && (
            <button type="button" disabled={busy} onClick={handleClearModel}>
              Clear Model
            </button>
          )}
        </div>
        <div
          aria-label="Loaded NAM model"
          style={{ fontSize: '12px', marginTop: '6px', color: settings.modelName ? '#ddd' : '#888' }}
        >
          {settings.modelName ?? 'No model loaded'}
        </div>
        {selectedBundledModel?.includesCab && (
          <div style={{ fontSize: '11px', color: '#888', marginTop: '2px' }}>
            Built-in amp + cab
          </div>
        )}
        {status.state === 'loading' && (
          <div style={{ fontSize: '11px', color: '#aaa', marginTop: '4px' }}>Loading model…</div>
        )}
        {status.state === 'ready' && info && (
          <div style={{ fontSize: '11px', color: '#888', marginTop: '4px' }}>
            {[
              info.sampleRate ? `${info.sampleRate} Hz` : null,
              info.loudnessDb !== undefined && info.loudnessDb !== null
                ? `Loudness ${info.loudnessDb.toFixed(1)} dB`
                : null,
              info.slimmable ? 'Slimmable' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        )}
      </div>

      {/* Input / Output gain */}
      <div style={{ marginBottom: '10px' }}>
        <label style={{ display: 'block', marginBottom: '4px', fontSize: '12px' }} htmlFor="nam-input-gain">
          Input Gain (dB)
        </label>
        <input
          id="nam-input-gain"
          type="range"
          min={-24}
          max={24}
          step={0.5}
          value={settings.inputGainDb}
          onChange={(e) => writeSettings({ ...settings, inputGainDb: Number(e.target.value) })}
          style={{ width: '100%' }}
        />
        <span style={{ fontSize: '11px', color: '#888' }}>{settings.inputGainDb} dB</span>
      </div>

      <div style={{ marginBottom: '10px' }}>
        <label style={{ display: 'block', marginBottom: '4px', fontSize: '12px' }} htmlFor="nam-output-gain">
          Output Gain (dB)
        </label>
        <input
          id="nam-output-gain"
          type="range"
          min={-24}
          max={24}
          step={0.5}
          value={settings.outputGainDb}
          onChange={(e) => writeSettings({ ...settings, outputGainDb: Number(e.target.value) })}
          style={{ width: '100%' }}
        />
        <span style={{ fontSize: '11px', color: '#888' }}>{settings.outputGainDb} dB</span>
      </div>

      <div style={{ marginBottom: '12px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
          <input
            type="checkbox"
            checked={settings.normalize}
            onChange={(e) => writeSettings({ ...settings, normalize: e.target.checked })}
          />
          Normalize loudness (-18 dB)
        </label>
      </div>

      {/* Cabinet IR loader */}
      <div style={{ marginBottom: '10px', paddingTop: '10px', borderTop: '1px solid #333' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
          <input
            type="checkbox"
            checked={settings.irEnabled}
            onChange={(e) => writeSettings({ ...settings, irEnabled: e.target.checked })}
          />
          Cabinet IR
        </label>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <input
            ref={irInputRef}
            type="file"
            accept=".wav,audio/*"
            aria-label="Cabinet IR file"
            onChange={(e) => void handleIrFile(e)}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => irInputRef.current?.click()}
          >
            Load IR
          </button>
          {settings.irId && (
            <button type="button" disabled={busy} onClick={handleClearIr}>
              Clear IR
            </button>
          )}
        </div>
        <div
          aria-label="Loaded cabinet IR"
          style={{ fontSize: '12px', marginTop: '6px', color: settings.irName ? '#ddd' : '#888' }}
        >
          {settings.irName ?? 'No IR loaded'}
        </div>
        <div style={{ marginTop: '8px' }}>
          <label style={{ display: 'block', marginBottom: '4px', fontSize: '12px' }} htmlFor="nam-ir-mix">
            IR Mix
          </label>
          <input
            id="nam-ir-mix"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.irMix}
            onChange={(e) => writeSettings({ ...settings, irMix: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
          <span style={{ fontSize: '11px', color: '#888' }}>{Math.round(settings.irMix * 100)}%</span>
        </div>
      </div>

      {errorMessage && (
        <div role="alert" style={{ fontSize: '11px', color: '#f87171', marginTop: '8px' }}>
          {errorMessage}
        </div>
      )}
    </div>
  );
}
