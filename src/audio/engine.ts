import type { EffectInstance, EffectType, MasterEffects, Track } from '../types/daw';
import { getAudibleClips } from './takes';
import { cacheBuffer } from './bufferCache';
import useTrackStore from '../store/trackStore';
import type { TrackState } from '../store/trackStore';
import { useTransportStore } from '../store/transportStore';
import { rmsFromAnalyser } from './meterUtils';
import {
  getOrCreateCompressorNode,
  cleanupCompressorNode,
} from './compressor';
import {
  getOrCreateGateNode,
  cleanupGateNode,
  ensureGateWorkletRegistered,
} from './gate';
import {
  getOrCreateEQNode,
  cleanupEQNode,
} from './eq';
import {
  getOrCreateReverbNode,
  cleanupReverbNode,
  loadBundledIRs,
} from './reverb';
import {
  getOrCreateDelayNode,
  cleanupDelayNode,
} from './delay';
import {
  getOrCreateNamNode,
  cleanupNamNode,
} from './nam';
import { isInstrumentEffect } from './effects';
import { scheduleClipGainEnvelope } from './clip';
import {
  disposeDrumEngine,
  disposeMonarcEngine,
  preloadDrumKitById,
  scheduleMidiForEffect,
  scheduleMidiPlayback,
  stopAllMidiVoices,
  stopInstrumentEffectVoices,
  triggerDrumEffectHit,
} from './midiSynth';
import { useMidiStore } from '../store/midiStore';

let audioCtx: AudioContext | null = null;
const bufferMap = new Map<string, AudioBuffer>();
const activeSources: AudioBufferSourceNode[] = [];
// Per-clip gain nodes for sources currently scheduled, keyed by clip id, so
// clip mute, clip gain, and fade changes apply live to already-playing
// sources by rebuilding the remaining gain envelope.
interface ActiveClipSource {
  node: GainNode;
  startCtxTime: number;
  endCtxTime: number;
  bpm: number;
  startPosSecs: number; // clip-local position where this window starts
}
const activeClipGainNodes = new Map<string, ActiveClipSource[]>();

// Single persistent master gain node that every track routes through
// before reaching the speakers, so there's one final volume stage for the
// whole mix (matching a DAW's master fader) instead of each track going
// straight to destination.
let masterGainNode: GainNode | null = null;
let masterAnalyserL: AnalyserNode | null = null;
let masterAnalyserR: AnalyserNode | null = null;
// Splitter tapping the master signal for the L/R VU meters. applyMasterEffects
// reconnects it to the end of the master insert chain so the meters reflect
// the post-insert signal that actually reaches the speakers.
let masterSplitterNode: ChannelSplitterNode | null = null;

function getMasterGainNode(ctx: AudioContext): GainNode {
  if (!masterGainNode) {
    masterGainNode = ctx.createGain();
    masterGainNode.connect(ctx.destination);

    // Tap the post-fader signal for the L/R VU meters, split into
    // per-channel analysers. This runs alongside the destination
    // connection, not in place of it.
    const splitter = ctx.createChannelSplitter(2);
    masterSplitterNode = splitter;
    masterAnalyserL = ctx.createAnalyser();
    masterAnalyserR = ctx.createAnalyser();
    masterAnalyserL.fftSize = 512;
    masterAnalyserR.fftSize = 512;
    masterGainNode.connect(splitter);
    splitter.connect(masterAnalyserL, 0);
    splitter.connect(masterAnalyserR, 1);
  }
  return masterGainNode;
}

export function setMasterVolume(volume: number): void {
  getMasterGainNode(getAudioContext()).gain.value = volume;
}

// Key under which the master chain's effect nodes are stored in the shared
// per-id effect node maps. Track ids are timestamps, so this never collides
// with a real track (and the cleanup loop in updateLiveTrackParams only
// touches ids present in the trackNodes map, leaving these alone).
const MASTER_FX_NODE_KEY = '__master__';

// Persistent unity gain pass-through / summing nodes for instrument effects,
// keyed by effectId. Instrument engines output into this node so downstream
// effects in the track rack (EQ, Reverb, Delay, etc.) process their audio.
const instrumentNodes = new Map<string, GainNode>();

function getOrCreateInstrumentNode(ctx: AudioContext, effectId: string): GainNode {
  let node = instrumentNodes.get(effectId);
  if (!node) {
    node = ctx.createGain();
    instrumentNodes.set(effectId, node);
  }
  return node;
}

function cleanupInstrumentNode(effectId: string): void {
  const node = instrumentNodes.get(effectId);
  if (node) {
    try {
      node.disconnect();
    } catch {
      // already disconnected
    }
    instrumentNodes.delete(effectId);
  }
}

// Tracks active effect instances per channel (trackId or MASTER_FX_NODE_KEY)
// so removed instances can be disconnected and disposed cleanly.
interface LiveEffectEntry {
  id: string;
  type: EffectType;
  output?: AudioNode;
}
const liveChannelEffects = new Map<string, LiveEffectEntry[]>();

function cleanupEffectInstanceNode(type: EffectType, effectId: string): void {
  switch (type) {
    case 'gate':
      cleanupGateNode(effectId);
      break;
    case 'nam':
      cleanupNamNode(effectId);
      break;
    case 'eq':
      cleanupEQNode(effectId);
      break;
    case 'compressor':
      cleanupCompressorNode(effectId);
      break;
    case 'delay':
      cleanupDelayNode(effectId);
      break;
    case 'reverb':
      cleanupReverbNode(effectId);
      break;
    case 'baseSynth':
    case 'fmSynth':
      stopInstrumentEffectVoices(effectId);
      cleanupInstrumentNode(effectId);
      break;
    case 'monarc':
      stopInstrumentEffectVoices(effectId);
      disposeMonarcEngine(effectId);
      cleanupInstrumentNode(effectId);
      break;
    case 'drumMachine':
      stopInstrumentEffectVoices(effectId);
      disposeDrumEngine(effectId);
      cleanupInstrumentNode(effectId);
      nextStepByEffectId.delete(effectId);
      prevDrumSequencerPlaying.delete(effectId);
      break;
  }
}

function connectEffectsChain(
  ctx: AudioContext,
  channelKey: string,
  inputNode: AudioNode,
  effects: EffectInstance[],
): AudioNode {
  const prevEffects = liveChannelEffects.get(channelKey) ?? [];
  const nextIds = new Set(effects.map((e) => e.id));
  for (const prev of prevEffects) {
    if (prev.output) {
      try {
        prev.output.disconnect();
      } catch {
        // already disconnected
      }
    }
    if (!nextIds.has(prev.id)) {
      cleanupEffectInstanceNode(prev.type, prev.id);
    }
  }

  let currentNode: AudioNode = inputNode;
  const nextLiveEntries: LiveEffectEntry[] = [];

  for (const effect of effects) {
    if (!effect.settings.enabled) {
      if (isInstrumentEffect(effect.type)) {
        stopInstrumentEffectVoices(effect.id);
        if (effect.type === 'drumMachine') {
          nextStepByEffectId.delete(effect.id);
        }
      }
      nextLiveEntries.push({ id: effect.id, type: effect.type });
      continue;
    }

    if (isInstrumentEffect(effect.type)) {
      const node = getOrCreateInstrumentNode(ctx, effect.id);
      if (effect.type === 'drumMachine' && effect.settings.drumKitId) {
        preloadDrumKitById(ctx, effect.settings.drumKitId);
      }
      currentNode.connect(node);
      currentNode = node;
      nextLiveEntries.push({ id: effect.id, type: effect.type, output: node });
      continue;
    }

    try {
      let chain: { input: AudioNode; output: AudioNode };
      switch (effect.type) {
        case 'gate':
          chain = getOrCreateGateNode(ctx, effect.id, effect.settings);
          break;
        case 'nam':
          chain = getOrCreateNamNode(ctx, effect.id, effect.settings);
          break;
        case 'eq':
          chain = getOrCreateEQNode(ctx, effect.id, effect.settings);
          break;
        case 'compressor':
          chain = getOrCreateCompressorNode(ctx, effect.id, effect.settings);
          break;
        case 'delay':
          chain = getOrCreateDelayNode(ctx, effect.id, effect.settings);
          break;
        case 'reverb':
          chain = getOrCreateReverbNode(ctx, effect.id, effect.settings);
          break;
      }
      currentNode.connect(chain.input);
      currentNode = chain.output;
      nextLiveEntries.push({ id: effect.id, type: effect.type, output: chain.output });
    } catch (err) {
      console.warn(`[audio] Failed to attach ${effect.type} effect (${effect.id}), skipping:`, err);
      nextLiveEntries.push({ id: effect.id, type: effect.type });
    }
  }

  liveChannelEffects.set(channelKey, nextLiveEntries);
  return currentNode;
}

/**
 * Rebuilds the master insert chain live in the user-configured order,
 * skipping bypassed effects. The master gain node is never recreated; only
 * its connections are rewired, so ongoing playback is not interrupted.
 * The VU meter splitter is re-tapped at the end of the chain so the meters
 * show the post-insert signal.
 */
export function applyMasterEffects(masterEffects: MasterEffects): void {
  const ctx = getAudioContext();
  const master = getMasterGainNode(ctx);
  if (!masterSplitterNode) return;

  master.disconnect();

  const tailNode = connectEffectsChain(ctx, MASTER_FX_NODE_KEY, master, masterEffects);
  tailNode.connect(ctx.destination);
  tailNode.connect(masterSplitterNode);
}

/**
 * Instantaneous RMS level (0-1) of the master bus, per channel - meant to
 * be polled on a rAF loop to drive a VU meter. Returns zeros until the
 * master node has been created (e.g. before anything has ever played).
 */
export function getMasterLevels(): { left: number; right: number } {
  if (!masterAnalyserL || !masterAnalyserR) return { left: 0, right: 0 };
  return { left: rmsFromAnalyser(masterAnalyserL), right: rmsFromAnalyser(masterAnalyserR) };
}

// One persistent input -> [effects chain] -> gain(volume/mute/solo) -> panner
// pipeline per track, reused across the whole session so volume/pan/mute/solo
// and effect changes apply live to ongoing clips, synths, and drum machines.
const trackNodes = new Map<string, { inputNode: GainNode; gainNode: GainNode; panner: StereoPannerNode }>();

// Per-track analyser tapping each track's post-fader, post-pan signal (the
// same point its audio reaches the master bus), for a per-track VU meter in
// the track header list - separate from the trackNodes map since it's purely
// a metering tap, not part of the audio path itself.
const trackAnalysers = new Map<string, AnalyserNode>();

function getOrCreateTrackNodes(ctx: AudioContext, trackId: string) {
  let nodes = trackNodes.get(trackId);
  if (!nodes) {
    const inputNode = ctx.createGain();
    const gainNode = ctx.createGain();
    const panner = ctx.createStereoPanner();
    inputNode.connect(gainNode);
    gainNode.connect(panner);
    panner.connect(getMasterGainNode(ctx));

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    panner.connect(analyser);
    trackAnalysers.set(trackId, analyser);

    nodes = { inputNode, gainNode, panner };
    trackNodes.set(trackId, nodes);
  }
  return nodes;
}

/**
 * The per-track input node before the track's effects chain and fader.
 */
export function getTrackDestination(trackId: string): AudioNode | undefined {
  return trackNodes.get(trackId)?.inputNode;
}

/**
 * Destination node for a specific instrument effect instance on a track.
 * Routes into that effect's position in the track's effects chain (so
 * downstream effects + track volume/pan/mute/solo all apply).
 */
export function getInstrumentDestination(trackId: string, effectId: string): AudioNode | undefined {
  return instrumentNodes.get(effectId) ?? trackNodes.get(trackId)?.inputNode;
}

/**
 * Instantaneous RMS level (0-1) of a track's post-fader signal - meant to be
 * polled on a rAF loop to drive that track's VU meter. Returns 0 until the
 * track's nodes have been created (e.g. before it's ever been part of a
 * schedulePlayback/updateLiveTrackParams call).
 */
export function getTrackLevel(trackId: string): number {
  const analyser = trackAnalysers.get(trackId);
  return analyser ? rmsFromAnalyser(analyser) : 0;
}

// Tracks each drum machine's last known sequencerPlaying state so live mode
// switches during playback seamlessly swap between step sequencer and piano roll.
const prevDrumSequencerPlaying = new Map<string, boolean>();

function syncDrumSequencerModeTransitions(tracks: Track[]): void {
  const ctx = getAudioContext();
  for (const track of tracks) {
    for (const fx of track.effects ?? []) {
      if (fx.type !== 'drumMachine') continue;
      const prev = prevDrumSequencerPlaying.get(fx.id);
      const next = fx.settings.sequencerPlaying;
      prevDrumSequencerPlaying.set(fx.id, next);

      if (!isPlaybackRunning || prev === undefined || prev === next) continue;

      if (next) {
        // Switched to Step Sequencer mode mid-playback: cancel queued piano roll notes
        // and let the lookahead loop pick up on the next 16th-note boundary.
        stopInstrumentEffectVoices(fx.id);
      } else {
        // Switched back to Piano Roll mode mid-playback: stop sequencer stepping
        // and schedule remaining piano roll notes from the current playhead.
        nextStepByEffectId.delete(fx.id);
        if (fx.settings.enabled) {
          const dest = getInstrumentDestination(track.id, fx.id);
          if (dest) {
            const bpm = useTransportStore.getState().bpm;
            const currentBeats = computePlayheadBeats(bpm);
            scheduleMidiForEffect(
              ctx,
              track,
              fx,
              useMidiStore.getState().notes,
              currentBeats,
              bpm,
              dest,
            );
          }
        }
      }
    }
  }
}

/**
 * Applies each track's volume/pan/mute/solo to its persistent audio node,
 * live - this runs on every track change (not just at playback start), so
 * dragging a slider or toggling mute/solo while something is already
 * playing takes effect immediately. Solo silences every non-soloed track.
 * Also updates effects and instrument routing for each track.
 */
export function updateLiveTrackParams(tracks: Track[]): void {
  const ctx = getAudioContext();

  const currentIds = new Set(tracks.map((t) => t.id));
  for (const [id, nodes] of trackNodes) {
    if (!currentIds.has(id)) {
      nodes.inputNode.disconnect();
      nodes.gainNode.disconnect();
      nodes.panner.disconnect();
      trackNodes.delete(id);
      trackAnalysers.get(id)?.disconnect();
      trackAnalysers.delete(id);
      const prevEffects = liveChannelEffects.get(id) ?? [];
      for (const prev of prevEffects) {
        cleanupEffectInstanceNode(prev.type, prev.id);
      }
      liveChannelEffects.delete(id);
    }
  }

  const hasSoloed = tracks.some((t) => t.soloed);

  for (const track of tracks) {
    const { inputNode, gainNode, panner } = getOrCreateTrackNodes(ctx, track.id);
    const audible = hasSoloed ? track.soloed : !track.muted;
    gainNode.gain.value = audible ? track.volume : 0;
    panner.pan.value = track.pan;

    // Disconnect track input and rebuild its effect chain into track fader (gainNode)
    inputNode.disconnect();

    const tailNode = connectEffectsChain(ctx, track.id, inputNode, track.effects ?? []);

    tailNode.connect(gainNode);
  }

  syncDrumSequencerModeTransitions(tracks);
}

/**
 * Re-applies clip-level mute, gain, and fades to sources that are already
 * playing (or scheduled), so toggling M or dragging a fade during playback
 * takes effect live - the same way track mute/solo does - without
 * re-scheduling anything. The envelope from now on is rebuilt, so an
 * ongoing fade continues smoothly from its current value.
 */
function applyLiveClipGain(tracks: Track[]): void {
  if (activeClipGainNodes.size === 0) return;
  const ctx = getAudioContext();
  for (const track of tracks) {
    for (const clip of getAudibleClips(track.clips)) {
      const sources = activeClipGainNodes.get(clip.id);
      if (!sources) continue;
      for (const source of sources) {
        const now = ctx.currentTime;
        if (now >= source.endCtxTime) continue;
        source.node.gain.cancelScheduledValues(now);
        if (now < source.startCtxTime) {
          scheduleClipGainEnvelope(source.node.gain, clip, source.startCtxTime, source.endCtxTime, source.bpm, source.startPosSecs);
        } else {
          scheduleClipGainEnvelope(source.node.gain, clip, now, source.endCtxTime, source.bpm, source.startPosSecs + (now - source.startCtxTime));
        }
      }
    }
  }
}

useTrackStore.subscribe((state: TrackState) => {
  updateLiveTrackParams(state.tracks);
  applyLiveClipGain(state.tracks);
});

// Track the last-applied master effect settings so the insert chain is only
// rebuilt when they actually change, not on every transport store update
// (the playhead position updates on every animation frame).
let lastAppliedMasterEffects: MasterEffects | null = null;

useTransportStore.subscribe((state) => {
  if (state.masterEffects === lastAppliedMasterEffects) return;
  lastAppliedMasterEffects = state.masterEffects;
  applyMasterEffects(state.masterEffects);
});

export function getAudioContext(): AudioContext {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    void loadBundledIRs(audioCtx);
    void ensureGateWorkletRegistered(audioCtx);
  }
  return audioCtx;
}

export async function resumeContext(): Promise<void> {
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
}

export function storeBuffer(id: string, buffer: AudioBuffer): void {
  bufferMap.set(id, buffer);
  // Durably cache it so it survives a page refresh even without re-picking
  // a folder (see restoreLastOpenedProject in projectStore.ts).
  void cacheBuffer(id, buffer);
}

export function getBuffer(id: string): AudioBuffer | undefined {
  return bufferMap.get(id);
}

export function getBufferMap(): Map<string, AudioBuffer> {
  return new Map(bufferMap);
}

export function clearAllBuffers(): void {
  bufferMap.clear();
}

export async function decodeFile(file: File): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const arrayBuffer = await file.arrayBuffer();
  return ctx.decodeAudioData(arrayBuffer);
}

/**
 * Schedule all clips in the given tracks to play from the current playhead
 * position. Each clip is scheduled against the AudioContext timeline so that
 * even sub-millisecond accuracy is maintained.
 */
export function schedulePlayback(
  tracks: Track[],
  playheadBeats: number,
  bpm: number,
): void {
  const ctx = getAudioContext();
  const now = ctx.currentTime;
  const beatsToSecs = 60 / bpm;

  // Make sure every track has an up-to-date persistent node before
  // scheduling - audibility (mute/solo) is enforced by that node's live
  // gain value, not by skipping scheduling, so toggling mute/solo later
  // affects sources that are already playing.
  updateLiveTrackParams(tracks);

  for (const track of tracks) {
    const { inputNode } = getOrCreateTrackNodes(ctx, track.id);

    for (const clip of track.clips) {
      if (!clip.audioBufferId) continue;
      const buffer = bufferMap.get(clip.audioBufferId);
      if (!buffer) continue;

      // All timing computed in seconds to avoid BPM drift issues
      const clipStartSecs = clip.startBeat * beatsToSecs;
      const playheadSecs = playheadBeats * beatsToSecs;
      const clipEndSecs = clipStartSecs + clip.durationBeats * beatsToSecs;

      if (clipEndSecs <= playheadSecs) continue; // already ended

      // Calculate buffer offset in seconds
      const bufferOffsetSecs = (clip.bufferOffsetBeats ?? 0) * beatsToSecs;
      
      // Calculate the offset within the buffer to start playback
      const offset = bufferOffsetSecs + Math.max(0, playheadSecs - clipStartSecs);
      
      // Calculate when to start playback
      const when = now + Math.max(0, clipStartSecs - playheadSecs);
      
      // Calculate duration of playback, clamped to the clip's window
      const duration = Math.min(
        buffer.duration - bufferOffsetSecs,
        clip.durationBeats * beatsToSecs - Math.max(0, playheadSecs - clipStartSecs)
      );

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      // Per-clip gain stage: source -> clipGainNode -> inputNode, so clip
      // gain, mute, and fades all multiply before track effects and fader.
      const clipGainNode = ctx.createGain();
      const endCtxTime = when + duration;
      const startPosSecs = Math.max(0, playheadSecs - clipStartSecs);
      scheduleClipGainEnvelope(clipGainNode.gain, clip, when, endCtxTime, bpm, startPosSecs);
      source.connect(clipGainNode);
      clipGainNode.connect(inputNode);
      source.start(when, offset, duration);

      const clipSources = activeClipGainNodes.get(clip.id) ?? [];
      clipSources.push({ node: clipGainNode, startCtxTime: when, endCtxTime, bpm, startPosSecs });
      activeClipGainNodes.set(clip.id, clipSources);

      activeSources.push(source);
      source.onended = () => {
        const idx = activeSources.indexOf(source);
        if (idx !== -1) activeSources.splice(idx, 1);
        const sources = activeClipGainNodes.get(clip.id);
        if (sources) {
          const nodeIdx = sources.findIndex((entry) => entry.node === clipGainNode);
          if (nodeIdx !== -1) sources.splice(nodeIdx, 1);
          if (sources.length === 0) activeClipGainNodes.delete(clip.id);
        }
      };
    }
  }

  // MIDI notes share the same beat clock and per-effect instrument nodes, so
  // they are scheduled right after the audio clips and stay in sync with them.
  scheduleMidiPlayback(ctx, tracks, useMidiStore.getState().notes, playheadBeats, bpm, (trackId, effectId) => {
    return getInstrumentDestination(trackId, effectId);
  });
}

// Lookahead scheduler for drum machine step sequencers that have their
// `sequencerPlaying` toggle turned ON. Synced directly to the transport's
// audio-clock anchor so step hits stay sample-accurately locked to all tracks.
const SEQUENCER_STEPS_PER_BEAT = 4; // 16th notes
const SEQUENCER_LOOKAHEAD_SECS = 0.1;
const SEQUENCER_INTERVAL_MS = 25;

let isPlaybackRunning = false;
let sequencerTimerId: number | null = null;
const nextStepByEffectId = new Map<string, number>();

function tickDrumSequencers(): void {
  if (!isPlaybackRunning) return;
  const ctx = getAudioContext();
  const now = ctx.currentTime;
  const windowEnd = now + SEQUENCER_LOOKAHEAD_SECS;
  const bpm = useTransportStore.getState().bpm;
  if (!Number.isFinite(bpm) || bpm <= 0) return;

  const tracks = useTrackStore.getState().tracks;
  const currentBeat = anchorBeats + ((now - anchorCtxTime) * bpm) / 60;
  const activeEffectIds = new Set<string>();

  for (const track of tracks) {
    for (const fx of track.effects ?? []) {
      if (fx.type !== 'drumMachine' || !fx.settings.enabled || !fx.settings.sequencerPlaying) {
        continue;
      }
      activeEffectIds.add(fx.id);

      const dest = getInstrumentDestination(track.id, fx.id);
      if (!dest) continue;

      if (fx.settings.drumKitId) {
        preloadDrumKitById(ctx, fx.settings.drumKitId);
      }

      let nextStep = nextStepByEffectId.get(fx.id);
      if (nextStep === undefined) {
        nextStep = Math.max(0, Math.ceil(currentBeat * SEQUENCER_STEPS_PER_BEAT - 1e-6));
      }

      const stepCount = fx.settings.stepCount || 16;
      const pattern = fx.settings.pattern;

      // Schedule all steps falling inside [now, windowEnd)
      for (let guard = 0; guard < 64; guard++) {
        const stepBeat = nextStep / SEQUENCER_STEPS_PER_BEAT;
        const stepCtxTime = anchorCtxTime + ((stepBeat - anchorBeats) * 60) / bpm;
        if (stepCtxTime >= windowEnd) break;

        // Skip stale steps if the browser throttled timers while backgrounded
        if (stepCtxTime >= now - 0.05) {
          const patternStep = ((nextStep % stepCount) + stepCount) % stepCount;
          for (const [pitchStr, laneSteps] of Object.entries(pattern)) {
            const velocity = laneSteps[patternStep];
            if (velocity && velocity > 0) {
              triggerDrumEffectHit(
                ctx,
                dest,
                fx.id,
                fx.settings,
                Number(pitchStr),
                velocity,
                Math.max(now, stepCtxTime),
              );
            }
          }
        }
        nextStep++;
      }

      nextStepByEffectId.set(fx.id, nextStep);
    }
  }

  for (const id of [...nextStepByEffectId.keys()]) {
    if (!activeEffectIds.has(id)) {
      nextStepByEffectId.delete(id);
    }
  }
}

function startDrumSequencerLoop(startBeats: number): void {
  stopDrumSequencerLoop();
  const initialStep = Math.max(0, Math.ceil(startBeats * SEQUENCER_STEPS_PER_BEAT - 1e-6));
  const tracks = useTrackStore.getState().tracks;
  for (const track of tracks) {
    for (const fx of track.effects ?? []) {
      if (fx.type === 'drumMachine' && fx.settings.enabled && fx.settings.sequencerPlaying) {
        nextStepByEffectId.set(fx.id, initialStep);
      }
    }
  }
  tickDrumSequencers();
  sequencerTimerId = window.setInterval(tickDrumSequencers, SEQUENCER_INTERVAL_MS);
}

function stopDrumSequencerLoop(): void {
  if (sequencerTimerId !== null) {
    window.clearInterval(sequencerTimerId);
    sequencerTimerId = null;
  }
  nextStepByEffectId.clear();
}

export function stopAllSources(): void {
  isPlaybackRunning = false;
  stopDrumSequencerLoop();
  for (const source of activeSources) {
    try {
      source.stop();
    } catch {
      // Already stopped naturally — ignore
    }
  }
  activeSources.length = 0;
  stopAllMidiVoices();
}

// Anchor (audio-clock time + beat position) that the displayed playhead is
// currently timed against. Lives here rather than as component-local state
// so any part of the UI (the transport's own playback loop, or the ruler
// when the user relocates the playhead) can jump the playhead to a new
// position without needing to stop playback to it.
let anchorCtxTime = 0;
let anchorBeats = 0;

/**
 * Start playing back `tracks` from `beats`, anchoring the playhead clock to
 * the current audio time. Used for the initial Play press.
 */
export function startPlaybackAt(tracks: Track[], beats: number, bpm: number): void {
  const ctx = getAudioContext();
  anchorCtxTime = ctx.currentTime;
  anchorBeats = beats;
  isPlaybackRunning = true;
  schedulePlayback(tracks, beats, bpm);
  startDrumSequencerLoop(beats);
}

/**
 * Jump to a new playhead position while already playing: stops whatever is
 * currently scheduled and reschedules from the new position, re-anchoring
 * the clock so playback continues rather than requiring a pause/resume.
 */
export function seekDuringPlayback(tracks: Track[], beats: number, bpm: number): void {
  stopAllSources();
  startPlaybackAt(tracks, beats, bpm);
}

/**
 * Re-anchors the playhead clock to the current time without touching what's
 * scheduled - used when BPM changes mid-playback so the displayed playhead
 * keeps advancing smoothly at the new rate.
 */
export function reanchorPlayhead(beats: number): void {
  anchorCtxTime = getAudioContext().currentTime;
  anchorBeats = beats;
}

/**
 * Computes the current playhead position (in beats) from the anchor -
 * polled once per animation frame to drive the playhead display.
 */
export function computePlayheadBeats(bpm: number): number {
  const ctx = getAudioContext();
  const elapsed = ctx.currentTime - anchorCtxTime;
  return anchorBeats + (elapsed * bpm) / 60;
}