import type { BaseSynthSettings, EffectsTarget } from '../../types/daw';
import { getDefaultBaseSynthSettings } from '../../audio/effects';
import { useChannelEffect } from './useEffectInstance';

interface BaseSynthControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

export default function BaseSynthControls({ trackId, target, effectId }: BaseSynthControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'baseSynth',
  );

  const settings: BaseSynthSettings = storedSettings ?? getDefaultBaseSynthSettings();

  return (
    <div style={{ padding: '10px', fontFamily: 'sans-serif' }}>
      <h3 style={{ margin: '0 0 10px 0' }}>Base Saw</h3>

      <div style={{ marginBottom: '12px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => updateSettings({ ...settings, enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>

      <div style={{ marginBottom: '12px' }}>
        <label style={{ display: 'block', marginBottom: '4px', fontSize: '12px' }}>
          Output Level
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={settings.gain}
          onChange={(e) => updateSettings({ ...settings, gain: Number(e.target.value) })}
          style={{ width: '100%' }}
        />
        <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
          {Math.round(settings.gain * 100)}%
        </span>
      </div>

      <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-dim)' }}>
        Sawtooth synthesizer listening to this track&apos;s piano roll MIDI notes.
      </p>
    </div>
  );
}
