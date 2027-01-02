import { useState, useEffect, useRef } from 'react';
import styles from './TransportBar.module.css';
import { useTransportStore } from '../../store/transportStore';
import { useTrackStore } from '../../store/trackStore';
import { useProjectStore } from '../../store/projectStore';
import { useRecordingStore } from '../../store/recordingStore';
import { BEATS_PER_BAR } from '../../constants';
import * as engine from '../../audio/engine';
import * as recording from '../../audio/recording';
import { detectTempoForClips } from '../../audio/tempoDetector';
import { groupTakes } from '../../audio/takes';
import ExportDialog from '../ExportDialog/ExportDialog';
import ProjectDialog from '../ProjectDialog/ProjectDialog';
import { toggleTheme, setHighContrast, isHighContrast, getTheme } from '../../utils/theme';
import type { Project } from '../../types/daw';

interface TransportBarProps {
  onTogglePianoRoll?: () => void;
  pianoRollActive?: boolean;
}

export default function TransportBar({ onTogglePianoRoll, pianoRollActive = false }: TransportBarProps) {
  const { bpm, isPlaying, playheadBeats, isRepeat, isSnapEnabled, gridDivisionBeats, zoomLevel, selectionStart, selectionEnd, masterVolume, setBpm, play, pause, stop, setPlayheadBeats, toggleRepeat, toggleSnap, setGridDivisionBeats } =
    useTransportStore();
  const tracks = useTrackStore((s) => s.tracks);
  const activeTrackId = useTrackStore((s) => s.activeTrackId);
  const selectedTrackIds = useTrackStore((s) => s.selectedTrackIds);
  const addTrack = useTrackStore((s) => s.addTrack);
  const addClip = useTrackStore((s) => s.addClip);
  const createMidiClip = useTrackStore((s) => s.createMidiClip);
  const addRecordedTakes = useTrackStore((s) => s.addRecordedTakes);

  const projectStore = useProjectStore();

  const {
    inputDevices,
    selectedDeviceId,
    permissionGranted,
    isRecording,
    isCountingIn,
    countInEnabled,
    countInBars,
    setInputDevices,
    setSelectedDeviceId,
    setPermissionGranted,
    setIsRecording,
    setIsCountingIn,
    toggleCountIn,
    setCountInBars,
  } = useRecordingStore();

  const [detectingBpm, setDetectingBpm] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showProjectDialog, setShowProjectDialog] = useState<false | 'save' | 'load' | 'new' | 'open'>(false);
  const [currentTheme, setCurrentTheme] = useState(getTheme());
  const [highContrastEnabled, setHighContrastEnabled] = useState(isHighContrast());

  const rafRef = useRef<number | null>(null);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const lastBpmRef = useRef(bpm);
  const recordStartBeatRef = useRef(0);
  const takeRecordingRef = useRef<{
    startBeat: number;
    selectionEndBeat: number | null;
    bpm: number;
    takeDurationSecs: number | null;
    loop: boolean;
    takeGroupIds: Record<string, string>;
    nextTakeNumbers: Record<string, number>;
  } | null>(null);

  // Update theme state when theme changes
  useEffect(() => {
    const updateThemeState = () => {
      setCurrentTheme(getTheme());
      setHighContrastEnabled(isHighContrast());
    };
    
    // Listen for theme change events
    window.addEventListener('themechange', updateThemeState);
    
    return () => {
      window.removeEventListener('themechange', updateThemeState);
    };
  }, []);

  const handlePlayPause = () => {
    if (isPlaying) {
      engine.stopAllSources();
      pause();
      return;
    }
    const startAudio = async () => {
      await engine.resumeContext();
      engine.startPlaybackAt(tracks, playheadBeats, bpmRef.current);
      play();
    };
    void startAudio();
  };

  const handleStop = () => {
    engine.stopAllSources();
    recording.cancelCountIn();
    setIsCountingIn(false);
    if (isRecording) void finishRecording();
    stop();
  };

  const finishRecording = async () => {
    const takeRecording = takeRecordingRef.current;
    takeRecordingRef.current = null;
    const buffer = await recording.stopRecording();
    setIsRecording(false);
    if (!buffer) return;

    const armedTracks = useTrackStore.getState().tracks.filter((track) => track.armed);
    const multiTakeTracks = takeRecording
      ? armedTracks.filter((track) => track.recordingMode === 'multiTake' && takeRecording.takeGroupIds[track.id])
      : [];
    const layeredTracks = armedTracks.filter((track) => !multiTakeTracks.includes(track));

    if (layeredTracks.length > 0) {
      const durationBeats = (buffer.duration * bpmRef.current) / 60;
      const bufferId = `buf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      engine.storeBuffer(bufferId, buffer);
      for (const track of layeredTracks) {
        addClip(track.id, recordStartBeatRef.current, durationBeats, 'Recording', bufferId);
      }
    }

    if (takeRecording && multiTakeTracks.length > 0) {
      const takes = takeRecording.loop && takeRecording.takeDurationSecs
        ? recording.splitRecordingIntoTakes(buffer, takeRecording.takeDurationSecs)
        : [buffer];
      const takeBufferIds = takes.map((take) => {
        const bufferId = `buf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        engine.storeBuffer(bufferId, take);
        return bufferId;
      });
      addRecordedTakes(multiTakeTracks.map((track) => ({
        trackId: track.id,
        clips: takes.map((take, index) => ({
          startBeat: takeRecording.startBeat,
          durationBeats: (take.duration * takeRecording.bpm) / 60,
          audioBufferId: takeBufferIds[index],
          takeGroupId: takeRecording.takeGroupIds[track.id],
          takeNumber: (takeRecording.nextTakeNumbers[track.id] ?? 1) + index,
          name: `Take ${(takeRecording.nextTakeNumbers[track.id] ?? 1) + index}`,
        })),
      })));
    }
  };

  const armedTracks = tracks.filter((t) => t.armed);
  const canRecord = armedTracks.length > 0;

  const handleRecordToggle = () => {
    if (isRecording) {
      const wasPlaying = useTransportStore.getState().isPlaying;
      void finishRecording().then(() => {
        if (wasPlaying) {
          engine.stopAllSources();
          pause();
        }
      });
      return;
    }
    if (!canRecord) return;
    if (!selectedDeviceId && !permissionGranted) {
      handleRequestMicPermission();
      return;
    }

    const beginRecording = async () => {
      await engine.resumeContext();
      if (countInEnabled) {
        setIsCountingIn(true);
        const completed = await recording.scheduleCountIn(countInBars, bpmRef.current);
        setIsCountingIn(false);
        if (!completed) return;
      }

      await recording.prepareRecording(selectedDeviceId);
      const transport = useTransportStore.getState();
      const currentTracks = useTrackStore.getState().tracks;
      const currentArmedTracks = currentTracks.filter((track) => track.armed);
      const currentHasMultiTake = currentArmedTracks.some((track) => track.recordingMode === 'multiTake');
      const selectionStartBeat = transport.selectionStart;
      const selectionEndBeat = transport.selectionEnd;
      const hasTakeLoop = transport.isRepeat && selectionStartBeat !== null &&
        selectionEndBeat !== null && selectionEndBeat > selectionStartBeat;
      const takeStartBeat = currentHasMultiTake && hasTakeLoop && selectionStartBeat !== null
        ? selectionStartBeat
        : transport.playheadBeats;
      recordStartBeatRef.current = takeStartBeat;
      if (currentHasMultiTake) {
        const takeBpm = bpmRef.current;
        const groupStartBeat = hasTakeLoop && selectionStartBeat !== null ? selectionStartBeat : takeStartBeat;
        const groupEndBeat = hasTakeLoop && selectionEndBeat !== null ? selectionEndBeat : takeStartBeat;
        const multiTakeTrackIds = currentArmedTracks
          .filter((track) => track.recordingMode === 'multiTake')
          .map((track) => track.id);
        const selectedClipIds = new Set(useTrackStore.getState().selectedClipIds);
        const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const takeGroupIds: Record<string, string> = {};
        const baseTakeNumbers: Record<string, number> = {};
        for (const trackId of multiTakeTrackIds) {
          const track = currentArmedTracks.find((item) => item.id === trackId);
          if (!track) continue;
          const overlappingGroups = [...groupTakes(track.clips).entries()]
            .filter(([, takes]) => takes.some((clip) => hasTakeLoop
              ? clip.startBeat < groupEndBeat && clip.startBeat + clip.durationBeats > groupStartBeat
              : clip.startBeat <= groupStartBeat && clip.startBeat + clip.durationBeats > groupStartBeat,
            ))
            .sort(([, first], [, second]) =>
              Math.max(...first.map((clip) => clip.startBeat)) - Math.max(...second.map((clip) => clip.startBeat)),
            );
          const selectedGroup = overlappingGroups.find(([, takes]) =>
            takes.some((clip) => selectedClipIds.has(clip.id)),
          );
          const existingGroup = selectedGroup ?? overlappingGroups[overlappingGroups.length - 1];
          const groupId = existingGroup?.[0] ?? `take-group-${sessionId}-${trackId}`;
          takeGroupIds[trackId] = groupId;
          baseTakeNumbers[trackId] = existingGroup
            ? Math.max(...existingGroup[1].map((clip) => clip.takeNumber ?? 0))
            : 0;
        }
        if (hasTakeLoop && selectionStartBeat !== null && selectionEndBeat !== null) {
          useTrackStore.getState().prepareTakeGroup(
            multiTakeTrackIds,
            selectionStartBeat,
            selectionEndBeat,
            takeGroupIds,
            baseTakeNumbers,
          );
        }
        const preparedTracks = useTrackStore.getState().tracks;
        const nextTakeNumbers = Object.fromEntries(multiTakeTrackIds.map((trackId) => {
          const track = preparedTracks.find((item) => item.id === trackId);
          const groupNumbers = track?.clips
            .filter((clip) => clip.takeGroupId === takeGroupIds[trackId])
            .map((clip) => clip.takeNumber ?? 0) ?? [];
          return [trackId, Math.max(0, ...groupNumbers) + 1];
        }));
        takeRecordingRef.current = {
          startBeat: takeStartBeat,
          selectionEndBeat: hasTakeLoop ? selectionEndBeat : null,
          bpm: takeBpm,
          takeDurationSecs: hasTakeLoop && selectionStartBeat !== null && selectionEndBeat !== null
            ? ((selectionEndBeat - selectionStartBeat) * 60) / takeBpm
            : null,
          loop: hasTakeLoop,
          takeGroupIds,
          nextTakeNumbers,
        };
      } else {
        takeRecordingRef.current = null;
      }

      const preparedTracks = useTrackStore.getState().tracks;
      if (transport.isPlaying) {
        if (currentHasMultiTake) {
          engine.seekDuringPlayback(preparedTracks, takeStartBeat, bpmRef.current);
          setPlayheadBeats(takeStartBeat);
        }
      }
      recording.startRecording();
      setIsRecording(true);
      if (!transport.isPlaying) {
        setPlayheadBeats(takeStartBeat);
        engine.startPlaybackAt(preparedTracks, takeStartBeat, bpmRef.current);
        play();
      }
    };
    void beginRecording();
  };

  const handleRequestMicPermission = () => {
    if (permissionGranted) return;
    const grantPermission = async () => {
      try {
        await recording.requestMicPermission();
        setPermissionGranted(true);
        setInputDevices(await recording.listInputDevices());
      } catch (e) {
        console.warn('Microphone permission was not granted:', e);
      }
    };
    void grantPermission();
  };

  useEffect(() => {
    let cancelled = false;
    const refreshDevices = () => {
      recording.listInputDevices().then((devices) => {
        if (!cancelled) setInputDevices(devices);
      });
    };
    refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices);
    };
  }, [setInputDevices]);

  const handleExport = () => {
    setShowExportDialog(true);
  };

  const handleDetectBpm = () => {
    const allClips = useTrackStore.getState().tracks.flatMap((t) => t.clips);
    const selectedClipIds = new Set(useTrackStore.getState().selectedClipIds);
    let candidates = allClips.filter((c) => selectedClipIds.has(c.id));
    if (candidates.length === 0) candidates = allClips;
    if (candidates.length === 0) return;

    setDetectingBpm(true);
    // Defer the analysis so the button can repaint its "Detecting…" state
    // before the synchronous DSP work begins.
    window.setTimeout(() => {
      try {
        const result = detectTempoForClips(candidates);
        if (result && result.bpm >= 20 && result.bpm <= 300) {
          setBpm(result.bpm);
        }
      } finally {
        setDetectingBpm(false);
      }
    }, 0);
  };

  const handleSaveClick = () => {
    // Once a project has a name (created, loaded, or previously saved), save
    // straight back into it instead of re-prompting for a name every time.
    if (projectStore.currentProjectId) {
      void quickSave();
    } else {
      setShowProjectDialog('save');
    }
  };

  const quickSave = async () => {
    try {
      await projectStore.saveCurrentProject(tracks, transportState);
    } catch (e) {
      console.error('Quick save failed, falling back to Save dialog:', e);
      setShowProjectDialog('save');
    }
  };

  const project: Project = {
    id: 'current',
    name: 'Untitled Project',
    bpm,
    tracks,
    masterVolume,
  };

  useEffect(() => {
    document.title = projectStore.currentProjectId
      ? `${projectStore.currentProjectName} - WebDAW`
      : 'WebDAW';
  }, [projectStore.currentProjectId, projectStore.currentProjectName]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const target = e.target as HTMLElement | null;
      const isTyping = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      );

      if (!mod && e.key.toLowerCase() === 't' && !isTyping) {
        const trackStore = useTrackStore.getState();
        if (trackStore.activeTrackId) {
          e.preventDefault();
          trackStore.cycleTake(trackStore.activeTrackId, e.shiftKey ? -1 : 1);
          const transport = useTransportStore.getState();
          if (transport.isPlaying) {
            engine.seekDuringPlayback(useTrackStore.getState().tracks, transport.playheadBeats, transport.bpm);
          }
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setShowProjectDialog('new');
        return;
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setShowProjectDialog('load');
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveClick();
        return;
      }
      if (e.code === 'Space') {
        if (isTyping) return;
        e.preventDefault();
        handlePlayPause();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlePlayPause]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    
    if (bpm !== lastBpmRef.current) {
      engine.reanchorPlayhead(playheadBeats);
      lastBpmRef.current = bpm;
    }

    const tick = () => {
      let newPlayhead = engine.computePlayheadBeats(bpmRef.current);

      const takeLoop = takeRecordingRef.current;
      const shouldRepeat = takeLoop ? takeLoop.loop : isRepeat;
      const loopStart = takeLoop?.loop ? takeLoop.startBeat : selectionStart;
      const loopEnd = takeLoop?.loop ? takeLoop.selectionEndBeat : selectionEnd;
      if (shouldRepeat && loopStart !== null && loopEnd !== null && loopEnd > loopStart) {
        if (newPlayhead >= loopEnd) {
          const loopDuration = loopEnd - loopStart;
          newPlayhead = loopStart + ((newPlayhead - loopStart) % loopDuration);
          engine.seekDuringPlayback(useTrackStore.getState().tracks, newPlayhead, bpmRef.current);
        }
      }

      setPlayheadBeats(newPlayhead);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, setPlayheadBeats, bpm, playheadBeats, isRepeat, selectionStart, selectionEnd]);

  const bar = Math.floor(playheadBeats / 4) + 1;
  const beat = (Math.floor(playheadBeats % 4) + 1).toString().padStart(2, '0');

  // Theme toggle handlers
  const handleToggleTheme = () => {
    const newTheme = toggleTheme();
    setCurrentTheme(newTheme);
  };

  const handleToggleHighContrast = () => {
    const newHighContrast = !highContrastEnabled;
    setHighContrastEnabled(newHighContrast);
    setHighContrast(newHighContrast);
  };

  // Get transport state for saving
  const transportState = {
    bpm,
    playheadBeats,
    isRepeat,
    isSnapEnabled,
    gridDivisionBeats,
    zoomLevel,
    selectionStart,
    selectionEnd,
    masterVolume,
  };

  return (
    <>
      <header className={styles.header}>
        {/* Tier 1: Project lifecycle & global view/appearance bar */}
        <div className={styles.menuBar}>
          <div className={styles.menuGroup}>
            <span className={styles.brand}>WebDAW</span>
            <span className={styles.projectName} title="Current project">
              {projectStore.currentProjectName}
            </span>
            <div className={styles.fileActions} role="group" aria-label="Project file actions">
              <button
                type="button"
                className={styles.menuBtn}
                onClick={() => setShowProjectDialog('new')}
                aria-label="New Project"
                title="New Project (Ctrl+N)"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M4 2h5l4 4v8H4z" />
                  <path d="M9 2v4h4" />
                </svg>
                New
              </button>
              <button
                type="button"
                className={styles.menuBtn}
                onClick={() => setShowProjectDialog('load')}
                aria-label="Open Project"
                title="Open Project (Ctrl+O)"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M2 4.5h4.5l1.5 1.5H14v7.5H2z" />
                </svg>
                Open
              </button>
              <button
                type="button"
                className={styles.menuBtn}
                onClick={handleSaveClick}
                aria-label="Save Project"
                title={projectStore.currentProjectId ? 'Save Project (Ctrl+S)' : 'Save Project - choose a name (Ctrl+S)'}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M2.5 2.5h9l2 2v9h-11z" />
                  <path d="M5 2.5v4h5v-4M5 13.5v-4h6v4" />
                </svg>
                Save
              </button>
              <button
                type="button"
                className={`${styles.menuBtn} ${styles.exportMenuBtn}`}
                onClick={handleExport}
                aria-label="Export WAV"
                title="Export project as WAV"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M8 2.5v7.5M5 7l3 3 3-3M2.5 12v1.5h11V12" />
                </svg>
                Export
              </button>
            </div>
          </div>

          <div className={styles.menuGroup} role="group" aria-label="View and theme">
            <button
              type="button"
              className={`${styles.menuBtn} ${pianoRollActive ? styles.active : ''}`}
              onClick={onTogglePianoRoll}
              disabled={!onTogglePianoRoll}
              aria-label="Toggle piano roll"
              aria-pressed={pianoRollActive}
              title="Toggle the MIDI piano roll editor (or double-click a MIDI item)"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="11" rx="1" />
                <path d="M6 2.5v11M10 2.5v11" />
                <path d="M4.8 2.5v6.5h2.4V2.5M8.8 2.5v6.5h2.4V2.5" fill="currentColor" stroke="none" />
              </svg>
              Piano Roll
            </button>
            <span className={styles.divider} role="separator" aria-orientation="vertical" />
            <button
              type="button"
              className={`${styles.menuBtn} ${styles.themeBtn}`}
              onClick={handleToggleTheme}
              aria-label="Toggle Light/Dark Mode"
              title="Toggle Light/Dark Mode"
            >
              {currentTheme === 'light' ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <circle cx="8" cy="8" r="3" />
                  <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M12.5 10.2A5.2 5.2 0 0 1 5.8 3.5a5.5 5.5 0 1 0 6.7 6.7z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className={`${styles.menuBtn} ${styles.themeBtn} ${highContrastEnabled ? styles.active : ''}`}
              onClick={handleToggleHighContrast}
              aria-label="Toggle High Contrast Mode"
              aria-pressed={highContrastEnabled}
              title="Toggle High Contrast Mode"
            >
              HC
            </button>
          </div>
        </div>

        {/* Tier 2: Transport, Clock/Grid LCD, Creation & Recording Setup */}
        <div className={styles.bar} role="toolbar" aria-label="Transport and session controls">
          {/* Track & MIDI item creation */}
          <div className={styles.group} role="group" aria-label="Track and item creation">
            <button
              type="button"
              className={styles.btn}
              onClick={() => addTrack({
                name: `Track ${tracks.length + 1}`,
                muted: false,
                soloed: false,
                armed: false,
                volume: 1,
                pan: 0,
                color: '#4f46e5',
              })}
            >
              + Track
            </button>
            <button
              type="button"
              className={styles.btn}
              disabled={tracks.length === 0}
              onClick={() => {
                const targetTrackId = activeTrackId ?? selectedTrackIds[0] ?? tracks[0]?.id;
                if (!targetTrackId) return;
                const hasSelection = selectionStart !== null && selectionEnd !== null && selectionEnd > selectionStart;
                const startBeat = hasSelection
                  ? selectionStart
                  : (isSnapEnabled ? Math.round(playheadBeats / gridDivisionBeats) * gridDivisionBeats : playheadBeats);
                const durationBeats = hasSelection ? selectionEnd - selectionStart : BEATS_PER_BAR;
                createMidiClip(targetTrackId, startBeat, durationBeats);
              }}
              title="Insert a MIDI item on the active track at the time selection (or 1 bar at the playhead)"
            >
              + MIDI Item
            </button>
          </div>

          <span className={styles.divider} role="separator" aria-orientation="vertical" />

          {/* Transport playback & record cluster */}
          <div className={styles.transportCluster} role="group" aria-label="Transport controls">
            <button
              type="button"
              className={`${styles.transportBtn} ${isPlaying ? styles.active : ''}`}
              onClick={handlePlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              aria-pressed={isPlaying}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <rect x="3.5" y="3" width="3.2" height="10" rx="0.6" />
                  <rect x="9.3" y="3" width="3.2" height="10" rx="0.6" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M4 2.8v10.4l9-5.2z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className={styles.transportBtn}
              onClick={handleStop}
              aria-label="Stop"
              title="Stop and return to start"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="1" />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.transportBtn} ${isRepeat ? styles.active : ''}`}
              onClick={toggleRepeat}
              disabled={isRecording && !!takeRecordingRef.current}
              aria-label="Toggle repeat"
              aria-pressed={isRepeat}
              title="Toggle repeat / loop mode"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12.5 5.5H4.5a2.5 2.5 0 0 0-2.5 2.5v.5" />
                <path d="M10.5 3.5l2 2-2 2" />
                <path d="M3.5 10.5h8a2.5 2.5 0 0 0 2.5-2.5v-.5" />
                <path d="M5.5 12.5l-2-2 2-2" />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.transportBtn} ${isRecording ? styles.recording : isCountingIn ? styles.countingIn : ''}`}
              onClick={handleRecordToggle}
              disabled={isCountingIn || (!isRecording && !canRecord)}
              aria-label={isRecording ? 'Stop Recording' : 'Record'}
              aria-pressed={isRecording}
              title={
                isRecording
                  ? 'Stop Recording'
                  : isCountingIn
                    ? 'Counting in…'
                    : canRecord
                      ? 'Record'
                      : armedTracks.length === 0
                        ? 'Arm a track to record'
                        : !selectedDeviceId && !permissionGranted
                          ? 'Click to allow microphone access'
                          : 'Record one take; enable repeat with a time selection to capture multiple passes'
              }
            >
              {isCountingIn ? '⏳' : (
                <svg width="12" height="12" viewBox="0 0 16 16" fill={isRecording ? 'currentColor' : '#e06c75'} aria-hidden="true">
                  <circle cx="8" cy="8" r="5.5" />
                </svg>
              )}
            </button>
          </div>

          {/* Studio LCD Readout: Position, Tempo, Grid & Snap */}
          <div className={styles.lcd} role="group" aria-label="Timeline clock">
            <div className={styles.lcdCell}>
              <span className={styles.bpmLabel}>Pos</span>
              <span className={styles.position} aria-label="Position">
                {bar}:{beat}
              </span>
            </div>

            <span className={styles.lcdDivider} aria-hidden="true" />

            <div className={styles.lcdCell}>
              <label className={styles.bpmLabel} htmlFor="bpm-input">BPM</label>
              <input
                id="bpm-input"
                type="number"
                className={styles.bpmInput}
                value={bpm}
                disabled={isRecording && !!takeRecordingRef.current}
                min={20}
                max={300}
                onChange={(e) => setBpm(Number(e.target.value))}
              />
              <button
                type="button"
                className={styles.lcdBtn}
                onClick={handleDetectBpm}
                disabled={detectingBpm}
                title="Detect project tempo from audio"
              >
                {detectingBpm ? '…' : 'Detect'}
              </button>
            </div>

            <span className={styles.lcdDivider} aria-hidden="true" />

            <div className={styles.lcdCell}>
              <label className={styles.bpmLabel} htmlFor="grid-input">Grid</label>
              <select
                id="grid-input"
                className={styles.gridSelect}
                value={gridDivisionBeats}
                onChange={(e) => setGridDivisionBeats(Number(e.target.value))}
              >
                <option value="4">Bar</option>
                <option value="1">Beat</option>
                <option value="0.5">1/8</option>
                <option value="0.25">1/16</option>
              </select>
              <button
                type="button"
                className={`${styles.lcdBtn} ${isSnapEnabled ? styles.active : ''}`}
                onClick={toggleSnap}
                aria-label="Toggle snap"
                aria-pressed={isSnapEnabled}
                title="Toggle snap to grid"
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M4 3v5a4 4 0 0 0 8 0V3" />
                  <path d="M3 5h2M11 5h2" />
                </svg>
              </button>
            </div>
          </div>

          {/* Recording Input & Count-in */}
          <div className={styles.recordingSetup} role="group" aria-label="Recording input and count-in">
            <select
              className={styles.deviceSelect}
              value={selectedDeviceId ?? ''}
              onFocus={handleRequestMicPermission}
              onChange={(e) => setSelectedDeviceId(e.target.value || null)}
              aria-label="Recording input device"
              title="Recording input device"
            >
              {inputDevices.length === 0 && <option value="">No input devices</option>}
              {inputDevices.map((device, i) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Microphone ${i + 1}`}
                </option>
              ))}
            </select>

            <label className={styles.countInLabel} title="Play a count-in before recording starts">
              <input type="checkbox" checked={countInEnabled} onChange={toggleCountIn} />
              Count-in
            </label>
            <input
              type="number"
              className={styles.countInBarsInput}
              min={1}
              max={8}
              value={countInBars}
              disabled={!countInEnabled}
              onChange={(e) => setCountInBars(Number(e.target.value))}
              title="Count-in length in bars"
              aria-label="Count-in bars"
            />
          </div>
        </div>
      </header>
      
      {showExportDialog && (
        <ExportDialog
          onClose={() => setShowExportDialog(false)}
          project={project}
          tracks={tracks}
        />
      )}

      {showProjectDialog && (
        <ProjectDialog
          onClose={() => setShowProjectDialog(false)}
          mode={showProjectDialog}
        />
      )}
    </>
  );
}
