import type { SessionResult } from './gameState';

export type WellnessLevel = 'good' | 'okay' | 'bad';

export interface WellnessCheck {
    readonly preSession: WellnessLevel;
    readonly postEyeStrain: boolean;
    readonly postHeadache: boolean;
    readonly postDiplopia?: boolean;
    readonly timestamp: string;
}

export function shouldWarnBeforeSession(preLevel: WellnessLevel): boolean {
    return preLevel === 'bad';
}

export function hasDiplopia(check: WellnessCheck): boolean {
    return Boolean(check.postDiplopia);
}

export function hasAdverseSymptoms(check: WellnessCheck): boolean {
    return (
        check.postEyeStrain || check.postHeadache || Boolean(check.postDiplopia)
    );
}

export function hasRecentDiplopia(sessions: readonly SessionResult[]): boolean {
    for (let i = sessions.length - 1; i >= 0; i--) {
        const wellness = (sessions[i] as any).wellness as
            | WellnessCheck
            | null
            | undefined;
        if (!wellness) continue;
        return Boolean(wellness.postDiplopia);
    }
    return false;
}

export function getConsecutiveAdverseCount(
    sessions: readonly SessionResult[],
): number {
    let count = 0;
    for (let i = sessions.length - 1; i >= 0; i--) {
        const wellness = (sessions[i] as any).wellness as
            | WellnessCheck
            | null
            | undefined;
        if (!wellness) break;
        if (hasAdverseSymptoms(wellness)) {
            count++;
        } else {
            break;
        }
    }
    return count;
}

/**
 * Adverse-symptom monitoring and doctor alerting — required for home-based
 * digital dichoptic therapy per FDA review of Luminopia One (2021, DEN200076).
 * Single-episode diplopia triggers immediate doctor alert (I-BiT / PEDIG protocol).
 */
export function shouldAlertDoctor(sessions: readonly SessionResult[]): boolean {
    return (
        hasRecentDiplopia(sessions) || getConsecutiveAdverseCount(sessions) >= 3
    );
}
