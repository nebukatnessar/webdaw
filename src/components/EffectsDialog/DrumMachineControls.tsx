import { useEffect, useState } from 'react';
import styles from './DrumMachineControls.module.css';
import {
  DRUM_LABELS,
  type DrumMachineSettings,
  type DrumVoiceId,
  type DrumVoiceParams,
  type EffectsTarget,
} from '../../types/daw';
import { getDefaultDrumMachineSettings } from '../../audio/effects';
import { BUNDLED_KIT_IDS, BUNDLED_KIT_LABELS } from '../../audio/drumKits';
import { DRUM_LANE_PITCHES, DRUM_VOICE_IDS } from '../../audio/drumMachine';
import * as engine from '../../audio/engine';
import {
  applyDrumVoiceParam,
  preloadDrumKitById,
  triggerDrumEffectHit,
} from '../../audio/midiSynth';
import { useChannelEffect } from './useEffectInstance';
import StepSequencer from '../StepSequencer/StepSequencer';

interface DrumMachineControlsProps {
  trackId?: string;
  target?: EffectsTarget;
  effectId: string;
}

export default function DrumMachineControls({
  trackId,
  target,
  effectId,
}: DrumMachineControlsProps) {
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const resolvedTrackId = resolvedTarget.kind === 'track' ? resolvedTarget.trackId : '';
  const { settings: storedSettings, updateSettings } = useChannelEffect(
    resolvedTarget,
    effectId,
    'drumMachine',
  );

  const settings: DrumMachineSettings = storedSettings ?? getDefaultDrumMachineSettings();
  const [isSequencerOpen, setIsSequencerOpen] = useState(false);

  // Preload bundled kit whenever selected
  useEffect(() => {
    if (!settings.drumKitId) return;
    preloadDrumKitById(engine.getAudioContext(), settings.drumKitId);
  }, [settings.drumKitId]);

  const handleVoiceParam = (
    voice: DrumVoiceId,
    param: keyof DrumVoiceParams,
    value: number,
  ) => {
    const nextDrumParams: Record<DrumVoiceId, DrumVoiceParams> = {
      ...settings.drumParams,
      [voice]: {
        ...settings.drumParams[voice],
        [param]: value,
      },
    };
    updateSettings({ ...settings, drumParams: nextDrumParams });
    if (resolvedTrackId) {
      const dest = engine.getInstrumentDestination(resolvedTrackId, effectId);
      if (dest) {
        applyDrumVoiceParam(
          engine.getAudioContext(),
          effectId,
          dest,
          voice,
          param,
          value,
          nextDrumParams,
        );
      }
    }
  };

  const auditionVoice = (voice: DrumVoiceId) => {
    if (!resolvedTrackId) return;
    const dest = engine.getInstrumentDestination(resolvedTrackId, effectId);
    if (!dest) return;
    void engine.resumeContext();
    triggerDrumEffectHit(
      engine.getAudioContext(),
      dest,
      effectId,
      settings,
      DRUM_LANE_PITCHES[voice],
      110,
    );
  };

  const activeStepsCount = Object.values(settings.pattern).reduce(
    (sum, lane) => sum + Object.keys(lane).length,
    0,
  );

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <h3>Drum Machine</h3>
        <label className={styles.enabledLabel}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => updateSettings({ ...settings, enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>

      <div className={styles.sequencerBox}>
        <div className={styles.sequencerActions}>
          <button
            type="button"
            className={`${styles.btn} ${settings.sequencerPlaying ? styles.btnActive : ''}`}
            aria-label="Play step sequencer"
            aria-pressed={settings.sequencerPlaying}
            title="When on, plays step sequencer beats in time with tracks; when off, listens to the piano roll"
            onClick={() => updateSettings({ ...settings, sequencerPlaying: !settings.sequencerPlaying })}
          >
            {settings.sequencerPlaying ? '■ Step Sequencer On' : '▶ Play Step Sequencer'}
          </button>

          <button
            type="button"
            className={styles.btn}
            onClick={() => setIsSequencerOpen(true)}
            title="Open the drum step sequencer popup"
          >
            🥁 Open Step Sequencer{activeStepsCount > 0 ? ` (${activeStepsCount})` : ''}
          </button>
        </div>

        <p className={styles.modeHint}>
          {settings.sequencerPlaying
            ? 'Step sequencer is ON — playing pattern beats in time with tracks.'
            : 'Step sequencer is OFF — listening to this track\u2019s piano roll MIDI notes.'}
        </p>
      </div>

      <div className={styles.fieldRow}>
        <label htmlFor={`drum-kit-${effectId}`}>Kit:</label>
        <select
          id={`drum-kit-${effectId}`}
          value={settings.drumKitId ?? ''}
          onChange={(e) => updateSettings({ ...settings, drumKitId: e.target.value || undefined })}
          aria-label="Drum kit"
          title="Bundled sample kit for the drum lanes (Synthesized = DSP voices)"
        >
          <option value="">Synthesized</option>
          {BUNDLED_KIT_IDS.map((id) => (
            <option key={id} value={id}>{BUNDLED_KIT_LABELS[id] ?? id}</option>
          ))}
        </select>
      </div>

      {!settings.drumKitId && (
        <div className={styles.voicesSection}>
          <div className={styles.sectionTitle}>Synthesized Voices</div>
          {DRUM_VOICE_IDS.map((voice) => {
            const p = settings.drumParams[voice];
            return (
              <div key={voice} className={styles.voiceCard}>
                <div className={styles.voiceHeader}>
                  <span className={styles.voiceName}>{DRUM_LABELS[voice]}</span>
                  <button
                    type="button"
                    className={styles.padBtn}
                    onClick={() => auditionVoice(voice)}
                  >
                    Trigger
                  </button>
                </div>
                <div className={styles.sliders}>
                  <label className={styles.sliderField}>
                    <span>Tune ({p.tune > 0 ? `+${p.tune}` : p.tune} st)</span>
                    <input
                      type="range"
                      min={-24}
                      max={24}
                      step={1}
                      value={p.tune}
                      onChange={(e) => handleVoiceParam(voice, 'tune', Number(e.target.value))}
                    />
                  </label>
                  <label className={styles.sliderField}>
                    <span>Decay ({Math.round(p.decay * 1000)} ms)</span>
                    <input
                      type="range"
                      min={0.02}
                      max={2}
                      step={0.01}
                      value={p.decay}
                      onChange={(e) => handleVoiceParam(voice, 'decay', Number(e.target.value))}
                    />
                  </label>
                  <label className={styles.sliderField}>
                    <span>Tone ({Math.round(p.tone * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={p.tone}
                      onChange={(e) => handleVoiceParam(voice, 'tone', Number(e.target.value))}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {resolvedTrackId && isSequencerOpen && (
        <StepSequencer
          open={isSequencerOpen}
          onClose={() => setIsSequencerOpen(false)}
          trackId={resolvedTrackId}
          effectId={effectId}
          settings={settings}
          onChange={updateSettings}
        />
      )}
    </div>
  );
}
