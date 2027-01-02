import type { ReverbSettings, ReverbRoomType } from '../types/daw';
import { encodeWav } from './wav';

// Default reverb settings
const DEFAULT_REVERB_SETTINGS: ReverbSettings = {
  enabled: false,
  roomType: 'Room',
  decay: 1.0,
  preDelay: 0,
  wet: 0.5,
  dry: 0.5,
  damping: 0.5,
};

// Room type configurations
type RoomConfig = {
  name: string;
  baseLength: number;
  modalDensity: number;
};

const ROOM_CONFIGS: Record<ReverbRoomType, RoomConfig> = {
  Room: { name: 'Room', baseLength: 0.5, modalDensity: 30 },
  Hall: { name: 'Hall', baseLength: 2.0, modalDensity: 60 },
  Cathedral: { name: 'Cathedral', baseLength: 4.0, modalDensity: 100 },
};

export interface ReverbChain {
  input: GainNode;
  preDelay: DelayNode;
  convolver: ConvolverNode;
  dampingFilter: BiquadFilterNode;
  wetGain: GainNode;
  dryGain: GainNode;
  output: GainNode;
}

const reverbNodes = new Map<string, ReverbChain>();
const chainRoomTypes = new Map<string, ReverbRoomType>();
const irCache = new Map<string, AudioBuffer>();

// Bundled IRs shipped with the app (public/ir/<RoomType>.wav): roomType -> AudioBuffer
const bundledIRs = new Map<ReverbRoomType, AudioBuffer>();
let bundledIRsLoading = false;

function generateIR(ctx: BaseAudioContext, config: RoomConfig, decay: number, damping: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const lengthInSamples = Math.floor(config.baseLength * decay * sampleRate);
  const buffer = ctx.createBuffer(2, lengthInSamples, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  let seed = 42;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  const modes: number[] = [];
  const minFreq = 50;
  const maxFreq = 8000;
  for (let i = 0; i < config.modalDensity; i++) {
    const freq = minFreq + (maxFreq - minFreq) * Math.pow(i / config.modalDensity, 0.7);
    modes.push(freq);
  }

  for (let i = 0; i < lengthInSamples; i++) {
    const t = i / sampleRate;
    const decayEnv = Math.exp(-t * 3.0 / (config.baseLength * decay));
    let modalSum = 0;
    for (const freq of modes) {
      const omega = 2 * Math.PI * freq;
      modalSum += Math.sin(omega * t) * Math.exp(-t * freq / 20000);
    }
    modalSum /= modes.length;
    const dampingEnv = Math.exp(-t * 10 * damping);
    const sample = random() * 0.3 + modalSum * 0.7;
    const envelope = decayEnv * dampingEnv;
    left[i] = sample * envelope * 0.5;
    right[i] = sample * envelope * 0.5;
  }
  return buffer;
}

function getIR(ctx: BaseAudioContext, roomType: ReverbRoomType, decay: number, damping: number): AudioBuffer {
  const cacheKey = `${roomType}-${decay}-${damping}`;
  
  // Bundled IR takes precedence over the generated one
  if (bundledIRs.has(roomType)) {
    return bundledIRs.get(roomType)!;
  }
  
  let ir = irCache.get(cacheKey);
  if (!ir) {
    const config = ROOM_CONFIGS[roomType];
    ir = generateIR(ctx, config, decay, damping);
    irCache.set(cacheKey, ir);
  }
  return ir;
}

function createReverbChain(ctx: BaseAudioContext, settings: ReverbSettings): ReverbChain {
  const input = ctx.createGain();
  const preDelay = ctx.createDelay();
  preDelay.delayTime.value = settings.preDelay / 1000;
  
  const convolver = ctx.createConvolver();
  const ir = getIR(ctx, settings.roomType, settings.decay, settings.damping);
  convolver.buffer = ir;
  
  const dampingFilter = ctx.createBiquadFilter();
  dampingFilter.type = 'lowpass';
  dampingFilter.frequency.value = 1000 + (19000 * (1 - settings.damping));
  dampingFilter.Q.value = 0.5;
  
  const wetGain = ctx.createGain();
  wetGain.gain.value = settings.wet;
  const dryGain = ctx.createGain();
  dryGain.gain.value = settings.dry;
  const output = ctx.createGain();
  
  input.connect(dryGain);
  dryGain.connect(output);
  input.connect(preDelay);
  preDelay.connect(dampingFilter);
  dampingFilter.connect(convolver);
  convolver.connect(wetGain);
  wetGain.connect(output);
  
  return { input, preDelay, convolver, dampingFilter, wetGain, dryGain, output };
}

function updateReverbChain(chain: ReverbChain, settings: ReverbSettings, ctx: BaseAudioContext): void {
  chain.preDelay.delayTime.value = settings.preDelay / 1000;
  const ir = getIR(ctx, settings.roomType, settings.decay, settings.damping);
  if (chain.convolver.buffer !== ir) {
    chain.convolver.buffer = ir;
  }
  const dampingFreq = 1000 + (19000 * (1 - settings.damping));
  chain.dampingFilter.frequency.value = dampingFreq;
  chain.dampingFilter.Q.value = 0.5;
  chain.wetGain.gain.value = settings.wet;
  chain.dryGain.gain.value = settings.dry;
}

export function getOrCreateReverbNode(
  ctx: AudioContext,
  trackId: string,
  settings: ReverbSettings = DEFAULT_REVERB_SETTINGS
): ReverbChain {
  let chain = reverbNodes.get(trackId);
  chainRoomTypes.set(trackId, settings.roomType);
  if (!chain) {
    chain = createReverbChain(ctx, settings);
    reverbNodes.set(trackId, chain);
  } else {
    updateReverbChain(chain, settings, ctx);
  }
  return chain;
}

export function createAndConfigureReverb(ctx: BaseAudioContext, settings: ReverbSettings): ReverbChain {
  return createReverbChain(ctx, settings);
}

export function getDefaultReverbSettings(): ReverbSettings {
  return { ...DEFAULT_REVERB_SETTINGS };
}

export function cleanupReverbNode(trackId: string): void {
  const chain = reverbNodes.get(trackId);
  if (chain) {
    chain.input.disconnect();
    chain.preDelay.disconnect();
    chain.convolver.disconnect();
    chain.dampingFilter.disconnect();
    chain.wetGain.disconnect();
    chain.dryGain.disconnect();
    chain.output.disconnect();
    reverbNodes.delete(trackId);
    chainRoomTypes.delete(trackId);
  }
}

export function cleanupAllReverbNodes(): void {
  for (const [, chain] of reverbNodes) {
    chain.input.disconnect();
    chain.preDelay.disconnect();
    chain.convolver.disconnect();
    chain.dampingFilter.disconnect();
    chain.wetGain.disconnect();
    chain.dryGain.disconnect();
    chain.output.disconnect();
  }
  reverbNodes.clear();
  chainRoomTypes.clear();
}

export function getReverbNode(trackId: string): GainNode | undefined {
  return reverbNodes.get(trackId)?.output;
}

export function clearIRCache(): void {
  irCache.clear();
}

// ========== Bundled IR functions ==========

/**
 * Strips leading silence (baked-in pre-delay) and dead noise-floor tails from
 * a decoded impulse response so the wet signal starts in sync with the dry
 * signal at 0 ms pre-delay and ConvolverNode doesn't waste FFT work on silent
 * tails.
 */
function trimIR(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  const sr = buffer.sampleRate;
  if (length === 0) return buffer;

  const channels: Float32Array[] = [];
  let peak = 0;
  for (let c = 0; c < numChannels; c++) {
    const ch = buffer.getChannelData(c);
    channels.push(ch);
    for (let i = 0; i < length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak === 0) return buffer;

  // Trim leading silence up to the onset (-40 dB below peak), keeping a tiny
  // 0.25 ms margin so the initial transient isn't clipped.
  const startThreshold = peak * 0.01;
  let start = 0;
  for (let i = 0; i < length; i++) {
    let m = 0;
    for (let c = 0; c < numChannels; c++) {
      const a = Math.abs(channels[c][i]);
      if (a > m) m = a;
    }
    if (m >= startThreshold) {
      start = Math.max(0, i - Math.floor(sr * 0.00025));
      break;
    }
  }

  // Trim trailing silence/noise floor once energy stays below -66 dB for 0.5 s
  // (avoids keeping 40+ seconds of room-tone floor or stray end-of-file clicks).
  const tailThreshold = peak * 0.0005;
  const quietRunRequired = Math.floor(sr * 0.5);
  let quietRun = 0;
  let end = length;
  for (let i = start; i < length; i++) {
    let m = 0;
    for (let c = 0; c < numChannels; c++) {
      const a = Math.abs(channels[c][i]);
      if (a > m) m = a;
    }
    if (m >= tailThreshold) {
      quietRun = 0;
    } else {
      quietRun++;
      if (quietRun >= quietRunRequired) {
        end = Math.min(length, i - quietRun + Math.floor(sr * 0.1));
        break;
      }
    }
  }

  const trimmedLen = Math.max(1, end - start);
  if (start === 0 && trimmedLen === length) return buffer;

  const trimmed = ctx.createBuffer(numChannels, trimmedLen, sr);
  const fadeSamples = Math.min(Math.floor(sr * 0.02), Math.floor(trimmedLen / 4));
  for (let c = 0; c < numChannels; c++) {
    const src = channels[c];
    const dst = trimmed.getChannelData(c);
    dst.set(src.subarray(start, start + trimmedLen));
    for (let i = 0; i < fadeSamples; i++) {
      dst[trimmedLen - 1 - i] *= i / fadeSamples;
    }
  }
  return trimmed;
}

/**
 * Load the IR WAVs shipped in public/ir/<RoomType>.wav. Call once after the
 * audio context is created. Chains created before a file finishes decoding
 * use the generated IR and are switched over once its bundled IR is ready.
 * Missing files are skipped silently (the generated IR stays in effect).
 */
export async function loadBundledIRs(ctx: BaseAudioContext): Promise<void> {
  if (bundledIRsLoading) return;
  bundledIRsLoading = true;
  const base = import.meta.env.BASE_URL;
  const roomTypes = Object.keys(ROOM_CONFIGS) as ReverbRoomType[];
  await Promise.allSettled(
    roomTypes.map(async (roomType) => {
      const response = await fetch(`${base}ir/${roomType}.wav`);
      if (!response.ok) return;
      const arrayBuffer = await response.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      const ir = trimIR(ctx, decoded);
      bundledIRs.set(roomType, ir);
      for (const [trackId, chain] of reverbNodes) {
        if (chainRoomTypes.get(trackId) === roomType) {
          chain.convolver.buffer = ir;
        }
      }
    })
  );
  bundledIRsLoading = false;
}

/**
 * Export the current IR for a room type as a WAV file
 */
export function exportIRToWAV(roomType: ReverbRoomType, decay: number, damping: number): Blob {
  const ctx = new AudioContext();
  const config = ROOM_CONFIGS[roomType];
  const ir = generateIR(ctx, config, decay, damping);
  return encodeWav(ir);
}

/**
 * Get all room types
 */
export function getRoomTypes(): ReverbRoomType[] {
  return ['Room', 'Hall', 'Cathedral'];
}
