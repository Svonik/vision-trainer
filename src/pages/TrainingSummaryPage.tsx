import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { AppButton } from '@/components/AppButton';
import { CLINICAL_CONTRAST } from '@/modules/constants';
import type { SessionResult } from '@/modules/gameState';
import { t } from '@/modules/i18n';
import {
    computeWeeklySchedule,
    getAllCompletedDays,
} from '@/modules/scheduleTracker';
import { getCachedSessions } from '@/modules/sessionCache';
import { getLatestCourse } from '@/modules/therapyCourse';
import { hasAdverseSymptoms } from '@/modules/wellnessCheck';

function computeCourseStars(sessions: readonly SessionResult[]): 1 | 2 | 3 {
    if (sessions.length === 0) return 1;
    const avgAccuracy =
        sessions.reduce((sum, s) => sum + s.hit_rate, 0) / sessions.length;
    if (avgAccuracy >= 0.8) return 3;
    if (avgAccuracy >= 0.6) return 2;
    return 1;
}

function countAdverseSessions(sessions: readonly SessionResult[]): number {
    return sessions.filter((s) => {
        const w = s.wellness;
        return w != null && hasAdverseSymptoms(w as any);
    }).length;
}

function ContrastBar({
    startValue,
    endValue,
}: {
    readonly startValue: number;
    readonly endValue: number;
}) {
    const floor = CLINICAL_CONTRAST.FELLOW_FLOOR;
    const ceiling = CLINICAL_CONTRAST.FELLOW_CEILING;
    const range = ceiling - floor;

    const startPercent = range > 0 ? ((startValue - floor) / range) * 100 : 0;
    const endPercent = range > 0 ? ((endValue - floor) / range) * 100 : 0;

    return (
        <div className="space-y-2">
            <div className="flex justify-between text-xs text-[var(--text)]">
                <span>
                    {t('training_summary.contrast_start')}:{' '}
                    {Math.round(startValue)}%
                </span>
                <span>
                    {t('training_summary.contrast_now')}: {Math.round(endValue)}
                    %
                </span>
            </div>
            <div className="relative w-full h-3 bg-[var(--border)] rounded-full overflow-hidden">
                {/* Start marker */}
                <div
                    className="absolute top-0 h-full w-0.5 bg-[var(--text)] opacity-40 z-10"
                    style={{
                        left: `${Math.min(100, Math.max(0, startPercent))}%`,
                    }}
                />
                {/* Current progress fill */}
                <div
                    className="h-full bg-[var(--accent)] rounded-full transition-[width] duration-700"
                    style={{
                        width: `${Math.min(100, Math.max(0, endPercent))}%`,
                    }}
                />
            </div>
        </div>
    );
}

function StatRow({
    label,
    value,
    color,
}: {
    readonly label: string;
    readonly value: string;
    readonly color?: string;
}) {
    return (
        <div className="flex items-center justify-between rounded-xl bg-[var(--bg)]/50 border border-[var(--border)]/40 px-4 py-3">
            <span className="text-sm text-[var(--text)]">{label}</span>
            <span
                className="text-sm font-bold"
                style={{ color: color ?? 'var(--text)' }}
            >
                {value}
            </span>
        </div>
    );
}

export function TrainingSummaryPage() {
    const navigate = useNavigate();

    const narrative = useMemo(() => {
        const allSessions = getCachedSessions();
        const course = getLatestCourse();

        // Filter to course training sessions only
        const courseSessions = allSessions.filter((s) => {
            if (s.mode && s.mode !== 'training') return false;
            if (course && s.timestamp < course.startDate) return false;
            return true;
        });

        const stars = computeCourseStars(courseSessions);

        // Contrast progress: first session start -> last session end
        const firstSession = courseSessions[0] as SessionResult | undefined;
        const lastSession = courseSessions[courseSessions.length - 1] as
            | SessionResult
            | undefined;
        const contrastStart =
            firstSession?.fellow_contrast_start ??
            CLINICAL_CONTRAST.FELLOW_INITIAL;
        const contrastEnd =
            lastSession?.fellow_contrast_end ??
            CLINICAL_CONTRAST.FELLOW_INITIAL;

        // Adherence — use ALL completed days across the course, not just current week
        const schedule = computeWeeklySchedule(courseSessions);
        const allCompleted = getAllCompletedDays(courseSessions);
        const expectedDays = schedule.totalWeeks * schedule.targetDaysPerWeek;
        const adherencePercent =
            expectedDays > 0
                ? Math.round((allCompleted.length / expectedDays) * 100)
                : 0;

        // Wellness
        const adverseCount = countAdverseSessions(courseSessions);

        // Total therapy minutes
        const totalSeconds = courseSessions.reduce(
            (sum, s) => sum + s.duration_s,
            0,
        );
        const totalMinutes = Math.round(totalSeconds / 60);

        // Current streak
        const currentStreak = schedule.currentStreak;

        return {
            stars,
            contrastStart,
            contrastEnd,
            adherencePercent,
            completedDays: allCompleted.length,
            expectedDays,
            adverseCount,
            totalMinutes,
            currentStreak,
        };
    }, []);

    const starsDisplay =
        '\u2605'.repeat(narrative.stars) + '\u2606'.repeat(3 - narrative.stars);

    return (
        <div className="min-h-screen flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-[var(--surface)] ring-1 ring-white/[0.05] rounded-3xl shadow-2xl shadow-black/40 overflow-hidden spring-enter">
                <div className="p-6 space-y-5">
                    {/* Header */}
                    <h2 className="text-xl text-center font-[var(--font-display)] text-[var(--text)]">
                        {t('training_summary.course_result')}
                    </h2>

                    {/* Stars */}
                    <div className="text-center text-4xl">{starsDisplay}</div>

                    {/* Contrast progress bar */}
                    <ContrastBar
                        startValue={narrative.contrastStart}
                        endValue={narrative.contrastEnd}
                    />

                    {/* Stat rows */}
                    <div className="space-y-2">
                        {/* Adherence */}
                        <StatRow
                            label={t('training_summary.adherence')}
                            value={`${narrative.adherencePercent}% (${narrative.completedDays}/${narrative.expectedDays} ${t('training_summary.adherence_days')})`}
                        />

                        {/* Wellness */}
                        <StatRow
                            label={
                                narrative.adverseCount === 0
                                    ? t('training_summary.wellness_ok')
                                    : `${narrative.adverseCount} ${t('training_summary.wellness_count')}`
                            }
                            value={
                                narrative.adverseCount === 0
                                    ? '\u2713'
                                    : '\u26A0'
                            }
                            color={
                                narrative.adverseCount === 0
                                    ? 'var(--success)'
                                    : 'var(--warning)'
                            }
                        />

                        {/* Total minutes */}
                        <StatRow
                            label={t('training_summary.total_minutes')}
                            value={String(narrative.totalMinutes)}
                        />

                        {/* Streak */}
                        <StatRow
                            label={t('summary.streak')}
                            value={String(narrative.currentStreak)}
                        />
                    </div>

                    {/* Finish button */}
                    <AppButton
                        variant="cta"
                        size="lg"
                        onClick={() => navigate('/mode-select')}
                        className="w-full font-[var(--font-display)] btn-press"
                    >
                        {t('training.finish')}
                    </AppButton>
                </div>
            </div>
        </div>
    );
}
