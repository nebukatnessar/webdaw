import { useCallback, useEffect, useId, useRef } from 'react';
import styles from './StepSequencer.module.css';
import type { DrumMachineSettings, DrumSequencerPattern, StepCount } from '../../types/daw';
import { useTransportStore } from '../../store/transportStore';
import { useTrackStore } from '../../store/trackStore';
import * as engine from '../../audio/engine';
import { preloadDrumKitById, triggerDrumEffectHit } from '../../audio/midiSynth';
import { BUNDLED_KIT_IDS, BUNDLED_KIT_LABELS } from '../../audio/drumKits';

// Step sequencer popup owned by a Drum Machine effect instance.
// Edits the drum machine's own looping step pattern (16/32/64 sixteenth-note
// steps). When the drum machine's Step Sequencer play button is ON, these
// beats play in time with all tracks; when OFF, the drum machine listens to
// the track's piano roll instead.

const STEP_OPTIONS: readonly StepCount[] = [16, 32, 64];
const STEPS_PER_BEAT = 4; // 16th-note steps
const LANE_PITCHES = [36, 38, 40, 42, 46, 45]; // kick, snare, clap, closed hat, open hat, tom (GM)
const LANE_LABELS = ['Kick', 'Snare', 'Clap', 'Hat', 'Open', 'Tom'];
const LANE_COLORS = ['#f87171', '#fbbf24', '#a78bfa', '#67e8f9', '#34d399', '#f472b6'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface StepSequencerProps {
  open: boolean;
  onClose: () => void;
  trackId: string;
  effectId: string;
  settings: DrumMachineSettings;
  onChange: (next: DrumMachineSettings) => void;
}

export default function StepSequencer({
  open,
  onClose,
  trackId,
  effectId,
  settings,
  onChange,
}: StepSequencerProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ pitch: number } | null>(null);

  const isPlaying = useTransportStore((s) => s.isPlaying);
  const playheadBeats = useTransportStore((s) => s.playheadBeats);
  const bpm = useTransportStore((s) => s.bpm);
  const play = useTransportStore((s) => s.play);
  const pause = useTransportStore((s) => s.pause);

  // Open/close the native <dialog> top-layer modal cleanly
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Progressive-enhancement fallback for closedby="any" where not natively supported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => { pressedOutside = isOutside(e); };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Preload kit when open or kit changes
  useEffect(() => {
    if (!open || !settings.drumKitId) return;
    preloadDrumKitById(engine.getAudioContext(), settings.drumKitId);
  }, [open, settings.drumKitId]);

  const preview = useCallback((pitch: number, velocity = 100) => {
    const dest = engine.getInstrumentDestination(trackId, effectId);
    if (!dest) return;
    void engine.resumeContext();
    triggerDrumEffectHit(engine.getAudioContext(), dest, effectId, settings, pitch, velocity);
  }, [trackId, effectId, settings]);

  const updatePattern = useCallback((updater: (prev: DrumSequencerPattern) => DrumSequencerPattern) => {
    onChange({
      ...settings,
      pattern: updater(settings.pattern),
    });
  }, [settings, onChange]);

  const toggleStep = useCallback((pitch: number, step: number, accent: boolean) => {
    const existing = settings.pattern[pitch]?.[step];
    updatePattern((prev) => {
      const next: DrumSequencerPattern = { ...prev };
      const lane = { ...(next[pitch] ?? {}) };
      if (existing) {
        delete lane[step];
      } else {
        lane[step] = accent ? 127 : 100;
      }
      if (Object.keys(lane).length === 0) {
        delete next[pitch];
      } else {
        next[pitch] = lane;
      }
      return next;
    });
    if (!existing) {
      preview(pitch, accent ? 127 : 100);
    }
  }, [settings.pattern, updatePattern, preview]);

  const setStepVelocity = useCallback((pitch: number, step: number, velocity: number) => {
    updatePattern((prev) => ({
      ...prev,
      [pitch]: {
        ...(prev[pitch] ?? {}),
        [step]: clamp(Math.round(velocity), 1, 127),
      },
    }));
  }, [updatePattern]);

  const onStepPointerDown = useCallback((e: React.PointerEvent, pitch: number, step: number) => {
    e.preventDefault();
    gridRef.current?.focus();
    toggleStep(pitch, step, e.shiftKey);
    dragState.current = { pitch };
  }, [toggleStep]);

  const onStepPointerEnter = useCallback((e: React.PointerEvent, pitch: number, step: number, cellTop: number, cellHeight: number) => {
    if (!dragState.current || e.buttons !== 1) return;
    if (!settings.pattern[pitch]?.[step]) return;
    const rel = clamp((e.clientY - cellTop) / cellHeight, 0, 1);
    setStepVelocity(pitch, step, 40 + rel * 87);
  }, [settings.pattern, setStepVelocity]);

  // Keyboard: 1-6 toggles lanes at the playhead step, arrows nudge the playhead.
  useEffect(() => {
    const el = gridRef.current;
    if (!el || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const laneIdx = ['1', '2', '3', '4', '5', '6'].indexOf(e.key);
      if (laneIdx !== -1) {
        const step = clamp(Math.floor(playheadBeats * STEPS_PER_BEAT) % settings.stepCount, 0, settings.stepCount - 1);
        toggleStep(LANE_PITCHES[laneIdx], step, e.shiftKey);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const delta = (e.key === 'ArrowRight' ? 1 : -1) / STEPS_PER_BEAT;
        useTransportStore.getState().setPlayheadBeats(Math.max(0, playheadBeats + delta));
        e.preventDefault();
      }
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [open, playheadBeats, settings.stepCount, toggleStep]);

  const handleToggleTransport = () => {
    if (isPlaying) {
      engine.stopAllSources();
      pause();
      return;
    }
    void engine.resumeContext().then(() => {
      engine.startPlaybackAt(useTrackStore.getState().tracks, playheadBeats, bpm);
      play();
    });
  };

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  };

  const playheadStep = isPlaying && settings.sequencerPlaying
    ? ((Math.floor(playheadBeats * STEPS_PER_BEAT) % settings.stepCount) + settings.stepCount) % settings.stepCount
    : null;

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 id={titleId} className={styles.title}>Step Sequencer</h1>
          <span className={`${styles.modeBadge} ${settings.sequencerPlaying ? styles.modeBadgeActive : ''}`}>
            {settings.sequencerPlaying ? 'Sequencer ON — Synced to Tracks' : 'Sequencer OFF — Listening to Piano Roll'}
          </span>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={() => dialogRef.current?.close()}
          aria-label="Close step sequencer"
        >
          ✕
        </button>
      </div>

      <div className={styles.toolbar}>
        <button
          type="button"
          className={`${styles.btn} ${settings.sequencerPlaying ? styles.btnActive : ''}`}
          aria-label="Play step sequencer"
          aria-pressed={settings.sequencerPlaying}
          title="When on, plays step sequencer beats in time with tracks; when off, listens to the piano roll"
          onClick={() => onChange({ ...settings, sequencerPlaying: !settings.sequencerPlaying })}
          autoFocus
        >
          {settings.sequencerPlaying ? '■ Sequencer On' : '▶ Play Sequencer'}
        </button>

        <button
          type="button"
          className={`${styles.btn} ${isPlaying ? styles.btnActive : ''}`}
          aria-label={isPlaying ? 'Pause transport' : 'Play transport'}
          title="Start or pause project playback (Space)"
          onClick={handleToggleTransport}
        >
          {isPlaying ? '⏸ Pause' : '▶ Transport'}
        </button>

        <select
          value={settings.stepCount}
          onChange={(e) => onChange({ ...settings, stepCount: Number(e.target.value) as StepCount })}
          aria-label="Step count"
          title="Steps per pattern"
        >
          {STEP_OPTIONS.map((n) => (
            <option key={n} value={n}>{n} steps</option>
          ))}
        </select>

        <span>Kit:</span>
        <select
          value={settings.drumKitId ?? ''}
          onChange={(e) => onChange({ ...settings, drumKitId: e.target.value || undefined })}
          aria-label="Drum kit"
          title="Bundled sample kit for the drum lanes (Synthesized = DSP voices)"
        >
          <option value="">Synthesized</option>
          {BUNDLED_KIT_IDS.map((id) => (
            <option key={id} value={id}>{BUNDLED_KIT_LABELS[id] ?? id}</option>
          ))}
        </select>

        <button
          type="button"
          className={styles.btn}
          onClick={() => onChange({ ...settings, pattern: {} })}
          title="Clear all steps in this pattern"
        >
          Clear
        </button>

        <span className={styles.hint}>
          Click steps · Shift-click = accent · drag lit steps for velocity · keys 1-6 toggle
        </span>
      </div>

      <div
        className={styles.grid}
        ref={gridRef}
        tabIndex={0}
        role="grid"
        aria-label="Drum step sequencer"
        onPointerUp={() => { dragState.current = null; }}
        onPointerLeave={() => { dragState.current = null; }}
      >
        {LANE_PITCHES.map((pitch, laneIdx) => {
          const lane = settings.pattern[pitch] ?? {};
          return (
            <div className={styles.row} key={pitch} role="row">
              <button
                type="button"
                className={styles.laneLabel}
                style={{ color: LANE_COLORS[laneIdx] }}
                onClick={() => preview(pitch, 110)}
                title={`Audition ${LANE_LABELS[laneIdx]}`}
              >
                {LANE_LABELS[laneIdx]}
              </button>
              <div className={styles.steps}>
                {Array.from({ length: settings.stepCount }, (_, step) => {
                  const velocity = lane[step];
                  const isOn = velocity !== undefined && velocity > 0;
                  const isPlayhead = playheadStep === step;
                  const isBar = step % 4 === 0;
                  const cls = [
                    styles.step,
                    isOn ? styles.on : '',
                    isOn && velocity >= 120 ? styles.accent : '',
                    isPlayhead ? styles.playhead : '',
                    isBar ? styles.bar : '',
                  ].filter(Boolean).join(' ');
                  return (
                    <div
                      key={step}
                      className={cls}
                      style={isOn ? { background: LANE_COLORS[laneIdx], height: `${30 + (velocity / 127) * 70}%` } : undefined}
                      role="gridcell"
                      aria-selected={isOn}
                      aria-label={`${LANE_LABELS[laneIdx]} step ${step + 1}${isOn ? `, velocity ${velocity}` : ''}`}
                      onPointerDown={(e) => onStepPointerDown(e, pitch, step)}
                      onPointerEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        onStepPointerEnter(e, pitch, step, rect.top, rect.height);
                      }}
                      onDoubleClick={() => preview(pitch, 110)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </dialog>
  );
}
