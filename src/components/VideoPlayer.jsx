import React, { forwardRef, useEffect, useState, useRef, useCallback } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Volume2, VolumeX, Maximize, Minimize } from 'lucide-react';
import Button from './ui/Button';

const VideoPlayer = forwardRef(({ url, children, compact, playbackRate: externalPlaybackRate, onPlaybackRateChange, onTimeUpdate, onDurationChange }, ref) => {
    const btnSize = compact ? '44px' : '32px'; // touch-friendly on the mobile (compact) layout
    const [src, setSrc] = useState('');
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [isSeeking, setIsSeeking] = useState(false);
    const [isBuffering, setIsBuffering] = useState(false);
    const [loadError, setLoadError] = useState(null);

    const containerRef = useRef(null);
    const progressBarRef = useRef(null);
    const lastTapRef = useRef({ time: 0, x: 0 });
    const doubleTapTimerRef = useRef(null);
    const retryCountRef = useRef(0);
    const retryTimerRef = useRef(null);
    const [doubleTapSide, setDoubleTapSide] = useState(null); // 'left' | 'right' | null

    // Use external playback rate if provided, otherwise manage locally
    const playbackRate = externalPlaybackRate ?? 1.0;
    const setPlaybackRate = onPlaybackRateChange ?? (() => { });

    useEffect(() => {
        if (!url) return;
        try {
            const urlObj = new URL(url);
            if (urlObj.hostname.includes('dropbox.com')) {
                urlObj.hostname = 'dl.dropboxusercontent.com';
                urlObj.searchParams.delete('dl');
                urlObj.searchParams.delete('preview');
            }
            setSrc(urlObj.toString());
        } catch (e) {
            console.error("Invalid URL provided:", url);
            setSrc(url);
        }
    }, [url]);

    useEffect(() => {
        if (ref && ref.current) {
            ref.current.playbackRate = playbackRate;
        }
    }, [playbackRate, ref]);

    // Sync volume to video element
    useEffect(() => {
        if (ref && ref.current) {
            ref.current.volume = isMuted ? 0 : volume;
            ref.current.muted = isMuted;
        }
    }, [volume, isMuted, ref]);

    // Sync muted state from video element (e.g. toggled via keyboard shortcut on videoRef)
    useEffect(() => {
        const video = ref?.current;
        if (!video) return;
        const handleVolumeChange = () => {
            setIsMuted(video.muted);
        };
        video.addEventListener('volumechange', handleVolumeChange);
        return () => video.removeEventListener('volumechange', handleVolumeChange);
    }, [ref, src]); // re-attach when src changes (video element may remount)

    // Fullscreen change listener
    useEffect(() => {
        const handleFSChange = () => {
            setIsFullscreen(!!document.fullscreenElement);
        };
        document.addEventListener('fullscreenchange', handleFSChange);
        document.addEventListener('webkitfullscreenchange', handleFSChange);
        return () => {
            document.removeEventListener('fullscreenchange', handleFSChange);
            document.removeEventListener('webkitfullscreenchange', handleFSChange);
        };
    }, []);

    // Buffering detection & error recovery
    useEffect(() => {
        const video = ref?.current;
        if (!video) return;

        let bufferingTimer = null;

        const handleWaiting = () => setIsBuffering(true);
        const handlePlaying = () => {
            setIsBuffering(false);
            setLoadError(null);
            retryCountRef.current = 0;
        };
        const handleCanPlay = () => setIsBuffering(false);

        const handleStalled = () => {
            setIsBuffering(true);
            // Auto-retry: nudge the playback position to force re-fetch
            bufferingTimer = setTimeout(() => {
                if (video.paused || !video.readyState || video.readyState < 3) {
                    const ct = video.currentTime;
                    video.currentTime = ct; // re-trigger range request
                }
            }, 3000);
        };

        const handleError = () => {
            const MAX_RETRIES = 3;
            if (retryCountRef.current < MAX_RETRIES && src) {
                retryCountRef.current += 1;
                const delay = retryCountRef.current * 2000;
                setLoadError(`Loading error — retrying (${retryCountRef.current}/${MAX_RETRIES})...`);
                retryTimerRef.current = setTimeout(() => {
                    video.load();
                    video.play().catch(() => {});
                }, delay);
            } else {
                setLoadError('Failed to load video. Please check the link.');
                setIsBuffering(false);
            }
        };

        video.addEventListener('waiting', handleWaiting);
        video.addEventListener('playing', handlePlaying);
        video.addEventListener('canplay', handleCanPlay);
        video.addEventListener('stalled', handleStalled);
        video.addEventListener('error', handleError);

        return () => {
            video.removeEventListener('waiting', handleWaiting);
            video.removeEventListener('playing', handlePlaying);
            video.removeEventListener('canplay', handleCanPlay);
            video.removeEventListener('stalled', handleStalled);
            video.removeEventListener('error', handleError);
            clearTimeout(bufferingTimer);
            clearTimeout(retryTimerRef.current);
        };
    }, [ref, src]);

    const handleRateChange = (rate) => setPlaybackRate(rate);

    const togglePlay = () => {
        if (ref && ref.current) {
            if (ref.current.paused) {
                ref.current.play();
            } else {
                ref.current.pause();
            }
        }
    };

    const handleJumpBack = () => {
        if (ref && ref.current) {
            ref.current.currentTime = Math.max(0, ref.current.currentTime - 5);
        }
    };

    const handleJumpForward = () => {
        if (ref && ref.current) {
            ref.current.currentTime = Math.min(duration, ref.current.currentTime + 5);
        }
    };

    const toggleMute = () => setIsMuted(m => !m);

    const toggleFullscreen = async () => {
        const el = containerRef.current;
        if (!el) return;
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else if (el.requestFullscreen) {
                await el.requestFullscreen();
            } else if (el.webkitRequestFullscreen) {
                await el.webkitRequestFullscreen();
            }
        } catch (e) {
            console.warn('Fullscreen failed:', e);
        }
    };

    const formatTime = (seconds) => {
        if (!seconds && seconds !== 0) return "00:00";
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    // --- Progress bar: click + drag (mouse & touch) ---
    const seekFromEvent = useCallback((e, barEl) => {
        if (!duration || !barEl) return;
        const rect = barEl.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const x = clientX - rect.left;
        const percentage = Math.max(0, Math.min(1, x / rect.width));
        const newTime = percentage * duration;
        if (ref && ref.current) {
            ref.current.currentTime = newTime;
        }
    }, [duration, ref]);

    const handleProgressMouseDown = (e) => {
        e.preventDefault();
        setIsSeeking(true);
        seekFromEvent(e, progressBarRef.current);

        const handleMove = (ev) => seekFromEvent(ev, progressBarRef.current);
        const handleUp = () => {
            setIsSeeking(false);
            document.removeEventListener('mousemove', handleMove);
            document.removeEventListener('mouseup', handleUp);
        };
        document.addEventListener('mousemove', handleMove);
        document.addEventListener('mouseup', handleUp);
    };

    const handleProgressTouchStart = (e) => {
        setIsSeeking(true);
        seekFromEvent(e, progressBarRef.current);
    };
    const handleProgressTouchMove = (e) => {
        if (isSeeking) {
            e.preventDefault();
            seekFromEvent(e, progressBarRef.current);
        }
    };
    const handleProgressTouchEnd = () => setIsSeeking(false);

    // --- Double-tap on video to skip ---
    const handleVideoAreaClick = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const now = Date.now();
        const tapGap = now - lastTapRef.current.time;
        const tapDist = Math.abs(x - lastTapRef.current.x);

        if (tapGap < 350 && tapDist < 80) {
            // Double tap detected
            clearTimeout(doubleTapTimerRef.current);
            const side = x < rect.width / 2 ? 'left' : 'right';
            if (side === 'left') {
                handleJumpBack();
            } else {
                handleJumpForward();
            }
            setDoubleTapSide(side);
            setTimeout(() => setDoubleTapSide(null), 500);
            lastTapRef.current = { time: 0, x: 0 };
        } else {
            // Single tap — delay to check for double
            lastTapRef.current = { time: now, x };
            doubleTapTimerRef.current = setTimeout(() => {
                togglePlay();
            }, 300);
        }
    };

    // --- Volume slider (desktop) ---
    const handleVolumeChange = (e) => {
        const val = parseFloat(e.target.value);
        setVolume(val);
        if (val > 0 && isMuted) setIsMuted(false);
    };

    const progressPercent = duration ? (currentTime / duration) * 100 : 0;
    const isDesktopCanvas = !compact && !isFullscreen;

    const videoStage = (
        <div
            className="relative w-full overflow-hidden bg-black cursor-pointer"
            style={isDesktopCanvas
                ? { position: 'relative', width: '100%', aspectRatio: '16 / 9', backgroundColor: '#000', overflow: 'hidden', cursor: 'pointer' }
                : { position: 'relative', width: '100%', height: '100%', minHeight: 0, backgroundColor: '#000', overflow: 'hidden', cursor: 'pointer' }}
            onClick={handleVideoAreaClick}
        >
            {src ? (
                <>
                    <video
                        ref={ref}
                        src={src}
                        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
                        controls={false}
                        playsInline
                        preload="auto"
                        onTimeUpdate={(e) => {
                            setCurrentTime(e.target.currentTime);
                            onTimeUpdate(e.target.currentTime);
                            if (onDurationChange && e.target.duration) onDurationChange(e.target.duration);
                        }}
                        onLoadedMetadata={(e) => {
                            setDuration(e.target.duration);
                            if (onDurationChange && e.target.duration) onDurationChange(e.target.duration);
                        }}
                        onPlay={() => {
                            setIsPlaying(true);
                            if (ref.current) ref.current.playbackRate = playbackRate;
                        }}
                        onPause={() => setIsPlaying(false)}
                        onRateChange={(e) => { if (e.target.playbackRate !== playbackRate) setPlaybackRate(e.target.playbackRate); }}
                    />
                    {/* Play/Pause Overlay — centered on video frame */}
                    {!isPlaying && !loadError && (
                        <div
                            style={{
                                position: 'absolute',
                                inset: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                pointerEvents: 'none',
                                zIndex: 10,
                            }}
                        >
                            <div
                                style={{
                                    width: compact ? '52px' : '68px',
                                    height: compact ? '52px' : '68px',
                                    borderRadius: '9999px',
                                    backgroundColor: 'rgba(0,0,0,0.48)',
                                    backdropFilter: 'blur(6px)',
                                    color: 'rgba(255,255,255,0.92)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    border: '1px solid rgba(255,255,255,0.16)',
                                    boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                                }}
                            >
                                <Play size={compact ? 24 : 32} fill="currentColor" style={{ marginLeft: '3px' }} />
                            </div>
                        </div>
                    )}
                    {/* Double-tap skip indicator */}
                    {doubleTapSide && (
                        <div className={`absolute top-0 bottom-0 ${doubleTapSide === 'left' ? 'left-0 right-1/2' : 'left-1/2 right-0'} flex items-center justify-center pointer-events-none z-20`}>
                            <div className="bg-white/20 rounded-full p-4 animate-ping-once">
                                {doubleTapSide === 'left' ? <RotateCcw size={32} className="text-white" /> : <RotateCw size={32} className="text-white" />}
                            </div>
                        </div>
                    )}
                    {/* Buffering spinner */}
                    {isBuffering && isPlaying && !loadError && (
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
                            <div className="flex flex-col items-center gap-3">
                                <div className="w-12 h-12 border-4 border-white/30 border-t-white rounded-full animate-spin" />
                                <span className="text-white/70 text-sm">Loading...</span>
                            </div>
                        </div>
                    )}
                    {/* Error overlay with retry */}
                    {loadError && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/60 z-20">
                            <div className="flex flex-col items-center gap-3 px-6 text-center">
                                <span className="text-white text-sm">{loadError}</span>
                                {retryCountRef.current >= 3 && (
                                    <button
                                        onClick={() => {
                                            retryCountRef.current = 0;
                                            setLoadError(null);
                                            if (ref?.current) {
                                                ref.current.load();
                                                ref.current.play().catch(() => {});
                                            }
                                        }}
                                        className="px-4 py-2 min-h-[44px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm rounded-lg transition-colors"
                                    >
                                        Retry
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </>
            ) : (
                <div className="text-muted-foreground font-medium flex items-center justify-center h-full">
                    Enter a Dropbox link to start
                </div>
            )}
        </div>
    );

    const controlArea = (
        <div
            className="w-full z-20 flex flex-col relative flex-shrink-0"
            style={{ background: '#111113' }}
        >
            {/* A. Progress Bar — 3px, hover 5px */}
            <div className="w-full">
                <div
                    ref={progressBarRef}
                    className="w-full relative cursor-pointer group/progress flex items-center"
                    style={{ height: isDesktopCanvas ? '4px' : '3px', background: 'rgba(255,255,255,0.12)', transition: 'height 0.15s ease' }}
                    onMouseDown={handleProgressMouseDown}
                    onTouchStart={handleProgressTouchStart}
                    onTouchMove={handleProgressTouchMove}
                    onTouchEnd={handleProgressTouchEnd}
                >
                    <div
                        className="absolute h-full"
                        style={{ width: `${progressPercent}%`, background: 'var(--primary)' }}
                    ></div>
                    <div
                        className="absolute bg-white rounded-full shadow-md top-1/2 transition-transform duration-100 opacity-0 group-hover/progress:opacity-100"
                        style={{ left: `${progressPercent}%`, transform: 'translate(-50%, -50%)', width: '11px', height: '11px' }}
                    ></div>
                </div>
            </div>

            {/* B. Controls Row */}
            <div className="w-full flex items-center" style={{ padding: compact ? '8px 8px' : '8px 18px', gap: compact ? '6px' : '12px' }}>
                {/* Left: Playback controls + Time */}
                <div className="flex items-center" style={{ gap: '6px' }}>
                    <button
                        onClick={togglePlay}
                        className="flex items-center justify-center shrink-0"
                        title={isPlaying ? "Pause" : "Play"}
                        style={{ width: btnSize, height: btnSize, borderRadius: '6px', border: 'none', background: 'none', color: 'white', fontSize: '18px', cursor: 'pointer' }}
                    >
                        {isPlaying ? (
                            <Pause size={18} fill="currentColor" strokeWidth={0} />
                        ) : (
                            <Play size={18} className="ml-0.5" fill="currentColor" strokeWidth={0} />
                        )}
                    </button>

                    <button
                        onClick={handleJumpBack}
                        className={`${compact ? 'hidden' : 'flex'} items-center justify-center`}
                        title="Rewind 5s"
                        style={{ width: btnSize, height: btnSize, borderRadius: '6px', border: 'none', background: 'none', color: 'rgba(255,255,255,0.65)', cursor: 'pointer' }}
                    >
                        <RotateCcw size={16} strokeWidth={2} />
                    </button>

                    <button
                        onClick={handleJumpForward}
                        className={`${compact ? 'hidden' : 'flex'} items-center justify-center`}
                        title="Forward 5s"
                        style={{ width: btnSize, height: btnSize, borderRadius: '6px', border: 'none', background: 'none', color: 'rgba(255,255,255,0.65)', cursor: 'pointer' }}
                    >
                        <RotateCw size={16} strokeWidth={2} />
                    </button>

                    <div className="select-none tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '12px', color: 'rgba(255,255,255,0.45)', whiteSpace: 'nowrap', letterSpacing: '0.3px', marginLeft: '4px' }}>
                        <span style={{ color: 'rgba(255,255,255,0.9)' }}>{formatTime(currentTime)}</span> / {formatTime(duration)}
                    </div>
                </div>

                {/* Center: spacer (desktop canvas renders Timeline below) or Timeline (fullscreen) */}
                {!isDesktopCanvas && !compact && children ? (
                    <div className="flex-1 min-w-0 mx-1 sm:mx-3">
                        {children}
                    </div>
                ) : (
                    <div className="flex-1" />
                )}

                {/* Right: Speed, Volume, Fullscreen */}
                <div className="flex items-center" style={{ gap: '6px' }}>
                    <div className="flex items-center">
                        {[1.0, 1.5, 2.0].map((rate) => (
                            <button
                                key={rate}
                                aria-label={`Playback speed ${rate}x`}
                                onClick={() => handleRateChange(rate)}
                                style={{ background: Math.abs(playbackRate - rate) < 0.1 ? 'rgba(255,255,255,0.14)' : 'none', color: Math.abs(playbackRate - rate) < 0.1 ? 'white' : 'rgba(255,255,255,0.45)', border: 'none', fontSize: '12px', fontWeight: 600, padding: compact ? '0 6px' : '4px 8px', minWidth: compact ? '44px' : undefined, minHeight: compact ? '44px' : undefined, borderRadius: '4px', cursor: 'pointer' }}
                            >
                                {rate}x
                            </button>
                        ))}
                    </div>

                    {!compact && (
                        <button
                            onClick={toggleMute}
                            className="flex items-center justify-center"
                            title={isMuted ? "Unmute" : "Mute"}
                            style={{ width: btnSize, height: btnSize, borderRadius: '6px', border: 'none', background: 'none', color: 'rgba(255,255,255,0.65)', cursor: 'pointer' }}
                        >
                            {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                        </button>
                    )}

                    <button
                        onClick={toggleFullscreen}
                        className="flex items-center justify-center"
                        title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                        style={{ width: btnSize, height: btnSize, borderRadius: '6px', border: 'none', background: 'none', color: 'rgba(255,255,255,0.65)', cursor: 'pointer' }}
                    >
                        {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                    </button>
                </div>
            </div>
        </div>
    );

    if (isDesktopCanvas) {
        return (
            <div
                ref={containerRef}
                data-player-root
                className="select-none group font-sans relative"
                style={{
                    backgroundColor: '#f4f4f6',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    padding: '20px 24px',
                    width: '100%',
                    height: '100%',
                    overflowY: 'auto',
                }}
            >
                <div
                    style={{
                        width: '100%',
                        maxWidth: 'min(100%, calc((100dvh - 270px) * 16 / 9))',
                        minWidth: '320px',
                        margin: 'auto 0',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                    }}
                >
                    {/* Card 1: 16:9 video + attached control bar */}
                    <div
                        style={{
                            borderRadius: '12px',
                            overflow: 'hidden',
                            backgroundColor: '#111113',
                            border: '1px solid rgba(0,0,0,0.08)',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
                        }}
                    >
                        {videoStage}
                        {controlArea}
                    </div>

                    {/* Card 2: Dedicated comment marker timeline */}
                    {children && (
                        <div
                            style={{
                                backgroundColor: '#ffffff',
                                border: '1px solid var(--border)',
                                borderRadius: '12px',
                                padding: '10px 16px 12px',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                                overflow: 'visible',
                            }}
                        >
                            {children}
                        </div>
                    )}

                    {/* Bottom single-line keyboard shortcut hint */}
                    <div
                        style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            justifyContent: 'center',
                            alignItems: 'center',
                            gap: '14px',
                            fontSize: '12px',
                            color: 'var(--muted-foreground)',
                        }}
                    >
                        <span><kbd style={{ fontFamily: 'inherit', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: '#ffffff', color: 'var(--foreground)' }}>Space</kbd> Play/Pause</span>
                        <span><kbd style={{ fontFamily: 'inherit', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: '#ffffff', color: 'var(--foreground)' }}>←</kbd> <kbd style={{ fontFamily: 'inherit', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: '#ffffff', color: 'var(--foreground)' }}>→</kbd> 5s</span>
                        <span><kbd style={{ fontFamily: 'inherit', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: '#ffffff', color: 'var(--foreground)' }}>C</kbd> Comment</span>
                        <span><kbd style={{ fontFamily: 'inherit', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: '#ffffff', color: 'var(--foreground)' }}>?</kbd> Shortcuts</span>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            ref={containerRef}
            data-player-root
            className="flex-1 w-full h-full grid grid-rows-[minmax(0,1fr)_auto] bg-black select-none overflow-hidden group font-sans relative"
        >
            {videoStage}
            {controlArea}
        </div>
    );
});

export default VideoPlayer;
