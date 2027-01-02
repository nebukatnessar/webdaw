import { useState, useEffect } from 'react';
import type { EffectsTarget, DelaySettings } from '../../types/daw';
import { getDefaultDelaySettings } from '../../audio/delay';
import { useChannelEffect } from './useEffectInstance';

interface DelayControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

type NumericDelayKey = Exclude<keyof DelaySettings, 'enabled' | 'wet' | 'dry'>;

const DELAY_PARAMS = {
  delayTime: { min: 1, max: 2000, step: 1, label: 'Delay Time (ms)' },
  feedback: { min: 0, max: 1, step: 0.01, label: 'Feedback' },
} as const;

export default function DelayControls({ trackId, target, effectId }: DelayControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'delay',
  );

  const [settings, setSettings] = useState<DelaySettings>(
    storedSettings || getDefaultDelaySettings()
  );

  // Sync with store when settings change
  useEffect(() => {
    if (storedSettings) {
      setSettings(storedSettings);
    }
  }, [storedSettings]);

  const writeSettings = (newSettings: DelaySettings) => {
    updateSettings(newSettings);
  };

  const handleChange = (param: NumericDelayKey, value: number) => {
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

  const handleEnabledChange = (enabled: boolean) => {
    const newSettings = { ...settings, enabled };
    setSettings(newSettings);
    writeSettings(newSettings);
  };

  return (
    <div style={{ padding: '10px', fontFamily: 'sans-serif' }}>
      <h3 style={{ margin: '0 0 10px 0' }}>Delay</h3>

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

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div>
          <div style={{ marginBottom: '8px' }}>
            <label style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              {DELAY_PARAMS.delayTime.label}
            </label>
            <input
              type="range"
              min={DELAY_PARAMS.delayTime.min}
              max={DELAY_PARAMS.delayTime.max}
              step={DELAY_PARAMS.delayTime.step}
              value={settings.delayTime}
              onChange={(e) => handleChange('delayTime', Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              {Math.round(settings.delayTime)}ms
            </span>
          </div>
          <div style={{ marginBottom: '8px' }}>
            <label style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              {DELAY_PARAMS.feedback.label}
            </label>
            <input
              type="range"
              min={DELAY_PARAMS.feedback.min}
              max={DELAY_PARAMS.feedback.max}
              step={DELAY_PARAMS.feedback.step}
              value={settings.feedback}
              onChange={(e) => handleChange('feedback', Number(e.target.value))}
              style={{ width: '100%' }}
            />
            <span style={{ fontSize: '10px', color: '#888' }}>
              {(settings.feedback * 100).toFixed(0)}%
            </span>
          </div>
        </div>
        <div>
          <div style={{ marginBottom: '8px' }}>
            <label htmlFor="delay-wet-dry" style={{ display: 'block', marginBottom: '2px', fontSize: '11px' }}>
              Wet / Dry
            </label>
            <input
              id="delay-wet-dry"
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