import type {
  CompressorSettings,
  DelaySettings,
  EQSettings,
  EffectInstance,
  EffectType,
  GateSettings,
  LegacyMasterEffects,
  NamSettings,
  ReverbRoomType,
  ReverbSettings,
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
}

export const AVAILABLE_EFFECTS: AvailableEffectInfo[] = [
  { type: 'gate', label: 'Gate' },
  { type: 'nam', label: 'NAM' },
  { type: 'eq', label: 'Equalizer' },
  { type: 'compressor', label: 'Compressor' },
  { type: 'delay', label: 'Delay' },
  { type: 'reverb', label: 'Reverb' },
];

export function getEffectLabel(type: EffectType): string {
  return AVAILABLE_EFFECTS.find((e) => e.type === type)?.label ?? type;
}

export function generateEffectId(): string {
  return crypto.randomUUID();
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
  }
}

export function cloneEffectsWithFreshIds(effects: EffectInstance[] | undefined): EffectInstance[] {
  if (!effects || effects.length === 0) return [];
  return effects.map((effect) => ({
    ...effect,
    id: generateEffectId(),
    settings: { ...effect.settings },
  })) as EffectInstance[];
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
      if (effect.type === 'reverb') {
        return {
          ...effect,
          id: effect.id || generateEffectId(),
          settings: {
            ...effect.settings,
            roomType: effect.settings.roomType as ReverbRoomType,
          },
        };
      }
      return {
        ...effect,
        id: effect.id || generateEffectId(),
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
