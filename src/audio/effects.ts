import {
  DEFAULT_DRUM_PARAMS,
  DEFAULT_MONARC_PARAMS,
  type BaseSynthSettings,
  type CompressorSettings,
  type DelaySettings,
  type DrumMachineSettings,
  type DrumSequencerPattern,
  type DrumVoiceId,
  type DrumVoiceParams,
  type EQSettings,
  type EffectInstance,
  type EffectType,
  type FmSynthSettings,
  type GateSettings,
  type InstrumentEffectType,
  type LegacyMasterEffects,
  type MonarcParams,
  type MonarcSettings,
  type NamSettings,
  type ReverbRoomType,
  type ReverbSettings,
  type StepCount,
} from '../types/daw';
import { getDefaultCompressorSettings } from './compressor';
import { getDefaultDelaySettings } from './delay';
import { getDefaultEQSettings } from './eq';
import { getDefaultGateSettings } from './gate';
import { getDefaultNamSettings } from './nam';
import { getDefaultReverbSettings } from './reverb';

export interface AvailableEffectInfo {
  type: EffectType;
  label: string;
  category: 'effect' | 'instrument';
}

export const AVAILABLE_EFFECTS: AvailableEffectInfo[] = [
  { type: 'drumMachine', label: 'Drum Machine', category: 'instrument' },
  { type: 'baseSynth', label: 'Base Saw', category: 'instrument' },
  { type: 'monarc', label: 'Monarc Bass', category: 'instrument' },
  { type: 'fmSynth', label: 'FM Synth', category: 'instrument' },
  { type: 'gate', label: 'Gate', category: 'effect' },
  { type: 'nam', label: 'NAM', category: 'effect' },
  { type: 'eq', label: 'Equalizer', category: 'effect' },
  { type: 'compressor', label: 'Compressor', category: 'effect' },
  { type: 'delay', label: 'Delay', category: 'effect' },
  { type: 'reverb', label: 'Reverb', category: 'effect' },
];

export const INSTRUMENT_EFFECT_TYPES: ReadonlySet<EffectType> = new Set<InstrumentEffectType>([
  'baseSynth',
  'monarc',
  'fmSynth',
  'drumMachine',
]);

export function isInstrumentEffect(type: EffectType): type is InstrumentEffectType {
  return INSTRUMENT_EFFECT_TYPES.has(type);
}

export function getEffectLabel(type: EffectType): string {
  return AVAILABLE_EFFECTS.find((e) => e.type === type)?.label ?? type;
}

export function generateEffectId(): string {
  return crypto.randomUUID();
}

export function getDefaultBaseSynthSettings(): BaseSynthSettings {
  return { enabled: true, gain: 0.25 };
}

export function getDefaultMonarcSettings(overrides?: Partial<MonarcParams>): MonarcSettings {
  return {
    enabled: true,
    params: { ...DEFAULT_MONARC_PARAMS, ...overrides },
  };
}

export function getDefaultFmSynthSettings(): FmSynthSettings {
  return { enabled: true };
}

function mergeDrumParams(
  overrides?: Partial<Record<DrumVoiceId, Partial<DrumVoiceParams>>>,
): Record<DrumVoiceId, DrumVoiceParams> {
  return {
    kick: { ...DEFAULT_DRUM_PARAMS.kick, ...overrides?.kick },
    snare: { ...DEFAULT_DRUM_PARAMS.snare, ...overrides?.snare },
    hihat: { ...DEFAULT_DRUM_PARAMS.hihat, ...overrides?.hihat },
  };
}

function clonePattern(pattern?: DrumSequencerPattern): DrumSequencerPattern {
  const next: DrumSequencerPattern = {};
  if (!pattern || typeof pattern !== 'object') return next;
  for (const [pitchKey, steps] of Object.entries(pattern)) {
    const pitch = Number(pitchKey);
    if (!Number.isFinite(pitch) || !steps || typeof steps !== 'object') continue;
    const laneSteps: Record<number, number> = {};
    for (const [stepKey, vel] of Object.entries(steps)) {
      const step = Number(stepKey);
      if (Number.isFinite(step) && typeof vel === 'number' && vel > 0) {
        laneSteps[step] = vel;
      }
    }
    if (Object.keys(laneSteps).length > 0) {
      next[pitch] = laneSteps;
    }
  }
  return next;
}

function normalizeStepCount(stepCount: unknown): StepCount {
  return stepCount === 32 || stepCount === 64 ? stepCount : 16;
}

export function getDefaultDrumMachineSettings(
  overrides?: Partial<Omit<DrumMachineSettings, 'drumParams'>> & {
    drumParams?: Partial<Record<DrumVoiceId, Partial<DrumVoiceParams>>>;
  },
): DrumMachineSettings {
  return {
    enabled: overrides?.enabled ?? true,
    drumKitId: overrides?.drumKitId || undefined,
    drumParams: mergeDrumParams(overrides?.drumParams),
    stepCount: normalizeStepCount(overrides?.stepCount),
    sequencerPlaying: overrides?.sequencerPlaying ?? false,
    pattern: clonePattern(overrides?.pattern),
  };
}

export function createEffectInstance(type: EffectType): EffectInstance {
  const id = generateEffectId();
  switch (type) {
    case 'gate':
      return { id, type: 'gate', settings: { ...getDefaultGateSettings(), enabled: true } };
    case 'nam':
      return { id, type: 'nam', settings: { ...getDefaultNamSettings(), enabled: true } };
    case 'eq':
      return { id, type: 'eq', settings: { ...getDefaultEQSettings(), enabled: true } };
    case 'compressor':
      return { id, type: 'compressor', settings: { ...getDefaultCompressorSettings(), enabled: true } };
    case 'delay':
      return { id, type: 'delay', settings: { ...getDefaultDelaySettings(), enabled: true } };
    case 'reverb':
      return { id, type: 'reverb', settings: { ...getDefaultReverbSettings(), enabled: true } };
    case 'baseSynth':
      return { id, type: 'baseSynth', settings: getDefaultBaseSynthSettings() };
    case 'monarc':
      return { id, type: 'monarc', settings: getDefaultMonarcSettings() };
    case 'fmSynth':
      return { id, type: 'fmSynth', settings: getDefaultFmSynthSettings() };
    case 'drumMachine':
      return { id, type: 'drumMachine', settings: getDefaultDrumMachineSettings() };
  }
}

export interface LegacyChannelEffects {
  gate?: GateSettings;
  nam?: NamSettings;
  eq?: EQSettings;
  compressor?: CompressorSettings;
  delay?: DelaySettings;
  reverb?: {
    enabled: boolean;
    roomType: string;
    decay: number;
    preDelay: number;
    wet: number;
    dry: number;
    damping: number;
  } | ReverbSettings;
}

/**
 * Normalizes either the new EffectInstance[] array or a legacy fixed-slot
 * effects object (from older saved projects) into an ordered EffectInstance[].
 * Only enabled legacy effects are migrated so channels without active effects
 * start with an empty list.
 */
export function normalizeEffectsList(
  effects: EffectInstance[] | LegacyMasterEffects | LegacyChannelEffects | undefined,
  legacyFallback?: LegacyChannelEffects,
): EffectInstance[] {
  if (Array.isArray(effects)) {
    return effects.map((effect) => {
      const id = effect.id || generateEffectId();
      if (effect.type === 'reverb') {
        return {
          ...effect,
          id,
          settings: {
            ...effect.settings,
            roomType: effect.settings.roomType as ReverbRoomType,
          },
        };
      }
      if (effect.type === 'baseSynth') {
        return {
          id,
          type: 'baseSynth',
          settings: {
            ...getDefaultBaseSynthSettings(),
            ...effect.settings,
          },
        };
      }
      if (effect.type === 'monarc') {
        return {
          id,
          type: 'monarc',
          settings: {
            enabled: effect.settings?.enabled ?? true,
            params: { ...DEFAULT_MONARC_PARAMS, ...effect.settings?.params },
          },
        };
      }
      if (effect.type === 'fmSynth') {
        return {
          id,
          type: 'fmSynth',
          settings: {
            enabled: effect.settings?.enabled ?? true,
          },
        };
      }
      if (effect.type === 'drumMachine') {
        return {
          id,
          type: 'drumMachine',
          settings: getDefaultDrumMachineSettings(effect.settings),
        };
      }
      return {
        ...effect,
        id,
        settings: { ...effect.settings },
      } as EffectInstance;
    });
  }

  const legacy = (effects && typeof effects === 'object' ? effects : legacyFallback) as LegacyChannelEffects | undefined;
  if (!legacy) return [];

  const migrated: EffectInstance[] = [];
  if (legacy.gate?.enabled) {
    migrated.push({ id: generateEffectId(), type: 'gate', settings: { ...legacy.gate } });
  }
  if (legacy.nam?.enabled) {
    migrated.push({ id: generateEffectId(), type: 'nam', settings: { ...legacy.nam } });
  }
  if (legacy.eq?.enabled) {
    migrated.push({ id: generateEffectId(), type: 'eq', settings: { ...legacy.eq } });
  }
  if (legacy.compressor?.enabled) {
    migrated.push({ id: generateEffectId(), type: 'compressor', settings: { ...legacy.compressor } });
  }
  if (legacy.delay?.enabled) {
    migrated.push({ id: generateEffectId(), type: 'delay', settings: { ...legacy.delay } });
  }
  if (legacy.reverb?.enabled) {
    migrated.push({
      id: generateEffectId(),
      type: 'reverb',
      settings: {
        ...legacy.reverb,
        roomType: legacy.reverb.roomType as ReverbRoomType,
      },
    });
  }
  return migrated;
}

/**
 * Migrates older saved projects that stored track-level synth/drum fields
 * (`synth`, `monarcParams`, `drumKitId`) into an instrument EffectInstance at
 * the start of the track's effects chain when no instrument is already present.
 */
export function migrateLegacyTrackInstrument(
  legacy: {
    synth?: string;
    monarcParams?: Record<string, number | string>;
    drumKitId?: string;
  },
  existingEffects: EffectInstance[],
): EffectInstance[] {
  if (existingEffects.some((fx) => isInstrumentEffect(fx.type))) {
    return existingEffects;
  }
  if (legacy.synth === 'drum') {
    const inst: EffectInstance = {
      id: generateEffectId(),
      type: 'drumMachine',
      settings: getDefaultDrumMachineSettings({ drumKitId: legacy.drumKitId }),
    };
    return [inst, ...existingEffects];
  }
  if (legacy.synth === 'monarch') {
    const inst: EffectInstance = {
      id: generateEffectId(),
      type: 'monarc',
      settings: getDefaultMonarcSettings(legacy.monarcParams as Partial<MonarcParams> | undefined),
    };
    return [inst, ...existingEffects];
  }
  if (legacy.synth === 'fm') {
    const inst: EffectInstance = {
      id: generateEffectId(),
      type: 'fmSynth',
      settings: getDefaultFmSynthSettings(),
    };
    return [inst, ...existingEffects];
  }
  return existingEffects;
}
