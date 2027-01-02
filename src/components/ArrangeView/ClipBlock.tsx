import { useEffect, useRef, useState } from 'react';
import type { Clip, FadeType } from '../../types/daw';
import { getBuffer, seekDuringPlayback } from '../../audio/engine';
import { fadeCurveValueAt } from '../../audio/clip';
import { getWaveformPeaks, selectPeakLevel } from '../../audio/waveformPeaks';
import { usePixelsPerBeat } from '../../store/transportStore';
import { useTransportStore } from '../../store/transportStore';
import { useTrackStore } from '../../store/trackStore';
import { TAKE_LANE_HEIGHT } from '../../audio/takes';
import MidiMiniRoll from './MidiMiniRoll';
import styles from './ClipBlock.module.css';

interface Props {
  clip: Clip;
  showTakeLanes?: boolean;
  isActiveTake?: boolean;
  isComped?: boolean;
  viewportLeft?: number;
  viewportWidth?: number;
  onOpenMidiClip?: (clipId: string, trackId: string) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>, clip: Clip) => void;
}

// Minimum clip length in beats (matches the constant in trackStore.ts)
const MIN_CLIP_BEATS = 0.05;

// Drag threshold in pixels to distinguish between click and drag
const DRAG_THRESHOLD = 4;

// Overscan past the horizontal viewport edges so smooth scrolling doesn't
// expose blank canvas edges before the next viewport sync.
const VIEWPORT_OVERSCAN_PX = 256;

// Hard safety cap for a single canvas slice raster width.
const MAX_CANVAS_WIDTH = 4096;

export default function ClipBlock({
  clip,
  showTakeLanes = false,
  isActiveTake = false,
  isComped = false,
  viewportLeft,
  viewportWidth,
  onOpenMidiClip,
  onContextMenu,
}: Props) {
  const isMidiClip = clip.kind === 'midi';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixelsPerBeat = usePixelsPerBeat();
  const bpm = useTransportStore((s) => s.bpm);
  const trimClip = useTrackStore((s) => s.trimClip);
  const slipClip = useTrackStore((s) => s.slipClip);
  const setClipFadeIn = useTrackStore((s) => s.setClipFadeIn);
  const setClipFadeOut = useTrackStore((s) => s.setClipFadeOut);
  const setClipFadeType = useTrackStore((s) => s.setClipFadeType);
  const selectClip = useTrackStore((s) => s.selectClip);
  const selectedClipIds = useTrackStore((s) => s.selectedClipIds);
  
  // State for trimming
  const [isTrimming, setIsTrimming] = useState(false);
  const [isSlipping, setIsSlipping] = useState(false);
  const [slipBufferOffsetBeats, setSlipBufferOffsetBeats] = useState(clip.bufferOffsetBeats ?? 0);
  
  // State for fade-handle drags (mirrors the trim flow: local values while
  // dragging, committed to the store once on pointer up)
  const [isFading, setIsFading] = useState(false);
  const [isFadingIn, setIsFadingIn] = useState(false);
  const [fadeDragValue, setFadeDragValue] = useState(0);
  const [isTrimmingLeft, setIsTrimmingLeft] = useState(false);
  const [isTrimmingRight, setIsTrimmingRight] = useState(false);
  const [trimStartBeat, setTrimStartBeat] = useState(clip.startBeat);
  const [trimBufferOffsetBeats, setTrimBufferOffsetBeats] = useState(clip.bufferOffsetBeats ?? 0);
  const [trimDurationBeats, setTrimDurationBeats] = useState(clip.durationBeats);
  
  // Ref to track the initial pointer position and clip state for the current drag
  const dragStartRef = useRef<{ x: number; y: number; startBeat: number; bufferOffsetBeats: number; durationBeats: number } | null>(null);
  
  // Ref to track if the current interaction is a drag (exceeded threshold)
  const isDraggingRef = useRef(false);
  
  // Ref for the fade drag: the clip's on-screen position, so the pointer
  // maps directly onto the fade length instead of accumulating deltas
  const fadeDragRef = useRef<{ leftPx: number; widthPx: number } | null>(null);

  const isSelected = selectedClipIds.includes(clip.id);

  // Gain badge value in dB relative to unity; hidden when at 0 dB
  const clipGainDb = Math.round(20 * Math.log10(clip.clipGain ?? 1));

  // Active fade curve shapes (shown in the fade handle tooltips)
  const fadeInCurve: FadeType = clip.fadeInType ?? 'exponential';
  const fadeOutCurve: FadeType = clip.fadeOutType ?? 'exponential';

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    // Record where within the clip the user grabbed (in beats) so the drop
    // position can be offset correctly.
    const offsetPx = e.clientX - e.currentTarget.getBoundingClientRect().left;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/x-clip-id', clip.id);
    e.dataTransfer.setData('text/x-clip-track-id', clip.trackId);
    e.dataTransfer.setData('text/x-clip-beat-offset', String(offsetPx / pixelsPerBeat));
  };

  // Handle pointer down for selection and drag
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (isTrimming || isFading) return;
    
    // Check if Alt key is pressed to enter slip mode
    if (e.altKey) {
      // Store initial pointer position and buffer offset
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        startBeat: clip.startBeat,
        bufferOffsetBeats: clip.bufferOffsetBeats ?? 0,
        durationBeats: clip.durationBeats,
      };
      setIsSlipping(true);
      isDraggingRef.current = false;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      e.stopPropagation();
      return;
    }
    
    // Store initial pointer position
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startBeat: clip.startBeat,
      bufferOffsetBeats: clip.bufferOffsetBeats ?? 0,
      durationBeats: clip.durationBeats,
    };
    isDraggingRef.current = false;
    
    // Capture pointer events on the clip element
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    
    e.stopPropagation();
  };

  // Handle pointer move to detect drag threshold
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isTrimming || isFading || isSlipping) {
      if (isSlipping) {
        handleSlipMove(e);
      }
      return;
    }
    
    if (!dragStartRef.current) return;
    
    const dx = Math.abs(e.clientX - dragStartRef.current.x);
    const dy = Math.abs(e.clientY - dragStartRef.current.y);
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    // If we exceed the drag threshold, mark as dragging
    if (distance > DRAG_THRESHOLD) {
      isDraggingRef.current = true;
    }
  };
  
  // Handle slip move
  const handleSlipMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSlipping || !dragStartRef.current) return;
    
    const deltaPx = e.clientX - dragStartRef.current.x;
    const deltaBeats = deltaPx / pixelsPerBeat;
    
    // Calculate new buffer offset
    const newBufferOffset = dragStartRef.current.bufferOffsetBeats - deltaBeats;
    
    // Clamp to >= 0
    const clampedBufferOffset = Math.max(0, newBufferOffset);
    
    // Update local preview
    setSlipBufferOffsetBeats(clampedBufferOffset);
  };

  // Handle pointer up for selection
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isTrimming) return;
    if (isSlipping) {
      handleSlipEnd(e);
      return;
    }
    
    // Only handle selection if we didn't drag
    if (!isDraggingRef.current && dragStartRef.current) {
      // Check if this is a shift+click for additive selection
      const additive = e.shiftKey;
      selectClip(clip.id, additive);
      if (clip.takeGroupId && clip.takeNumber !== undefined) {
        useTrackStore.getState().selectTake(clip.trackId, clip.takeGroupId, clip.takeNumber);
        const transport = useTransportStore.getState();
        if (transport.isPlaying) {
          const tracks = useTrackStore.getState().tracks;
          seekDuringPlayback(tracks, transport.playheadBeats, transport.bpm);
        }
      }
    }
    
    // Reset state
    dragStartRef.current = null;
    isDraggingRef.current = false;
    
    // Release pointer capture
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    
    e.stopPropagation();
  };
  
  // Handle slip end
  const handleSlipEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSlipping || !dragStartRef.current) return;
    
    // Commit the slip to the store
    const newBufferOffset = Math.round(slipBufferOffsetBeats * 1000) / 1000;
    const originalBufferOffset = clip.bufferOffsetBeats ?? 0;
    
    if (newBufferOffset !== originalBufferOffset) {
      slipClip(clip.trackId, clip.id, newBufferOffset);
    }
    
    // Reset state
    setIsSlipping(false);
    dragStartRef.current = null;
    
    // Release pointer capture
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    
    e.stopPropagation();
  };

  // Handle pointer down on a fade handle (fade-in left, fade-out right).
  // The handle rides the end of the fade line, so the drag positions the
  // fade tip directly under the pointer.
  const handleFadeStart = (e: React.PointerEvent<HTMLDivElement>, edge: 'in' | 'out') => {
    e.stopPropagation();
    e.preventDefault();
    const clipElement = e.currentTarget.parentElement;
    if (!clipElement) return;
    const rect = clipElement.getBoundingClientRect();
    fadeDragRef.current = { leftPx: rect.left, widthPx: rect.width };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setIsFadingIn(edge === 'in');
    setFadeDragValue(edge === 'in' ? (clip.fadeInDuration ?? 0) : (clip.fadeOutDuration ?? 0));
    setIsFading(true);
  };

  const handleFadeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isFading || !fadeDragRef.current) return;
    const xPx = e.clientX - fadeDragRef.current.leftPx;
    const raw = isFadingIn
      ? xPx / pixelsPerBeat
      : (fadeDragRef.current.widthPx - xPx) / pixelsPerBeat;
    setFadeDragValue(Math.max(0, Math.min(raw, clip.durationBeats)));
  };

  const handleFadeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isFading) return;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    const value = Math.round(fadeDragValue * 1000) / 1000;
    const original = isFadingIn ? (clip.fadeInDuration ?? 0) : (clip.fadeOutDuration ?? 0);
    if (value !== original) {
      if (isFadingIn) setClipFadeIn(clip.id, value);
      else setClipFadeOut(clip.id, value);
    }
    fadeDragRef.current = null;
    setIsFading(false);
  };

  // Effective fade values (the dragged value during a fade drag)
  const effectiveFadeIn = isFading && isFadingIn ? fadeDragValue : (clip.fadeInDuration ?? 0);
  const effectiveFadeOut = isFading && !isFadingIn ? fadeDragValue : (clip.fadeOutDuration ?? 0);

  // Double-clicking a fade handle cycles that edge's fade curve shape:
  // exponential (default) -> logarithmic (mirrored) -> linear.
  const handleFadeTypeCycle = (e: React.MouseEvent, edge: 'in' | 'out') => {
    e.stopPropagation();
    const order: FadeType[] = ['exponential', 'logarithmic', 'linear'];
    const current = edge === 'in' ? fadeInCurve : fadeOutCurve;
    const next = order[(order.indexOf(current) + 1) % order.length] ?? 'exponential';
    setClipFadeType(clip.id, edge, next);
  };

  // Get the audio buffer for this clip to compute buffer duration
  function getBufferDurationBeats(): number {
    if (!clip.audioBufferId) return 0;
    const buffer = getBuffer(clip.audioBufferId);
    if (!buffer) return 0;
    return buffer.duration * bpm / 60;
  }

  // Handle pointer down on trim handles
  const handleTrimStartLeft = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!clip.audioBufferId) return;
    
    const clipElement = e.currentTarget.parentElement;
    if (!clipElement) return;
    
    // Store initial state
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startBeat: clip.startBeat,
      bufferOffsetBeats: clip.bufferOffsetBeats ?? 0,
      durationBeats: clip.durationBeats,
    };
    
    setIsTrimming(true);
    setIsTrimmingLeft(true);
    setIsTrimmingRight(false);
    
    // Capture pointer events on the clip element
    (clipElement as HTMLElement).setPointerCapture(e.pointerId);
    
    // Initialize trim state
    setTrimStartBeat(clip.startBeat);
    setTrimBufferOffsetBeats(clip.bufferOffsetBeats ?? 0);
    setTrimDurationBeats(clip.durationBeats);
    
    e.stopPropagation();
  };

  const handleTrimStartRight = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!clip.audioBufferId) return;
    
    const clipElement = e.currentTarget.parentElement;
    if (!clipElement) return;
    
    // Store initial state
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startBeat: clip.startBeat,
      bufferOffsetBeats: clip.bufferOffsetBeats ?? 0,
      durationBeats: clip.durationBeats,
    };
    
    setIsTrimming(true);
    setIsTrimmingLeft(false);
    setIsTrimmingRight(true);
    
    // Capture pointer events on the clip element
    (clipElement as HTMLElement).setPointerCapture(e.pointerId);
    
    // Initialize trim state
    setTrimStartBeat(clip.startBeat);
    setTrimBufferOffsetBeats(clip.bufferOffsetBeats ?? 0);
    setTrimDurationBeats(clip.durationBeats);
    
    e.stopPropagation();
  };

  // Handle pointer move during trim
  const handleTrimMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTrimming || !dragStartRef.current || !clip.audioBufferId) return;
    
    const deltaPx = e.clientX - dragStartRef.current.x;
    const deltaBeats = deltaPx / pixelsPerBeat;
    
    const bufferDurationBeats = getBufferDurationBeats();
    const initialState = dragStartRef.current;
    
    if (isTrimmingLeft) {
      // Dragging left handle
      const newBufferOffset = initialState.bufferOffsetBeats + deltaBeats;
      const newStartBeat = initialState.startBeat + deltaBeats;
      const newDuration = initialState.durationBeats - deltaBeats;
      
      // Clamp buffer offset to >= 0
      const clampedBufferOffset = Math.max(0, newBufferOffset);
      
      // If buffer offset is clamped, adjust startBeat to maintain the clip's visual position
      const bufferOffsetDelta = newBufferOffset - clampedBufferOffset;
      const clampedStartBeat = newStartBeat - bufferOffsetDelta;
      
      // Clamp duration to minimum
      const clampedDuration = Math.max(MIN_CLIP_BEATS, newDuration);
      
      // If we hit the minimum duration, don't allow further shrinking
      const finalBufferOffset = clampedDuration === MIN_CLIP_BEATS && newDuration < MIN_CLIP_BEATS
        ? initialState.bufferOffsetBeats + (initialState.durationBeats - MIN_CLIP_BEATS)
        : clampedBufferOffset;
      const finalStartBeat = clampedDuration === MIN_CLIP_BEATS && newDuration < MIN_CLIP_BEATS
        ? initialState.startBeat + (initialState.durationBeats - MIN_CLIP_BEATS)
        : clampedStartBeat;
      const finalDuration = Math.max(MIN_CLIP_BEATS, clampedDuration);
      
      setTrimStartBeat(finalStartBeat);
      setTrimBufferOffsetBeats(finalBufferOffset);
      setTrimDurationBeats(finalDuration);
    } else if (isTrimmingRight) {
      // Dragging right handle
      const newDuration = initialState.durationBeats + deltaBeats;
      
      // Clamp so the window doesn't extend past the buffer end
      const maxDuration = bufferDurationBeats - (initialState.bufferOffsetBeats ?? 0);
      const clampedDuration = Math.min(maxDuration, Math.max(MIN_CLIP_BEATS, newDuration));
      
      setTrimDurationBeats(clampedDuration);
    }
  };

  // Handle pointer up during trim
  const handleTrimEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTrimming || !dragStartRef.current) return;
    
    // Check if there was actually a change
    const noChange = (
      trimStartBeat === clip.startBeat &&
      trimBufferOffsetBeats === (clip.bufferOffsetBeats ?? 0) &&
      trimDurationBeats === clip.durationBeats
    );
    
    if (!noChange) {
      // Apply the trim
      trimClip(clip.id, {
        startBeat: trimStartBeat,
        bufferOffsetBeats: trimBufferOffsetBeats,
        durationBeats: trimDurationBeats,
      });
    }
    
    // Reset state
    setIsTrimming(false);
    setIsTrimmingLeft(false);
    setIsTrimmingRight(false);
    dragStartRef.current = null;
    
    // Release pointer capture
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
  };

  // Compute the effective clip properties for rendering (either the original or the trim/slip-in-progress)
  const effectiveStartBeat = isTrimming ? trimStartBeat : clip.startBeat;
  const effectiveBufferOffsetBeats = isSlipping ? slipBufferOffsetBeats : (isTrimming ? trimBufferOffsetBeats : (clip.bufferOffsetBeats ?? 0));
  const effectiveDurationBeats = isTrimming ? trimDurationBeats : clip.durationBeats;
  const effectiveWidth = Math.max(1, Math.round(effectiveDurationBeats * pixelsPerBeat));

  // Visible slice of this clip within the horizontal scroll viewport (plus
  // overscan). Rendering only the visible slice keeps the waveform 1:1 sharp
  // even when a long clip is zoomed in to 100,000+ px wide.
  const clipLeftPx = effectiveStartBeat * pixelsPerBeat;
  const sliceLeftPx = viewportLeft !== undefined && viewportWidth !== undefined
    ? Math.max(0, Math.floor(viewportLeft - VIEWPORT_OVERSCAN_PX - clipLeftPx))
    : 0;
  const sliceRightPx = viewportLeft !== undefined && viewportWidth !== undefined
    ? Math.min(effectiveWidth, Math.ceil(viewportLeft + viewportWidth + VIEWPORT_OVERSCAN_PX - clipLeftPx))
    : effectiveWidth;
  const sliceWidthPx = Math.max(0, sliceRightPx - sliceLeftPx);

  // Fade handle positions: each handle rides the end of its fade line, so
  // once a fade is set its tip becomes the pickup point (the clip corner
  // when no fade is set).
  const fadeInPx = effectiveDurationBeats > 0 ? (effectiveFadeIn / effectiveDurationBeats) * effectiveWidth : 0;
  const fadeOutPx = effectiveDurationBeats > 0 ? (effectiveFadeOut / effectiveDurationBeats) * effectiveWidth : 0;

  useEffect(() => {
    if (isMidiClip || sliceWidthPx === 0) return;
    const canvas = canvasRef.current;
    const bufferId = clip.audioBufferId;
    if (!canvas || !bufferId) return;

    const drawIfReady = (): boolean => {
      const buffer = getBuffer(bufferId);
      if (!buffer) return false;

      // Match the raster 1:1 to the visible slice's displayed DPR size.
      const dpr = window.devicePixelRatio || 1;
      const cssHeight = Math.max(1, Math.round(canvas.getBoundingClientRect().height || 40));
      const rasterWidth = Math.min(MAX_CANVAS_WIDTH, Math.max(1, Math.round(sliceWidthPx * dpr)));
      const rasterHeight = Math.min(1024, Math.max(1, Math.round(cssHeight * dpr)));
      if (canvas.width !== rasterWidth || canvas.height !== rasterHeight) {
        canvas.width = rasterWidth;
        canvas.height = rasterHeight;
      }

      // Create a temporary clip object with the effective values for drawing
      const effectiveClip: Clip = {
        ...clip,
        startBeat: effectiveStartBeat,
        bufferOffsetBeats: effectiveBufferOffsetBeats,
        durationBeats: effectiveDurationBeats,
        fadeInDuration: effectiveFadeIn,
        fadeOutDuration: effectiveFadeOut,
      };

      drawWaveform(canvas, buffer, effectiveClip, bpm, effectiveWidth, sliceLeftPx, sliceWidthPx);
      return true;
    };

    // Coalesce rapid updates (e.g. Alt+wheel zoom ticks) into at most one
    // redraw per animation frame while CSS stretches the existing bitmap live.
    let rafId = 0;
    let pollTimer: number | null = null;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      if (drawIfReady()) return;

      // The buffer can still be decoding: project restore hydrates buffers
      // after the clips have already rendered, so the first draw attempt may
      // run before the buffer exists. Poll until it lands, then draw once.
      pollTimer = window.setInterval(() => {
        if (drawIfReady() && pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
      }, 200);
    });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [isMidiClip, clip.audioBufferId, clip.clipGain, clip.fadeInType, clip.fadeOutType, effectiveFadeIn, effectiveFadeOut, effectiveWidth, sliceLeftPx, sliceWidthPx, effectiveBufferOffsetBeats, effectiveDurationBeats, bpm, isTrimming, isSlipping, showTakeLanes]);

  return (
    <div
      className={`${styles.clip} ${isSelected ? styles.selected : ''} ${clip.muted ? styles.muted : ''} ${isActiveTake ? styles.takeActive : ''} ${isComped ? styles.takeComped : ''}`}
      data-clip
      data-clip-kind={isMidiClip ? 'midi' : 'audio'}
      style={{ 
        left: effectiveStartBeat * pixelsPerBeat, 
        width: effectiveWidth, 
        top: showTakeLanes && clip.takeGroupId ? 6 + ((clip.takeNumber ?? 1) - 1) * TAKE_LANE_HEIGHT : undefined,
        height: showTakeLanes && clip.takeGroupId ? TAKE_LANE_HEIGHT - 4 : undefined,
        background: clip.color,
        cursor: isSlipping ? 'ew-resize' : undefined
      }}
      title={isMidiClip ? `${clip.name} — double-click to edit in Piano Roll` : undefined}
      draggable={!isTrimming && !isFading && !isSlipping}
      onDragStart={isTrimming || isFading || isSlipping ? undefined : handleDragStart}
      onPointerDown={handlePointerDown}
      onPointerMove={isTrimming ? handleTrimMove : isSlipping ? handleSlipMove : handlePointerMove}
      onPointerUp={isTrimming ? handleTrimEnd : isSlipping ? handleSlipEnd : handlePointerUp}
      onPointerLeave={isTrimming ? handleTrimEnd : isSlipping ? handleSlipEnd : undefined}
      onDoubleClick={isMidiClip ? (e) => {
        e.stopPropagation();
        onOpenMidiClip?.(clip.id, clip.trackId);
      } : undefined}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, clip);
      }}
    >
      {/* Left trim handle */}
      <div
        className={styles.trimHandleL}
        onPointerDown={handleTrimStartLeft}
      />
      
      {/* Right trim handle */}
      <div
        className={styles.trimHandleR}
        onPointerDown={handleTrimStartRight}
      />
      
      {/* Fade handles: ride the end of each fade (the corner when unset) */}
      {!isMidiClip && (
        <>
          <div
            className={`${styles.fadeHandle} ${effectiveFadeIn > 0 ? styles.fadeVisible : ''}`}
            style={{ left: fadeInPx }}
            onPointerDown={(e) => handleFadeStart(e, 'in')}
            onPointerMove={handleFadeMove}
            onPointerUp={handleFadeEnd}
            onDoubleClick={(e) => handleFadeTypeCycle(e, 'in')}
            title={`Fade in (${fadeInCurve}) - double-click to change shape`}
          />
          <div
            className={`${styles.fadeHandle} ${effectiveFadeOut > 0 ? styles.fadeVisible : ''}`}
            style={{ left: effectiveWidth - fadeOutPx }}
            onPointerDown={(e) => handleFadeStart(e, 'out')}
            onPointerMove={handleFadeMove}
            onPointerUp={handleFadeEnd}
            onDoubleClick={(e) => handleFadeTypeCycle(e, 'out')}
            title={`Fade out (${fadeOutCurve}) - double-click to change shape`}
          />
        </>
      )}
      
      <span className={styles.name}>{clip.takeNumber === undefined ? clip.name : `Take ${clip.takeNumber}`}</span>
      {isMidiClip ? (
        <MidiMiniRoll
          notes={clip.midiNotes ?? []}
          color="rgba(255, 255, 255, 0.9)"
          clipDurationBeats={effectiveDurationBeats}
        />
      ) : (
        <div className={styles.canvasWrap}>
          {sliceWidthPx > 0 && (
            <canvas
              ref={canvasRef}
              className={styles.canvas}
              style={{ left: sliceLeftPx, width: sliceWidthPx }}
            />
          )}
        </div>
      )}
      {!isMidiClip && clip.clipGain !== undefined && clipGainDb !== 0 && (
        <span className={styles.gainBadge}>
          {clipGainDb > 0 ? '+' + clipGainDb + 'dB' : clipGainDb + 'dB'}
        </span>
      )}
    </div>
  );
}

function drawWaveform(
  canvas: HTMLCanvasElement,
  buffer: AudioBuffer,
  clip: Clip,
  bpm: number,
  clipWidthPx: number,
  sliceLeftPx: number,
  sliceWidthPx: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || clipWidthPx <= 0 || sliceWidthPx <= 0) return;

  const { width, height } = canvas;
  const totalSamples = buffer.length;
  const sampleRate = buffer.sampleRate;

  // Calculate the sample range for this clip's window and the visible slice
  const beatsToSamples = (beats: number) => beats * (sampleRate * 60) / bpm;
  const bufferOffsetSamples = beatsToSamples(clip.bufferOffsetBeats ?? 0);
  const clipDurationSamples = beatsToSamples(clip.durationBeats);
  const sampleStart = Math.max(0, Math.floor(bufferOffsetSamples));
  const clipSampleLength = Math.max(1, Math.floor(clipDurationSamples));

  const sliceStartFrac = sliceLeftPx / clipWidthPx;
  const sliceSpanFrac = sliceWidthPx / clipWidthPx;
  const sliceSampleStart = sampleStart + sliceStartFrac * clipSampleLength;
  const sliceSampleLength = sliceSpanFrac * clipSampleLength;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';

  const mid = height / 2;
  // Scale the drawn amplitude by the clip's gain so louder clips read louder;
  // the canvas clips anything scaled past its bounds.
  const gain = clip.clipGain ?? 1;

  const peaks = getWaveformPeaks(buffer);
  const samplesPerPixel = sliceSampleLength / width;
  const peakLevel = selectPeakLevel(peaks, samplesPerPixel);

  ctx.beginPath();
  if (peakLevel) {
    const { blockSize, length: binCount, mins, maxs } = peakLevel;
    for (let x = 0; x < width; x++) {
      const samplePosStart = Math.floor(sliceSampleStart + (x / width) * sliceSampleLength);
      if (samplePosStart >= totalSamples) break;
      const samplePosEnd = Math.floor(sliceSampleStart + ((x + 1) / width) * sliceSampleLength);

      const from = Math.max(sampleStart, Math.min(samplePosStart, totalSamples - 1));
      const to = Math.max(from + 1, Math.min(samplePosEnd, totalSamples));
      const binStart = Math.floor(from / blockSize);
      const binEnd = Math.min(binCount, Math.max(binStart + 1, Math.ceil(to / blockSize)));

      let minVal = 0;
      let maxVal = 0;
      for (let b = binStart; b < binEnd; b++) {
        if (maxs[b] > maxVal) maxVal = maxs[b];
        if (mins[b] < minVal) minVal = mins[b];
      }

      const yTop = mid * (1 - maxVal * gain);
      const yBot = mid * (1 - minVal * gain);
      ctx.rect(x, yTop, 1, Math.max(1, yBot - yTop));
    }
  } else {
    // Deep zoom (< 256 samples/pixel): read raw PCM samples directly so
    // transients render at exact 1:1 pixel accuracy.
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const connectNeighbors = samplesPerPixel < 2;
    for (let x = 0; x < width; x++) {
      const samplePosStart = Math.floor(sliceSampleStart + (x / width) * sliceSampleLength);
      if (samplePosStart >= totalSamples) break;
      const samplePosEnd = Math.floor(sliceSampleStart + ((x + 1) / width) * sliceSampleLength);

      const from = Math.max(sampleStart, Math.min(samplePosStart, totalSamples - 1));
      const to = Math.max(from + 1, Math.min(samplePosEnd, totalSamples));
      const scanFrom = connectNeighbors ? Math.max(sampleStart, from - 1) : from;

      let minVal = Infinity;
      let maxVal = -Infinity;
      for (let c = 0; c < channels.length; c++) {
        const ch = channels[c];
        for (let s = scanFrom; s < to; s++) {
          const v = ch[s];
          if (v > maxVal) maxVal = v;
          if (v < minVal) minVal = v;
        }
      }
      if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) continue;
      if (!connectNeighbors) {
        if (minVal > 0) minVal = 0;
        if (maxVal < 0) maxVal = 0;
      }
      const yTop = mid * (1 - maxVal * gain);
      const yBot = mid * (1 - minVal * gain);
      ctx.rect(x, yTop, 1, Math.max(1, yBot - yTop));
    }
  }
  ctx.fill();

  // Fade overlays: render only the portion intersecting this visible slice.
  const fadeInBeats = Math.min(clip.fadeInDuration ?? 0, clip.durationBeats);
  const fadeOutBeats = Math.min(clip.fadeOutDuration ?? 0, clip.durationBeats);
  const fadeInCurve: FadeType = clip.fadeInType ?? 'exponential';
  const fadeOutCurve: FadeType = clip.fadeOutType ?? 'exponential';
  const sliceRightPx = sliceLeftPx + sliceWidthPx;
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  if (fadeInBeats > 0 && clip.durationBeats > 0) {
    const fadeInWidthPx = (fadeInBeats / clip.durationBeats) * clipWidthPx;
    const visStart = Math.max(0, sliceLeftPx);
    const visEnd = Math.min(fadeInWidthPx, sliceRightPx);
    if (visEnd > visStart) {
      const cxStart = Math.max(0, Math.floor(((visStart - sliceLeftPx) / sliceWidthPx) * width));
      const cxEnd = Math.min(width, Math.ceil(((visEnd - sliceLeftPx) / sliceWidthPx) * width));
      const points: [number, number][] = [];
      for (let cx = cxStart; cx <= cxEnd; cx++) {
        const clipX = sliceLeftPx + (cx / width) * sliceWidthPx;
        const t = Math.min(1, Math.max(0, clipX / fadeInWidthPx));
        const v = fadeCurveValueAt(fadeInCurve, 'in', t);
        points.push([cx, height * (1 - v)]);
      }
      if (points.length > 0) {
        ctx.beginPath();
        ctx.moveTo(cxStart, 0);
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.lineTo(cxEnd, 0);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.stroke();
      }
    }
  }
  if (fadeOutBeats > 0 && clip.durationBeats > 0) {
    const fadeOutWidthPx = (fadeOutBeats / clip.durationBeats) * clipWidthPx;
    const fadeOutStartPx = clipWidthPx - fadeOutWidthPx;
    const visStart = Math.max(fadeOutStartPx, sliceLeftPx);
    const visEnd = Math.min(clipWidthPx, sliceRightPx);
    if (visEnd > visStart) {
      const cxStart = Math.max(0, Math.floor(((visStart - sliceLeftPx) / sliceWidthPx) * width));
      const cxEnd = Math.min(width, Math.ceil(((visEnd - sliceLeftPx) / sliceWidthPx) * width));
      const points: [number, number][] = [];
      for (let cx = cxStart; cx <= cxEnd; cx++) {
        const clipX = sliceLeftPx + (cx / width) * sliceWidthPx;
        const t = Math.min(1, Math.max(0, (clipX - fadeOutStartPx) / fadeOutWidthPx));
        const v = fadeCurveValueAt(fadeOutCurve, 'out', t);
        points.push([cx, height * (1 - v)]);
      }
      if (points.length > 0) {
        ctx.beginPath();
        ctx.moveTo(cxStart, 0);
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.lineTo(cxEnd, 0);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.stroke();
      }
    }
  }
}