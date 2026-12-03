import React, { useRef, useState, useEffect, useCallback } from 'react';

// Deduplicate + sort comments to prevent double-display bugs
const normalizeComments = (rows = []) => {
  const map = new Map();
  for (const row of rows) {
    if (!row || row.id == null) continue;
    const id = String(row.id);
    if (!map.has(id)) {
      map.set(id, { ...row, id });
    }
  }
  return [...map.values()].sort((a, b) => {
    const pa = Number(a.ptime) || 0;
    const pb = Number(b.ptime) || 0;
    if (pa !== pb) return pa - pb;
    const ca = new Date(a.created_at || 0).getTime();
    const cb = new Date(b.created_at || 0).getTime();
    if (ca !== cb) return ca - cb;
    return a.id.localeCompare(b.id);
  });
};
import { LayoutDashboard, Plus, MonitorPlay, ChevronLeft, FolderOpen } from 'lucide-react';
import VideoPlayer from './components/VideoPlayer';
import CommentSection from './components/CommentSection';
import Timeline from './components/Timeline';
import KeyboardShortcutsModal from './components/KeyboardShortcutsModal';
import FolderView from './components/FolderView';
import { supabase } from './supabase';
import { ToastProvider, ToastContainer, useToast } from './components/Toast';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts.jsx';
import ExportMenu from './components/ExportMenu';
import ProjectList from './components/ProjectList';
import PresenceAvatars from './components/PresenceAvatars';
import ChangelogModal from './components/ChangelogModal';
import { addToHistory, addFolderToHistory } from './utils/history';
import { createProject, getProject } from './utils/project';
import { createEpisode, getFolder, getFolderEpisodes } from './utils/folder';
import { Sparkles, Loader2, Clock, Share2 } from 'lucide-react';
import ShareModal from './components/ShareModal';
import Button from './components/ui/Button';
import Badge from './components/ui/Badge';

function AppContent() {
  const toast = useToast();

  // Initialize state directly from URL params to avoid useEffect race conditions
  const searchParams = new URLSearchParams(window.location.search);
  const [url, setUrl] = useState(searchParams.get('url') || '');
  const [projectId, setProjectId] = useState(searchParams.get('p') || '');
  const [folderId, setFolderId] = useState(searchParams.get('f') || '');
  const [folderMeta, setFolderMeta] = useState(null);
  const [projectMeta, setProjectMeta] = useState(null);
  const [showShareModal, setShowShareModal] = useState(false);

  // Derive view mode from URL params
  // folder: f set, no p — show FolderView
  // episode: f + p — player with folder back-nav
  // standalone: p only — existing player
  // landing: nothing — ProjectList
  const viewMode = folderId && !projectId && !url ? 'folder'
    : folderId && !projectId && url ? 'folder-add'
    : folderId && projectId ? 'episode'
    : (projectId || url) ? 'standalone'
    : 'landing';

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [comments, setComments] = useState([]);
  const [isLoadingComments, setIsLoadingComments] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const videoRef = useRef(null);
  const commentInputRef = useRef(null);

  // Responsive Sidebar Logic
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth > 1024);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (mobile) {
        setIsSidebarOpen(false);
      } else if (window.innerWidth > 1024) {
        setIsSidebarOpen(true);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Keyboard shortcut callbacks
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
    } else {
      video.pause();
    }
  }, []);

  const seekRelative = useCallback((seconds) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + seconds));
  }, []);

  const handleSetPlaybackRate = useCallback((rate) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  }, []);

  const focusCommentInput = useCallback(() => {
    commentInputRef.current?.focus();
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (video) video.muted = !video.muted;
  }, []);

  const toggleFullscreen = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    // Target the video's container (VideoPlayer root div)
    const container = video.closest('[data-player-root]') || video.parentElement?.parentElement;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (container?.requestFullscreen) {
      container.requestFullscreen();
    } else if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen(); // iOS Safari fallback
    }
  }, []);

  // Initialize keyboard shortcuts
  useKeyboardShortcuts(videoRef, {
    onTogglePlay: togglePlay,
    onSeekRelative: seekRelative,
    onSetPlaybackRate: handleSetPlaybackRate,
    onFocusComment: focusCommentInput,
    onShowHelp: () => setShowShortcutsHelp(true),
    onToggleMute: toggleMute,
    onToggleFullscreen: toggleFullscreen,
  });

  // Fetch comments function (with stale-response guard)
  const fetchSeqRef = useRef(0);
  const fetchComments = useCallback(async (showLoading = false) => {
    if (!projectId) return;
    const seq = ++fetchSeqRef.current;
    if (showLoading) setIsLoadingComments(true);

    const { data, error } = await supabase
      .from('comments')
      .select('*')
      .eq('project_uuid', projectId)
      .order('ptime', { ascending: true });

    if (seq !== fetchSeqRef.current) return; // stale response — discard
    if (error) {
      console.error('[fetchComments] error', error);
    } else {
      const normalized = normalizeComments(data || []);
      console.log('[fetchComments]', { raw: (data || []).length, normalized: normalized.length, ids: normalized.map(c => c.id) });
      setComments(normalized);
    }
    setIsLoadingComments(false);
  }, [projectId]);

  // Fetch comments on mount
  useEffect(() => {
    if (!projectId) return;
    fetchComments(true);
  }, [projectId, fetchComments]);

  // Auto-refresh comments when window regains focus
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && projectId) {
        fetchComments();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [projectId, fetchComments]);

  // Fetch Project Metadata (Expiration, etc.)
  useEffect(() => {
    if (!projectId) {
      setProjectMeta(null);
      return;
    }
    const loadProject = async () => {
      const { data, error } = await getProject(projectId);
      if (data) {
        setProjectMeta(data);
        // If URL is missing in params but exists in DB, we could set it here.
        // But for now we rely on URL params for playback to keep it fast.
      }
    };
    loadProject();
  }, [projectId]);

  // Expiration Helper
  const getExpirationStatus = (expiresAt) => {
    if (!expiresAt) return null;
    const diff = new Date(expiresAt) - new Date();
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor(diff / (1000 * 60 * 60));

    if (diff < 0) return { text: "Expired", color: "text-destructive bg-destructive/10 border-destructive/20", icon: "⛔" };
    if (hours < 24) return { text: `${hours}h left`, color: "text-yellow-500 bg-yellow-500/10 border-yellow-500/20", icon: "⚠️" }; // Urgent
    return { text: `${days}d left`, color: "text-muted-foreground bg-muted border-border", icon: "⏳" };
  };

  const handleDeleteComment = useCallback(async (commentId) => {
    const { error } = await supabase
      .from('comments')
      .delete()
      .eq('id', commentId);
    if (error) {
      toast.error('Failed to delete: ' + error.message);
    } else {
      setComments(prev => prev.filter(c => String(c.id) !== String(commentId)));
    }
  }, [toast]);

  const handleSeek = (time) => {
    if (videoRef.current) {
      videoRef.current.currentTime = time;
      videoRef.current.play();
    }
  };

  const handleDurationChange = (d) => {
    setDuration(d);
  };

  // Extract filename from URL
  const getFilename = (link) => {
    try {
      if (!link) return '';
      const urlObj = new URL(link);
      const pathname = urlObj.pathname;
      return decodeURIComponent(pathname.substring(pathname.lastIndexOf('/') + 1));
    } catch (e) {
      return '';
    }
  };

  // Auto-create project when URL exists but no project ID
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);
  const createAttemptedRef = useRef(false);
  useEffect(() => {
    if (!url || projectId || createAttemptedRef.current) return;
    createAttemptedRef.current = true;
    setIsCreatingProject(true);

    const autoCreate = async () => {
      try {
        const { id, error } = await createProject(url);
        if (error) {
          toast.error('Failed to save review');
          console.error(error);
          setCreateFailed(true);
          setIsCreatingProject(false);
          return;
        }
        const params = new URLSearchParams(window.location.search);
        params.set('p', id);
        params.set('url', url);
        window.history.replaceState({}, '', `?${params.toString()}`);
        setProjectId(id);
        toast.success('Project created');
      } catch (e) {
        toast.error('Failed to save review');
        console.error(e);
        setCreateFailed(true);
      }
      setIsCreatingProject(false);
    };
    autoCreate();
  }, [url, projectId, toast]);

  // Auto-add episode to folder when /?f=FOLDER&url=NEW_URL (no p)
  const addEpisodeAttemptedRef = useRef(false);
  useEffect(() => {
    if (viewMode !== 'folder-add' || addEpisodeAttemptedRef.current) return;
    addEpisodeAttemptedRef.current = true;

    const autoAddEpisode = async () => {
      const { id, error } = await createEpisode(folderId, url);
      if (error) {
        toast.error('Failed to add episode');
      }
      // Redirect to folder view (remove url param)
      const params = new URLSearchParams();
      params.set('f', folderId);
      window.history.replaceState({}, '', `?${params.toString()}`);
      setUrl('');
    };
    autoAddEpisode();
  }, [viewMode, folderId, url, toast]);

  // Fetch folder metadata for breadcrumb
  useEffect(() => {
    if (!folderId) { setFolderMeta(null); return; }
    getFolder(folderId).then(({ data }) => {
      if (data) setFolderMeta(data);
    });
  }, [folderId]);

  // Save folder to history when viewing
  useEffect(() => {
    if (folderId && (viewMode === 'folder' || viewMode === 'episode')) {
      getFolderEpisodes(folderId).then(({ data }) => {
        addFolderToHistory({ id: folderId, title: folderMeta?.title, episodeCount: data?.length || 0 });
      });
    }
  }, [folderId, viewMode, folderMeta?.title]);

  // Save to history when project is active
  useEffect(() => {
    if (projectId && url) {
      addToHistory({
        id: projectId,
        url: url,
        title: getFilename(url)
      });
    }
  }, [projectId, url]);

  const retryingRef = useRef(false);
  const retryCreate = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    try {
      const { id, error } = await createProject(url);
      if (error) throw error;
      const params = new URLSearchParams(window.location.search);
      params.set('p', id);
      params.set('url', url);
      window.location.search = params.toString();
    } catch (e) {
      toast.error('Still could not save the review. Please try again in a moment.');
      console.error(e);
      retryingRef.current = false;
    }
  };
  // JSX element, not a component: AppContent re-renders on every timeupdate and would remount the button
  const createFailedPanel = (
    <>
      <p className="mb-2 font-semibold">This review was not saved.</p>
      <p className="mb-4 text-sm">The video can play, but comments cannot be added until it is saved. Please check your internet connection and try again.</p>
      <Button onClick={retryCreate} className="font-bold shadow-lg min-h-[44px]">Try saving again</Button>
    </>
  );

  const sharedUrl = new URLSearchParams(window.location.search).get('url');

  const copyShareLink = () => {
    const baseUrl = window.location.origin + window.location.pathname;
    const params = new URLSearchParams();
    params.set('p', projectId);
    if (url) {
      params.set('url', url);
    }
    const shareLink = `${baseUrl}?${params.toString()}`;
    navigator.clipboard.writeText(shareLink).then(() => {
      toast.success('Share link copied');
    });
  };

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden flex-col" style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>
      {/* 1. Top Bar — mockup: [back+file] [presence] [actions] */}
      <div className="w-full flex-shrink-0 flex items-center" style={{ height: '58px', padding: '0 16px', gap: '10px', borderBottom: '1px solid var(--border)', backgroundColor: 'var(--background)', position: 'relative', zIndex: 40 }}>

        {/* Left: Back + File info — takes remaining space, truncates */}
        <div className="flex items-center min-w-0 flex-1" style={{ gap: '10px' }}>
          <a href={folderId ? `/?f=${folderId}` : '/'} title="Back" aria-label="Back" className="shrink-0 hover:bg-[color:var(--secondary)] transition-colors" style={{ width: '44px', height: '44px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted-foreground)' }}>
            <ChevronLeft size={18} />
          </a>
          <div className="flex flex-col min-w-0" style={{ gap: '2px' }}>
            {url ? (
              <>
                <span className="truncate" style={{ fontSize: '16px', fontWeight: 600, color: 'var(--foreground)', letterSpacing: '-0.2px' }}>
                  {folderId && folderMeta ? `${folderMeta.title} / ` : ''}{getFilename(url)}
                </span>
                <span className="truncate" style={{ fontSize: '12px', color: 'var(--muted-foreground-subtle)' }}>
                  {duration > 0 ? `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}` : ''}{duration > 0 ? ' · ' : ''}Updated just now
                </span>
              </>
            ) : null}
          </div>
        </div>

        {/* Center: Presence — hidden on narrow screens */}
        <div className="hidden sm:flex items-center" style={{ gap: '8px' }}>
          {url && projectId && (
            <PresenceAvatars projectId={projectId} />
          )}
        </div>

        {/* Right: Actions — never shrinks */}
        <div className="flex items-center shrink-0" style={{ gap: '4px' }}>
          {url && projectId && (
            <ExportMenu comments={comments} filename={getFilename(url) || "Project"} />
          )}

          {/* Sidebar Toggle */}
          {url && !isMobile && (
            <button
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              aria-label={isSidebarOpen ? "Hide comments" : "Show comments"}
              title={isSidebarOpen ? "Hide comments" : "Show comments"}
              style={{ width: '36px', height: '36px', borderRadius: '8px', border: 'none', background: isSidebarOpen ? 'rgba(99,102,241,0.1)' : 'none', color: isSidebarOpen ? 'var(--primary)' : 'var(--muted-foreground)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}
            >
              <LayoutDashboard size={18} />
              {comments.length > 0 && (
                <span style={{ position: 'absolute', top: '6px', right: '6px', width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} />
              )}
            </button>
          )}

          {url && (
            <button
              onClick={() => setShowShareModal(true)}
              aria-label="Share"
              style={{ height: '44px', minWidth: '44px', padding: '0 14px', borderRadius: '8px', border: 'none', backgroundColor: 'var(--foreground)', color: 'white', fontSize: '13px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <Share2 size={14} />
              <span className="hidden sm:inline">Share</span>
            </button>
          )}
        </div>
      </div>

      {/* ===== FOLDER VIEW ===== */}
      {(viewMode === 'folder' || viewMode === 'folder-add') ? (
        <FolderView
          folderId={folderId}
          onSelectEpisode={(epId, epUrl) => {
            const params = new URLSearchParams();
            params.set('f', folderId);
            params.set('p', epId);
            if (epUrl) params.set('url', epUrl);
            window.location.href = `/?${params.toString()}`;
          }}
          onBack={() => { window.location.href = '/'; }}
        />
      ) : (viewMode === 'episode' || viewMode === 'standalone') ? (
        <>
          {/* ===== MOBILE: Vertical stack (Dropbox Replay style) ===== */}
          {isMobile ? (
            <div className="flex-1 flex flex-col" style={{ minHeight: 0 }}>
              {/* Video: fixed 30vh, overflow clipped */}
              <div className="bg-[#000] relative overflow-hidden" style={{ height: '30vh', minHeight: '180px', flexShrink: 0 }}>
                {sharedUrl && sharedUrl !== url && (
                  <div className="absolute top-0 inset-x-0 bg-blue-900/80 p-2 flex items-center justify-center gap-3 z-10">
                    <span className="text-xs text-blue-200">Shared link available</span>
                    <button onClick={() => setUrl(sharedUrl)} className="px-2 py-0.5 bg-blue-600 text-white text-xs rounded font-bold">Load</button>
                  </div>
                )}
                {url ? (
                  <div className="w-full h-full">
                    <VideoPlayer
                      ref={videoRef}
                      url={url}
                      compact
                      playbackRate={playbackRate}
                      onPlaybackRateChange={handleSetPlaybackRate}
                      onTimeUpdate={setCurrentTime}
                      onDurationChange={handleDurationChange}
                    >
                      <Timeline duration={duration} currentTime={currentTime} comments={comments} onSeek={handleSeek} />
                    </VideoPlayer>
                  </div>
                ) : (
                  <div className="w-full h-full overflow-auto bg-background">
                    <ProjectList />
                  </div>
                )}
              </div>

              {/* Back to folder button (mobile) */}
              {folderId && (
                <a href={`/?f=${folderId}`} className="px-3 py-2 bg-amber-500/10 border-b border-amber-500/20 flex items-center gap-2 text-amber-600 text-xs font-bold flex-shrink-0">
                  <ChevronLeft size={14} />
                  Back to {folderMeta?.title || 'Folder'}
                </a>
              )}

              {/* Not saved: explain and offer retry (mobile) */}
              {!projectId && url && createFailed && (
                <div className="p-6 text-center text-muted-foreground">{createFailedPanel}</div>
              )}

              {/* Comments: fill remaining space */}
              {projectId && (
                <div className="flex flex-col" style={{ flexGrow: 1, height: 0, minHeight: 0 }}>
                  <div style={{ flexGrow: 1, height: 0, minHeight: 0, overflow: 'hidden' }}>
                    <CommentSection
                      projectId={projectId}
                      currentTime={currentTime}
                      onSeek={handleSeek}
                      externalComments={comments}
                      isLoading={isLoadingComments}
                      commentInputRef={commentInputRef}
                      onRefreshComments={fetchComments}
                      onDeleteComment={handleDeleteComment}
                      compact
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ===== DESKTOP: Side-by-side ===== */
            <div className="flex-1 flex overflow-hidden relative">
              {/* Video Area */}
              <div
                className="flex-1 flex flex-col relative min-w-0 transition-all duration-300"
                style={{ backgroundColor: url ? '#f4f4f6' : 'var(--background)' }}
              >
                {/* Back to folder (desktop) */}
                {folderId && (
                  <a href={`/?f=${folderId}`} className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 flex items-center gap-2 text-amber-600 text-sm font-bold flex-shrink-0 hover:bg-amber-500/20 transition-colors">
                    <ChevronLeft size={16} />
                    Back to {folderMeta?.title || 'Folder'}
                  </a>
                )}
                {sharedUrl && sharedUrl !== url && (
                  <div className="w-full bg-blue-900/20 border-b border-blue-900/50 p-3 flex items-center justify-center gap-4 flex-shrink-0 z-10">
                    <span className="text-sm text-blue-200">Shared link available:</span>
                    <button onClick={() => setUrl(sharedUrl)} className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded font-bold transition-colors">
                      Load
                    </button>
                  </div>
                )}
                <div
                  className="flex-1 flex flex-col items-center justify-center overflow-hidden relative w-full h-full"
                  style={{ backgroundColor: url ? '#f4f4f6' : 'var(--background)' }}
                >
                  <div className="w-full h-full flex flex-col">
                    <div className="flex-1 min-h-0 w-full relative flex flex-col justify-center">
                      {url ? (
                        <VideoPlayer
                          ref={videoRef}
                          url={url}
                          playbackRate={playbackRate}
                          onPlaybackRateChange={handleSetPlaybackRate}
                          onTimeUpdate={setCurrentTime}
                          onDurationChange={handleDurationChange}
                        >
                          <Timeline duration={duration} currentTime={currentTime} comments={comments} onSeek={handleSeek} />
                        </VideoPlayer>
                      ) : (
                        <div className="flex-1 w-full h-full overflow-auto bg-background">
                          <ProjectList />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Desktop Sidebar — mockup: light bg, border-left, 400px */}
              {projectId && (
                <div
                  className={`transition-transform duration-300 flex flex-col relative
                    ${isSidebarOpen ? 'translate-x-0' : 'translate-x-full hidden'}`}
                  style={{ width: isSidebarOpen ? 'min(400px, 35vw)' : '0px', flexShrink: 0, backgroundColor: 'var(--background)', borderLeft: '1px solid var(--border)' }}
                >
                  <div className="flex-1 overflow-hidden relative min-h-0">
                    <CommentSection
                      projectId={projectId}
                      currentTime={currentTime}
                      onSeek={handleSeek}
                      externalComments={comments}
                      isLoading={isLoadingComments}
                      commentInputRef={commentInputRef}
                      onRefreshComments={fetchComments}
                      onDeleteComment={handleDeleteComment}
                    />
                  </div>
                </div>
              )}

              {/* Empty State Sidebar */}
              {!projectId && url && isSidebarOpen && (
                <div className="flex-shrink-0 flex flex-col h-full z-10 transition-all" style={{ width: 'min(400px, 35vw)', borderLeft: '1px solid var(--border)', backgroundColor: 'var(--background)' }}>
                  <div className="p-8 text-center text-muted-foreground mt-10">
                    {isCreatingProject ? (
                      <>
                        <Loader2 size={24} className="animate-spin text-primary mb-3 mx-auto" />
                        <p>Creating project...</p>
                      </>
                    ) : createFailed ? (
                      createFailedPanel
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        /* ===== LANDING: Show ProjectList full-screen ===== */
        <div className="flex-1 overflow-auto bg-background">
          <ProjectList />
        </div>
      )}

      <KeyboardShortcutsModal
        isOpen={showShortcutsHelp}
        onClose={() => setShowShortcutsHelp(false)}
      />
      <ChangelogModal
        isOpen={showChangelog}
        onClose={() => setShowChangelog(false)}
      />
      <ShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        url={url}
        projectId={projectId}
        projectMeta={projectMeta}
        folderId={folderId}
      />
    </div>
  );
}

function App() {
  return (
    <ToastProvider>
      <AppContent />
      <ToastContainer />
    </ToastProvider>
  );
}

export default App;
