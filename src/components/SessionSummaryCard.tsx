import { useState } from 'react';
import type { SessionResult } from '@/modules/gameState';
import { t } from '@/modules/i18n';
import {
    getAllCompletedDays,
    toLocalDateString,
} from '@/modules/scheduleTracker';
import { getCachedSessions } from '@/modules/sessionCache';
import type { SessionSummary } from '@/modules/sessionSummary';
import {
    completeCourse,
    getActiveCourse,
    getCourseProgress,
    pauseCourse,
} from '@/modules/therapyCourse';
import {
    getConsecutiveAdverseCount,
    hasRecentDiplopia,
    shouldAlertDoctor,
} from '@/modules/wellnessCheck';

interface SessionSummaryCardProps {
    readonly summary: SessionSummary;
    readonly onContinue: () => void;
    readonly onWellnessPost?: (
        eyeStrain: boolean,
        headache: boolean,
        diplopia: boolean,
    ) => void;
    readonly isTrainingInProgress?: boolean;
}

function isCourseGoalMet(sessions: readonly SessionResult[]): boolean {
    const course = getActiveCourse();
    if (!course) return false;
    const courseTrainingSessions = sessions.filter(
        (s) => s.mode === 'training' && s.timestamp >= course.startDate,
    );
    const completedDays = getAllCompletedDays(courseTrainingSessions).length;
    const progress = getCourseProgress(course, completedDays);
    return progress.completedSessions >= progress.targetSessions;
}

function getNextActionMessage(
    sessions: readonly SessionResult[],
    isTrainingInProgress = false,
): string {
    // Course complete check (pure — side effect runs in handleContinue)
    if (isCourseGoalMet(sessions)) {
        return t('next.course_complete');
    }

    // Doctor alert takes priority over daily guidance
    if (shouldAlertDoctor(sessions)) {
        return t('next.see_doctor');
    }

    if (isTrainingInProgress) {
        return t('training.continue');
    }

    // Check if today already has a session
    const today = toLocalDateString();
    const todayCount = sessions.filter(
        (s) => toLocalDateString(new Date(s.timestamp)) === today,
    ).length;

    if (todayCount >= 1) {
        return t('next.goal_done');
    }

    return t('next.play_more');
}

function getContinueButtonText(sessions: readonly SessionResult[]): string {
    if (isCourseGoalMet(sessions)) {
        return t('summary.view_results');
    }
    return t('summary.continue');
}

export function SessionSummaryCard({
    summary,
    onContinue,
    onWellnessPost,
    isTrainingInProgress = false,
}: SessionSummaryCardProps) {
    const [eyeStrain, setEyeStrain] = useState(false);
    const [headache, setHeadache] = useState(false);
    const [diplopia, setDiplopia] = useState(false);
    const sessions = getCachedSessions();

    // GamePage/TrainingPlayPage append the current session with
    // postEyeStrain:false, postHeadache:false, postDiplopia:false before showing
    // this card. Project the user's live toggle state onto the latest session so
    // adverse-symptom streaks and diplopia alerts reflect this session at once.
    const hasCurrentAdverse = eyeStrain || headache || diplopia;
    const projectedSessions: readonly SessionResult[] =
        sessions.length > 0
            ? [
                  ...sessions.slice(0, -1),
                  {
                      ...sessions[sessions.length - 1],
                      wellness: {
                          ...(sessions[sessions.length - 1].wellness ?? {
                              preSession: 'okay' as const,
                              timestamp: new Date().toISOString(),
                          }),
                          postEyeStrain: eyeStrain,
                          postHeadache: headache,
                          postDiplopia: diplopia,
                      },
                  },
              ]
            : sessions;
    const effectiveAdverseCount =
        sessions.length > 0
            ? getConsecutiveAdverseCount(projectedSessions)
            : hasCurrentAdverse
              ? 1
              : 0;
    const diplopiaAlert = diplopia || hasRecentDiplopia(projectedSessions);
    const doctorAlert = diplopiaAlert || effectiveAdverseCount >= 3;
    const courseComplete = isCourseGoalMet(projectedSessions);
    const nextAction = diplopiaAlert
        ? t('next.see_doctor')
        : getNextActionMessage(projectedSessions, isTrainingInProgress);
    const buttonText = getContinueButtonText(projectedSessions);

    const message =
        summary.stars === 3
            ? t('summary.excellent')
            : summary.stars === 2
              ? t('summary.good')
              : t('summary.try_again');

    const handleContinue = () => {
        onWellnessPost?.(eyeStrain, headache, diplopia);
        if (diplopiaAlert) {
            pauseCourse();
        } else if (courseComplete) {
            completeCourse();
        }
        onContinue();
    };

    return (
        <div className="flex flex-col items-center gap-4 p-8 bg-[var(--surface)] rounded-2xl shadow-lg max-w-sm mx-auto">
            <div className="text-4xl">
                {'★'.repeat(summary.stars)}
                {'☆'.repeat(3 - summary.stars)}
            </div>

            <h2 className="text-2xl font-bold text-[var(--text)]">{message}</h2>

            {summary.isNewRecord && (
                <div className="text-[var(--warning)] font-bold">
                    {t('summary.new_record')}
                </div>
            )}

            <div className="w-full space-y-2 text-sm text-[var(--text)]">
                <div className="flex justify-between">
                    <span>{t('summary.streak')}</span>
                    <span className="font-bold">{summary.streakDays}</span>
                </div>

                <div>
                    <div className="flex justify-between mb-1">
                        <span>{t('summary.contrast_progress')}</span>
                        <span className="font-bold">
                            {Math.min(
                                100,
                                Math.max(
                                    0,
                                    Math.round(summary.contrastProgress),
                                ),
                            )}
                            %
                        </span>
                    </div>
                    <div className="w-full bg-[var(--border)] rounded-full h-2">
                        <div
                            className="bg-[var(--accent)] h-2 rounded-full transition-[width] duration-500"
                            style={{
                                width: `${Math.min(100, Math.max(0, summary.contrastProgress))}%`,
                            }}
                        />
                    </div>
                </div>
            </div>

            {/* Post-session wellness questions */}
            <div className="w-full space-y-3 pt-2 border-t border-[var(--border)]">
                <WellnessToggle
                    label={t('wellness.post_eye_strain')}
                    value={eyeStrain}
                    onChange={setEyeStrain}
                />
                <WellnessToggle
                    label={t('wellness.post_headache')}
                    value={headache}
                    onChange={setHeadache}
                />
                <WellnessToggle
                    label={t('wellness.post_diplopia')}
                    value={diplopia}
                    onChange={setDiplopia}
                />
            </div>

            {doctorAlert && (
                <div
                    role="alert"
                    className="w-full p-3 rounded-xl bg-red-500/20 border border-red-500/40 text-center"
                >
                    <p className="text-sm font-bold text-[var(--warning)]">
                        {diplopiaAlert
                            ? t('wellness.diplopia_stop_alert')
                            : t('wellness.alert_doctor')}
                    </p>
                </div>
            )}

            {/* Next action guidance */}
            <div className="w-full pt-2 border-t border-[var(--border)]">
                <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)] mb-2">
                    {t('next.title')}
                </p>
                <p className="text-sm text-[var(--text)]">{nextAction}</p>
            </div>

            <button
                type="button"
                onClick={handleContinue}
                className="mt-4 px-8 py-3 bg-[var(--cta)] text-[var(--cta-text)] rounded-full text-lg font-bold btn-press transition-colors"
            >
                {buttonText}
            </button>
        </div>
    );
}

interface WellnessToggleProps {
    readonly label: string;
    readonly value: boolean;
    readonly onChange: (v: boolean) => void;
}

function WellnessToggle({ label, value, onChange }: WellnessToggleProps) {
    return (
        <div className="flex items-center justify-between">
            <span className="text-sm text-[var(--text-secondary)]">
                {label}
            </span>
            <div className="flex gap-2">
                <button
                    type="button"
                    onClick={() => onChange(false)}
                    className={`px-4 py-1.5 rounded-full text-sm font-semibold btn-press transition-[transform,box-shadow,border-color] ${
                        !value
                            ? 'bg-[var(--accent)]/20 text-[var(--accent)] border border-[var(--accent)]'
                            : 'bg-transparent text-[var(--text-secondary)] border border-[var(--border)] hover:border-[var(--accent)]/50'
                    }`}
                >
                    {t('common.no')}
                </button>
                <button
                    type="button"
                    onClick={() => onChange(true)}
                    className={`px-4 py-1.5 rounded-full text-sm font-semibold btn-press transition-[transform,box-shadow,border-color] ${
                        value
                            ? 'bg-[var(--warning)]/20 text-[var(--warning)] border border-[var(--warning)]'
                            : 'bg-transparent text-[var(--text-secondary)] border border-[var(--border)] hover:border-[var(--accent)]/50'
                    }`}
                >
                    {t('common.yes')}
                </button>
            </div>
        </div>
    );
}
