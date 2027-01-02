import { useState, useRef, useCallback, useEffect } from 'react';
import type { RefObject } from 'react';
import styles from './ArrangeView.module.css';
import { useTransportStore } from '../../store/transportStore';
import { useTrackStore } from '../../store/trackStore';
import { useRecordingStore } from '../../store/recordingStore';
import { BEATS_PER_BAR } from '../../constants';
import * as engine from '../../audio/engine';

interface Props {
  scrollRef: RefObject<HTMLDivElement | null>;
  pixelsPerBeat: number;
  totalBars: number;
}

export default function Ruler({ scrollRef, pixelsPerBeat, totalBars }: Props) {
  const [viewport, setViewport] = useState({ scrollLeft: 0, width: 1600 });

  // Track horizontal scroll & viewport width so the ruler only renders the
  // visible bar range instead of thousands of DOM ticks across long songs.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    let rafId = 0;
    const syncViewport = () => {
      rafId = 0;
      const nextLeft = scrollEl.scrollLeft;
      const nextWidth = scrollEl.clientWidth || 1600;
      setViewport((prev) =>
        prev.scrollLeft === nextLeft && prev.width === nextWidth
          ? prev
          : { scrollLeft: nextLeft, width: nextWidth },
      );
    };

    const scheduleSync = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncViewport);
    };

    syncViewport();
    scrollEl.addEventListener('scroll', scheduleSync, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null;
    observer?.observe(scrollEl);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', scheduleSync);
      observer?.disconnect();
    };
  }, [scrollRef]);

  const setPlayheadBeats = useTransportStore((s) => s.setPlayheadBeats);
  const setSelection = useTransportStore((s) => s.setSelection);
  const clearSelection = useTransportStore((s) => s.clearSelection);
  const gridDivisionBeats = useTransportStore((s) => s.gridDivisionBeats);
  const isRecording = useRecordingStore((s) => s.isRecording);
  const tracks = useTrackStore((s) => s.tracks);
  const isMultiTakeRecording = isRecording && tracks.some(
    (track) => track.armed && track.recordingMode === 'multiTake',
  );

  // Relocating the playhead used to always pause playback. Instead, if
  // something's already playing, reschedule from the new position so
  // playback carries on uninterrupted; setPlayheadBeats always runs so the
  // UI reflects the new position either way.
  const relocatePlayhead = useCallback((beat: number) => {
    if (useTransportStore.getState().isPlaying) {
      engine.seekDuringPlayback(
        useTrackStore.getState().tracks,
        beat,
        useTransportStore.getState().bpm,
      );
    }
    setPlayheadBeats(beat);
  }, [setPlayheadBeats]);

  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef(0);
  const initialPlayheadRef = useRef(0);
  const justDraggedRef = useRef(false);
  const hasMovedRef = useRef(false);

  const getBeatFromClientX = useCallback((clientX: number): number => {
    const scroll = scrollRef.current!;
    const rect = scroll.getBoundingClientRect();
    const contentX = clientX - rect.left + scroll.scrollLeft;
    return Math.max(0, contentX / pixelsPerBeat);
  }, [scrollRef, pixelsPerBeat]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isMultiTakeRecording) return;
    const beat = getBeatFromClientX(e.clientX);
    const snappedBeat = Math.round(beat);

    // Start potential drag
    setIsDragging(true);
    dragStartXRef.current = e.clientX;
    initialPlayheadRef.current = snappedBeat;  // Remember the clicked position
    hasMovedRef.current = false;  // Reset movement flag

    relocatePlayhead(snappedBeat);

    // Don't create selection yet - wait for actual drag movement

    e.preventDefault();
  }, [getBeatFromClientX, isMultiTakeRecording, relocatePlayhead]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    
    const currentBeat = getBeatFromClientX(e.clientX);
    const snappedBeat = Math.round(currentBeat);
    const startPos = initialPlayheadRef.current;
    const initialX = dragStartXRef.current;
    const currentX = e.clientX;
    
    // Mark that we've moved - this is now a drag, not just a click
    hasMovedRef.current = true;
    
    // Determine if dragging left or right of the drag start position
    if (currentX < initialX) {
      // Dragging left: start time moves with cursor, end stays at startPos
      const start = Math.min(snappedBeat, startPos);
      const end = startPos;
      setSelection(start, end);
      // Move playhead to the new start (leftmost) position
      setPlayheadBeats(start);
    } else {
      // Dragging right: end time moves with cursor, start stays at startPos
      const start = startPos;
      const end = Math.max(snappedBeat, startPos);
      setSelection(start, end);
      // Keep playhead at the start (leftmost) position
      setPlayheadBeats(start);
    }
    
    e.preventDefault();
  }, [isDragging, getBeatFromClientX, setSelection, setPlayheadBeats]);

  const handleMouseUp = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isDragging) {
      const currentBeat = getBeatFromClientX(e.clientX);
      const snappedBeat = Math.round(currentBeat);
      const startPos = initialPlayheadRef.current;
      const initialX = dragStartXRef.current;
      const currentX = e.clientX;
      
      // Only finalize selection if the mouse actually moved
      if (hasMovedRef.current) {
        // Finalize selection based on drag direction
        if (currentX < initialX) {
          const start = Math.min(snappedBeat, startPos);
          setSelection(start, startPos);
          relocatePlayhead(start);
        } else {
          setSelection(startPos, Math.max(snappedBeat, startPos));
          relocatePlayhead(startPos);
        }
        justDraggedRef.current = true;
      }

      setIsDragging(false);
      e.preventDefault();
    }
  }, [isDragging, getBeatFromClientX, setSelection, relocatePlayhead]);

  const handleMouseLeave = useCallback(() => {
    if (isDragging) {
      setIsDragging(false);
      clearSelection();
    }
  }, [isDragging, clearSelection]);

  const handleRulerClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isMultiTakeRecording) return;
    // Skip if this click was part of a drag operation
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    
    const scroll = scrollRef.current!;
    const rect = scroll.getBoundingClientRect();
    const contentX = e.clientX - rect.left + scroll.scrollLeft;
    const rawBeat = contentX / pixelsPerBeat;
    const snappedBeat = Math.max(0, Math.round(rawBeat));
    relocatePlayhead(snappedBeat);
    // Don't create or clear selection on simple click
  }, [isMultiTakeRecording, scrollRef, pixelsPerBeat, relocatePlayhead]);

  // Compute the width of a bar in pixels and the visible bar range
  const barWidth = BEATS_PER_BAR * pixelsPerBeat;
  const startBar = Math.max(0, Math.floor(viewport.scrollLeft / barWidth) - 1);
  const endBar = Math.min(totalBars - 1, Math.ceil((viewport.scrollLeft + viewport.width) / barWidth) + 1);
  const visibleBars: number[] = [];
  for (let b = startBar; b <= endBar; b++) visibleBars.push(b);

  // Skip dense ticks/labels when zoomed far out so DOM count stays tiny
  const labelStep = barWidth < 14 ? 4 : barWidth < 28 ? 2 : 1;
  const showBeatTicks = pixelsPerBeat >= 6;
  const subdivisionsPerBeat = Math.round(1 / gridDivisionBeats);
  const showSubTicks = gridDivisionBeats < 1 && gridDivisionBeats * pixelsPerBeat >= 5;

  return (
    <div 
      className={styles.ruler}
      onClick={handleRulerClick}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      style={{ cursor: isMultiTakeRecording ? 'not-allowed' : isDragging ? 'ew-resize' : 'pointer' }}
    >
      {/* Bar labels */}
      {visibleBars.map((bar) => (
        bar % labelStep === 0 ? (
          <div 
            key={`bar-label-${bar}`}
            className={styles.rulerCell}
            style={{ left: bar * barWidth }}
          >
            {bar + 1}
          </div>
        ) : null
      ))}

      {/* Beat ticks */}
      {showBeatTicks && visibleBars.map((bar) => (
        Array.from({ length: BEATS_PER_BAR }, (_, beat) => {
          // Skip the first beat of each bar (it's covered by the bar tick)
          if (beat === 0) return null;
          const left = (bar * BEATS_PER_BAR + beat) * pixelsPerBeat;
          return (
            <div 
              key={`beat-tick-${bar}-${beat}`}
              className={styles.rulerTickBeat}
              style={{ left }}
            />
          );
        })
      ))}

      {/* Subdivision ticks */}
      {showSubTicks && visibleBars.map((bar) => (
        Array.from({ length: BEATS_PER_BAR }, (_, beat) => {
          const subTicks = [];
          for (let sub = 1; sub < subdivisionsPerBeat; sub++) {
            const subBeat = beat + sub * gridDivisionBeats;
            const left = (bar * BEATS_PER_BAR + subBeat) * pixelsPerBeat;
            subTicks.push(
              <div 
                key={`sub-tick-${bar}-${beat}-${sub}`}
                className={styles.rulerTickSub}
                style={{ left }}
              />
            );
          }
          return subTicks;
        })
      ))}

      {/* Bar start ticks (tallest) */}
      {visibleBars.map((bar) => (
        <div 
          key={`bar-tick-${bar}`}
          className={styles.rulerTickBar}
          style={{ left: bar * barWidth }}
        />
      ))}
    </div>
  );
}