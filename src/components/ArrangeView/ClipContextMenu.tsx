import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { Clip, FadeType } from '../../types/daw';
import { useTrackStore } from '../../store/trackStore';
import { useTransportStore } from '../../store/transportStore';
import styles from './ClipContextMenu.module.css';

export interface ClipContextMenuState {
  clipId: string;
  trackId: string;
  x: number;
  y: number;
  clickBeat: number;
}

interface Props {
  menu: ClipContextMenuState;
  clip: Clip;
  selectedCount: number;
  onClose: () => void;
  onOpenMidiClip?: (clipId: string, trackId: string) => void;
}

const FADE_SHAPES: { value: FadeType; label: string; title: string }[] = [
  { value: 'exponential', label: 'Exp', title: 'Exponential curve' },
  { value: 'logarithmic', label: 'Log', title: 'Logarithmic curve' },
  { value: 'linear', label: 'Lin', title: 'Linear ramp' },
];

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' &&
  Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

function supportsAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area: block-end span-inline-end')
  );
}

export default function ClipContextMenu({
  menu,
  clip,
  selectedCount,
  onClose,
  onOpenMidiClip,
}: Props) {
  const popoverId = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const isMidiClip = clip.kind === 'midi';

  const setClipGainDb = useTrackStore((s) => s.setClipGainDb);
  const endClipGainSession = useTrackStore((s) => s.endClipGainSession);
  const setClipFadeType = useTrackStore((s) => s.setClipFadeType);
  const setClipFadeIn = useTrackStore((s) => s.setClipFadeIn);
  const setClipFadeOut = useTrackStore((s) => s.setClipFadeOut);
  const splitClip = useTrackStore((s) => s.splitClip);
  const splitClipsAt = useTrackStore((s) => s.splitClipsAt);
  const toggleMuteSelectedClips = useTrackStore((s) => s.toggleMuteSelectedClips);
  const duplicateSelected = useTrackStore((s) => s.duplicateSelected);
  const cutSelectedClips = useTrackStore((s) => s.cutSelectedClips);
  const copySelectedClips = useTrackStore((s) => s.copySelectedClips);
  const deleteSelectedClips = useTrackStore((s) => s.deleteSelectedClips);
  const selectionStart = useTransportStore((s) => s.selectionStart);
  const selectionEnd = useTransportStore((s) => s.selectionEnd);

  const clipGainDb = Math.round(20 * Math.log10(clip.clipGain ?? 1) * 10) / 10;
  const fadeInType: FadeType = clip.fadeInType ?? 'exponential';
  const fadeOutType: FadeType = clip.fadeOutType ?? 'exponential';
  const canSplitAtCursor =
    menu.clickBeat > clip.startBeat + 0.01 &&
    menu.clickBeat < clip.startBeat + clip.durationBeats - 0.01;
  const clipEnd = clip.startBeat + clip.durationBeats;
  const canSplitAtSelection =
    selectionStart !== null &&
    selectionEnd !== null &&
    selectionEnd > selectionStart &&
    ((selectionStart > clip.startBeat && selectionStart < clipEnd) ||
      (selectionEnd > clip.startBeat && selectionEnd < clipEnd));

  // Position and open the popover (native Popover API + CSS Anchor Positioning
  // when available, with viewport-clamped fixed fallback otherwise).
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;

    const useAnchor = supportsAnchorPositioning();
    anchor.style.left = `${menu.x}px`;
    anchor.style.top = `${menu.y}px`;

    if (SUPPORTS_POPOVER) {
      try {
        if (popover.matches(':popover-open')) {
          popover.hidePopover();
        }
      } catch {
        // ignore
      }
      try {
        if (useAnchor) {
          popover.style.removeProperty('left');
          popover.style.removeProperty('top');
          (popover as HTMLElement & { showPopover: (opts?: { source?: HTMLElement }) => void }).showPopover({
            source: anchor,
          });
        } else {
          popover.showPopover();
        }
      } catch {
        try {
          popover.showPopover();
        } catch {
          // ignore if already open or unsupported
        }
      }
    }

    if (!useAnchor) {
      const rect = popover.getBoundingClientRect();
      const margin = 8;
      const clampedX = Math.max(margin, Math.min(menu.x, window.innerWidth - rect.width - margin));
      const clampedY = Math.max(margin, Math.min(menu.y, window.innerHeight - rect.height - margin));
      popover.style.left = `${clampedX}px`;
      popover.style.top = `${clampedY}px`;
    }
  }, [menu.x, menu.y, menu.clipId]);

  // Keep React state in sync with native popover light-dismiss, and provide
  // manual outside-click / Escape dismissal when Popover API is unavailable.
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const handleToggle = (e: Event) => {
      const toggleEvent = e as ToggleEvent;
      if (toggleEvent.newState === 'closed' && !popover.matches(':popover-open')) {
        endClipGainSession();
        onClose();
      }
    };

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (popover.contains(e.target as Node)) return;
      endClipGainSession();
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        endClipGainSession();
        onClose();
      }
    };

    if (SUPPORTS_POPOVER) {
      popover.addEventListener('toggle', handleToggle);
    } else {
      document.addEventListener('pointerdown', handlePointerDownOutside, true);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      endClipGainSession();
      if (SUPPORTS_POPOVER) {
        popover.removeEventListener('toggle', handleToggle);
        try {
          if (popover.matches(':popover-open')) {
            popover.hidePopover();
          }
        } catch {
          // ignore
        }
      } else {
        document.removeEventListener('pointerdown', handlePointerDownOutside, true);
        document.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [onClose, endClipGainSession]);

  const closeMenu = () => {
    endClipGainSession();
    const popover = popoverRef.current;
    if (popover && SUPPORTS_POPOVER) {
      try {
        if (popover.matches(':popover-open')) {
          popover.hidePopover();
          return;
        }
      } catch {
        // fall through to onClose
      }
    }
    onClose();
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT') return;
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'),
    );
    if (items.length === 0) return;
    e.preventDefault();
    const currentIndex = items.indexOf(target as HTMLButtonElement);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = currentIndex === -1
      ? (delta > 0 ? 0 : items.length - 1)
      : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const formattedGain = clipGainDb > 0 ? `+${clipGainDb.toFixed(1)} dB` : `${clipGainDb.toFixed(1)} dB`;

  return (
    <>
      <span ref={anchorRef} className={styles.menuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={popoverId}
        popover={SUPPORTS_POPOVER ? 'auto' : undefined}
        className={`${styles.panel} ${!SUPPORTS_POPOVER ? styles.panelFallback : ''}`}
        role="menu"
        aria-label={`Actions for ${clip.name}`}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={handleMenuKeyDown}
      >
        <div className={styles.header}>
          <span className={styles.title} title={clip.name}>
            {clip.name}
          </span>
          {selectedCount > 1 && (
            <span className={styles.selectionCount}>{selectedCount} selected</span>
          )}
        </div>

        {!isMidiClip && (
          <>
            <div className={styles.section}>
              <div className={styles.fieldHeader}>
                <label htmlFor={`${popoverId}-gain`} className={styles.fieldLabel}>
                  Clip Gain
                </label>
                <div className={styles.gainValueRow}>
                  <span className={styles.valueText}>{formattedGain}</span>
                  <button
                    type="button"
                    className={styles.inlineBtn}
                    disabled={clipGainDb === 0}
                    onClick={() => {
                      setClipGainDb(clip.id, 0);
                      endClipGainSession();
                    }}
                    title="Reset clip gain to 0 dB (0)"
                  >
                    0 dB
                  </button>
                </div>
              </div>
              <input
                id={`${popoverId}-gain`}
                type="range"
                className={styles.slider}
                min={-30}
                max={12}
                step={0.5}
                value={clipGainDb}
                onChange={(e) => setClipGainDb(clip.id, Number(e.target.value))}
                onPointerUp={() => endClipGainSession()}
                onBlur={() => endClipGainSession()}
              />
            </div>

            <div className={styles.section}>
              <div className={styles.fieldHeader}>
                <span className={styles.fieldLabel}>Fade In Shape</span>
                {(clip.fadeInDuration ?? 0) > 0 && (
                  <button
                    type="button"
                    className={styles.inlineBtn}
                    onClick={() => setClipFadeIn(clip.id, 0)}
                    title="Remove fade in"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className={styles.segmented} role="group" aria-label="Fade in shape">
                {FADE_SHAPES.map((shape) => (
                  <button
                    key={shape.value}
                    type="button"
                    className={`${styles.segBtn} ${fadeInType === shape.value ? styles.segBtnActive : ''}`}
                    aria-pressed={fadeInType === shape.value}
                    title={shape.title}
                    onClick={() => setClipFadeType(clip.id, 'in', shape.value)}
                  >
                    {shape.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.section}>
              <div className={styles.fieldHeader}>
                <span className={styles.fieldLabel}>Fade Out Shape</span>
                {(clip.fadeOutDuration ?? 0) > 0 && (
                  <button
                    type="button"
                    className={styles.inlineBtn}
                    onClick={() => setClipFadeOut(clip.id, 0)}
                    title="Remove fade out"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className={styles.segmented} role="group" aria-label="Fade out shape">
                {FADE_SHAPES.map((shape) => (
                  <button
                    key={shape.value}
                    type="button"
                    className={`${styles.segBtn} ${fadeOutType === shape.value ? styles.segBtnActive : ''}`}
                    aria-pressed={fadeOutType === shape.value}
                    title={shape.title}
                    onClick={() => setClipFadeType(clip.id, 'out', shape.value)}
                  >
                    {shape.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.separator} role="separator" />
          </>
        )}

        {isMidiClip && onOpenMidiClip && (
          <>
            <button
              type="button"
              role="menuitem"
              className={styles.actionBtn}
              onClick={() => {
                onOpenMidiClip(clip.id, clip.trackId);
                closeMenu();
              }}
            >
              <span>Open in Piano Roll</span>
            </button>
            <div className={styles.separator} role="separator" />
          </>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            role="menuitem"
            className={styles.actionBtn}
            disabled={!canSplitAtCursor}
            onClick={() => {
              splitClip(clip.trackId, clip.id, menu.clickBeat);
              closeMenu();
            }}
          >
            <span>Split Here</span>
          </button>
          {canSplitAtSelection && selectionStart !== null && selectionEnd !== null && (
            <button
              type="button"
              role="menuitem"
              className={styles.actionBtn}
              onClick={() => {
                splitClipsAt([selectionStart, selectionEnd]);
                closeMenu();
              }}
            >
              <span>Split at Time Selection</span>
              <span className={styles.shortcut}>Shift+S</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={styles.actionBtn}
            onClick={() => {
              toggleMuteSelectedClips();
              closeMenu();
            }}
          >
            <span>{clip.muted ? 'Unmute Clip' : 'Mute Clip'}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.actionBtn}
            onClick={() => {
              duplicateSelected();
              closeMenu();
            }}
          >
            <span>Duplicate</span>
            <span className={styles.shortcut}>Ctrl+D</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.actionBtn}
            onClick={() => {
              cutSelectedClips();
              closeMenu();
            }}
          >
            <span>Cut</span>
            <span className={styles.shortcut}>Ctrl+X</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.actionBtn}
            onClick={() => {
              copySelectedClips();
              closeMenu();
            }}
          >
            <span>Copy</span>
            <span className={styles.shortcut}>Ctrl+C</span>
          </button>

          <div className={styles.separator} role="separator" />

          <button
            type="button"
            role="menuitem"
            className={`${styles.actionBtn} ${styles.dangerBtn}`}
            onClick={() => {
              deleteSelectedClips();
              closeMenu();
            }}
          >
            <span>Delete</span>
            <span className={styles.shortcut}>Del</span>
          </button>
        </div>
      </div>
    </>
  );
}
