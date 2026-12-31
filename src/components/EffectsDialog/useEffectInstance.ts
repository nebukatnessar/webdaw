import type { EffectSettingsMap, EffectType, EffectsTarget } from '../../types/daw';
import { useTrackStore } from '../../store/trackStore';
import { useTransportStore } from '../../store/transportStore';

export function useChannelEffect<T extends EffectType>(
  target: EffectsTarget,
  effectId: string,
  expectedType: T,
): {
  settings: EffectSettingsMap[T] | undefined;
  updateSettings: (next: EffectSettingsMap[T]) => void;
} {
  const isMaster = target.kind === 'master';
  const targetTrackId = target.kind === 'track' ? target.trackId : null;

  const updateTrackEffect = useTrackStore((state) => state.updateTrackEffect);
  const trackEffect = useTrackStore((state) => {
    if (targetTrackId === null) return undefined;
    const track = state.tracks.find((t) => t.id === targetTrackId);
    return track?.effects?.find((e) => e.id === effectId && e.type === expectedType);
  });

  const updateMasterEffect = useTransportStore((state) => state.updateMasterEffect);
  const masterEffect = useTransportStore((state) => {
    if (!isMaster) return undefined;
    return state.masterEffects.find((e) => e.id === effectId && e.type === expectedType);
  });

  const instance = isMaster ? masterEffect : trackEffect;
  const settings = instance?.settings as EffectSettingsMap[T] | undefined;

  const updateSettings = (next: EffectSettingsMap[T]) => {
    if (targetTrackId !== null) {
      updateTrackEffect(targetTrackId, effectId, next);
    } else {
      updateMasterEffect(effectId, next);
    }
  };

  return { settings, updateSettings };
}
