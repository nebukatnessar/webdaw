import { useRef, useEffect, useState } from 'react';
import styles from './App.module.css';
import TransportBar from './components/TransportBar/TransportBar';
import TrackHeaderList from './components/TrackHeaderList/TrackHeaderList';
import ArrangeView from './components/ArrangeView/ArrangeView';
import MasterFader from './components/MasterFader/MasterFader';
import { useProjectStore } from './store/projectStore';
import useTrackStore from './store/trackStore';
import { useTransportStore } from './store/transportStore';
import Toast from './components/Toast/Toast';
import ProgressModal from './components/ProgressModal/ProgressModal';
import PianoRollView from './components/PianoRollView/PianoRollView';
import { useMidiStore } from './store/midiStore';
import { handleKeyDown } from './keyboard/keyboardShortcuts';

// Which lower workspace panel is shown: the arrange timeline or the MIDI
// piano roll (feature #26).
type ViewMode = 'arrange' | 'pianoRoll';

function App() {
  const [viewMode, setViewMode] = useState<ViewMode>('arrange');
  const headerRef = useRef<HTMLDivElement>(null);
  const arrangeRef = useRef<HTMLDivElement>(null);
  // Mutex flag to prevent infinite scroll-sync loops
  const syncingRef = useRef(false);
  const pendingReconnect = useProjectStore((s) => s.pendingReconnect);
  const reconnectProjectFolder = useProjectStore((s) => s.reconnectProjectFolder);
  const dismissReconnect = useProjectStore((s) => s.dismissReconnect);

  const [toast, setToast] = useState<{ message: string; key: number } | null>(null);

  // Auto-restore last opened project on app startup (F5 refresh).
  useEffect(() => {
    const timer = setTimeout(() => {
      useProjectStore.getState().restoreLastOpenedProject().then(() => {
        setToast({ message: "Project restored successfully", key: Date.now() });
      }).catch((e) => {
        console.log('Auto-restore of last project failed or was cancelled:', e);
      });
    }, 500);

    return () => clearTimeout(timer);
  }, []);

  // Listen for project save events
  useEffect(() => {
    let previousSavedAt = useProjectStore.getState().lastSavedAt;
    const unsubscribe = useProjectStore.subscribe((state) => {
      if (state.lastSavedAt !== previousSavedAt) {
        setToast({ message: "Project saved successfully", key: Date.now() });
      }
      previousSavedAt = state.lastSavedAt;
    });

    return () => unsubscribe();
  }, []);

  const onArrangeScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    if (headerRef.current) {
      headerRef.current.scrollTop = e.currentTarget.scrollTop;
    }
    syncingRef.current = false;
  };

  const onHeaderScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    if (arrangeRef.current) {
      arrangeRef.current.scrollTop = e.currentTarget.scrollTop;
    }
    syncingRef.current = false;
  };

  // Keyboard handler for split (S), undo split (Ctrl/Cmd+Z), and clip operations
  useEffect(() => {
    const handleKeyDownApp = (e: KeyboardEvent) => {
      // Skip if typing in form fields
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]')) {
        return;
      }

      // Handle split: S always splits at the playhead; Shift+S splits at the
      // time selection boundaries (Reaper-style).
      if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const { selectionStart, selectionEnd, playheadBeats } = useTransportStore.getState();

        if (e.shiftKey) {
          if (selectionStart !== null && selectionEnd !== null && selectionEnd > selectionStart) {
            useTrackStore.getState().splitClipsAt([selectionStart, selectionEnd]);
          }
        } else {
          useTrackStore.getState().splitClipsAt([playheadBeats]);
        }
      }

      // Handle undo split with Ctrl+Z or Cmd+Z
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        useTrackStore.getState().undo();
      }

      // Handle copy with Ctrl/Cmd+C
      if ((e.ctrlKey || e.metaKey) && e.key === 'c' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().copySelectedClips();
      }

      // Handle cut with Ctrl/Cmd+X
      if ((e.ctrlKey || e.metaKey) && e.key === 'x' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().cutSelectedClips();
      }

      // Handle paste with Ctrl/Cmd+V
      if ((e.ctrlKey || e.metaKey) && e.key === 'v' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const { playheadBeats } = useTransportStore.getState();
        const activeTrackId = useTrackStore.getState().activeTrackId;
        if (activeTrackId) {
          useTrackStore.getState().pasteClips(activeTrackId, playheadBeats);
        }
      }

      // Handle delete with Delete or Backspace
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        useTrackStore.getState().deleteSelectedClips();
      }

      // Handle Escape to clear clip selection
      if (e.key === 'Escape') {
        e.preventDefault();
        useTrackStore.getState().clearSelectedClips();
      }

      // Handle duplicate with Ctrl/Cmd+D
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().duplicateSelected();
      }

      // Handle quantize with Q key
      if (e.key.toLowerCase() === 'q' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        const gridBeats = useTransportStore.getState().gridDivisionBeats;
        useTrackStore.getState().quantizeSelected(gridBeats);
      }

      // Handle per-clip gain with +/- (incl. Shift+=) and 0 (reset), acting
      // on all selected clips in 1 dB steps
      if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().adjustSelectedClipGain(1);
      }

      if (e.key === '-' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().adjustSelectedClipGain(-1);
      }

      if (e.key === '0' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useTrackStore.getState().resetSelectedClipGain();
      }
    };

    // A consecutive +/-/0 gain-adjustment burst shares one undo snapshot;
    // releasing the key ends the session so the next burst gets a new one.
    const handleKeyUp = () => {
      useTrackStore.getState().endClipGainSession();
    };

    // Add event listener for keyboard shortcuts from keyboardShortcuts.ts
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keydown', handleKeyDownApp);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keydown', handleKeyDownApp);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  return (
    <div className={styles.app}>
      {pendingReconnect && (
        <div className={styles.reconnectBanner}>
          <span>
            Reconnect to &ldquo;{pendingReconnect.projectName}&rdquo; to restore its audio files
          </span>
          <button onClick={() => reconnectProjectFolder()}>Reconnect</button>
          <button onClick={() => dismissReconnect()} className={styles.reconnectDismiss}>
            Dismiss
          </button>
        </div>
      )}
      <TransportBar
        onTogglePianoRoll={() => setViewMode((v) => {
          if (v === 'pianoRoll') {
            useMidiStore.getState().setPianoRollClipId(null);
            return 'arrange';
          }
          const { selectedClipIds, tracks } = useTrackStore.getState();
          for (const t of tracks) {
            const selectedMidi = t.clips.find((c) => selectedClipIds.includes(c.id) && c.kind === 'midi');
            if (selectedMidi) {
              useMidiStore.getState().openClipInPianoRoll(selectedMidi.id, t.id);
              return 'pianoRoll';
            }
          }
          useMidiStore.getState().setPianoRollClipId(null);
          return 'pianoRoll';
        })}
        pianoRollActive={viewMode === 'pianoRoll'}
      />
      <div className={styles.workspace}>
        {viewMode === 'arrange' ? (
          <>
            <TrackHeaderList
              scrollRef={headerRef}
              onScroll={onHeaderScroll}
              onOpenPianoRoll={(trackId) => {
                useMidiStore.getState().setPianoRollTrackId(trackId);
                setViewMode('pianoRoll');
              }}
            />
            <ArrangeView
              scrollRef={arrangeRef}
              onScroll={onArrangeScroll}
              onOpenMidiClip={(clipId, trackId) => {
                useMidiStore.getState().openClipInPianoRoll(clipId, trackId);
                setViewMode('pianoRoll');
              }}
            />
            <MasterFader />
          </>
        ) : (
          <PianoRollView onClose={() => setViewMode('arrange')} />
        )}
      </div>
      {toast && <Toast message={toast.message} onClose={() => setToast(null)} key={toast.key} />}
      <ProgressModal />
    </div>
  );
}

export default App;