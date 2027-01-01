import { getBuffer } from './engine';
import { encodeWav } from './wav';
import type { EffectInstance, Track, Project } from '../types/daw';
import { createAndConfigureCompressor } from './compressor';
import { createAndConfigureGate } from './gate';
import { createAndConfigureNam } from './nam';
import { createAndConfigureEQ } from './eq';
import { createAndConfigureDelay } from './delay';
import { createAndConfigureReverb } from './reverb';
import { normalizeEffectsList } from './effects';
import { getAudibleClips } from './takes';
import { renderMidiToOfflineContext } from './midiSynth';
import { useMidiStore } from '../store/midiStore';

export interface ExportOptions {
  sampleRate?: number;
  onProgress?: (progress: number) => void;
}

export interface ExportResult {
  blob: Blob;
  duration: number;
}

async function buildOfflineEffectsChain(
  ctx: OfflineAudioContext,
  effects: EffectInstance[],
): Promise<{ input: AudioNode; output: AudioNode } | null> {
  const enabled = effects.filter((e) => e.settings.enabled);
  if (enabled.length === 0) return null;

  let firstInput: AudioNode | null = null;
  let currentNode: AudioNode | null = null;

  for (const effect of enabled) {
    let chain: { input: AudioNode; output: AudioNode } | null = null;
    switch (effect.type) {
      case 'gate':
        chain = await createAndConfigureGate(ctx, effect.settings);
        break;
      case 'nam':
        if (effect.settings.modelId) {
          chain = await createAndConfigureNam(ctx, effect.settings);
        }
        break;
      case 'eq':
        chain = createAndConfigureEQ(ctx, effect.settings);
        break;
      case 'compressor':
        chain = createAndConfigureCompressor(ctx, effect.settings);
        break;
      case 'delay':
        chain = createAndConfigureDelay(ctx, effect.settings);
        break;
      case 'reverb':
        chain = createAndConfigureReverb(ctx, effect.settings);
        break;
      case 'baseSynth':
      case 'monarc':
      case 'fmSynth':
      case 'drumMachine':
        // Instrument effects are MIDI generators rather than clip audio processors
        break;
    }
    if (!chain) continue;
    if (!firstInput) {
      firstInput = chain.input;
    } else if (currentNode) {
      currentNode.connect(chain.input);
    }
    currentNode = chain.output;
  }

  if (!firstInput || !currentNode) return null;
  return { input: firstInput, output: currentNode };
}

export async function exportTrackAsWAV(
  track: Track,
  bpm: number,
  options: ExportOptions = {},
): Promise<ExportResult> {
  const { sampleRate = 44100 } = options;
  
  const sortedClips = getAudibleClips(track.clips).sort((a, b) => a.startBeat - b.startBeat);
  
  if (sortedClips.length === 0) {
    throw new Error('No clips to export');
  }
  
  const beatsToSecs = 60 / bpm;
  const endBeat = Math.max(...sortedClips.map((clip) => clip.startBeat + clip.durationBeats));
  const totalDurationSecs = endBeat * beatsToSecs;
  
  const offlineCtx = new OfflineAudioContext(
    2,
    Math.ceil(totalDurationSecs * sampleRate),
    sampleRate,
  );
  
  const gainNode = offlineCtx.createGain();
  gainNode.gain.value = track.volume;
  gainNode.connect(offlineCtx.destination);

  const fxChain = await buildOfflineEffectsChain(offlineCtx, track.effects ?? []);
  if (fxChain) {
    fxChain.output.connect(gainNode);
  }
  
  for (const clip of sortedClips) {
    if (!clip.audioBufferId) continue;
    const buffer = getBuffer(clip.audioBufferId);
    if (!buffer) continue;
    if (clip.muted) continue;
    
    const clipStartSecs = clip.startBeat * beatsToSecs;
    const source = offlineCtx.createBufferSource();
    source.buffer = buffer;
    
    const panner = offlineCtx.createStereoPanner();
    panner.pan.value = track.pan;
    
    source.connect(panner);
    panner.connect(fxChain ? fxChain.input : gainNode);
    
    const offsetSecs = (clip.bufferOffsetBeats ?? 0) * beatsToSecs;
    const durationSecs = Math.min(buffer.duration - offsetSecs, clip.durationBeats * beatsToSecs);
    if (durationSecs > 0) source.start(clipStartSecs, offsetSecs, durationSecs);
  }
  
  const renderedBuffer = await offlineCtx.startRendering();
  const blob = encodeWav(renderedBuffer, sampleRate);

  return { blob, duration: totalDurationSecs };
}

export async function exportProjectAsWAV(
  project: Project,
  options: ExportOptions = {},
): Promise<ExportResult> {
  const { sampleRate = 44100 } = options;
  const { tracks, bpm } = project;
  
  const hasSoloed = tracks.some((t) => t.soloed);
  const midiNotes = useMidiStore.getState().notes;
  const tracksToExport = hasSoloed
    ? tracks.filter((t) => t.soloed && (t.clips.length > 0 || midiNotes.some((n) => n.trackId === t.id)))
    : tracks.filter((t) => !t.muted && (t.clips.length > 0 || midiNotes.some((n) => n.trackId === t.id)) && !t.soloed);

  if (tracksToExport.length === 0) {
    throw new Error('No tracks to export');
  }

  const beatsToSecs = 60 / bpm;
  let maxEndBeat = 0;
  for (const track of tracksToExport) {
    for (const clip of track.clips) {
      const endBeat = clip.startBeat + clip.durationBeats;
      if (endBeat > maxEndBeat) maxEndBeat = endBeat;
    }
    for (const note of midiNotes) {
      if (note.trackId !== track.id) continue;
      const endBeat = note.startBeat + note.durationBeats;
      if (endBeat > maxEndBeat) maxEndBeat = endBeat;
    }
  }
  const totalDurationSecs = maxEndBeat * beatsToSecs;
  
  const offlineCtx = new OfflineAudioContext(
    2,
    Math.ceil(totalDurationSecs * sampleRate),
    sampleRate,
  );
  
  const masterGain = offlineCtx.createGain();
  masterGain.gain.value = project.masterVolume ?? 1;
  const masterFxChain = await buildOfflineEffectsChain(
    offlineCtx,
    normalizeEffectsList(project.masterEffects),
  );
  if (masterFxChain) {
    masterGain.connect(masterFxChain.input);
    masterFxChain.output.connect(offlineCtx.destination);
  } else {
    masterGain.connect(offlineCtx.destination);
  }
  
  for (const track of tracksToExport) {
    const trackGain = offlineCtx.createGain();
    trackGain.gain.value = track.volume;
    trackGain.connect(masterGain);
    
    const panner = offlineCtx.createStereoPanner();
    panner.pan.value = track.pan;

    const fxChain = await buildOfflineEffectsChain(offlineCtx, track.effects ?? []);
    if (fxChain) {
      panner.connect(fxChain.input);
      fxChain.output.connect(trackGain);
    } else {
      panner.connect(trackGain);
    }
    
    for (const clip of getAudibleClips(track.clips).sort((a, b) => a.startBeat - b.startBeat)) {
      if (!clip.audioBufferId) continue;
      const buffer = getBuffer(clip.audioBufferId);
      if (!buffer) continue;
      if (clip.muted) continue;
      
      const clipStartSecs = clip.startBeat * beatsToSecs;
      const source = offlineCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(panner);
      const offsetSecs = (clip.bufferOffsetBeats ?? 0) * beatsToSecs;
      const durationSecs = Math.min(buffer.duration - offsetSecs, clip.durationBeats * beatsToSecs);
      if (durationSecs > 0) source.start(clipStartSecs, offsetSecs, durationSecs);
    }
  }

  // MIDI notes from the piano roll render into the same offline mix
  renderMidiToOfflineContext(offlineCtx, tracks, midiNotes, bpm, masterGain);

  const renderedBuffer = await offlineCtx.startRendering();
  const blob = encodeWav(renderedBuffer, sampleRate);

  return { blob, duration: totalDurationSecs };
}

export function downloadWAV(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

export async function exportAndDownloadTrack(
  track: Track,
  bpm: number,
  projectName: string,
  options: ExportOptions = {},
): Promise<void> {
  const { blob } = await exportTrackAsWAV(track, bpm, options);
  const filename = (projectName || 'Untitled') + '_' + track.name + '.wav';
  downloadWAV(blob, filename);
}

export async function exportAndDownloadProject(
  project: Project,
  options: ExportOptions = {},
): Promise<void> {
  const { blob } = await exportProjectAsWAV(project, options);
  const filename = (project.name || 'Untitled') + '_mixdown.wav';
  downloadWAV(blob, filename);
}
