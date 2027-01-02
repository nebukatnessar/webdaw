// Track Store with undo/redo functionality
import { create } from 'zustand';
import { Track, Clip, FadeType, EffectInstance, EffectType, MidiNote } from '../types/daw';
import { generateClipId } from '../utils/idGenerator';
import { groupTakes } from '../audio/takes';
import { createEffectInstance } from '../audio/effects';

export interface TrackState {
  tracks: Track[];
  selectedTrackIds: string[];
  activeTrackId: string | null;
  selectedClipIds: string[];
  undoStack: Track[][];
  redoStack: Track[][];
  clipboard: Clip[];  // Added clipboard to TrackState
  clipGainSessionActive: boolean;  // True between the first +/-/0 gain keypress and the keyup that ends the burst

  // Track and Clip Management
  addTrack: (track: Omit<Track, 'id' | 'clips'>) => void;
  createTracksForClips: (clips: { name: string; durationBeats: number; audioBufferId: string }[], startBeat: number) => void;
  updateTrack: (trackId: string, updates: Partial<Track>) => void;
  setTracks: (tracks: Track[]) => void;
  clearTracks: () => void;
  removeTrack: (trackId: string) => void;
  setActiveTrack: (trackId: string | null) => void;
  selectTrack: (trackId: string, mode?: 'toggle' | 'range' | 'replace') => void;
  deselectTrack: (trackId: string) => void;
  selectOnlyTrack: (trackId: string) => void;
  toggleTrackSelection: (trackId: string) => void;
  clearSelectedTracks: () => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, 'id' | 'trackId' | 'color'> & Partial<Pick<Clip, 'trackId' | 'color'>>) => void;
  addRecordedTakes: (takeSets: { trackId: string; clips: Omit<Clip, 'id' | 'trackId' | 'color'>[] }[]) => void;
  prepareTakeGroup: (
    trackIds: string[],
    startBeat: number,
    endBeat: number,
    takeGroupIds: Record<string, string>,
    baseTakeNumbers: Record<string, number>,
  ) => void;
  removeClipFromTrack: (trackId: string, clipId: string) => void;
  updateClip: (trackId: string, clipId: string, updates: Partial<Clip>) => void;
  selectClip: (clipId: string, additive?: boolean) => void;
  deselectClip: (clipId: string) => void;
  selectOnlyClip: (clipId: string) => void;
  toggleClipSelection: (clipId: string) => void;
  clearSelectedClips: () => void;
  splitClip: (trackId: string, clipId: string, splitBeat: number) => void;
  splitClipsAt: (splitBeats: number[], trackIds?: string[]) => void;
  quantizeSelected: (gridBeats: number) => void;
  trimClip: (clipId: string, updates: Pick<Clip, 'startBeat' | 'durationBeats'> & Partial<Pick<Clip, 'bufferOffsetBeats'>>) => void;
  addClip: {
    (trackId: string, clip: Omit<Clip, 'id' | 'trackId' | 'color'> & Partial<Pick<Clip, 'trackId' | 'color'>>): void;
    (trackId: string, startBeat: number, durationBeats: number, name: string, audioBufferId: string): void;
  };
  trimClipStart: (trackId: string, clipId: string, newStartBeat: number) => void;
  trimClipEnd: (trackId: string, clipId: string, newEndBeat: number) => void;
  moveClip: (clipId: string, newTrackId: string, newStartBeat: number) => void;
  resizeClip: (trackId: string, clipId: string, newStartBeat: number, newDuration: number) => void;
  cutSelectedClips: () => void;
  copySelectedClips: () => void;
  pasteClips: (targetTrackId: string, targetStartBeat: number) => void;
  deleteSelectedClips: () => void;
  undo: () => void;
  redo: () => void;
  adjustSelectedClipGain: (deltaDb: number) => void;
  setClipGainDb: (clipId: string, gainDb: number) => void;
  resetSelectedClipGain: () => void;
  endClipGainSession: () => void;
  setClipFadeIn: (clipId: string, durationBeats: number) => void;
  setClipFadeOut: (clipId: string, durationBeats: number) => void;
  setClipFadeType: (clipId: string, edge: 'in' | 'out', fadeType: FadeType) => void;
  slipClip: (trackId: string, clipId: string, bufferOffsetBeats: number) => void;

  // New functions for multi-track controls
  toggleArmSelected: () => void;
  toggleMuteSelected: () => void;
  toggleSoloSelected: () => void;
  deleteSelectedTracks: () => void;
  duplicateSelected: () => void;
  
  // Clip-level mute function
  toggleMuteSelectedClips: () => void;
  selectTake: (trackId: string, takeGroupId: string, takeNumber: number) => void;
  createTakeComp: (trackId: string, takeGroupId: string) => void;
  playTakeComp: (trackId: string, takeGroupId: string) => void;
  cycleTake: (trackId: string, direction: -1 | 1) => void;
  toggleTakeLanes: (trackId: string) => void;
  explodeTakeGroup: (trackId: string, takeGroupId: string) => void;
  
  // Reorder tracks by moving a track from one index to another
  reorderTrack: (fromIndex: number, toIndex: number) => void;

  // Dynamic per-track effects chain management
  addTrackEffect: (trackId: string, type: EffectType) => string;
  removeTrackEffect: (trackId: string, effectId: string) => void;
  updateTrackEffect: (trackId: string, effectId: string, settings: EffectInstance['settings']) => void;
  reorderTrackEffects: (trackId: string, fromIndex: number, toIndex: number) => void;

  // MIDI item (clip) creation and note editing
  createMidiClip: (trackId: string, startBeat: number, durationBeats: number, name?: string) => string | null;
  addMidiNoteToClip: (trackId: string, clipId: string, note: Omit<MidiNote, 'id' | 'trackId'>) => string;
  updateMidiNoteInClip: (trackId: string, clipId: string, noteId: string, updates: Partial<Omit<MidiNote, 'id' | 'trackId'>>) => void;
  removeMidiNotesFromClip: (trackId: string, clipId: string, noteIds: string[]) => void;
  moveMidiNotesInClip: (trackId: string, clipId: string, noteIds: string[], deltaBeats: number, deltaPitch: number) => void;
  resizeMidiNoteInClip: (trackId: string, clipId: string, noteId: string, durationBeats: number) => void;
}

// Clip gain adjustment bounds (issue #147). Values live on each clip as linear
// amplitude multipliers; the +/-/0 shortcuts work in dB and convert here.
const MIN_CLIP_GAIN_DB = -30;
const MAX_CLIP_GAIN_DB = 12;
const clipGainToDb = (clipGain: number | undefined): number =>
  Math.round(20 * Math.log10(clipGain ?? 1) * 10) / 10;
const dbToClipGain = (db: number): number => Math.pow(10, db / 20);

// Coalescing window for updateTrack undo snapshots: rapid updates to the same
// track and the same fields within this window share one undo entry, so a
// slider drag or effect tweak counts as one gesture instead of one per tick.
const UPDATE_TRACK_UNDO_COALESCE_MS = 1000;
let lastUpdateTrackUndo: { trackId: string; keys: string; at: number } | null = null;

// Helper function to get selected clips
const getSelectedClips = (tracks: Track[], selectedClipIds: string[]): { clip: Clip; trackId: string }[] => {
  const selectedClips: { clip: Clip; trackId: string }[] = [];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (selectedClipIds.includes(clip.id)) {
        selectedClips.push({ clip, trackId: track.id });
      }
    }
  }
  return selectedClips;
};

// Invariant: whenever tracks exist, at least one track is selected and activeTrackId
// points to an existing track. When no tracks exist, selection is empty.
function ensureTrackSelection(
  tracks: Track[],
  selectedTrackIds: string[],
  activeTrackId: string | null,
): { selectedTrackIds: string[]; activeTrackId: string | null } {
  if (tracks.length === 0) {
    return { selectedTrackIds: [], activeTrackId: null };
  }
  const validIds = new Set(tracks.map((t) => t.id));
  const nextSelected = selectedTrackIds.filter((id) => validIds.has(id));
  const nextActive = activeTrackId && validIds.has(activeTrackId)
    ? activeTrackId
    : nextSelected[0] ?? tracks[0].id;
  if (nextSelected.length === 0) {
    return { selectedTrackIds: [nextActive], activeTrackId: nextActive };
  }
  return { selectedTrackIds: nextSelected, activeTrackId: nextActive };
}

function cloneClipMidiNotes(clip: Clip, trackId: string): MidiNote[] | undefined {
  if (!clip.midiNotes) return undefined;
  return clip.midiNotes.map((n) => ({
    ...n,
    id: crypto.randomUUID(),
    trackId,
  }));
}

function splitMidiNotesAtOffset(
  notes: MidiNote[] | undefined,
  splitOffset: number,
  trackId: string,
): { left: MidiNote[]; right: MidiNote[] } {
  if (!notes || notes.length === 0) return { left: [], right: [] };
  const left: MidiNote[] = [];
  const right: MidiNote[] = [];
  for (const n of notes) {
    const noteEnd = n.startBeat + n.durationBeats;
    if (n.startBeat < splitOffset) {
      left.push({
        ...n,
        durationBeats: Math.min(n.durationBeats, splitOffset - n.startBeat),
      });
    }
    if (noteEnd > splitOffset) {
      const rightStart = Math.max(0, n.startBeat - splitOffset);
      const rightDur = noteEnd - Math.max(n.startBeat, splitOffset);
      if (rightDur > 0) {
        right.push({
          ...n,
          id: crypto.randomUUID(),
          trackId,
          startBeat: rightStart,
          durationBeats: rightDur,
        });
      }
    }
  }
  return { left, right };
}

export const useTrackStore = create<TrackState>((set) => ({
  tracks: [],
  selectedTrackIds: [],
  activeTrackId: null,
  selectedClipIds: [],
  undoStack: [],
  redoStack: [],
  clipboard: [],
  clipGainSessionActive: false,

  // Track and Clip Management
  addTrack: (track) => {
    const id = Date.now().toString();
    set((state) => ({
      tracks: [...state.tracks, { ...track, id, clips: [], effects: track.effects ?? [] }],
      activeTrackId: state.activeTrackId || id,
      selectedTrackIds: state.selectedTrackIds.length === 0 ? [id] : state.selectedTrackIds,
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
  },

  createTracksForClips: (clips, startBeat) => {
    set((state) => {
      const newTracks: Track[] = clips.map((clip, index) => {
        const id = `${Date.now()}-${index}`;
        return {
          id,
          name: clip.name,
          muted: false,
          soloed: false,
          armed: false,
          volume: 1,
          pan: 0,
          color: '#4f46e5',
          effects: [],
          clips: [{
            ...clip,
            id: generateClipId(),
            trackId: id,
            color: '#4f46e5',
            startBeat,
          }],
        };
      });

      return {
        tracks: [...state.tracks, ...newTracks],
        activeTrackId: newTracks[0]?.id ?? state.activeTrackId,
        selectedTrackIds: newTracks.length > 0 ? [newTracks[0].id] : state.selectedTrackIds,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  updateTrack: (trackId, updates) => {
    set((state) => {
      const now = Date.now();
      const keys = Object.keys(updates).sort().join(',');
      const isContinuation =
        lastUpdateTrackUndo !== null &&
        lastUpdateTrackUndo.trackId === trackId &&
        lastUpdateTrackUndo.keys === keys &&
        now - lastUpdateTrackUndo.at < UPDATE_TRACK_UNDO_COALESCE_MS;
      lastUpdateTrackUndo = { trackId, keys, at: now };

      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId ? { ...track, ...updates } : track
        ),
        undoStack: isContinuation ? state.undoStack : [...state.undoStack, state.tracks],
        redoStack: isContinuation ? state.redoStack : [],
      };
    });
  },

  setTracks: (tracks) => {
    const selection = ensureTrackSelection(tracks, [], null);
    set({
      tracks,
      ...selection,
      selectedClipIds: [],
      undoStack: [],
      redoStack: [],
    });
  },

  clearTracks: () => {
    set({
      tracks: [],
      selectedTrackIds: [],
      activeTrackId: null,
      selectedClipIds: [],
      undoStack: [],
      redoStack: [],
    });
  },

  removeTrack: (trackId) => {
    set((state) => {
      const newTracks = state.tracks.filter((t) => t.id !== trackId);
      const selection = ensureTrackSelection(
        newTracks,
        state.selectedTrackIds.filter((id) => id !== trackId),
        state.activeTrackId === trackId ? null : state.activeTrackId,
      );
      return {
        tracks: newTracks,
        ...selection,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  setActiveTrack: (trackId) => {
    set((state) => {
      if (state.tracks.length === 0) return { activeTrackId: null, selectedTrackIds: [] };
      if (!trackId) return state;
      return {
        activeTrackId: trackId,
        selectedTrackIds: state.selectedTrackIds.includes(trackId)
          ? state.selectedTrackIds
          : [trackId],
      };
    });
  },

  selectTrack: (trackId, mode) => {
    set((state) => {
      if (mode === 'replace') {
        return { selectedTrackIds: [trackId], activeTrackId: trackId };
      }
      if (mode === 'toggle') {
        if (state.selectedTrackIds.includes(trackId)) {
          // Never deselect the last remaining track
          if (state.selectedTrackIds.length <= 1) return state;
          const remaining = state.selectedTrackIds.filter((id) => id !== trackId);
          return {
            selectedTrackIds: remaining,
            activeTrackId: state.activeTrackId === trackId ? remaining[0] : state.activeTrackId,
          };
        }
        return {
          selectedTrackIds: [...state.selectedTrackIds, trackId],
          activeTrackId: state.activeTrackId ?? trackId,
        };
      }
      if (mode === 'range') {
        const anchorId = state.activeTrackId ?? state.selectedTrackIds[0] ?? state.tracks[0]?.id;
        const anchor = anchorId ? state.tracks.findIndex((track) => track.id === anchorId) : -1;
        const target = state.tracks.findIndex((track) => track.id === trackId);
        if (anchor !== -1 && target !== -1) {
          return {
            selectedTrackIds: state.tracks
              .slice(Math.min(anchor, target), Math.max(anchor, target) + 1)
              .map((track) => track.id),
            activeTrackId: anchorId,
          };
        }
      }
      return {
        selectedTrackIds: state.selectedTrackIds.includes(trackId)
          ? state.selectedTrackIds
          : [...state.selectedTrackIds, trackId],
        activeTrackId: state.activeTrackId ?? trackId,
      };
    });
  },

  deselectTrack: (trackId) => {
    set((state) => {
      if (state.selectedTrackIds.length <= 1 && state.selectedTrackIds.includes(trackId)) {
        return state;
      }
      const remaining = state.selectedTrackIds.filter((id) => id !== trackId);
      const selection = ensureTrackSelection(
        state.tracks,
        remaining,
        state.activeTrackId === trackId ? null : state.activeTrackId,
      );
      return selection;
    });
  },

  selectOnlyTrack: (trackId) => {
    set({
      selectedTrackIds: [trackId],
      activeTrackId: trackId,
    });
  },

  toggleTrackSelection: (trackId) => {
    set((state) => {
      if (state.selectedTrackIds.includes(trackId)) {
        if (state.selectedTrackIds.length <= 1) return state;
        const remaining = state.selectedTrackIds.filter((id) => id !== trackId);
        return {
          selectedTrackIds: remaining,
          activeTrackId: state.activeTrackId === trackId ? remaining[0] : state.activeTrackId,
        };
      }
      return {
        selectedTrackIds: [...state.selectedTrackIds, trackId],
        activeTrackId: state.activeTrackId ?? trackId,
      };
    });
  },

  clearSelectedTracks: () => {
    set((state) => ensureTrackSelection(state.tracks, [], state.activeTrackId));
  },

  addClipToTrack: (trackId, clip) => {
    set((state) => ({
      tracks: state.tracks.map((track) =>
        track.id === trackId
          ? {
              ...track,
              clips: [...track.clips, {
                ...clip,
                id: generateClipId(),
                trackId,
                color: clip.color ?? track.color,
              }],
            }
          : track
      ),
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
  },

  addRecordedTakes: (takeSets) => {
    set((state) => {
      const passCount = Math.max(0, ...takeSets.map((takeSet) => takeSet.clips.length));
      if (passCount === 0) return state;

      let tracks = state.tracks;
      let undoStack = state.undoStack;
      for (let pass = 0; pass < passCount; pass++) {
        const passTakes = takeSets.filter((takeSet) => takeSet.clips[pass]);
        if (passTakes.length === 0) continue;
        undoStack = [...undoStack, tracks];
        tracks = tracks.map((track) => {
          const takeSet = passTakes.find((item) => item.trackId === track.id);
          const take = takeSet?.clips[pass];
          if (!take) return track;
          const clips = track.clips.map((clip) =>
            clip.takeGroupId === take.takeGroupId ? { ...clip, activeTake: false } : clip,
          );
          return {
            ...track,
            clips: [...clips, {
              ...take,
              id: generateClipId(),
              trackId: track.id,
              color: track.color,
              activeTake: true,
            }],
          };
        });
      }

      return { tracks, undoStack, redoStack: [] };
    });
  },

  prepareTakeGroup: (trackIds, startBeat, endBeat, takeGroupIds, baseTakeNumbers) => {
    set((state) => {
      const targetTrackIds = new Set(trackIds);
      let didChange = false;
      const tracks = state.tracks.map((track) => {
        if (!targetTrackIds.has(track.id)) return track;
        return {
          ...track,
          clips: track.clips.flatMap((clip) => {
            if (clip.takeGroupId || clip.startBeat + clip.durationBeats <= startBeat || clip.startBeat >= endBeat) {
              return [clip];
            }

            const boundaries = [startBeat, endBeat].filter(
              (beat) => beat > clip.startBeat && beat < clip.startBeat + clip.durationBeats,
            );
            const splitPoints = [clip.startBeat, ...boundaries, clip.startBeat + clip.durationBeats];
            return splitPoints.slice(1).map((segmentEnd, index) => {
              const segmentStart = splitPoints[index];
              const isInsideSelection = segmentStart >= startBeat && segmentEnd <= endBeat;
              if (isInsideSelection) didChange = true;
              return {
                ...clip,
                id: index === 0 ? clip.id : generateClipId(),
                startBeat: segmentStart,
                durationBeats: segmentEnd - segmentStart,
                bufferOffsetBeats: (clip.bufferOffsetBeats ?? 0) + segmentStart - clip.startBeat,
                fadeInDuration: segmentStart === clip.startBeat ? clip.fadeInDuration : 0,
                fadeOutDuration: segmentEnd === clip.startBeat + clip.durationBeats ? clip.fadeOutDuration : 0,
                ...(isInsideSelection ? {
                  takeGroupId: takeGroupIds[track.id],
                  takeNumber: (baseTakeNumbers[track.id] ?? 0) + 1,
                  activeTake: true,
                  comped: false,
                } : {}),
              };
            });
          }),
        };
      });

      return didChange
        ? { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] }
        : state;
    });
  },

  addClip: ((trackId: string, clipOrStartBeat: number | (Omit<Clip, 'id' | 'trackId' | 'color'> & Partial<Pick<Clip, 'trackId' | 'color'>>), durationBeats?: number, name?: string, audioBufferId?: string) => {
    const clip = typeof clipOrStartBeat === 'number'
      ? {
          startBeat: clipOrStartBeat,
          durationBeats: durationBeats ?? 0,
          name: name ?? 'Audio',
          audioBufferId,
        }
      : clipOrStartBeat;
    useTrackStore.getState().addClipToTrack(trackId, clip);
  }) as TrackState['addClip'],

  removeClipFromTrack: (trackId, clipId) => {
    set((state) => ({
      tracks: state.tracks.map((track) =>
        track.id === trackId
          ? { ...track, clips: track.clips.filter((c) => c.id !== clipId) }
          : track
      ),
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
  },

  updateClip: (trackId, clipId, updates) => {
    set((state) => ({
      tracks: state.tracks.map((track) =>
        track.id === trackId
          ? {
              ...track,
              clips: track.clips.map((clip) =>
                clip.id === clipId ? { ...clip, ...updates } : clip
              ),
            }
          : track
      ),
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
  },

  selectClip: (clipId, additive = false) => {
    set((state) => ({
      selectedClipIds: additive
        ? state.selectedClipIds.includes(clipId)
          ? state.selectedClipIds
          : [...state.selectedClipIds, clipId]
        : [clipId],
    }));
  },

  deselectClip: (clipId) => {
    set((state) => ({
      selectedClipIds: state.selectedClipIds.filter((id) => id !== clipId),
    }));
  },

  selectOnlyClip: (clipId) => {
    set({ selectedClipIds: [clipId] });
  },

  toggleClipSelection: (clipId) => {
    set((state) => ({
      selectedClipIds: state.selectedClipIds.includes(clipId)
        ? state.selectedClipIds.filter((id) => id !== clipId)
        : [...state.selectedClipIds, clipId],
    }));
  },

  clearSelectedClips: () => {
    set({ selectedClipIds: [] });
  },

  splitClip: (trackId, clipId, splitBeat) => {
    set((state) => {
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track) return state;

      const clip = track.clips.find((c) => c.id === clipId);
      if (!clip) return state;

      if (splitBeat <= clip.startBeat || splitBeat >= clip.startBeat + clip.durationBeats) {
        return state;
      }

      const splitOffset = splitBeat - clip.startBeat;
      const splitMidi = clip.kind === 'midi'
        ? splitMidiNotesAtOffset(clip.midiNotes, splitOffset, trackId)
        : null;

      const newClip: Clip = {
        ...clip,
        id: generateClipId(),
        startBeat: splitBeat,
        durationBeats: clip.startBeat + clip.durationBeats - splitBeat,
        bufferOffsetBeats: (clip.bufferOffsetBeats ?? 0) + splitBeat - clip.startBeat,
        ...(splitMidi ? { midiNotes: splitMidi.right } : {}),
      };

      const updatedClip: Clip = {
        ...clip,
        durationBeats: splitBeat - clip.startBeat,
        ...(splitMidi ? { midiNotes: splitMidi.left } : {}),
      };

      return {
        tracks: state.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips
                  .filter((c) => c.id !== clipId)
                  .concat([updatedClip, newClip]),
              }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  trimClip: (clipId, updates) => {
    set((state) => {
      let found = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          found = true;
          if (clip.kind === 'midi' && updates.startBeat !== clip.startBeat && clip.midiNotes) {
            const delta = updates.startBeat - clip.startBeat;
            const shiftedNotes = clip.midiNotes
              .map((n) => ({ ...n, startBeat: n.startBeat - delta }))
              .filter((n) => n.startBeat + n.durationBeats > 0 && n.startBeat < updates.durationBeats)
              .map((n) => {
                if (n.startBeat < 0) {
                  return { ...n, startBeat: 0, durationBeats: n.durationBeats + n.startBeat };
                }
                return n;
              });
            return { ...clip, ...updates, midiNotes: shiftedNotes };
          }
          return { ...clip, ...updates };
        }),
      }));
      return found
        ? { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] }
        : state;
    });
  },

  splitClipsAt: (splitBeats, trackIds) => {
    set((state) => {
      const boundaries = [...new Set(splitBeats.filter(Number.isFinite))].sort((a, b) => a - b);

      // Split only on the target tracks (issue #152): explicit trackIds if
      // given, otherwise the selected tracks, falling back to the active
      // track, and defensively to all tracks.
      let targetTrackIds: string[];
      if (trackIds) {
        targetTrackIds = trackIds;
      } else if (state.selectedTrackIds.length > 0) {
        targetTrackIds = state.selectedTrackIds;
      } else if (state.activeTrackId) {
        targetTrackIds = [state.activeTrackId];
      } else {
        targetTrackIds = state.tracks.map((t) => t.id);
      }
      const target = new Set(targetTrackIds);

      let didSplit = false;
      const tracks = state.tracks.map((track) => {
        // Untouched tracks keep their object identity (issue #152)
        if (!target.has(track.id)) return track;
        return {
          ...track,
          clips: track.clips.flatMap((clip) => {
            const clipBoundaries = boundaries.filter(
              (beat) => beat > clip.startBeat && beat < clip.startBeat + clip.durationBeats
            );
            if (clipBoundaries.length === 0) return [clip];

            didSplit = true;
            const splitPoints = [clip.startBeat, ...clipBoundaries, clip.startBeat + clip.durationBeats];
            return splitPoints.slice(1).map((endBeat, index) => {
              const segStart = splitPoints[index];
              const segDur = endBeat - segStart;
              let midiNotes = clip.midiNotes;
              if (clip.kind === 'midi' && clip.midiNotes) {
                const segOffsetStart = segStart - clip.startBeat;
                const segOffsetEnd = endBeat - clip.startBeat;
                midiNotes = clip.midiNotes
                  .filter((n) => n.startBeat + n.durationBeats > segOffsetStart && n.startBeat < segOffsetEnd)
                  .map((n) => {
                    const clampedStart = Math.max(n.startBeat, segOffsetStart);
                    const clampedEnd = Math.min(n.startBeat + n.durationBeats, segOffsetEnd);
                    return {
                      ...n,
                      id: index === 0 ? n.id : crypto.randomUUID(),
                      startBeat: clampedStart - segOffsetStart,
                      durationBeats: clampedEnd - clampedStart,
                    };
                  });
              }
              return {
                ...clip,
                id: index === 0 ? clip.id : generateClipId(),
                startBeat: segStart,
                durationBeats: segDur,
                bufferOffsetBeats: (clip.bufferOffsetBeats ?? 0) + segStart - clip.startBeat,
                ...(clip.kind === 'midi' ? { midiNotes } : {}),
              };
            });
          }),
        };
      });

      if (!didSplit) return state;
      return {
        tracks,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  quantizeSelected: (gridBeats) => {
    set((state) => {
      if (!Number.isFinite(gridBeats) || gridBeats <= 0) return state;

      let didQuantize = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (!state.selectedClipIds.includes(clip.id)) return clip;
          const startBeat = Math.round(clip.startBeat / gridBeats) * gridBeats;
          if (startBeat === clip.startBeat) return clip;
          didQuantize = true;
          return { ...clip, startBeat };
        }),
      }));

      if (!didQuantize) return state;
      return {
        tracks,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  trimClipStart: (trackId, clipId, newStartBeat) => {
    set((state) => {
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track) return state;

      const clip = track.clips.find((c) => c.id === clipId);
      if (!clip) return state;

      if (newStartBeat >= clip.startBeat + clip.durationBeats) return state;

      const updatedClip = {
        ...clip,
        startBeat: newStartBeat,
        durationBeats: clip.startBeat + clip.durationBeats - newStartBeat,
      };

      return {
        tracks: state.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? updatedClip : c)),
              }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  trimClipEnd: (trackId, clipId, newEndBeat) => {
    set((state) => {
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track) return state;

      const clip = track.clips.find((c) => c.id === clipId);
      if (!clip) return state;

      if (newEndBeat <= clip.startBeat) return state;

      const updatedClip = {
        ...clip,
        durationBeats: newEndBeat - clip.startBeat,
      };

      return {
        tracks: state.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? updatedClip : c)),
              }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  moveClip: (clipId, newTrackId, newStartBeat) => {
    set((state) => {
      const sourceTrack = state.tracks.find((t) => t.clips.some((c) => c.id === clipId));
      if (!sourceTrack) return state;

      const clip = sourceTrack.clips.find((c) => c.id === clipId);
      if (!clip) return state;

      return {
        tracks: state.tracks.map((track) => {
          if (track.id === sourceTrack.id) {
            if (track.id === newTrackId) {
              // Same track: update the clip in place instead of remove-then-add
              return {
                ...track,
                clips: track.clips.map((c) =>
                  c.id === clipId ? { ...c, startBeat: newStartBeat } : c
                ),
              };
            }
            return {
              ...track,
              clips: track.clips.filter((c) => c.id !== clipId),
            };
          }
          if (track.id === newTrackId) {
            const movedClip: Clip = {
              ...clip,
              startBeat: newStartBeat,
              trackId: newTrackId,
              ...(clip.midiNotes ? { midiNotes: clip.midiNotes.map((n) => ({ ...n, trackId: newTrackId })) } : {}),
            };
            return {
              ...track,
              clips: [...track.clips, movedClip],
            };
          }
          return track;
        }),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  resizeClip: (trackId, clipId, newStartBeat, newDuration) => {
    set((state) => {
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? { ...clip, startBeat: newStartBeat, durationBeats: newDuration }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  slipClip: (trackId, clipId, bufferOffsetBeats) => {
    set((state) => {
      let found = false;
      const tracks = state.tracks.map((track) => {
        if (track.id !== trackId) return track;
        return {
          ...track,
          clips: track.clips.map((clip) => {
            if (clip.id !== clipId) return clip;
            found = true;
            return {
              ...clip,
              bufferOffsetBeats: Math.max(0, Math.round(bufferOffsetBeats * 1000) / 1000),
            };
          }),
        };
      });
      return found
        ? { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] }
        : state;
    });
  },

  cutSelectedClips: () => {
    set((state) => {
      const selectedClips = getSelectedClips(state.tracks, state.selectedClipIds);
      if (selectedClips.length === 0) return state;

      const newTracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((clip) => !state.selectedClipIds.includes(clip.id)),
      }));

      return {
        tracks: newTracks,
        clipboard: selectedClips.map(({ clip }) => clip),
        selectedClipIds: [],
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  copySelectedClips: () => {
    set((state) => {
      const selectedClips = getSelectedClips(state.tracks, state.selectedClipIds);
      if (selectedClips.length === 0) return state;

      return {
        clipboard: selectedClips.map(({ clip }) => clip),
      };
    });
  },

  pasteClips: (targetTrackId, targetStartBeat) => {
    set((state) => {
      if (state.clipboard.length === 0) return state;

      const batchStart = Math.min(...state.clipboard.map((clip) => clip.startBeat));
      const offset = targetStartBeat - batchStart;

      const newClips = state.clipboard.map((clip) => ({
        ...clip,
        id: generateClipId(),
        startBeat: clip.startBeat + offset,
        trackId: targetTrackId,
        ...(clip.midiNotes ? { midiNotes: cloneClipMidiNotes(clip, targetTrackId) } : {}),
      }));

      return {
        tracks: state.tracks.map((track) =>
          track.id === targetTrackId
            ? { ...track, clips: [...track.clips, ...newClips] }
            : track
        ),
        selectedClipIds: newClips.map((clip) => clip.id),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  deleteSelectedClips: () => {
    set((state) => {
      if (state.selectedClipIds.length === 0) return state;
      const newTracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((clip) => !state.selectedClipIds.includes(clip.id)),
      }));

      return {
        tracks: newTracks,
        selectedClipIds: [],
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  undo: () => {
    set((state) => {
      if (state.undoStack.length === 0) return state;

      const previousState = state.undoStack[state.undoStack.length - 1];
      const selection = ensureTrackSelection(previousState, state.selectedTrackIds, state.activeTrackId);
      return {
        tracks: previousState,
        ...selection,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [...state.redoStack, state.tracks],
        clipGainSessionActive: false,
      };
    });
  },

  redo: () => {
    set((state) => {
      if (state.redoStack.length === 0) return state;

      const nextState = state.redoStack[state.redoStack.length - 1];
      const selection = ensureTrackSelection(nextState, state.selectedTrackIds, state.activeTrackId);
      return {
        tracks: nextState,
        ...selection,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: state.redoStack.slice(0, -1),
        clipGainSessionActive: false,
      };
    });
  },

  adjustSelectedClipGain: (deltaDb) => {
    set((state) => {
      const selected = new Set(state.selectedClipIds);
      if (selected.size === 0) return state;

      let didAdjust = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (!selected.has(clip.id)) return clip;
          const nextDb = Math.round((clipGainToDb(clip.clipGain) + deltaDb) * 10) / 10;
          // At the bounds the adjustment no-ops for that clip
          if (nextDb > MAX_CLIP_GAIN_DB || nextDb < MIN_CLIP_GAIN_DB) return clip;
          didAdjust = true;
          return { ...clip, clipGain: dbToClipGain(nextDb) };
        }),
      }));

      if (!didAdjust) return state;
      // One undo snapshot per consecutive adjustment session, pushed on the
      // first keypress; later keypresses in the same burst only move gains.
      return {
        tracks,
        undoStack: state.clipGainSessionActive ? state.undoStack : [...state.undoStack, state.tracks],
        redoStack: state.clipGainSessionActive ? state.redoStack : [],
        clipGainSessionActive: true,
      };
    });
  },

  setClipGainDb: (clipId, gainDb) => {
    set((state) => {
      if (!Number.isFinite(gainDb)) return state;
      const clampedDb = Math.round(Math.min(MAX_CLIP_GAIN_DB, Math.max(MIN_CLIP_GAIN_DB, gainDb)) * 10) / 10;
      const nextGain = clampedDb === 0 ? 1 : dbToClipGain(clampedDb);

      let didChange = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          if (clipGainToDb(clip.clipGain) === clampedDb) return clip;
          didChange = true;
          return { ...clip, clipGain: nextGain };
        }),
      }));

      if (!didChange) return state;
      return {
        tracks,
        undoStack: state.clipGainSessionActive ? state.undoStack : [...state.undoStack, state.tracks],
        redoStack: state.clipGainSessionActive ? state.redoStack : [],
        clipGainSessionActive: true,
      };
    });
  },

  resetSelectedClipGain: () => {
    set((state) => {
      const selected = new Set(state.selectedClipIds);
      if (selected.size === 0) return state;

      let didReset = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (!selected.has(clip.id)) return clip;
          if ((clip.clipGain ?? 1) === 1) return clip;
          didReset = true;
          return { ...clip, clipGain: 1 };
        }),
      }));

      if (!didReset) return state;
      return {
        tracks,
        undoStack: state.clipGainSessionActive ? state.undoStack : [...state.undoStack, state.tracks],
        redoStack: state.clipGainSessionActive ? state.redoStack : [],
        clipGainSessionActive: true,
      };
    });
  },

  endClipGainSession: () => {
    set((state) => (state.clipGainSessionActive ? { clipGainSessionActive: false } : state));
  },

  setClipFadeIn: (clipId, durationBeats) => {
    set((state) => {
      if (!Number.isFinite(durationBeats) || durationBeats < 0) return state;
      let didChange = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          // A fade can never be longer than the clip itself (e.g. after a trim)
          const clamped = Math.min(durationBeats, clip.durationBeats);
          if ((clip.fadeInDuration ?? 0) === clamped) return clip;
          didChange = true;
          return { ...clip, fadeInDuration: clamped };
        }),
      }));
      if (!didChange) return state;
      return { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] };
    });
  },

  setClipFadeOut: (clipId, durationBeats) => {
    set((state) => {
      if (!Number.isFinite(durationBeats) || durationBeats < 0) return state;
      let didChange = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const clamped = Math.min(durationBeats, clip.durationBeats);
          if ((clip.fadeOutDuration ?? 0) === clamped) return clip;
          didChange = true;
          return { ...clip, fadeOutDuration: clamped };
        }),
      }));
      if (!didChange) return state;
      return { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] };
    });
  },

  setClipFadeType: (clipId, edge, fadeType) => {
    set((state) => {
      let didChange = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const current = edge === 'in'
            ? (clip.fadeInType ?? 'exponential')
            : (clip.fadeOutType ?? 'exponential');
          if (current === fadeType) return clip;
          didChange = true;
          return edge === 'in'
            ? { ...clip, fadeInType: fadeType }
            : { ...clip, fadeOutType: fadeType };
        }),
      }));
      if (!didChange) return state;
      return { tracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] };
    });
  },

  // New functions for multi-track controls
  toggleArmSelected: () => {
    set((state) => {
      if (state.selectedTrackIds.length === 0) return state;
      return {
        tracks: state.tracks.map((t) =>
          state.selectedTrackIds.includes(t.id)
            ? { ...t, armed: !t.armed }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  toggleMuteSelected: () => {
    set((state) => {
      if (state.selectedTrackIds.length === 0) return state;
      return {
        tracks: state.tracks.map((t) =>
          state.selectedTrackIds.includes(t.id)
            ? { ...t, muted: !t.muted }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  toggleSoloSelected: () => {
    set((state) => {
      // If any selected track is soloed, unsolo all selected tracks
      const anySoloed = state.selectedTrackIds.some((id) => {
        const track = state.tracks.find((t) => t.id === id);
        return track?.soloed;
      });
      return {
        tracks: state.tracks.map((t) =>
          state.selectedTrackIds.includes(t.id)
            ? { ...t, soloed: !anySoloed }
            : t
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  toggleMuteSelectedClips: () => {
    set((state) => {
      const selectedClipIds = new Set(state.selectedClipIds);
      if (selectedClipIds.size === 0) return state;

      let didToggle = false;
      const tracks = state.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (!selectedClipIds.has(clip.id)) return clip;
          didToggle = true;
          return { ...clip, muted: !clip.muted };
        }),
      }));

      if (!didToggle) return state;
      return {
        tracks,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  selectTake: (trackId, takeGroupId, takeNumber) => {
    set((state) => ({
      tracks: state.tracks.map((track) => track.id !== trackId ? track : {
        ...track,
        clips: track.clips.map((clip) => clip.takeGroupId === takeGroupId
          ? { ...clip, activeTake: clip.takeNumber === takeNumber }
          : clip),
      }),
    }));
  },

  createTakeComp: (trackId, takeGroupId) => {
    set((state) => {
      const selectedClipIds = new Set(state.selectedClipIds);
      const selectedTakeIds = new Set(
        state.tracks
          .find((track) => track.id === trackId)
          ?.clips.filter((clip) => clip.takeGroupId === takeGroupId && selectedClipIds.has(clip.id))
          .map((clip) => clip.id) ?? [],
      );
      if (selectedTakeIds.size === 0) return state;

      return {
        tracks: state.tracks.map((track) => track.id !== trackId ? track : {
          ...track,
          clips: track.clips.map((clip) => clip.takeGroupId === takeGroupId
            ? { ...clip, comped: selectedTakeIds.has(clip.id), activeTake: false }
            : clip),
        }),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  playTakeComp: (trackId, takeGroupId) => {
    set((state) => ({
      tracks: state.tracks.map((track) => track.id !== trackId ? track : {
        ...track,
        clips: track.clips.map((clip) => clip.takeGroupId === takeGroupId
          ? { ...clip, activeTake: false }
          : clip),
      }),
    }));
  },

  cycleTake: (trackId, direction) => {
    set((state) => {
      const track = state.tracks.find((item) => item.id === trackId);
      if (!track) return state;
      const groups = [...groupTakes(track.clips).entries()]
        .sort(([, a], [, b]) => Math.max(...a.map((clip) => clip.startBeat)) - Math.max(...b.map((clip) => clip.startBeat)));
      const [takeGroupId, takes] = groups[groups.length - 1] ?? [];
      if (!takeGroupId || !takes) return state;

      const takeNumbers = [...new Set(takes.map((clip) => clip.takeNumber ?? 0))].sort((a, b) => a - b);
      if (takeNumbers.length < 2) return state;
      const activeTakeNumber = takes.find((clip) => clip.activeTake)?.takeNumber ?? takeNumbers[takeNumbers.length - 1];
      const activeIndex = takeNumbers.indexOf(activeTakeNumber);
      const nextIndex = (activeIndex + direction + takeNumbers.length) % takeNumbers.length;
      const nextTakeNumber = takeNumbers[nextIndex];

      return {
        tracks: state.tracks.map((item) => item.id !== trackId ? item : {
          ...item,
          clips: item.clips.map((clip) => clip.takeGroupId === takeGroupId
            ? { ...clip, activeTake: clip.takeNumber === nextTakeNumber }
            : clip),
        }),
      };
    });
  },

  toggleTakeLanes: (trackId) => {
    set((state) => ({
      tracks: state.tracks.map((track) => track.id === trackId
        ? { ...track, showAllTakes: !track.showAllTakes }
        : track),
    }));
  },

  explodeTakeGroup: (trackId, takeGroupId) => {
    set((state) => {
      const track = state.tracks.find((item) => item.id === trackId);
      if (!track) return state;
      const group = groupTakes(track.clips).get(takeGroupId);
      if (!group) return state;
      const takeNumbers = [...new Set(group.map((clip) => clip.takeNumber ?? 0))].sort((a, b) => a - b);
      if (takeNumbers.length === 0) return state;
      const createdAt = Date.now();
      const newTracks: Track[] = takeNumbers.map((takeNumber, index) => {
        const id = `track-${createdAt}-${index}`;
        return {
          ...track,
          id,
          name: `${track.name} Take ${takeNumber}`,
          armed: false,
          recordingMode: 'layered',
          showAllTakes: false,
          clips: group
            .filter((clip) => clip.takeNumber === takeNumber)
            .map((clip) => ({ ...clip, id: generateClipId(), trackId: id, takeGroupId: undefined, takeNumber: undefined, activeTake: undefined, comped: undefined })),
        };
      });
      return {
        tracks: [...state.tracks, ...newTracks],
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  deleteSelectedTracks: () => {
    set((state) => {
      const selectedIds = new Set(state.selectedTrackIds);
      const newTracks = state.tracks.filter((t) => !selectedIds.has(t.id));
      
      // Update active track: if the active track was deleted, promote the nearest remaining track
      let newActiveTrackId = state.activeTrackId;
      let newSelectedTrackIds = state.selectedTrackIds.filter((id) => !selectedIds.has(id));
      
      if (state.activeTrackId !== null && selectedIds.has(state.activeTrackId)) {
        newActiveTrackId = null;
        newSelectedTrackIds = [];
        if (newTracks.length > 0) {
          // Prefer the first remaining track
          newActiveTrackId = newTracks[0].id;
          newSelectedTrackIds = [newActiveTrackId];
        }
      } else if (newSelectedTrackIds.length === 0 && newTracks.length > 0) {
        // If selection is empty but tracks remain, select the first track
        newActiveTrackId = newTracks[0].id;
        newSelectedTrackIds = [newActiveTrackId];
      }
      
      return {
        tracks: newTracks,
        selectedTrackIds: newSelectedTrackIds,
        activeTrackId: newActiveTrackId,
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  duplicateSelected: () => {
    set((state) => {
      const selectedClips = getSelectedClips(state.tracks, state.selectedClipIds);
      if (selectedClips.length === 0) return state;
      
      // Push current state to undo stack
      const newUndoStack = [...state.undoStack, state.tracks];
      
      // Calculate batchStart and batchEnd
      const batchStart = Math.min(...selectedClips.map(({ clip }) => clip.startBeat));
      const batchEnd = Math.max(...selectedClips.map(({ clip }) => clip.startBeat + clip.durationBeats));
      const offset = batchEnd - batchStart;
      
      // Create new clips with fresh IDs and offset positions
      const newClips: Clip[] = selectedClips.map(({ clip }) => ({
        ...clip,
        id: generateClipId(),
        startBeat: clip.startBeat + offset,
        ...(clip.midiNotes ? { midiNotes: cloneClipMidiNotes(clip, clip.trackId) } : {}),
      }));
      
      // Build a map of trackId -> clips to duplicate
      const clipsByTrackId: Record<string, Clip[]> = {};
      for (const clip of newClips) {
        if (!clipsByTrackId[clip.trackId]) {
          clipsByTrackId[clip.trackId] = [];
        }
        clipsByTrackId[clip.trackId].push(clip);
      }
      
      // Add duplicated clips to their original tracks
      const newTracks = state.tracks.map((track) => {
        const clipsToAdd = clipsByTrackId[track.id];
        if (clipsToAdd && clipsToAdd.length > 0) {
          return { ...track, clips: [...track.clips, ...clipsToAdd] };
        }
        return track;
      });
      
      // Select the newly duplicated clips
      const newSelectedClipIds = newClips.map((clip) => clip.id);
      
      return {
        tracks: newTracks,
        selectedClipIds: newSelectedClipIds,
        undoStack: newUndoStack,
        redoStack: [],
      };
    });
  },
  
  // Reorder tracks by moving a track from one index to another
  reorderTrack: (fromIndex: number, toIndex: number) => {
    set((state) => {
      const newTracks = [...state.tracks];
      const [trackToMove] = newTracks.splice(fromIndex, 1);
      newTracks.splice(toIndex, 0, trackToMove);
      return { tracks: newTracks, undoStack: [...state.undoStack, state.tracks], redoStack: [] };
    });
  },

  addTrackEffect: (trackId, type) => {
    const instance = createEffectInstance(type);
    set((state) => ({
      tracks: state.tracks.map((track) =>
        track.id === trackId
          ? { ...track, effects: [...(track.effects ?? []), instance] }
          : track
      ),
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
    return instance.id;
  },

  removeTrackEffect: (trackId, effectId) => {
    set((state) => ({
      tracks: state.tracks.map((track) =>
        track.id === trackId
          ? { ...track, effects: (track.effects ?? []).filter((e) => e.id !== effectId) }
          : track
      ),
      undoStack: [...state.undoStack, state.tracks],
      redoStack: [],
    }));
  },

  updateTrackEffect: (trackId, effectId, settings) => {
    set((state) => {
      const now = Date.now();
      const keys = `effect:${effectId}`;
      const isContinuation =
        lastUpdateTrackUndo !== null &&
        lastUpdateTrackUndo.trackId === trackId &&
        lastUpdateTrackUndo.keys === keys &&
        now - lastUpdateTrackUndo.at < UPDATE_TRACK_UNDO_COALESCE_MS;
      lastUpdateTrackUndo = { trackId, keys, at: now };

      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                effects: (track.effects ?? []).map((effect) =>
                  effect.id === effectId ? ({ ...effect, settings } as EffectInstance) : effect
                ),
              }
            : track
        ),
        undoStack: isContinuation ? state.undoStack : [...state.undoStack, state.tracks],
        redoStack: isContinuation ? state.redoStack : [],
      };
    });
  },

  reorderTrackEffects: (trackId, fromIndex, toIndex) => {
    set((state) => {
      const targetTrack = state.tracks.find((t) => t.id === trackId);
      const currentEffects = targetTrack?.effects ?? [];
      if (
        !targetTrack ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= currentEffects.length ||
        toIndex >= currentEffects.length ||
        fromIndex === toIndex
      ) {
        return state;
      }

      const reordered = [...currentEffects];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);

      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId ? { ...track, effects: reordered } : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  createMidiClip: (trackId, startBeat, durationBeats, name = 'MIDI') => {
    let createdId: string | null = null;
    set((state) => {
      const targetTrack = state.tracks.find((t) => t.id === trackId);
      if (!targetTrack) return state;
      const id = generateClipId();
      createdId = id;
      const clip: Clip = {
        id,
        trackId,
        startBeat: Math.max(0, startBeat),
        durationBeats: Math.max(0.25, durationBeats),
        name,
        color: targetTrack.color,
        kind: 'midi',
        midiNotes: [],
      };
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId ? { ...track, clips: [...track.clips, clip] } : track
        ),
        selectedClipIds: [id],
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
    return createdId;
  },

  addMidiNoteToClip: (trackId, clipId, note) => {
    const id = crypto.randomUUID();
    set((state) => {
      const targetTrack = state.tracks.find((t) => t.id === trackId);
      const targetClip = targetTrack?.clips.find((c) => c.id === clipId);
      if (!targetClip) return state;
      const newNote: MidiNote = {
        ...note,
        id,
        trackId,
        startBeat: Math.max(0, note.startBeat),
      };
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? { ...clip, midiNotes: [...(clip.midiNotes ?? []), newNote] }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
    return id;
  },

  updateMidiNoteInClip: (trackId, clipId, noteId, updates) => {
    set((state) => {
      const targetClip = state.tracks
        .find((t) => t.id === trackId)
        ?.clips.find((c) => c.id === clipId);
      if (!targetClip?.midiNotes?.some((n) => n.id === noteId)) return state;
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? {
                        ...clip,
                        midiNotes: (clip.midiNotes ?? []).map((n) =>
                          n.id === noteId ? { ...n, ...updates } : n
                        ),
                      }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  removeMidiNotesFromClip: (trackId, clipId, noteIds) => {
    set((state) => {
      const idSet = new Set(noteIds);
      const targetClip = state.tracks
        .find((t) => t.id === trackId)
        ?.clips.find((c) => c.id === clipId);
      if (!targetClip?.midiNotes?.some((n) => idSet.has(n.id))) return state;
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? {
                        ...clip,
                        midiNotes: (clip.midiNotes ?? []).filter((n) => !idSet.has(n.id)),
                      }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  moveMidiNotesInClip: (trackId, clipId, noteIds, deltaBeats, deltaPitch) => {
    set((state) => {
      const idSet = new Set(noteIds);
      const targetClip = state.tracks
        .find((t) => t.id === trackId)
        ?.clips.find((c) => c.id === clipId);
      if (!targetClip?.midiNotes?.some((n) => idSet.has(n.id))) return state;
      const maxStart = Math.max(0, targetClip.durationBeats - 1 / 16);
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? {
                        ...clip,
                        midiNotes: (clip.midiNotes ?? []).map((n) =>
                          idSet.has(n.id)
                            ? {
                                ...n,
                                startBeat: Math.min(maxStart, Math.max(0, n.startBeat + deltaBeats)),
                                pitch: Math.min(127, Math.max(0, n.pitch + deltaPitch)),
                              }
                            : n
                        ),
                      }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },

  resizeMidiNoteInClip: (trackId, clipId, noteId, durationBeats) => {
    set((state) => {
      const targetClip = state.tracks
        .find((t) => t.id === trackId)
        ?.clips.find((c) => c.id === clipId);
      const targetNote = targetClip?.midiNotes?.find((n) => n.id === noteId);
      if (!targetClip || !targetNote) return state;
      const maxDur = Math.max(1 / 16, targetClip.durationBeats - targetNote.startBeat);
      const clampedDur = Math.min(maxDur, Math.max(1 / 16, durationBeats));
      return {
        tracks: state.tracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                clips: track.clips.map((clip) =>
                  clip.id === clipId
                    ? {
                        ...clip,
                        midiNotes: (clip.midiNotes ?? []).map((n) =>
                          n.id === noteId ? { ...n, durationBeats: clampedDur } : n
                        ),
                      }
                    : clip
                ),
              }
            : track
        ),
        undoStack: [...state.undoStack, state.tracks],
        redoStack: [],
      };
    });
  },
}));

export default useTrackStore;