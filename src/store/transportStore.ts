import { create } from 'zustand';
import type { EffectInstance, EffectType, LegacyMasterEffects, MasterEffects } from '../types/daw';
import { createEffectInstance, normalizeEffectsList } from '../audio/effects';

interface TransportState {
  bpm: number;
  isPlaying: boolean;
  playheadBeats: number;
  isRepeat: boolean;
  isSnapEnabled: boolean;
  gridDivisionBeats: number;
  zoomLevel: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  masterVolume: number;
  masterEffects: MasterEffects;
  setBpm: (bpm: number) => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  setPlayheadBeats: (beats: number) => void;
  toggleRepeat: () => void;
  toggleSnap: () => void;
  setGridDivisionBeats: (division: number) => void;
  setZoomLevel: (zoomLevel: number) => void;
  setSelection: (start: number | null, end: number | null) => void;
  clearSelection: () => void;
  setMasterVolume: (volume: number) => void;
  addMasterEffect: (type: EffectType) => string;
  removeMasterEffect: (effectId: string) => void;
  updateMasterEffect: (effectId: string, settings: EffectInstance['settings']) => void;
  reorderMasterEffects: (fromIndex: number, toIndex: number) => void;
  setTransportState: (state: {
    bpm: number;
    playheadBeats: number;
    isRepeat: boolean;
    isSnapEnabled?: boolean;
    gridDivisionBeats?: number;
    zoomLevel: number;
    selectionStart: number | null;
    selectionEnd: number | null;
    masterVolume?: number;
    masterEffects?: MasterEffects | LegacyMasterEffects;
  }) => void;
}

export const useTransportStore = create<TransportState>((set) => ({
  bpm: 120,
  isPlaying: false,
  playheadBeats: 0,
  isRepeat: false,
  isSnapEnabled: true,
  gridDivisionBeats: 1,
  zoomLevel: 1,
  selectionStart: null,
  selectionEnd: null,
  masterVolume: 1,
  masterEffects: [],
  setBpm: (bpm) => set({ bpm }),
  play: () => set({ isPlaying: true }),
  pause: () => set({ isPlaying: false }),
  stop: () => set({ isPlaying: false, playheadBeats: 0 }),
  setPlayheadBeats: (playheadBeats) => set({ playheadBeats }),
  toggleRepeat: () => set((state) => ({ isRepeat: !state.isRepeat })),
  toggleSnap: () => set((state) => ({ isSnapEnabled: !state.isSnapEnabled })),
  setGridDivisionBeats: (gridDivisionBeats) => set({ gridDivisionBeats }),
  setZoomLevel: (zoomLevel) => set({ zoomLevel: Math.max(0.1, Math.min(10, zoomLevel)) }),
  setSelection: (start, end) => set({ selectionStart: start, selectionEnd: end }),
  clearSelection: () => set({ selectionStart: null, selectionEnd: null }),
  setMasterVolume: (masterVolume) => set({ masterVolume: Math.max(0, Math.min(2, masterVolume)) }),
  addMasterEffect: (type) => {
    const instance = createEffectInstance(type);
    set((state) => ({
      masterEffects: [...state.masterEffects, instance],
    }));
    return instance.id;
  },
  removeMasterEffect: (effectId) => set((state) => ({
    masterEffects: state.masterEffects.filter((e) => e.id !== effectId),
  })),
  updateMasterEffect: (effectId, settings) => set((state) => ({
    masterEffects: state.masterEffects.map((effect) =>
      effect.id === effectId ? ({ ...effect, settings } as EffectInstance) : effect
    ),
  })),
  reorderMasterEffects: (fromIndex, toIndex) => set((state) => {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= state.masterEffects.length ||
      toIndex >= state.masterEffects.length ||
      fromIndex === toIndex
    ) {
      return state;
    }
    const next = [...state.masterEffects];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    return { masterEffects: next };
  }),
  setTransportState: (state) => set({
    bpm: state.bpm,
    playheadBeats: state.playheadBeats,
    isRepeat: state.isRepeat,
    isSnapEnabled: state.isSnapEnabled ?? true,
    gridDivisionBeats: state.gridDivisionBeats ?? 1,
    zoomLevel: state.zoomLevel,
    selectionStart: state.selectionStart,
    selectionEnd: state.selectionEnd,
    // Older saved projects won't have this field - default to unity gain.
    masterVolume: Math.max(0, Math.min(2, state.masterVolume ?? 1)),
    masterEffects: normalizeEffectsList(state.masterEffects),
  }),
}));

// Base pixels per beat (at zoom level 1)
export const BASE_PIXELS_PER_BEAT = 40;

// Get the effective pixels per beat based on current zoom level
export const usePixelsPerBeat = () => {
  const zoomLevel = useTransportStore((s) => s.zoomLevel);
  return BASE_PIXELS_PER_BEAT * zoomLevel;
};
