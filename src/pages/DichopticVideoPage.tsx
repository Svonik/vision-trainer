import { AnimatePresence, motion } from 'framer-motion';
import {
    ArrowLeft,
    CheckCircle2,
    Eye,
    Film,
    Pause,
    Play,
    Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { AppButton } from '@/components/AppButton';
import { MathGate } from '@/components/MathGate';
import { SafetyTimerBanner } from '@/components/SafetyTimerBanner';
import { SessionSummaryCard } from '@/components/SessionSummaryCard';
import { WellnessPreCheck } from '@/components/WellnessPreCheck';
import { formatTime } from '@/lib/formatTime';
import {
    createContrastConfig,
    createContrastState,
    getAccuracy,
    recordTrial,
} from '@/modules/contrastEngine';
import {
    applyDichopticMaskToImageData,
    type CheckInChallenge,
    type CheckInShape,
    createCheckInChallenge,
    createWebGLDichopticRenderer,
    type MaskPattern,
    resolveVideoChannelMapping,
} from '@/modules/dichopticVideo';
import { createGameSettings, createSessionResult } from '@/modules/gameState';
import { deriveEyeConfig, type GlassesType } from '@/modules/glassesColors';
import { t } from '@/modules/i18n';
import { createSafetyTimer, type SafetyTimer } from '@/modules/safetyTimer';
import {
    addCachedSession,
    getCachedSessions,
    updateLastSessionWellness,
} from '@/modules/sessionCache';
import {
    computeSessionSummary,
    type SessionSummary,
} from '@/modules/sessionSummary';
import {
    getCalibration,
    getDefaultSettings,
    saveDefaultSettings,
} from '@/modules/storage';
import { getProtocol } from '@/modules/therapyProtocol';
import { shouldAlertDoctor, type WellnessLevel } from '@/modules/wellnessCheck';

const CANVAS_W = 640;
const CANVAS_H = 360;
const CHECKIN_INTERVAL_MS = 120_000;

type SourceMode = 'none' | 'demo' | 'file';

function ShapePreview({
    shape,
    color,
    opacity,
    size = 40,
}: {
    shape: CheckInShape;
    color: string;
    opacity: number;
    size?: number;
}) {
    const pad = size * 0.2;
    const mid = size / 2;
    const span = size - pad * 2;
    return (
        <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            style={{ opacity }}
            aria-hidden="true"
        >
            {shape === 'circle' && (
                <circle cx={mid} cy={mid} r={span * 0.45} fill={color} />
            )}
            {shape === 'square' && (
                <rect
                    x={pad}
                    y={pad}
                    width={span}
                    height={span}
                    rx={3}
                    fill={color}
                />
            )}
            {shape === 'triangle' && (
                <polygon
                    points={`${mid},${pad} ${size - pad},${size - pad} ${pad},${size - pad}`}
                    fill={color}
                />
            )}
            {shape === 'star' && (
                <polygon
                    points={`${mid},${pad} ${mid + span * 0.14},${mid - span * 0.1} ${size - pad},${mid - span * 0.08} ${mid + span * 0.2},${mid + span * 0.12} ${mid + span * 0.3},${size - pad} ${mid},${mid + span * 0.25} ${mid - span * 0.3},${size - pad} ${mid - span * 0.2},${mid + span * 0.12} ${pad},${mid - span * 0.08} ${mid - span * 0.14},${mid - span * 0.1}`}
                    fill={color}
                />
            )}
        </svg>
    );
}

function drawProceduralDemoFrame(
    ctx: CanvasRenderingContext2D,
    tSec: number,
): void {
    ctx.fillStyle = '#101018';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle grayscale landscape hills and stars (high-contrast luminance source)
    ctx.fillStyle = '#383846';
    ctx.beginPath();
    ctx.moveTo(0, CANVAS_H);
    for (let x = 0; x <= CANVAS_W; x += 32) {
        const y = 260 + Math.sin(x * 0.015 + tSec * 0.7) * 28;
        ctx.lineTo(x, y);
    }
    ctx.lineTo(CANVAS_W, CANVAS_H);
    ctx.closePath();
    ctx.fill();

    // Twinkling stars
    ctx.fillStyle = '#E5E5E5';
    for (let i = 0; i < 18; i++) {
        const sx = (i * 97 + tSec * 18) % CANVAS_W;
        const sy = 24 + ((i * 53) % 160);
        const r = 1.5 + (i % 3);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // Orbiting central planet + ring
    const cx = CANVAS_W / 2 + Math.cos(tSec * 0.6) * 110;
    const cy = CANVAS_H / 2 + Math.sin(tSec * 0.9) * 55;
    ctx.fillStyle = '#F5F5F5';
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#B8B8B8';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 64, 18, -0.25, 0, Math.PI * 2);
    ctx.stroke();

    // Orbiting moon + bouncing emblem
    const mx = cx + Math.cos(tSec * 2.1) * 90;
    const my = cy + Math.sin(tSec * 2.1) * 44;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(mx, my, 12, 0, Math.PI * 2);
    ctx.fill();
}

export function DichopticVideoPage() {
    const navigate = useNavigate();
    const calibration = useMemo(() => getCalibration(), []);
    const defaults = useMemo(() => getDefaultSettings(), []);

    const needsGate = shouldAlertDoctor(getCachedSessions());
    const [gatePassed, setGatePassed] = useState(!needsGate);
    const [wellnessLevel, setWellnessLevel] = useState<WellnessLevel | null>(
        null,
    );
    const [sourceMode, setSourceMode] = useState<SourceMode>('none');
    const [videoUrl, setVideoUrl] = useState<string | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [maskPattern, setMaskPattern] = useState<MaskPattern>('foveal');
    const [elapsedMs, setElapsedMs] = useState(0);
    const [safetyWarning, setSafetyWarning] = useState<{
        type: string;
        canExtend?: boolean;
    } | null>(null);
    const [checkIn, setCheckIn] = useState<CheckInChallenge | null>(null);
    const [showSummary, setShowSummary] = useState(false);
    const [summary, setSummary] = useState<SessionSummary | null>(null);

    const contrastConfig = useMemo(() => createContrastConfig(), []);
    const initialContrast = defaults.fellowEyeContrast ?? 30;
    const [contrastState, setContrastState] = useState(() =>
        createContrastState(initialContrast),
    );
    const [checkInHits, setCheckInHits] = useState(0);
    const [checkInTotal, setCheckInTotal] = useState(0);

    const outputCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const safetyTimerRef = useRef<SafetyTimer | null>(null);
    const startContrastRef = useRef(contrastState.fellowEyeContrast);
    const nextCheckInAtMsRef = useRef(CHECKIN_INTERVAL_MS);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const finishedRef = useRef(false);

    const channelMap = useMemo(
        () =>
            resolveVideoChannelMapping(
                (calibration.glasses_type ?? 'red-cyan') as GlassesType,
                calibration.weak_eye ?? 'left',
                contrastState.fellowEyeContrast,
            ),
        [
            calibration.glasses_type,
            calibration.weak_eye,
            contrastState.fellowEyeContrast,
        ],
    );

    const finishSession = useCallback(() => {
        if (finishedRef.current) return;
        finishedRef.current = true;

        setIsPlaying(false);
        videoRef.current?.pause();
        safetyTimerRef.current?.stop();

        const durationMs = safetyTimerRef.current?.getElapsedMs() ?? elapsedMs;
        const glassesType = (calibration.glasses_type ??
            'red-cyan') as GlassesType;
        const eyeConfig = deriveEyeConfig(
            glassesType,
            calibration.weak_eye ?? 'left',
        );
        const gameSettings = createGameSettings({
            speed: defaults.speed,
            eyeConfig,
            glassesType,
            fellowEyeContrast: contrastState.fellowEyeContrast,
        });

        const baseResult = createSessionResult({
            settings: gameSettings,
            caught: checkInHits,
            totalSpawned: checkInTotal,
            durationMs,
            game: 'dichoptic-video',
            fellowContrastStart: startContrastRef.current,
            fellowContrastEnd: contrastState.fellowEyeContrast,
            windowAccuracy: getAccuracy(contrastState),
            totalTrials: contrastState.totalTrials,
        });

        const resultWithWellness = {
            ...baseResult,
            mode: 'freeplay' as const,
            wellness: wellnessLevel
                ? {
                      preSession: wellnessLevel,
                      postEyeStrain: false,
                      postHeadache: false,
                      postDiplopia: false,
                      timestamp: new Date().toISOString(),
                  }
                : null,
        };

        saveDefaultSettings({
            ...defaults,
            fellowEyeContrast: contrastState.fellowEyeContrast,
        });

        const sessions = getCachedSessions();
        const summaryData = computeSessionSummary(resultWithWellness, sessions);
        addCachedSession(resultWithWellness);
        setSummary(summaryData);
        setShowSummary(true);
    }, [
        calibration.glasses_type,
        calibration.weak_eye,
        checkInHits,
        checkInTotal,
        contrastState,
        defaults,
        elapsedMs,
        wellnessLevel,
    ]);

    // Initialize safety timer once wellness check passes
    useEffect(() => {
        if (wellnessLevel === null) return;
        const protocol = getProtocol(calibration.age_group || '8-12');
        const timer = createSafetyTimer({
            onWarning: () =>
                setSafetyWarning({
                    type: 'warning',
                    canExtend: timer.canExtend(),
                }),
            onBreak: () => {
                setIsPlaying(false);
                videoRef.current?.pause();
                timer.pause();
                setSafetyWarning({
                    type: 'break',
                    canExtend: timer.canExtend(),
                });
            },
            protocol,
        });
        safetyTimerRef.current = timer;

        const interval = setInterval(() => {
            const ms = timer.getElapsedMs();
            setElapsedMs(ms);
            if (ms >= nextCheckInAtMsRef.current && !checkIn && !showSummary) {
                nextCheckInAtMsRef.current = ms + CHECKIN_INTERVAL_MS;
                setIsPlaying(false);
                videoRef.current?.pause();
                timer.pause();
                setCheckIn(createCheckInChallenge());
            }
        }, 500);

        return () => {
            clearInterval(interval);
            timer.stop();
            safetyTimerRef.current = null;
        };
    }, [wellnessLevel, calibration.age_group, checkIn, showSummary]);

    // Sync safety timer pause/resume with playback state
    useEffect(() => {
        const timer = safetyTimerRef.current;
        if (!timer) return;
        if (isPlaying && !checkIn && !safetyWarning && !showSummary) {
            timer.start();
            timer.resume();
        } else {
            timer.pause();
        }
    }, [isPlaying, checkIn, safetyWarning, showSummary]);

    // Auto-pause on tab hide / window blur
    useEffect(() => {
        const handleVisibility = () => {
            if (document.hidden) {
                setIsPlaying(false);
                videoRef.current?.pause();
            }
        };
        const handleBlur = () => {
            setIsPlaying(false);
            videoRef.current?.pause();
        };
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('blur', handleBlur);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('blur', handleBlur);
        };
    }, []);

    // Cleanup object URL on unmount or change
    useEffect(() => {
        return () => {
            if (videoUrl) {
                URL.revokeObjectURL(videoUrl);
            }
        };
    }, [videoUrl]);

    // Render loop: WebGL shader with seamless Canvas 2D fallback
    useEffect(() => {
        if (sourceMode === 'none') return;
        const canvas = outputCanvasRef.current;
        if (!canvas) return;

        if (!demoCanvasRef.current) {
            const dc = document.createElement('canvas');
            dc.width = CANVAS_W;
            dc.height = CANVAS_H;
            demoCanvasRef.current = dc;
        }
        if (!scratchCanvasRef.current) {
            const sc = document.createElement('canvas');
            sc.width = CANVAS_W;
            sc.height = CANVAS_H;
            scratchCanvasRef.current = sc;
        }

        const webgl = createWebGLDichopticRenderer(canvas);
        const ctx2d = webgl ? null : canvas.getContext('2d');
        const scratchCtx = scratchCanvasRef.current.getContext('2d');
        const demoCtx = demoCanvasRef.current.getContext('2d');

        let rafId = 0;
        const startTime = performance.now();

        const renderFrame = (now: number) => {
            const phaseSec = (now - startTime) / 1000;
            let srcElement: HTMLCanvasElement | HTMLVideoElement | null = null;

            if (sourceMode === 'demo' && demoCtx && demoCanvasRef.current) {
                drawProceduralDemoFrame(demoCtx, phaseSec);
                srcElement = demoCanvasRef.current;
            } else if (
                sourceMode === 'file' &&
                videoRef.current &&
                videoRef.current.readyState >= 2
            ) {
                srcElement = videoRef.current;
            }

            if (srcElement) {
                const opts = {
                    amblyopicIsRed: channelMap.amblyopicIsRed,
                    fellowAlpha: channelMap.fellowAlpha,
                    maskPattern,
                    phaseSec,
                };
                if (webgl) {
                    webgl.render(srcElement, opts);
                } else if (ctx2d && scratchCtx) {
                    scratchCtx.drawImage(srcElement, 0, 0, CANVAS_W, CANVAS_H);
                    const img = scratchCtx.getImageData(
                        0,
                        0,
                        CANVAS_W,
                        CANVAS_H,
                    );
                    applyDichopticMaskToImageData(
                        img.data,
                        img.data,
                        CANVAS_W,
                        CANVAS_H,
                        opts,
                    );
                    ctx2d.putImageData(img, 0, 0);
                }
            }

            if (isPlaying) {
                rafId = requestAnimationFrame(renderFrame);
            }
        };

        rafId = requestAnimationFrame(renderFrame);
        return () => {
            cancelAnimationFrame(rafId);
            webgl?.dispose();
        };
    }, [sourceMode, isPlaying, channelMap, maskPattern]);

    const handleFileSelect = (file: File | undefined) => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        setVideoUrl(url);
        setSourceMode('file');
        setIsPlaying(true);
        setTimeout(() => {
            videoRef.current?.play().catch(() => {});
        }, 50);
    };

    const handleStartDemo = () => {
        setVideoUrl(null);
        setSourceMode('demo');
        setIsPlaying(true);
    };

    const handleTogglePlay = () => {
        if (sourceMode === 'file') {
            if (isPlaying) {
                videoRef.current?.pause();
                setIsPlaying(false);
            } else {
                videoRef.current?.play().catch(() => {});
                setIsPlaying(true);
            }
        } else if (sourceMode === 'demo') {
            setIsPlaying((prev) => !prev);
        }
    };

    const handleCheckInAnswer = (optionIdx: number) => {
        if (!checkIn) return;
        const correct = optionIdx === checkIn.correctIndex;
        setCheckInTotal((n) => n + 1);
        if (correct) setCheckInHits((n) => n + 1);
        setContrastState((prev) => recordTrial(prev, contrastConfig, correct));
        setCheckIn(null);
        if (sourceMode === 'file') {
            videoRef.current?.play().catch(() => {});
        }
        setIsPlaying(true);
    };

    const maskButtons: { id: MaskPattern; label: string }[] = [
        { id: 'foveal', label: t('video.mask_foveal') },
        { id: 'checkerboard', label: t('video.mask_checkerboard') },
        { id: 'stripes', label: t('video.mask_stripes') },
    ];

    return (
        <div className="min-h-screen flex flex-col bg-black text-[var(--text)]">
            <header className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/90 z-30">
                <button
                    type="button"
                    onClick={() => navigate('/mode-select')}
                    className="text-[var(--text-secondary)] hover:text-[var(--accent)] text-sm flex items-center gap-1.5"
                >
                    <ArrowLeft className="w-4 h-4" /> {t('nav.back')}
                </button>
                <div className="flex items-center gap-4 text-sm">
                    <span className="font-semibold text-[var(--text)]">
                        {t('video.title')}
                    </span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-white/10 tabular-nums">
                        {t('settings.contrast_fellow')}:{' '}
                        {contrastState.fellowEyeContrast}%
                    </span>
                    <span className="font-mono text-[var(--text-secondary)] tabular-nums">
                        {formatTime(elapsedMs)}
                    </span>
                </div>
            </header>

            <main className="flex-1 flex flex-col items-center justify-center p-4 gap-4">
                {sourceMode === 'none' ? (
                    <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-3xl p-6 space-y-5 text-center">
                        <div className="w-12 h-12 rounded-2xl bg-[var(--accent)]/20 flex items-center justify-center mx-auto">
                            <Film className="w-6 h-6 text-[var(--accent)]" />
                        </div>
                        <h1 className="font-[var(--font-display)] text-2xl font-bold text-[var(--text)]">
                            {t('video.title')}
                        </h1>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('video.local_privacy_note')}
                        </p>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="video/*"
                            className="hidden"
                            onChange={(e) =>
                                handleFileSelect(e.target.files?.[0])
                            }
                        />
                        <div className="space-y-3">
                            <AppButton
                                variant="cta"
                                size="lg"
                                className="w-full flex items-center justify-center gap-2"
                                onClick={() => fileInputRef.current?.click()}
                            >
                                <Upload className="w-4 h-4" />
                                {t('video.pick_file')}
                            </AppButton>
                            <AppButton
                                variant="outline"
                                size="lg"
                                className="w-full flex items-center justify-center gap-2"
                                onClick={handleStartDemo}
                            >
                                <Play className="w-4 h-4" />
                                {t('video.demo_mode')}
                            </AppButton>
                        </div>
                    </div>
                ) : (
                    <>
                        {/* Pure black anaglyph stage with binocular gray fusion-lock frame */}
                        <div className="relative bg-black p-2 border-4 border-[#808080] rounded-xl shadow-2xl max-w-full">
                            <canvas
                                ref={outputCanvasRef}
                                width={CANVAS_W}
                                height={CANVAS_H}
                                className="block w-full max-w-[720px] aspect-video bg-black"
                            />
                            {videoUrl && (
                                <video
                                    ref={videoRef}
                                    src={videoUrl}
                                    playsInline
                                    loop
                                    muted={false}
                                    className="hidden"
                                />
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2 max-w-2xl">
                            <AppButton
                                variant="cta"
                                size="sm"
                                onClick={handleTogglePlay}
                            >
                                {isPlaying ? (
                                    <>
                                        <Pause className="w-4 h-4 mr-1" />
                                        {t('video.pause')}
                                    </>
                                ) : (
                                    <>
                                        <Play className="w-4 h-4 mr-1" />
                                        {t('video.play')}
                                    </>
                                )}
                            </AppButton>

                            {maskButtons.map((btn) => (
                                <button
                                    key={btn.id}
                                    type="button"
                                    onClick={() => setMaskPattern(btn.id)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                        maskPattern === btn.id
                                            ? 'bg-[var(--accent)]/25 border-[var(--accent)] text-[var(--text)]'
                                            : 'bg-white/5 border-white/15 text-[var(--text-secondary)]'
                                    }`}
                                >
                                    {btn.label}
                                </button>
                            ))}

                            <AppButton
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setIsPlaying(false);
                                    videoRef.current?.pause();
                                    setCheckIn(createCheckInChallenge());
                                }}
                            >
                                <Eye className="w-4 h-4 mr-1" />
                                {t('video.checkin_now')}
                            </AppButton>

                            <AppButton
                                variant="outline"
                                size="sm"
                                onClick={finishSession}
                            >
                                <CheckCircle2 className="w-4 h-4 mr-1" />
                                {t('video.finish')}
                            </AppButton>
                        </div>
                    </>
                )}
            </main>

            {safetyWarning && (
                <SafetyTimerBanner
                    type={safetyWarning.type}
                    canExtend={safetyWarning.canExtend ?? true}
                    onExtend={() => {
                        safetyTimerRef.current?.extend();
                        safetyTimerRef.current?.resume();
                        setSafetyWarning(null);
                        setIsPlaying(true);
                        if (sourceMode === 'file') {
                            videoRef.current?.play().catch(() => {});
                        }
                    }}
                    onFinish={() => {
                        setSafetyWarning(null);
                        finishSession();
                    }}
                />
            )}

            {/* Periodic two-eye anti-suppression verification modal */}
            {checkIn && (
                <div className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-3xl p-6 max-w-md w-full space-y-5 text-center">
                        <h2 className="text-lg font-bold text-[var(--text)]">
                            {t('video.checkin_title')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('video.checkin_prompt')}
                        </p>
                        <div className="bg-black rounded-2xl p-6 flex items-center justify-center gap-10">
                            <ShapePreview
                                shape={checkIn.amblyopicShape}
                                color={channelMap.amblyopicHex}
                                opacity={channelMap.amblyopicAlpha}
                                size={56}
                            />
                            <ShapePreview
                                shape={checkIn.fellowShape}
                                color={channelMap.fellowHex}
                                opacity={channelMap.fellowAlpha}
                                size={56}
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            {checkIn.options.map((opt, idx) => (
                                <button
                                    key={`${opt.amblyopicShape}-${opt.fellowShape}-${idx}`}
                                    type="button"
                                    onClick={() => handleCheckInAnswer(idx)}
                                    className="bg-black border border-white/20 hover:border-[var(--accent)] rounded-2xl py-3 px-4 flex items-center justify-center gap-4 transition-colors"
                                >
                                    <ShapePreview
                                        shape={opt.amblyopicShape}
                                        color="#E5E5E5"
                                        opacity={1}
                                        size={30}
                                    />
                                    <ShapePreview
                                        shape={opt.fellowShape}
                                        color="#E5E5E5"
                                        opacity={1}
                                        size={30}
                                    />
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            <AnimatePresence>
                {showSummary && summary && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-[var(--bg)]/95 backdrop-blur-md z-50 flex items-center justify-center"
                    >
                        <SessionSummaryCard
                            summary={summary}
                            onWellnessPost={updateLastSessionWellness}
                            onContinue={() => {
                                setShowSummary(false);
                                navigate('/mode-select');
                            }}
                        />
                    </motion.div>
                )}
            </AnimatePresence>

            {!gatePassed && (
                <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[var(--bg)]/95 backdrop-blur-md">
                    <p className="text-sm font-bold text-[var(--warning)] mb-4">
                        {t('gate.required_adverse')}
                    </p>
                    <MathGate
                        onPass={() => setGatePassed(true)}
                        onCancel={() => navigate('/mode-select')}
                    />
                </div>
            )}

            {gatePassed && wellnessLevel === null && (
                <WellnessPreCheck
                    onSelect={(lvl) => setWellnessLevel(lvl)}
                    onSkipSession={() => navigate('/mode-select')}
                />
            )}
        </div>
    );
}
