// Multi-resolution min/max peak mipmaps for AudioBuffers.
// Precomputing once per AudioBuffer turns waveform rendering during zoom/trim
// from O(totalSamples) per frame into O(canvasWidth) (~1-4 bin reads per pixel).

export interface PeakLevel {
  blockSize: number;
  length: number;
  mins: Float32Array;
  maxs: Float32Array;
}

export interface WaveformPeaks {
  totalSamples: number;
  levels: PeakLevel[];
}

const BASE_BLOCK_SIZE = 256;
const LEVEL_FACTOR = 4;

const peakCache = new WeakMap<AudioBuffer, WaveformPeaks>();

export function getWaveformPeaks(buffer: AudioBuffer): WaveformPeaks {
  const cached = peakCache.get(buffer);
  if (cached) return cached;

  const numChannels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const baseLen = Math.max(1, Math.ceil(totalSamples / BASE_BLOCK_SIZE));
  const baseMins = new Float32Array(baseLen);
  const baseMaxs = new Float32Array(baseLen);

  for (let b = 0; b < baseLen; b++) {
    const start = b * BASE_BLOCK_SIZE;
    const end = Math.min(start + BASE_BLOCK_SIZE, totalSamples);
    let minVal = 0;
    let maxVal = 0;
    for (let c = 0; c < numChannels; c++) {
      const ch = channels[c];
      for (let s = start; s < end; s++) {
        const v = ch[s];
        if (v > maxVal) maxVal = v;
        if (v < minVal) minVal = v;
      }
    }
    baseMins[b] = minVal;
    baseMaxs[b] = maxVal;
  }

  const levels: PeakLevel[] = [
    { blockSize: BASE_BLOCK_SIZE, length: baseLen, mins: baseMins, maxs: baseMaxs },
  ];

  // Build progressively coarser mipmap levels by merging LEVEL_FACTOR bins at a time.
  let prev = levels[0];
  while (prev.length > 64) {
    const nextLen = Math.ceil(prev.length / LEVEL_FACTOR);
    const nextMins = new Float32Array(nextLen);
    const nextMaxs = new Float32Array(nextLen);
    const prevMins = prev.mins;
    const prevMaxs = prev.maxs;

    for (let b = 0; b < nextLen; b++) {
      const start = b * LEVEL_FACTOR;
      const end = Math.min(start + LEVEL_FACTOR, prev.length);
      let minVal = 0;
      let maxVal = 0;
      for (let i = start; i < end; i++) {
        if (prevMaxs[i] > maxVal) maxVal = prevMaxs[i];
        if (prevMins[i] < minVal) minVal = prevMins[i];
      }
      nextMins[b] = minVal;
      nextMaxs[b] = maxVal;
    }

    const nextLevel: PeakLevel = {
      blockSize: prev.blockSize * LEVEL_FACTOR,
      length: nextLen,
      mins: nextMins,
      maxs: nextMaxs,
    };
    levels.push(nextLevel);
    prev = nextLevel;
  }

  const result: WaveformPeaks = { totalSamples, levels };
  peakCache.set(buffer, result);
  return result;
}

/**
 * Picks the coarsest mipmap level whose blockSize fits within `samplesPerPixel`,
 * or null when zoomed in tighter than BASE_BLOCK_SIZE (caller reads raw PCM).
 */
export function selectPeakLevel(peaks: WaveformPeaks, samplesPerPixel: number): PeakLevel | null {
  if (samplesPerPixel < BASE_BLOCK_SIZE) return null;
  let chosen = peaks.levels[0];
  for (let i = 1; i < peaks.levels.length; i++) {
    if (peaks.levels[i].blockSize <= samplesPerPixel) {
      chosen = peaks.levels[i];
    } else {
      break;
    }
  }
  return chosen;
}
