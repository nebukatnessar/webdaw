import { useState, useCallback, useEffect, useMemo } from 'react';
import type { RefObject } from 'react';
import styles from './ArrangeView.module.css';
import useTrackStore, { type TrackState } from '../../store/trackStore';
import { useTransportStore, usePixelsPerBeat } from '../../store/transportStore';
import { BEATS_PER_BAR, MIN_TOTAL_BARS, TIMELINE_MARGIN_BARS } from '../../constants';
import * as engine from '../../audio/engine';
import { getActiveTakeNumber, getTrackDisplayHeight, groupTakes } from '../../audio/takes';
import ClipBlock from './ClipBlock';
import MidiMiniRoll from './MidiMiniRoll';
import Ruler from './Ruler';
import { useMidiStore } from '../../store/midiStore';

interface Props {
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  onOpenMidiClip?: (clipId: string, trackId: string) => void;
}

// How close (in px) the playhead can get to the visible edge before the
// arrange view auto-scrolls to keep it in view during playback.
const AUTO_SCROLL_MARGIN = 60;

export default function ArrangeView({ scrollRef, onScroll, onOpenMidiClip }: Props) {
  const tracks = useTrackStore((s: TrackState) => s.tracks);
  const midiNotes = useMidiStore((s) => s.notes);
  const addClip = useTrackStore((s: TrackState) => s.addClipToTrack);
  const moveClip = useTrackStore((s: TrackState) => s.moveClip);
  const selectTrack = useTrackStore((s: TrackState) => s.selectTrack);
  const selectedTrackIds = useTrackStore((s: TrackState) => s.selectedTrackIds);
  const activeTrackId = useTrackStore((s: TrackState) => s.activeTrackId);
  const clearClipSelection = useTrackStore((s: TrackState) => s.clearSelectedClips);
  const playheadBeats = useTransportStore((s) => s.playheadBeats);
  const isPlaying = useTransportStore((s) => s.isPlaying);
  const isSnapEnabled = useTransportStore((s) => s.isSnapEnabled);
  const gridDivisionBeats = useTransportStore((s) => s.gridDivisionBeats);
  const pixelsPerBeat = usePixelsPerBeat();
  const setZoomLevel = useTransportStore((s) => s.setZoomLevel);
  const selectionStart = useTransportStore((s) => s.selectionStart);
  const selectionEnd = useTransportStore((s) => s.selectionEnd);
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null);

  // Timeline length grows to fit the furthest clip instead of truncating at
  // a fixed bar count - short/empty projects still get a sane minimum.
  const totalBars = useMemo(() => {
    const furthestBeat = tracks.reduce((max, track) => {
      const trackMax = track.clips.reduce((m, c) => Math.max(m, c.startBeat + c.durationBeats), 0);
      return Math.max(max, trackMax);
    }, 0);
    const neededBars = Math.ceil(furthestBeat / BEATS_PER_BAR) + TIMELINE_MARGIN_BARS;
    return Math.max(MIN_TOTAL_BARS, neededBars);
  }, [tracks]);
  const totalWidth = totalBars * BEATS_PER_BAR * pixelsPerBeat;

  // Auto-scroll to keep the playhead in view while playing, without
  // fighting a manual scroll: only nudge scrollLeft once the playhead
  // actually nears/exceeds the visible edge, rather than recentering it.
  useEffect(() => {
    if (!isPlaying) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    const playheadX = playheadBeats * pixelsPerBeat;
    const viewLeft = scroll.scrollLeft;
    const viewRight = viewLeft + scroll.clientWidth;

    if (playheadX > viewRight - AUTO_SCROLL_MARGIN) {
      scroll.scrollLeft = playheadX - AUTO_SCROLL_MARGIN;
    } else if (playheadX < viewLeft) {
      scroll.scrollLeft = playheadX;
    }
  }, [isPlaying, playheadBeats, pixelsPerBeat, scrollRef]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.altKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1; // Scroll down = zoom out, scroll up = zoom in
      const newZoom = useTransportStore.getState().zoomLevel * delta;
      setZoomLevel(newZoom);
    }
  }, [setZoomLevel]);

  // Handle lane click for track selection and clip selection clearing
  const handleLaneClick = (e: React.MouseEvent, trackId: string) => {
    // Ignore clicks on clips (they handle their own logic)
    if ((e.target as HTMLElement).closest('[data-clip]')) return;
    
    // Clear clip selection when clicking on empty lane area
    clearClipSelection();
    
    if (e.ctrlKey || e.metaKey) {
      selectTrack(trackId);
    } else if (e.shiftKey) {
      selectTrack(trackId);
    } else {
      useTrackStore.getState().selectOnlyTrack(trackId);
    }
  };

  const handleBelowDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragOverTrackId('__below__');
  };

  const handleBelowDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOverTrackId(null);
    const audioFiles = Array.from(e.dataTransfer.files).filter(
      (f) => f.type.startsWith('audio/') || f.name.toLowerCase().endsWith('.wav'),
    );
    if (audioFiles.length === 0) return;
    // Use x position on the timeline
    const scroll = scrollRef.current!;
    const rect = scroll.getBoundingClientRect();
    const contentX = e.clientX - rect.left + scroll.scrollLeft;
    let startBeat = contentX / pixelsPerBeat;
    
    // Apply snapping if enabled
    if (isSnapEnabled) {
      startBeat = Math.round(startBeat / gridDivisionBeats) * gridDivisionBeats;
    }
    
    void Promise.all(
      audioFiles.map(async (file) => {
        const buffer = await engine.decodeFile(file);
        const bufferId = `buf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        engine.storeBuffer(bufferId, buffer);
        const bpm = useTransportStore.getState().bpm;
        return {
          name: file.name.replace(/\.[^.]+$/, ''),
          durationBeats: (buffer.duration * bpm) / 60,
          audioBufferId: bufferId,
        };
      }),
    )
      .then((clipData) => {
        useTrackStore.getState().createTracksForClips(clipData, startBeat);
      })
      .catch(() => undefined);
  };

  const handleEmptyDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragOverTrackId('__empty__');
  };

  const handleEmptyDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOverTrackId(null);

    const audioFiles = Array.from(e.dataTransfer.files).filter(
      (f) => f.type.startsWith('audio/') || f.name.toLowerCase().endsWith('.wav'),
    );
    if (audioFiles.length === 0) return;

    // Snap current playhead to nearest grid division if snap is enabled
    let startBeat = playheadBeats;
    if (isSnapEnabled) {
      startBeat = Math.round(startBeat / gridDivisionBeats) * gridDivisionBeats;
    }

    void Promise.all(
      audioFiles.map(async (file) => {
        const buffer = await engine.decodeFile(file);
        const bufferId = `buf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        engine.storeBuffer(bufferId, buffer);
        const bpm = useTransportStore.getState().bpm;
        return {
          name: file.name.replace(/\.[^.]+$/, ''),
          durationBeats: (buffer.duration * bpm) / 60,
          audioBufferId: bufferId,
        };
      }),
    )
      .then((clipData) => {
        useTrackStore.getState().createTracksForClips(clipData, startBeat);
      })
      .catch(() => undefined);
  };

  const handleDragOver = (e: React.DragEvent, trackId: string) => {
    const hasFile = e.dataTransfer.types.includes('Files');
    const hasClip = e.dataTransfer.types.includes('text/x-clip-id');
    if (!hasFile && !hasClip) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = hasFile ? 'copy' : 'move';
    setDragOverTrackId(trackId);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    // Ignore events that are just the cursor moving into a child element
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOverTrackId(null);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, trackId: string) => {
    e.preventDefault();
    setDragOverTrackId(null);

    const scroll = scrollRef.current!;
    const rect = scroll.getBoundingClientRect();
    const contentX = e.clientX - rect.left + scroll.scrollLeft;

    // ── Internal clip move ──────────────────────────────────────────────────
    const clipId = e.dataTransfer.getData('text/x-clip-id');
    if (clipId) {
      const beatOffset = parseFloat(e.dataTransfer.getData('text/x-clip-beat-offset') || '0');
      let rawBeat = Math.max(0, contentX / pixelsPerBeat - beatOffset);
      
      // Apply snapping if enabled
      if (isSnapEnabled) {
        rawBeat = Math.round(rawBeat / gridDivisionBeats) * gridDivisionBeats;
      }
      
      moveClip(clipId, trackId, rawBeat);
      return;
    }

    // ── File import ─────────────────────────────────────────────────────────
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (!file.type.startsWith('audio/') && !file.name.toLowerCase().endsWith('.wav')) return;

    // Apply snapping if enabled
    let startBeat = contentX / pixelsPerBeat;
    if (isSnapEnabled) {
      startBeat = Math.round(startBeat / gridDivisionBeats) * gridDivisionBeats;
    }

    void engine.decodeFile(file).then((buffer) => {
      const bufferId = `buf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      engine.storeBuffer(bufferId, buffer);
      const bpm = useTransportStore.getState().bpm;
      const durationBeats = (buffer.duration * bpm) / 60;
      addClip(trackId, { 
        startBeat,
        durationBeats,
        name: file.name.replace(/\.[^.]+$/, ''),
        audioBufferId: bufferId,
      });
    });
  };

  return (
    <div className={styles.outer}>
      <div className={styles.scroll} ref={scrollRef} onScroll={onScroll}>
        {/* Content container — full timeline width */}
        <div className={styles.inner} style={{ width: totalWidth }} onWheel={handleWheel}>

          {/* Ruler: sticky vertically, scrolls horizontally with content */}
          <Ruler pixelsPerBeat={pixelsPerBeat} scrollRef={scrollRef} totalBars={totalBars} />

          {/* Time selection overlay */}
          {selectionStart !== null && selectionEnd !== null && (
            <div
              className={styles.selectionOverlay}
              style={
                {
                  left: selectionStart * pixelsPerBeat,
                  width: (selectionEnd - selectionStart) * pixelsPerBeat,
                }
              }
            />
          )}

          {/* Track lanes */}
          <div className={styles.lanes}>
            {/* Playhead */}
            <div
              className={styles.playhead}
              style={{ left: playheadBeats * pixelsPerBeat }}
            />

            {tracks.map((track, i) => {
              const isSelected = selectedTrackIds.includes(track.id);
              const isActive = activeTrackId === track.id;
              const takeGroups = groupTakes(track.clips);
              const activeTakeNumbers = new Map(
                [...takeGroups].map(([groupId, takes]) => [groupId, getActiveTakeNumber(takes)]),
              );
              const compActiveGroups = new Set(
                [...takeGroups]
                  .filter(([, takes]) => takes.some((clip) => clip.comped) && !takes.some((clip) => clip.activeTake))
                  .map(([groupId]) => groupId),
              );
              const visibleClips = track.showAllTakes
                ? track.clips
                : track.clips.filter((clip) =>
                    !clip.takeGroupId || (compActiveGroups.has(clip.takeGroupId)
                      ? clip.comped
                      : clip.takeNumber === activeTakeNumbers.get(clip.takeGroupId)),
                  );
              
              // When a track has MIDI notes but no audio clips, show a
              // miniature piano roll spanning the lane so the MIDI content is
              // visible from the arrange view.
              const trackMidiNotes = midiNotes.filter((n) => n.trackId === track.id);
              const showMiniRoll = visibleClips.length === 0 && trackMidiNotes.length > 0;
              const minNoteStart = showMiniRoll
                ? Math.min(...trackMidiNotes.map((n) => n.startBeat))
                : 0;
              const maxNoteEnd = showMiniRoll
                ? Math.max(...trackMidiNotes.map((n) => n.startBeat + n.durationBeats))
                : 0;

              return (
                <div
                  key={track.id}
                  className={`${styles.lane} ${i % 2 === 1 ? styles.laneAlt : ''} $
                    ${dragOverTrackId === track.id ? styles.laneDropTarget : ''} $
                    ${isSelected ? styles.selected : ''} ${isActive ? styles.active : ''}`}
                  style={{ height: getTrackDisplayHeight(track) }}
                  onClick={(e) => handleLaneClick(e, track.id)}
                  onDragOver={(e) => handleDragOver(e, track.id)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, track.id)}
                  role="option"
                  aria-selected={isSelected}
                  aria-label={`Track ${track.name}`}
                >
                  {showMiniRoll && (
                    <div
                      className={styles.midiRegion}
                      style={{
                        left: minNoteStart * pixelsPerBeat,
                        width: Math.max(8, (maxNoteEnd - minNoteStart) * pixelsPerBeat),
                      }}
                      title="MIDI notes - open the piano roll to edit"
                    >
                      <MidiMiniRoll notes={trackMidiNotes} color={track.color} />
                    </div>
                  )}
                  {visibleClips.map((clip) => (
                    <ClipBlock
                      key={clip.id}
                      clip={clip}
                      showTakeLanes={!!track.showAllTakes}
                      isActiveTake={clip.takeGroupId ? (
                        compActiveGroups.has(clip.takeGroupId)
                          ? !!clip.comped
                          : clip.takeNumber === activeTakeNumbers.get(clip.takeGroupId)
                      ) : false}
                      isComped={!!clip.comped}
                      onOpenMidiClip={onOpenMidiClip}
                    />
                  ))}
                </div>
              );
            })}

            {tracks.length === 0 && (
              <div
                className={`${styles.emptyDropZone} $
                  ${dragOverTrackId === '__empty__' ? styles.emptyDropZoneOver : ''}`}
                onDragOver={handleEmptyDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleEmptyDrop}
              >
                {dragOverTrackId === '__empty__'
                  ? 'Release to create tracks'
                  : 'Drop audio files here to create tracks · or use "+ Track" above'}
              </div>
            )}

            {/* Always-visible drop zone below existing tracks */}
            {tracks.length > 0 && (
              <div
                className={`${styles.addTrackZone} $
                  ${dragOverTrackId === '__below__' ? styles.addTrackZoneOver : ''}`}
                onDragOver={handleBelowDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleBelowDrop}
              >
                {dragOverTrackId === '__below__' ? 'Release to add track' : '+ Drop audio files to add track'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}