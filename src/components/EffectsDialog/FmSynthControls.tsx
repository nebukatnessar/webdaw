import type { EffectsTarget, FmSynthSettings } from '../../types/daw';
import { getDefaultFmSynthSettings } from '../../audio/effects';
import { useChannelEffect } from './useEffectInstance';

interface FmSynthControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

export default function FmSynthControls({ trackId, target, effectId }: FmSynthControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'fmSynth',
  );

  const settings: FmSynthSettings = storedSettings ?? getDefaultFmSynthSettings();

  return (
    <div style={{ padding: '10px', fontFamily: 'sans-serif' }}>
      <h3 style={{ margin: '0 0 10px 0' }}>FM Synth</h3>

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

      <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-dim)' }}>
        FM synthesizer running in AudioWorklet. Listens to this track&apos;s piano roll MIDI notes.
      </p>
    </div>
  );
}
