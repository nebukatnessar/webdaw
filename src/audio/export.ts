import { getBuffer } from './engine';
import { encodeWav } from './wav';
import type { CompressorSettings, GateSettings, NamSettings, Track, Project } from '../types/daw';
import { createAndConfigureCompressor, getDefaultCompressorSettings } from './compressor';
import { createAndConfigureGate, getDefaultGateSettings } from './gate';
import { createAndConfigureNam, getDefaultNamSettings } from './nam';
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

function createExportCompressor(
  ctx: OfflineAudioContext,
  settings: CompressorSettings,
): ReturnType<typeof createAndConfigureCompressor> | null {
  if (!settings.enabled) return null;
  return createAndConfigureCompressor(ctx, settings);
}

async function createExportGate(
  ctx: OfflineAudioContext,
  settings: GateSettings,
): Promise<Awaited<ReturnType<typeof createAndConfigureGate>> | null> {
  if (!settings.enabled) return null;
  return createAndConfigureGate(ctx, settings);
}

async function createExportNam(
  ctx: OfflineAudioContext,
  settings: NamSettings,
): Promise<Awaited<ReturnType<typeof createAndConfigureNam>> | null> {
  if (!settings.enabled || !settings.modelId) return null;
  return createAndConfigureNam(ctx, settings);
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
  
  // Create gate if enabled
  const gateSettings = track.gate || getDefaultGateSettings();
  const gate = await createExportGate(offlineCtx, gateSettings);

  // Create NAM amp modeler if enabled
  const namSettings = track.nam || getDefaultNamSettings();
  const nam = await createExportNam(offlineCtx, namSettings);
  
  // Create compressor if enabled
  const compressorSettings = track.compressor || getDefaultCompressorSettings();
  const compressor = createExportCompressor(offlineCtx, compressorSettings);
  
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
    
    // Connect: source -> panner -> gate (if enabled) -> nam (if enabled) -> compressor (if enabled) -> gain -> destination
    source.connect(panner);
    
    let currentNode: AudioNode = panner;
    
    if (gate) {
      currentNode.connect(gate.input);
      currentNode = gate.output;
    }

    if (nam) {
      currentNode.connect(nam.input);
      currentNode = nam.output;
    }
    
    if (compressor) {
      currentNode.connect(compressor.input);
      currentNode = compressor.output;
    }
    
    currentNode.connect(gainNode);
    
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
  masterGain.connect(offlineCtx.destination);
  
  for (const track of tracksToExport) {
    const trackGain = offlineCtx.createGain();
    trackGain.gain.value = track.volume;
    trackGain.connect(masterGain);
    
    const panner = offlineCtx.createStereoPanner();
    panner.pan.value = track.pan;
    
    // Create gate if enabled
    const gateSettings = track.gate || getDefaultGateSettings();
    const gate = await createExportGate(offlineCtx, gateSettings);

    // Create NAM amp modeler if enabled
    const namSettings = track.nam || getDefaultNamSettings();
    const nam = await createExportNam(offlineCtx, namSettings);
    
    // Create compressor if enabled
    const compressorSettings = track.compressor || getDefaultCompressorSettings();
    const compressor = createExportCompressor(offlineCtx, compressorSettings);
    
    // Connect: panner -> gate (if enabled) -> nam (if enabled) -> compressor (if enabled) -> trackGain -> masterGain
    let currentNode: AudioNode = panner;
    
    if (gate) {
      currentNode.connect(gate.input);
      currentNode = gate.output;
    }

    if (nam) {
      currentNode.connect(nam.input);
      currentNode = nam.output;
    }
    
    if (compressor) {
      currentNode.connect(compressor.input);
      currentNode = compressor.output;
    }
    
    currentNode.connect(trackGain);
    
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
