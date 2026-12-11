import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Pause } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { AppButton } from '@/components/AppButton';
import { GAME_SCENE_MAP, getStartEvent } from '@/config/gameScenes';
import { formatTime } from '@/lib/formatTime';
import type { SessionResult } from '@/modules/gameState';
import { shouldAlertDoctor, type WellnessLevel } from '@/modules/wellnessCheck';
import { LandscapePrompt } from '../components/LandscapePrompt';
import { MathGate } from '../components/MathGate';
import { PhaserErrorBoundary } from '../components/PhaserErrorBoundary';
import { PhaserLoadingScreen } from '../components/PhaserLoadingScreen';
import { SafetyTimerBanner } from '../components/SafetyTimerBanner';
import { SessionSummaryCard } from '../components/SessionSummaryCard';
import { WellnessPreCheck } from '../components/WellnessPreCheck';
import { getGameById } from '../config/games';
import { type IRefPhaserGame, PhaserGame } from '../game/PhaserGame';
import { type GameSettings, typedEventBus } from '../game/TypedEventBus';
import { t } from '../modules/i18n';
import {
    addCachedSession,
    getCachedSessions,
    updateLastSessionWellness,
} from '../modules/sessionCache';
import {
    computeSessionSummary,
    type SessionSummary,
} from '../modules/sessionSummary';
import { getDefaultSettings, saveDefaultSettings } from '../modules/storage';

function blurFocusedElement() {
    if (
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement
    ) {
        document.activeElement.blur();
    }
}

export function GamePage() {
    const location = useLocation();
    const navigate = useNavigate();
    const { gameId } = useParams();
    const settings = location.state?.settings as GameSettings | undefined;
    const [safetyWarning, setSafetyWarning] = useState<{
        type: string;
        canExtend?: boolean;
    } | null>(null);
    const [elapsedMs, setElapsedMs] = useState<number | null>(null);
    const phaserRef = useRef<IRefPhaserGame>(null);

    const [instanceKey, setInstanceKey] = useState(() => Date.now());
    const [isPaused, setIsPaused] = useState(false);
    const [loading, setLoading] = useState(true);
    const [showSummary, setShowSummary] = useState(false);
    const [summary, setSummary] = useState<SessionSummary | null>(null);
    const [wellnessLevel, setWellnessLevel] = useState<WellnessLevel | null>(
        null,
    );
    const needsGate = shouldAlertDoctor(getCachedSessions());
    const [gatePassed, setGatePassed] = useState(!needsGate);

    // Ref tracks wellness level for use inside effect closures without
    // adding it to the dependency array (avoids listener teardown/re-add
    // that can race with Phaser scene-ready events).
    const wellnessRef = useRef<WellnessLevel | null>(null);
    // When the scene is ready but wellness hasn't been selected yet,
    // we store a callback to emit the start event later.
    const pendingStartRef = useRef<(() => void) | null>(null);

    const currentGame = gameId ? getGameById(gameId) : undefined;
    const targetScene = GAME_SCENE_MAP[gameId ?? 'catcher'] ?? 'GameScene';
    const startEvent = getStartEvent(gameId);

    useEffect(() => {
        const handleComplete = ({ result }: { result: SessionResult }) => {
            const level = wellnessRef.current;
            const resultWithWellness: SessionResult = level
                ? {
                      ...result,
                      wellness: {
                          preSession: level,
                          postEyeStrain: false,
                          postHeadache: false,
                          postDiplopia: false,
                          timestamp: new Date().toISOString(),
                      },
                  }
                : result;
            if (typeof result.fellow_contrast_end === 'number') {
                const currentSettings = getDefaultSettings();
                saveDefaultSettings({
                    ...currentSettings,
                    fellowEyeContrast: result.fellow_contrast_end,
                });
            }
            const resultWithMode: SessionResult = {
                ...resultWithWellness,
                mode: 'freeplay',
            };
            const sessions = getCachedSessions();
            const summaryData = computeSessionSummary(resultWithMode, sessions);
            addCachedSession(resultWithMode);
            setSummary(summaryData);
            setShowSummary(true);
        };
        const handleExit = () => {
            navigate('/games');
        };
        const handleWarning = (data: { type: string; canExtend?: boolean }) => {
            setSafetyWarning(data);
        };
        const handleReady = (scene: Phaser.Scene) => {
            if (scene.scene.key !== targetScene) {
                scene.scene.start(targetScene);
                return;
            }
            setLoading(false);
            if (!settings) return;
            // If wellness check already completed, start immediately.
            // Otherwise queue the start for when wellness is selected.
            if (wellnessRef.current !== null) {
                typedEventBus.emit(startEvent, settings);
                blurFocusedElement();
            } else {
                pendingStartRef.current = () => {
                    typedEventBus.emit(startEvent, settings);
                    blurFocusedElement();
                };
            }
        };
        const handleTick = (ms: number) => {
            setElapsedMs(ms);
        };

        typedEventBus.on('game-complete', handleComplete);
        typedEventBus.on('game-exit', handleExit);
        typedEventBus.on('safety-timer-warning', handleWarning);
        typedEventBus.on('current-scene-ready', handleReady);
        typedEventBus.on('timer-tick', handleTick);

        return () => {
            typedEventBus.removeListener('game-complete', handleComplete);
            typedEventBus.removeListener('game-exit', handleExit);
            typedEventBus.removeListener('safety-timer-warning', handleWarning);
            typedEventBus.removeListener('current-scene-ready', handleReady);
            typedEventBus.removeListener('timer-tick', handleTick);
            setElapsedMs(null);
        };
    }, [settings, navigate, targetScene, startEvent]);

    const handleWellnessSelect = (level: WellnessLevel) => {
        wellnessRef.current = level;
        setWellnessLevel(level);
        blurFocusedElement();
        // If the scene was already ready before wellness was selected,
        // fire the queued start event now.
        if (pendingStartRef.current) {
            pendingStartRef.current();
            pendingStartRef.current = null;
        }
    };

    const handlePause = () => {
        blurFocusedElement();
        setIsPaused(true);
        typedEventBus.emit('toggle-pause', { source: 'react' });
    };

    const handleResume = () => {
        blurFocusedElement();
        setIsPaused(false);
        typedEventBus.emit('toggle-pause', { source: 'react' });
    };

    const handleFinish = () => {
        setIsPaused(false);
        typedEventBus.emit('game-exit');
    };

    return (
        <div
            className="h-screen flex flex-col bg-[var(--bg)]"
            style={{ background: 'var(--bg-gradient)' }}
        >
            <header className="flex fixed top-0 left-0 right-0 z-50 items-center justify-between px-4 py-2 bg-[var(--bg)]/80 backdrop-blur">
                <button
                    type="button"
                    onClick={() => navigate(-1)}
                    className="text-[var(--text-secondary)] hover:text-[var(--accent)] text-base transition-colors"
                >
                    <ArrowLeft className="w-4 h-4 inline" /> {t('nav.back')}
                </button>
                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handlePause}
                        aria-label={t('game.pause')}
                        className="text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors p-1"
                    >
                        <Pause size={20} />
                    </button>
                    {currentGame && (
                        <span className="text-[var(--text-secondary)] text-sm truncate max-w-32">
                            {t(currentGame.titleKey)}
                        </span>
                    )}
                    {elapsedMs !== null && (
                        <span
                            className="text-[var(--text-secondary)] text-base font-mono"
                            style={{ fontFamily: 'var(--font-display)' }}
                        >
                            {formatTime(elapsedMs)}
                        </span>
                    )}
                </div>
            </header>

            <div className="flex-1 flex items-center justify-center relative z-10 overflow-hidden pt-11">
                <PhaserErrorBoundary onReset={() => setInstanceKey(Date.now())}>
                    <PhaserGame key={instanceKey} ref={phaserRef} />
                </PhaserErrorBoundary>
                <AnimatePresence>
                    {loading && (
                        <motion.div
                            key="loading-overlay"
                            className="absolute inset-0 z-20"
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.3 }}
                        >
                            <PhaserLoadingScreen />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            {safetyWarning && (
                <SafetyTimerBanner
                    type={safetyWarning.type}
                    canExtend={safetyWarning.canExtend ?? true}
                    onExtend={() => {
                        typedEventBus.emit('safety-extend');
                        setSafetyWarning(null);
                    }}
                    onFinish={() => {
                        setSafetyWarning(null);
                        typedEventBus.emit('safety-finish');
                    }}
                />
            )}
            <LandscapePrompt />
            <AnimatePresence>
                {isPaused && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-[var(--bg)]/95 backdrop-blur-md z-50 flex items-center justify-center"
                        style={{ overscrollBehavior: 'contain' }}
                    >
                        <div className="text-center space-y-6">
                            <h2 className="text-2xl font-display text-[var(--text)]">
                                {t('game.paused')}
                            </h2>
                            <div className="flex flex-col gap-3">
                                <AppButton
                                    variant="cta"
                                    size="md"
                                    className="w-48"
                                    onClick={handleResume}
                                >
                                    {t('game.resume')}
                                </AppButton>
                                <AppButton
                                    variant="outline"
                                    size="md"
                                    className="w-48"
                                    onClick={handleFinish}
                                >
                                    {t('game.quit')}
                                </AppButton>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            <AnimatePresence>
                {showSummary && summary && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-[var(--bg)]/95 backdrop-blur-md z-50 flex items-center justify-center"
                        style={{ overscrollBehavior: 'contain' }}
                    >
                        <SessionSummaryCard
                            summary={summary}
                            onWellnessPost={updateLastSessionWellness}
                            onContinue={() => {
                                setShowSummary(false);
                                navigate('/games');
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
                        onCancel={() => navigate('/games')}
                    />
                </div>
            )}
            {gatePassed && wellnessLevel === null && (
                <WellnessPreCheck
                    onSelect={handleWellnessSelect}
                    onSkipSession={() => navigate(-1)}
                />
            )}
        </div>
    );
}
