import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SessionSummaryCard } from '../../src/components/SessionSummaryCard';
import { getCachedSessions } from '../../src/modules/sessionCache';
import type { SessionSummary } from '../../src/modules/sessionSummary';
import { pauseCourse } from '../../src/modules/therapyCourse';

vi.mock('../../src/modules/sessionCache', () => ({
    getCachedSessions: vi.fn(() => []),
}));

vi.mock('../../src/modules/therapyCourse', () => ({
    getActiveCourse: vi.fn(() => null),
    completeCourse: vi.fn(),
    pauseCourse: vi.fn(),
    getCourseProgress: vi.fn(() => ({
        completedSessions: 0,
        targetSessions: 0,
    })),
}));

vi.mock('../../src/modules/wellnessCheck', async () => {
    const actual = await vi.importActual('../../src/modules/wellnessCheck');
    return actual;
});

function makeSummary(contrastProgress: number): SessionSummary {
    return {
        stars: 3,
        streakDays: 1,
        contrastProgress,
        totalTherapyMinutes: 5,
        weeklySessionCount: 1,
        isNewRecord: false,
    };
}

describe('SessionSummaryCard', () => {
    it('clamps contrastProgress text to 100% for legacy sessions above the ceiling', () => {
        // Legacy session recorded with fellow_contrast_end=70 against the old
        // 100 ceiling computes to ((70-15)/35)*100 ≈ 157%, above the current
        // 50 ceiling's valid range.
        const legacyContrastProgress = ((70 - 15) / 35) * 100;
        render(
            <SessionSummaryCard
                summary={makeSummary(legacyContrastProgress)}
                onContinue={vi.fn()}
            />,
        );
        expect(screen.getByText('100%')).toBeInTheDocument();
        expect(screen.queryByText('157%')).not.toBeInTheDocument();
    });

    it('renders a normal in-range contrastProgress value unchanged', () => {
        render(
            <SessionSummaryCard
                summary={makeSummary(71)}
                onContinue={vi.fn()}
            />,
        );
        expect(screen.getByText('71%')).toBeInTheDocument();
    });

    it('alerts doctor on 3rd consecutive adverse session when current session toggles eye strain', () => {
        vi.mocked(getCachedSessions).mockReturnValue([
            {
                game: 'catcher',
                timestamp: '2026-03-15T10:00:00Z',
                duration_s: 300,
                caught: 10,
                total_spawned: 20,
                hit_rate: 0.5,
                contrast_left: 100,
                contrast_right: 30,
                speed: 'slow',
                eye_config: 'platform_right',
                wellness: {
                    preSession: 'okay',
                    postEyeStrain: true,
                    postHeadache: false,
                    timestamp: '2026-03-15T10:05:00Z',
                },
            },
            {
                game: 'catcher',
                timestamp: '2026-03-16T10:00:00Z',
                duration_s: 300,
                caught: 10,
                total_spawned: 20,
                hit_rate: 0.5,
                contrast_left: 100,
                contrast_right: 30,
                speed: 'slow',
                eye_config: 'platform_right',
                wellness: {
                    preSession: 'okay',
                    postEyeStrain: false,
                    postHeadache: true,
                    timestamp: '2026-03-16T10:05:00Z',
                },
            },
            // Current session already appended with false/false before summary card opens
            {
                game: 'catcher',
                timestamp: '2026-03-17T10:00:00Z',
                duration_s: 300,
                caught: 10,
                total_spawned: 20,
                hit_rate: 0.5,
                contrast_left: 100,
                contrast_right: 30,
                speed: 'slow',
                eye_config: 'platform_right',
                wellness: {
                    preSession: 'okay',
                    postEyeStrain: false,
                    postHeadache: false,
                    timestamp: '2026-03-17T10:05:00Z',
                },
            },
        ]);

        render(
            <SessionSummaryCard
                summary={makeSummary(50)}
                onContinue={vi.fn()}
            />,
        );

        expect(
            screen.queryByText(/рекомендуем обратиться к врачу/i),
        ).not.toBeInTheDocument();

        // Click first "Да" button (postEyeStrain)
        const yesButtons = screen.getAllByRole('button', { name: 'Да' });
        fireEvent.click(yesButtons[0]);

        expect(
            screen.getByText(/рекомендуем обратиться к врачу/i),
        ).toBeInTheDocument();
    });

    it('triggers immediate diplopia stop alert on 1st episode and pauses course on continue', () => {
        vi.mocked(getCachedSessions).mockReturnValue([
            {
                game: 'catcher',
                timestamp: '2026-03-17T10:00:00Z',
                duration_s: 300,
                caught: 10,
                total_spawned: 20,
                hit_rate: 0.5,
                contrast_left: 100,
                contrast_right: 30,
                speed: 'slow',
                eye_config: 'platform_right',
                wellness: {
                    preSession: 'good',
                    postEyeStrain: false,
                    postHeadache: false,
                    postDiplopia: false,
                    timestamp: '2026-03-17T10:05:00Z',
                },
            },
        ]);
        const onWellnessPost = vi.fn();
        const onContinue = vi.fn();

        render(
            <SessionSummaryCard
                summary={makeSummary(50)}
                onWellnessPost={onWellnessPost}
                onContinue={onContinue}
            />,
        );

        const yesButtons = screen.getAllByRole('button', { name: 'Да' });
        // 3rd toggle = postDiplopia
        fireEvent.click(yesButtons[2]);

        expect(screen.getByRole('alert')).toHaveTextContent(/диплопия/i);

        fireEvent.click(screen.getByRole('button', { name: /продолжить/i }));
        expect(onWellnessPost).toHaveBeenCalledWith(false, false, true);
        expect(pauseCourse).toHaveBeenCalledTimes(1);
        expect(onContinue).toHaveBeenCalledTimes(1);
    });
});
