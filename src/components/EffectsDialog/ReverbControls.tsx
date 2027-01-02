import { useState, useEffect } from 'react';
import type { EffectsTarget, ReverbSettings, ReverbRoomType } from '../../types/daw';
import { getDefaultReverbSettings } from '../../audio/reverb';
import { useChannelEffect } from './useEffectInstance';

interface ReverbControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

const ROOM_TYPES: ReverbRoomType[] = ['Room', 'Hall', 'Cathedral'];

type NumericReverbKey = Exclude<keyof ReverbSettings, 'enabled' | 'roomType' | 'wet' | 'dry'>;

const REVERB_PARAMS = {
  decay: { min: 0.1, max: 2.0, step: 0.1, label: 'Decay' },
  preDelay: { min: 0, max: 500, step: 10, label: 'Pre-Delay (ms)' },
  damping: { min: 0, max: 1, step: 0.01, label: 'Damping' },
} as const;

export default function ReverbControls({ trackId, target, effectId }: ReverbControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'reverb',
  );

  const [settings, setSettings] = useState<ReverbSettings>(
    storedSettings || getDefaultReverbSettings()
  );

  // Sync with store when settings change
  useEffect(() => {
    if (storedSettings) {
      setSettings(storedSettings);
    }
  }, [storedSettings]);

  const writeSettings = (newSettings: ReverbSettings) => {
    updateSettings(newSettings);
  };

  const handleChange = (param: NumericReverbKey, value: number) => {
    const newSettings = { ...settings, [param]: value };
    setSettings(newSettings);
    writeSettings(newSettings);
  };

  const handleMixChange = (wet: number) => {
    const clampedWet = Math.round(Math.min(1, Math.max(0, wet)) * 100) / 100;
    const dry = Math.round((1 - clampedWet) * 100) / 100;
    const newSettings = { ...settings, wet: clampedWet, dry };
    setSettings(newSettings);
    writeSettings(newSettings);
  };

  const totalLevel = settings.wet + settings.dry;
  const wetMix = totalLevel > 0 ? settings.wet / totalLevel : 0;

  const handleRoomTypeChange = (roomType: ReverbRoomType) => {
    const newSettings = { ...settings, roomType };
    setSettings(newSettings);
    writeSettings(newSettings);
  };

  const handleEnabledChange = (enabled: boolean) => {
    const newSettings = { ...settings, enabled };
    setSettings(newSettings);
    writeSettings(newSettings);
  };

  return (
    <div style={{ padding: '10px', fontFamily: 'sans-serif' }}>
      <h3 style={{ margin: '0 0 10px 0' }}>Reverb</h3>

      <div style={{ marginBottom: '10px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => handleEnabledChange(e.target.checked)}
          />
          Enabled
        </label>
      </div>

      <div style={{ marginBottom: '12px' }}>
        <label style={{ display: 'block', marginBottom: '4px', fontSize: '12px' }}>
          Room Type
        </label>
        <select
          value={settings.roomType}
          onChange={(e) => handleRoomTypeChange(e.target.value as ReverbRoomType)}
          style={{ width: '100%', padding: '4px', fontSize: '12px' }}
        >
          {ROOM_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div>
          <div style={{ marginBottom: '8px' }}>
            <label style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              {REVERB_PARAMS.decay.label}
            </label>
            <input
              type="range"
              min={REVERB_PARAMS.decay.min}
              max={REVERB_PARAMS.decay.max}
              step={REVERB_PARAMS.decay.step}
              value={settings.decay}
              onChange={(e) => handleChange('decay', Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              {settings.decay.toFixed(1)}x
            </span>
          </div>
          <div style={{ marginBottom: '8px' }}>
            <label style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              {REVERB_PARAMS.preDelay.label}
            </label>
            <input
              type="range"
              min={REVERB_PARAMS.preDelay.min}
              max={REVERB_PARAMS.preDelay.max}
              step={REVERB_PARAMS.preDelay.step}
              value={settings.preDelay}
              onChange={(e) => handleChange('preDelay', Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              {Math.round(settings.preDelay)}ms
            </span>
          </div>
        </div>
        <div>
          <div style={{ marginBottom: '8px' }}>
            <label style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              {REVERB_PARAMS.damping.label}
            </label>
            <input
              type="range"
              min={REVERB_PARAMS.damping.min}
              max={REVERB_PARAMS.damping.max}
              step={REVERB_PARAMS.damping.step}
              value={settings.damping}
              onChange={(e) => handleChange('damping', Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              {(settings.damping * 100).toFixed(0)}%
            </span>
          </div>
          <div style={{ marginBottom: '8px' }}>
            <label htmlFor="reverb-wet-dry" style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              Wet / Dry
            </label>
            <input
              id="reverb-wet-dry"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={wetMix}
              onChange={(e) => handleMixChange(Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              Dry {Math.round((1 - wetMix) * 100)}% / Wet {Math.round(wetMix * 100)}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
