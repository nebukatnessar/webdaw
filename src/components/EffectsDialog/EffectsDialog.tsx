import { useState, useRef, useEffect, useMemo } from 'react';
import type { EffectsTarget, EffectInstance, EffectType } from '../../types/daw';
import { AVAILABLE_EFFECTS, getEffectLabel } from '../../audio/effects';
import { useTrackStore } from '../../store/trackStore';
import { useTransportStore } from '../../store/transportStore';
import styles from './EffectsDialog.module.css';
import CompressorControls from './CompressorControls';
import GateControls from './GateControls';
import NamControls from './NamControls';
import EQControls from './EQControls';
import ReverbControls from './ReverbControls';
import DelayControls from './DelayControls';
import BaseSynthControls from './BaseSynthControls';
import MonarcControls from './MonarcControls';
import FmSynthControls from './FmSynthControls';
import DrumMachineControls from './DrumMachineControls';

interface EffectsDialogProps {
  trackId?: string;
  trackName: string;
  target?: EffectsTarget;
  onClose: () => void;
  position: { x: number; y: number };
  onPositionChange: (x: number, y: number) => void;
  size: { width: number; height: number };
  onSizeChange: (width: number, height: number) => void;
}

const MIN_WIDTH = 440;
const MIN_HEIGHT = 300;

export default function EffectsDialog({
  trackId,
  trackName,
  target,
  onClose,
  position,
  onPositionChange,
  size,
  onSizeChange,
}: EffectsDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [resizeStart, setResizeStart] = useState({ width: 0, height: 0, x: 0, y: 0 });
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);

  // Bind the dialog (and its control panels) to a track's effect rack or to
  // the master chain. Track callers keep passing trackId only.
  const resolvedTarget: EffectsTarget = target ?? { kind: 'track', trackId: trackId ?? '' };
  const isMaster = resolvedTarget.kind === 'master';
  const targetTrackId = resolvedTarget.kind === 'track' ? resolvedTarget.trackId : null;

  const trackEffects = useTrackStore((state) => {
    if (targetTrackId === null) return undefined;
    return state.tracks.find((t) => t.id === targetTrackId)?.effects;
  });
  const addTrackEffect = useTrackStore((state) => state.addTrackEffect);
  const removeTrackEffect = useTrackStore((state) => state.removeTrackEffect);
  const reorderTrackEffects = useTrackStore((state) => state.reorderTrackEffects);

  const masterEffects = useTransportStore((state) => state.masterEffects);
  const addMasterEffect = useTransportStore((state) => state.addMasterEffect);
  const removeMasterEffect = useTransportStore((state) => state.removeMasterEffect);
  const reorderMasterEffects = useTransportStore((state) => state.reorderMasterEffects);

  const effects: EffectInstance[] = useMemo(
    () => (isMaster ? masterEffects : (trackEffects ?? [])),
    [isMaster, masterEffects, trackEffects],
  );

  const availableInstruments = useMemo(
    () => (isMaster ? [] : AVAILABLE_EFFECTS.filter((fx) => fx.category === 'instrument')),
    [isMaster],
  );
  const availableAudioEffects = useMemo(
    () => AVAILABLE_EFFECTS.filter((fx) => fx.category === 'effect'),
    [],
  );

  const [selectedEffectId, setSelectedEffectId] = useState<string | null>(
    () => effects[0]?.id ?? null,
  );

  // Keep selectedEffectId valid when effects are added/removed or target changes
  useEffect(() => {
    if (effects.length === 0) {
      if (selectedEffectId !== null) setSelectedEffectId(null);
      return;
    }
    if (!selectedEffectId || !effects.some((e) => e.id === selectedEffectId)) {
      setSelectedEffectId(effects[0].id);
    }
  }, [effects, selectedEffectId]);

  const selectedEffect = effects.find((e) => e.id === selectedEffectId) ?? null;

  const handleAddEffect = (type: EffectType) => {
    const newId =
      targetTrackId !== null ? addTrackEffect(targetTrackId, type) : addMasterEffect(type);
    setSelectedEffectId(newId);
    setIsAddMenuOpen(false);
  };

  const handleRemoveEffect = (effectId: string) => {
    if (targetTrackId !== null) {
      removeTrackEffect(targetTrackId, effectId);
    } else {
      removeMasterEffect(effectId);
    }
  };

  const handleReorderEffect = (fromIndex: number, toIndex: number) => {
    if (targetTrackId !== null) {
      reorderTrackEffects(targetTrackId, fromIndex, toIndex);
    } else {
      reorderMasterEffects(fromIndex, toIndex);
    }
  };

  // Precompute display labels; append #N when multiple instances of the same type exist
  const instanceLabels = useMemo(() => {
    const typeCounts = new Map<EffectType, number>();
    for (const fx of effects) {
      typeCounts.set(fx.type, (typeCounts.get(fx.type) ?? 0) + 1);
    }
    const seenCounts = new Map<EffectType, number>();
    const labels = new Map<string, string>();
    for (const fx of effects) {
      const base = getEffectLabel(fx.type);
      const total = typeCounts.get(fx.type) ?? 1;
      if (total <= 1) {
        labels.set(fx.id, base);
      } else {
        const idx = (seenCounts.get(fx.type) ?? 0) + 1;
        seenCounts.set(fx.type, idx);
        labels.set(fx.id, `${base} #${idx}`);
      }
    }
    return labels;
  }, [effects]);

  // Handle dragging
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.target === dialogRef.current || (e.target as HTMLElement).classList.contains(styles.title)) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
      e.preventDefault();
    }
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (isDragging) {
      const newX = e.clientX - dragStart.x;
      const newY = e.clientY - dragStart.y;
      onPositionChange(newX, newY);
    }
    if (isResizing) {
      const newWidth = Math.max(MIN_WIDTH, resizeStart.width + (e.clientX - resizeStart.x));
      const newHeight = Math.max(MIN_HEIGHT, resizeStart.height + (e.clientY - resizeStart.y));
      onSizeChange(newWidth, newHeight);
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    setIsResizing(false);
  };

  // Handle resizing
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    setIsResizing(true);
    setResizeStart({
      width: size.width,
      height: size.height,
      x: e.clientX,
      y: e.clientY,
    });
    e.preventDefault();
  };

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleMouseMoveWrapper = (e: MouseEvent) => handleMouseMove(e);
    const handleMouseUpWrapper = () => handleMouseUp();

    document.addEventListener('mousemove', handleMouseMoveWrapper);
    document.addEventListener('mouseup', handleMouseUpWrapper);
    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      document.removeEventListener('mousemove', handleMouseMoveWrapper);
      document.removeEventListener('mouseup', handleMouseUpWrapper);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isDragging, isResizing, onClose]);

  return (
    <div
      ref={dialogRef}
      className={styles.dialog}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: `${size.width}px`,
        height: `${size.height}px`,
      }}
      onMouseDown={handleMouseDown}
    >
      <div className={styles.title}>
        <span>Effects - {trackName}</span>
        <button className={styles.closeBtn} onClick={onClose}>
          ✕
        </button>
      </div>
      <div className={styles.content}>
        <div className={styles.leftPane}>
          <div className={styles.leftHeader}>
            <h3>Effects</h3>
            <div className={styles.addMenuWrapper}>
              <button
                type="button"
                className={styles.addBtn}
                onClick={() => setIsAddMenuOpen((open) => !open)}
                aria-expanded={isAddMenuOpen}
                aria-haspopup="menu"
              >
                + Add
              </button>
              {isAddMenuOpen && (
                <div className={styles.addMenu} role="menu" aria-label="Available effects">
                  {availableInstruments.length > 0 && (
                    <>
                      <div className={styles.addMenuSection} role="presentation">Instruments</div>
                      {availableInstruments.map((fx) => (
                        <button
                          key={fx.type}
                          type="button"
                          role="menuitem"
                          className={styles.addMenuItem}
                          onClick={() => handleAddEffect(fx.type)}
                        >
                          {fx.label}
                        </button>
                      ))}
                      <div className={styles.addMenuSection} role="presentation">Effects</div>
                    </>
                  )}
                  {availableAudioEffects.map((fx) => (
                    <button
                      key={fx.type}
                      type="button"
                      role="menuitem"
                      className={styles.addMenuItem}
                      onClick={() => handleAddEffect(fx.type)}
                    >
                      {fx.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {effects.length === 0 ? (
            <div className={styles.emptyList}>No effects added</div>
          ) : (
            <ul className={styles.effectsList}>
              {effects.map((effect, index) => {
                const label = instanceLabels.get(effect.id) ?? getEffectLabel(effect.type);
                const isSelected = selectedEffect?.id === effect.id;
                return (
                  <li
                    key={effect.id}
                    className={`${styles.effectItem} ${isSelected ? styles.selected : ''} ${!effect.settings.enabled ? styles.bypassed : ''}`}
                    onClick={() => setSelectedEffectId(effect.id)}
                  >
                    <span className={styles.effectLabel} title={label}>
                      {label}
                    </span>
                    <span className={styles.effectActions}>
                      <button
                        type="button"
                        className={styles.itemActionBtn}
                        aria-label={`Move ${label} up`}
                        disabled={index === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReorderEffect(index, index - 1);
                        }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={styles.itemActionBtn}
                        aria-label={`Move ${label} down`}
                        disabled={index === effects.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReorderEffect(index, index + 1);
                        }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={`${styles.itemActionBtn} ${styles.removeBtn}`}
                        aria-label={`Remove ${label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveEffect(effect.id);
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className={styles.rightPane}>
          {!selectedEffect && (
            <div className={styles.placeholder}>
              Click &ldquo;+ Add&rdquo; to add an effect or instrument to this channel.
            </div>
          )}
          {selectedEffect?.type === 'compressor' && (
            <CompressorControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'gate' && (
            <GateControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'nam' && (
            <NamControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'eq' && (
            <EQControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'delay' && (
            <DelayControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'reverb' && (
            <ReverbControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'baseSynth' && (
            <BaseSynthControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'monarc' && (
            <MonarcControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'fmSynth' && (
            <FmSynthControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
          {selectedEffect?.type === 'drumMachine' && (
            <DrumMachineControls key={selectedEffect.id} target={resolvedTarget} effectId={selectedEffect.id} />
          )}
        </div>
      </div>
      <div className={styles.resizeHandle} onMouseDown={handleResizeMouseDown} />
    </div>
  );
}