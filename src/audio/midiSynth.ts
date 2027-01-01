// Instrument voices driven by track effects (baseSynth, monarc, fmSynth,
// drumMachine). Each enabled instrument effect on a track listens to that
// track's piano roll MIDI notes — except drumMachine when its step sequencer
// play button is turned on (in which case the step sequencer scheduler drives
// it in time with the tracks instead).
// Every voice routes into its effect's node in the track effects chain, so
// downstream effects, track volume/pan/mute/solo apply automatically.
// This module is deliberately free of engine imports (the engine calls into
// it); the audio context and destination resolver are passed in.
import {
  DEFAULT_MONARC_PARAMS,
  type DrumMachineSettings,
  type DrumVoiceId,
  type DrumVoiceParams,
  type EffectInstance,
  type MidiNote,
  type MonarcParams,
  type Track,
} from '../types/daw';
import { startWorkletVoice, type WorkletVoice } from './workletSynth';
import { MonarcEngine } from './monarcEngine';
import { DrumMachineEngine, pitchToDrumVoice } from './drumMachine';
import { getCachedKit, getKitLaneByPitch, indexKitLanes, loadDrumKit } from './drumKits';

export type InstrumentEffectInstance = Extract<
  EffectInstance,
  { type: 'baseSynth' | 'monarc' | 'fmSynth' | 'drumMachine' }
>;

export type EffectDestinationResolver = (trackId: string, effectId: string) => AudioNode | undefined;

const midiToFreq = (pitch: number): number => 440 * Math.pow(2, (pitch - 69) / 12);

// Release tail (seconds) applied after a voice's hold period ends.
const RELEASE_SECS = 0.08;

// How long a preview note rings when nothing else releases it (piano-roll
// click, key click). Without this the oscillator would sound forever.
const PREVIEW_HOLD_SECS = 1.5;

interface ActiveVoiceEntry {
  effectId: string;
  stop: () => void;
}

// Live voices keyed by caller-supplied key (playback key, or preview key + effectId)
// so note-off and per-effect voice cancellation release exactly the right voices.
const activeVoices = new Map<string, ActiveVoiceEntry>();

/**
 * Returns all enabled instrument effects on `track` that are currently
 * listening to piano roll MIDI notes. Drum machines with `sequencerPlaying`
 * enabled are excluded because they play from their own step sequencer instead.
 */
export function getListeningInstrumentEffects(track: Track): InstrumentEffectInstance[] {
  const result: InstrumentEffectInstance[] = [];
  for (const fx of track.effects ?? []) {
    if (!fx.settings.enabled) continue;
    if (fx.type === 'baseSynth' || fx.type === 'monarc' || fx.type === 'fmSynth') {
      result.push(fx);
    } else if (fx.type === 'drumMachine' && !fx.settings.sequencerPlaying) {
      result.push(fx);
    }
  }
  return result;
}

function startBaseVoice(
  ctx: AudioContext,
  destination: AudioNode,
  pitch: number,
  velocity: number,
  options: { when?: number; durationSecs?: number; gain?: number } = {},
): { stop: () => void } {
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = midiToFreq(pitch);
  const gain = ctx.createGain();
  const level = options.gain ?? 0.25;
  const peak = (velocity / 127) * level;
  const when = options.when ?? ctx.currentTime;
  const duration = options.durationSecs ?? PREVIEW_HOLD_SECS;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak), when + 0.01);
  gain.gain.setValueAtTime(Math.max(0.0001, peak), when + duration);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration + RELEASE_SECS);
  osc.connect(gain);
  gain.connect(destination);
  osc.start(when);
  osc.stop(when + duration + RELEASE_SECS + 0.02);
  return {
    stop: () => {
      try {
        gain.gain.cancelScheduledValues(ctx.currentTime);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + RELEASE_SECS);
        osc.stop(ctx.currentTime + RELEASE_SECS + 0.02);
      } catch {
        // already stopped naturally
      }
    },
  };
}

// One MonarcEngine per monarc effect instance (keyed by effectId).
const monarcEngines = new Map<string, MonarcEngine>();

function getMonarcEngine(
  ctx: AudioContext,
  effectId: string,
  destination: AudioNode,
  params?: Partial<MonarcParams>,
): MonarcEngine {
  let engine = monarcEngines.get(effectId);
  if (!engine) {
    engine = new MonarcEngine({ context: ctx, destination });
    monarcEngines.set(effectId, engine);
    const merged = { ...DEFAULT_MONARC_PARAMS, ...params };
    for (const [name, value] of Object.entries(merged)) {
      engine.setParam(name, value as number | OscillatorType);
    }
  }
  return engine;
}

/**
 * Push a Monarc parameter change to the effect's live engine so knob tweaks
 * are audible immediately.
 */
export function applyMonarcParam(
  ctx: AudioContext,
  effectId: string,
  destination: AudioNode,
  name: string,
  value: number | OscillatorType,
  params?: Partial<MonarcParams>,
): void {
  const engine = getMonarcEngine(ctx, effectId, destination, params);
  engine.setParam(name, value);
}

export function disposeMonarcEngine(effectId: string): void {
  monarcEngines.get(effectId)?.dispose();
  monarcEngines.delete(effectId);
}

// One DrumMachineEngine per drumMachine effect instance (keyed by effectId).
const drumEngines = new Map<string, DrumMachineEngine>();

function getDrumEngine(
  ctx: AudioContext,
  effectId: string,
  destination: AudioNode,
  drumParams?: Record<DrumVoiceId, DrumVoiceParams>,
): DrumMachineEngine {
  let engine = drumEngines.get(effectId);
  if (!engine) {
    engine = new DrumMachineEngine({ context: ctx, destination }, drumParams);
    drumEngines.set(effectId, engine);
  } else if (drumParams) {
    engine.setAllVoiceParams(drumParams);
  }
  return engine;
}

export function applyDrumVoiceParam(
  ctx: AudioContext,
  effectId: string,
  destination: AudioNode,
  voice: DrumVoiceId,
  name: keyof DrumVoiceParams,
  value: number,
  drumParams?: Record<DrumVoiceId, DrumVoiceParams>,
): void {
  const engine = getDrumEngine(ctx, effectId, destination, drumParams);
  engine.setVoiceParam(voice, name, value);
}

export function disposeDrumEngine(effectId: string): void {
  drumEngines.get(effectId)?.dispose();
  drumEngines.delete(effectId);
}

/**
 * Pre-warm a bundled sample kit so hits play without decode latency.
 */
export function preloadDrumKitById(ctx: AudioContext, kitId?: string): void {
  if (!kitId) return;
  const existing = getCachedKit(kitId);
  if (existing) {
    void existing.then((loaded) => indexKitLanes(loaded)).catch(() => undefined);
    return;
  }
  void loadDrumKit(ctx, kitId)
    .then((loaded) => indexKitLanes(loaded))
    .catch(() => undefined);
}

/**
 * Trigger a single drum hit (sample kit lane or synthesized voice) on a
 * specific Drum Machine effect instance. Used by the step sequencer scheduler,
 * the step sequencer pad audition, and MIDI piano roll playback.
 */
export function triggerDrumEffectHit(
  ctx: AudioContext,
  destination: AudioNode,
  effectId: string,
  settings: DrumMachineSettings,
  pitch: number,
  velocity: number,
  when?: number,
): void {
  const engine = getDrumEngine(ctx, effectId, destination, settings.drumParams);
  const kitId = settings.drumKitId;
  if (kitId) {
    const loaded = getCachedKit(kitId) ?? loadDrumKit(ctx, kitId);
    void loaded.then((l) => {
      const lane = getKitLaneByPitch(kitId, pitch);
      const buffer = lane ? l.buffers.get(lane.id) : undefined;
      if (lane && buffer) engine.triggerSample(lane, buffer, velocity / 127, when);
    }).catch(() => undefined);
    return;
  }
  const drumVoice = pitchToDrumVoice(pitch);
  if (drumVoice) {
    void engine.trigger(drumVoice, velocity / 127, when).catch(() => undefined);
  }
}

function startInstrumentVoice(
  ctx: AudioContext,
  destination: AudioNode,
  effect: InstrumentEffectInstance,
  pitch: number,
  velocity: number,
  options: { when?: number; durationSecs?: number } = {},
): { stop: () => void } {
  if (effect.type === 'baseSynth') {
    return startBaseVoice(ctx, destination, pitch, velocity, {
      ...options,
      gain: effect.settings.gain,
    });
  }

  if (effect.type === 'monarc') {
    const engine = getMonarcEngine(ctx, effect.id, destination, effect.settings.params);
    const holdSecs = options.durationSecs ?? PREVIEW_HOLD_SECS;
    const when = options.when ?? ctx.currentTime;
    const delayMs = Math.max(0, (when - ctx.currentTime) * 1000);
    const onTimer = window.setTimeout(() => engine.noteOn(pitch, velocity / 127), delayMs);
    const offTimer = window.setTimeout(() => engine.noteOff(pitch), delayMs + holdSecs * 1000);
    return {
      stop: () => {
        window.clearTimeout(onTimer);
        window.clearTimeout(offTimer);
        engine.noteOff(pitch);
      },
    };
  }

  if (effect.type === 'drumMachine') {
    const when = options.when;
    const delayMs = when !== undefined ? Math.max(0, (when - ctx.currentTime) * 1000) : 0;
    // For far-future MIDI notes, schedule triggering near `when` so stopping
    // playback or switching the drum machine to sequencer mode can cancel them.
    if (delayMs > 150) {
      let cancelled = false;
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        triggerDrumEffectHit(ctx, destination, effect.id, effect.settings, pitch, velocity, when);
      }, delayMs - 50);
      return {
        stop: () => {
          cancelled = true;
          window.clearTimeout(timer);
        },
      };
    }
    triggerDrumEffectHit(ctx, destination, effect.id, effect.settings, pitch, velocity, when);
    return { stop: () => undefined };
  }

  // FM synth worklet
  const holdSecs = options.durationSecs ?? PREVIEW_HOLD_SECS;
  let workletVoice: WorkletVoice | null = null;
  let stoppedEarly = false;
  void startWorkletVoice(ctx, destination, 'fm', { pitch, velocity }, {
    when: options.when,
    holdSecs,
  }).then((v) => {
    if (stoppedEarly) v.stop();
    else workletVoice = v;
  }).catch(() => undefined);
  return {
    stop: () => {
      stoppedEarly = true;
      workletVoice?.stop();
    },
  };
}

/**
 * Preview a single note immediately on all MIDI-listening instrument effects
 * attached to `track` (piano-roll click, computer-keyboard press).
 */
export function startTrackNotePreview(
  ctx: AudioContext,
  track: Track,
  resolveDestination: EffectDestinationResolver,
  note: Pick<MidiNote, 'pitch' | 'velocity'>,
  key: string,
): void {
  stopTrackNotePreview(key);
  const instruments = getListeningInstrumentEffects(track);
  for (const fx of instruments) {
    const dest = resolveDestination(track.id, fx.id);
    if (!dest) continue;
    const voice = startInstrumentVoice(ctx, dest, fx, note.pitch, note.velocity);
    activeVoices.set(`${key}::${fx.id}`, { effectId: fx.id, stop: voice.stop });
  }
}

/**
 * Release all preview voices started under `key`.
 */
export function stopTrackNotePreview(key: string): void {
  const prefix = `${key}::`;
  for (const [k, entry] of [...activeVoices.entries()]) {
    if (k === key || k.startsWith(prefix)) {
      activeVoices.delete(k);
      entry.stop();
    }
  }
}

export function stopAllNotePreviews(): void {
  for (const [key, entry] of [...activeVoices.entries()]) {
    activeVoices.delete(key);
    entry.stop();
  }
}

/**
 * Cancel all scheduled/active voices belonging to a specific instrument effect
 * instance (e.g. when bypassed, removed, or when a drum machine switches into
 * step sequencer mode).
 */
export function stopInstrumentEffectVoices(effectId: string): void {
  for (const [key, entry] of [...activeVoices.entries()]) {
    if (entry.effectId === effectId) {
      activeVoices.delete(key);
      entry.stop();
    }
  }
  monarcEngines.get(effectId)?.allNotesOff();
  drumEngines.get(effectId)?.allNotesOff();
}

/**
 * Collects all audible MIDI notes for `track` in timeline-beat coordinates:
 * both notes stored inside non-muted MIDI clips (offset by `clip.startBeat`
 * and clamped to `clip.durationBeats`) and any legacy track-level notes.
 */
export function collectTrackMidiNotes(track: Track, legacyNotes: MidiNote[]): MidiNote[] {
  const result: MidiNote[] = legacyNotes.filter((n) => n.trackId === track.id);
  for (const clip of track.clips) {
    if (clip.kind !== 'midi' || clip.muted || !clip.midiNotes?.length) continue;
    for (const n of clip.midiNotes) {
      if (n.startBeat >= clip.durationBeats) continue;
      const clippedDuration = Math.min(n.durationBeats, clip.durationBeats - n.startBeat);
      if (clippedDuration <= 0) continue;
      result.push({
        ...n,
        trackId: track.id,
        startBeat: clip.startBeat + n.startBeat,
        durationBeats: clippedDuration,
      });
    }
  }
  return result;
}

/**
 * Schedule remaining piano roll notes for a single instrument effect from
 * `playheadBeats` (used when toggling a drum machine back to piano roll mode
 * while transport is already playing).
 */
export function scheduleMidiForEffect(
  ctx: AudioContext,
  track: Track,
  effect: InstrumentEffectInstance,
  notes: MidiNote[],
  playheadBeats: number,
  bpm: number,
  destination: AudioNode,
): void {
  const now = ctx.currentTime;
  const beatsToSecs = 60 / bpm;
  const playheadSecs = playheadBeats * beatsToSecs;

  const trackNotes = collectTrackMidiNotes(track, notes)
    .sort((a, b) => a.startBeat - b.startBeat);

  if (effect.type === 'drumMachine' && effect.settings.drumKitId) {
    preloadDrumKitById(ctx, effect.settings.drumKitId);
  }

  for (const note of trackNotes) {
    const noteStartSecs = note.startBeat * beatsToSecs;
    const noteEndSecs = noteStartSecs + note.durationBeats * beatsToSecs;
    if (noteEndSecs <= playheadSecs) continue;

    const when = now + Math.max(0, noteStartSecs - playheadSecs);
    const duration = note.durationBeats * beatsToSecs - Math.max(0, playheadSecs - noteStartSecs);
    const voice = startInstrumentVoice(ctx, destination, effect, note.pitch, note.velocity, {
      when,
      durationSecs: duration,
    });
    const key = `playback-${effect.id}-${note.id}-${when}`;
    activeVoices.set(key, { effectId: effect.id, stop: voice.stop });
  }
}

/**
 * Schedule all notes of `tracks` that overlap the playhead window onto each
 * track's listening instrument effects. Notes that ended before the playhead
 * are skipped; notes are cut at their end.
 */
export function scheduleMidiPlayback(
  ctx: AudioContext,
  tracks: Track[],
  notes: MidiNote[],
  playheadBeats: number,
  bpm: number,
  resolveDestination: EffectDestinationResolver,
): void {
  const now = ctx.currentTime;
  const beatsToSecs = 60 / bpm;
  const playheadSecs = playheadBeats * beatsToSecs;

  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const listeningByTrack = new Map<string, InstrumentEffectInstance[]>();
  const allNotes: MidiNote[] = [];

  for (const track of tracks) {
    const listening = getListeningInstrumentEffects(track);
    if (listening.length > 0) {
      listeningByTrack.set(track.id, listening);
      for (const fx of listening) {
        if (fx.type === 'drumMachine' && fx.settings.drumKitId) {
          preloadDrumKitById(ctx, fx.settings.drumKitId);
        }
      }
      allNotes.push(...collectTrackMidiNotes(track, notes));
    }
  }

  // Sort by start so notes sound in timeline order (relevant for monophonic Monarc).
  const ordered = allNotes.sort((a, b) => a.startBeat - b.startBeat);

  for (const note of ordered) {
    const track = trackMap.get(note.trackId);
    if (!track) continue;
    const instruments = listeningByTrack.get(track.id);
    if (!instruments || instruments.length === 0) continue;

    const noteStartSecs = note.startBeat * beatsToSecs;
    const noteEndSecs = noteStartSecs + note.durationBeats * beatsToSecs;
    if (noteEndSecs <= playheadSecs) continue;

    const when = now + Math.max(0, noteStartSecs - playheadSecs);
    const duration = note.durationBeats * beatsToSecs - Math.max(0, playheadSecs - noteStartSecs);

    for (const fx of instruments) {
      const destination = resolveDestination(track.id, fx.id);
      if (!destination) continue;
      const voice = startInstrumentVoice(ctx, destination, fx, note.pitch, note.velocity, {
        when,
        durationSecs: duration,
      });
      const key = `playback-${fx.id}-${note.id}-${when}`;
      activeVoices.set(key, { effectId: fx.id, stop: voice.stop });
    }
  }
}

/**
 * Render MIDI notes into an OfflineAudioContext (WAV export).
 * Only 'baseSynth' and 'fmSynth' voices are supported here; 'monarc' and
 * 'drumMachine' (stateful engines that need the live context) are skipped.
 */
export function renderMidiToOfflineContext(
  offlineCtx: OfflineAudioContext,
  tracks: Track[],
  notes: MidiNote[],
  bpm: number,
  masterGain: AudioNode,
): void {
  const beatsToSecs = 60 / bpm;
  const chains = new Map<string, { gain: GainNode; panner: StereoPannerNode }>();
  const hasSoloed = tracks.some((t) => t.soloed);
  const allNotes = tracks.flatMap((track) => collectTrackMidiNotes(track, notes));

  for (const note of allNotes) {
    const track = tracks.find((t) => t.id === note.trackId);
    if (!track) continue;
    if (track.muted || (hasSoloed && !track.soloed)) continue;
    const offlineSynths = getListeningInstrumentEffects(track).filter(
      (fx): fx is Extract<InstrumentEffectInstance, { type: 'baseSynth' | 'fmSynth' }> =>
        fx.type === 'baseSynth' || fx.type === 'fmSynth',
    );
    if (offlineSynths.length === 0) continue;

    let chain = chains.get(track.id);
    if (!chain) {
      const gain = offlineCtx.createGain();
      gain.gain.value = track.volume;
      const panner = offlineCtx.createStereoPanner();
      panner.pan.value = track.pan;
      gain.connect(panner);
      panner.connect(masterGain);
      chain = { gain, panner };
      chains.set(track.id, chain);
    }

    const when = note.startBeat * beatsToSecs;
    const durationSecs = note.durationBeats * beatsToSecs;
    for (const fx of offlineSynths) {
      if (fx.type === 'fmSynth') {
        void startWorkletVoice(offlineCtx as unknown as AudioContext, chain.gain, 'fm', {
          pitch: note.pitch,
          velocity: note.velocity,
        }, { when, holdSecs: durationSecs }).catch(() => undefined);
      } else {
        startBaseVoice(offlineCtx as unknown as AudioContext, chain.gain, note.pitch, note.velocity, {
          when,
          durationSecs,
          gain: fx.settings.gain,
        });
      }
    }
  }
}

export function stopAllMidiVoices(): void {
  stopAllNotePreviews();
  for (const engine of monarcEngines.values()) engine.allNotesOff();
  for (const engine of drumEngines.values()) engine.allNotesOff();
}
