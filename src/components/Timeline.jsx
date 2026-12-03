import { useState, useRef, useCallback } from 'react';
import { getUserColor } from '../utils/userColor';

const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
};

const Timeline = ({ duration, currentTime, comments, onSeek }) => {
    const safeDuration = duration || 0;
    const progressPercent = safeDuration > 0 ? (currentTime / safeDuration) * 100 : 0;
    const trackRef = useRef(null);
    const [hoverInfo, setHoverInfo] = useState(null); // { x, time, comment }
    const [tooltipMarker, setTooltipMarker] = useState(null); // { x, name, time }

    const handleClick = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const pct = Math.max(0, Math.min(1, x / rect.width));
        onSeek(pct * safeDuration);
    };

    const handleMouseMove = useCallback((e) => {
        if (!safeDuration) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const pct = Math.max(0, Math.min(1, x / rect.width));
        const time = pct * safeDuration;
        setHoverInfo({ x, time });
    }, [safeDuration]);

    const handleMouseLeave = () => {
        setHoverInfo(null);
        setTooltipMarker(null);
    };

    const [isHover, setIsHover] = useState(false);

    const commentCount = comments ? comments.length : 0;

    return (
        <div className="w-full relative select-none flex-shrink-0">
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', fontSize: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontWeight: 600, color: 'var(--foreground)' }}>Timeline Markers</span>
                    <span style={{ color: 'var(--muted-foreground)' }}>
                        {commentCount === 0 ? 'No comments yet' : commentCount === 1 ? '1 comment' : `${commentCount} comments`}
                    </span>
                </div>
                <span style={{ color: 'var(--muted-foreground)' }}>
                    {commentCount > 0 ? 'Click a marker to jump' : 'Click track to seek'}
                </span>
            </div>

            {/* Track container */}
            <div
                ref={trackRef}
                style={{
                    position: 'relative',
                    width: '100%',
                    height: '28px',
                    backgroundColor: '#f4f4f5',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 8px',
                    cursor: 'pointer',
                }}
                onClick={handleClick}
                onMouseMove={handleMouseMove}
                onMouseEnter={() => setIsHover(true)}
                onMouseLeave={() => { setIsHover(false); handleMouseLeave(); }}
            >
                <div
                    style={{
                        position: 'relative',
                        width: '100%',
                        height: isHover ? '6px' : '4px',
                        borderRadius: '9999px',
                        backgroundColor: 'rgba(0,0,0,0.1)',
                        transition: 'height 0.15s ease',
                    }}
                >
                    {/* Progress fill */}
                    <div
                        className="pointer-events-none"
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            bottom: 0,
                            borderRadius: '9999px',
                            width: `${progressPercent}%`,
                            backgroundColor: 'var(--primary)',
                            opacity: 0.85,
                        }}
                    />

                    {/* Hover time preview */}
                    {hoverInfo && !tooltipMarker && (
                        <div
                            className="pointer-events-none"
                            style={{
                                position: 'absolute',
                                top: '-30px',
                                left: hoverInfo.x,
                                transform: 'translateX(-50%)',
                                zIndex: 40,
                                padding: '2px 6px',
                                borderRadius: '4px',
                                backgroundColor: 'rgba(24,24,27,0.9)',
                                color: '#e4e4e7',
                                fontSize: '11px',
                                fontFamily: "'JetBrains Mono', monospace",
                                whiteSpace: 'nowrap',
                            }}
                        >
                            {formatTime(hoverInfo.time)}
                        </div>
                    )}

                    {/* Marker tooltip */}
                    {tooltipMarker && (
                        <div
                            className="pointer-events-none"
                            style={{
                                position: 'absolute',
                                top: '-34px',
                                left: `${Math.min(Math.max(tooltipMarker.x, 8), 92)}%`,
                                transform: 'translateX(-50%)',
                                zIndex: 40,
                                padding: '3px 8px',
                                borderRadius: '6px',
                                backgroundColor: 'rgba(24,24,27,0.94)',
                                backdropFilter: 'blur(4px)',
                                whiteSpace: 'nowrap',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
                            }}
                        >
                            <span style={{ fontSize: '11px', fontFamily: "'JetBrains Mono', monospace", color: '#a5b4fc', fontWeight: 600 }}>
                                {formatTime(tooltipMarker.time)}
                            </span>
                            <span style={{ fontSize: '11px', color: '#ffffff', fontWeight: 500 }}>{tooltipMarker.name}</span>
                            {tooltipMarker.preview && (
                                <span style={{ fontSize: '11px', color: '#a1a1aa' }}>· {tooltipMarker.preview}</span>
                            )}
                        </div>
                    )}

                    {/* Comment markers */}
                    {comments && comments.map((comment) => {
                        const ptimeVal = parseFloat(comment.ptime);
                        if (isNaN(ptimeVal) || !safeDuration) return null;
                        const leftPct = (ptimeVal / safeDuration) * 100;
                        const color = getUserColor(comment.user_name);
                        const authorName = comment.user_name || 'Anonymous';
                        const rawText = (comment.text || '').trim();
                        const preview = rawText.length > 26 ? `${rawText.slice(0, 26)}…` : rawText;

                        return (
                            <div
                                key={comment.id}
                                className="hover:scale-125 transition-transform"
                                title={`${formatTime(ptimeVal)} ${authorName}`}
                                style={{
                                    position: 'absolute',
                                    top: '50%',
                                    left: `${leftPct}%`,
                                    transform: 'translateX(-50%) translateY(-50%)',
                                    zIndex: 10,
                                    width: 12,
                                    height: 12,
                                    backgroundColor: color.hex,
                                    borderRadius: '50%',
                                    border: '2px solid #ffffff',
                                    boxShadow: '0 1px 4px rgba(0,0,0,0.28)',
                                    cursor: 'pointer',
                                }}
                                onMouseEnter={() => setTooltipMarker({
                                    x: leftPct,
                                    name: authorName,
                                    time: ptimeVal,
                                    preview,
                                })}
                                onMouseLeave={() => setTooltipMarker(null)}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSeek(ptimeVal);
                                }}
                            />
                        );
                    })}

                    {/* Playhead line */}
                    <div
                        className="pointer-events-none"
                        style={{
                            position: 'absolute',
                            top: '-3px',
                            bottom: '-3px',
                            width: '2px',
                            left: `${progressPercent}%`,
                            transform: 'translateX(-50%)',
                            zIndex: 20,
                            backgroundColor: 'var(--primary)',
                        }}
                    />

                    {/* Playhead dot */}
                    <div
                        className="pointer-events-none"
                        style={{
                            position: 'absolute',
                            top: '50%',
                            left: `${progressPercent}%`,
                            transform: 'translate(-50%, -50%)',
                            zIndex: 30,
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            backgroundColor: '#ffffff',
                            border: '2px solid var(--primary)',
                            boxShadow: '0 2px 6px rgba(99,102,241,0.35)',
                        }}
                    />
                </div>
            </div>
        </div>
    );
};

export default Timeline;
