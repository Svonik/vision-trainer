import type { SessionResult } from './gameState';

export function toLocalDateString(date: Date = new Date()): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function parseLocalDate(ymd: string): Date {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
}

export interface WeeklySchedule {
    readonly weekStart: string;
    readonly targetDaysPerWeek: number;
    readonly completedDays: readonly string[];
    readonly currentStreak: number;
    readonly totalWeeks: number;
    readonly courseStartDate: string;
}

function getMonday(date: Date): string {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return toLocalDateString(new Date(d.getFullYear(), d.getMonth(), diff));
}

function computeStreak(sortedDays: readonly string[]): number {
    if (sortedDays.length === 0) return 0;
    const today = toLocalDateString();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = toLocalDateString(yesterdayDate);
    const latest = sortedDays[sortedDays.length - 1];
    if (latest !== today && latest !== yesterday) return 0;
    let streak = 1;
    for (let i = sortedDays.length - 2; i >= 0; i--) {
        const curr = parseLocalDate(sortedDays[i + 1]);
        const prev = parseLocalDate(sortedDays[i]);
        const diff = (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24);
        if (Math.round(diff) === 1) {
            streak++;
        } else {
            break;
        }
    }
    return streak;
}

/**
 * Weekly adherence tracking — target 5 days/week (adapted from Luminopia's
 * 6 days/week home-therapy protocol) — Luminopia/FDA 2021 (DEN200076).
 */
export function computeWeeklySchedule(
    sessions: readonly SessionResult[],
): WeeklySchedule {
    if (sessions.length === 0) {
        return {
            weekStart: getMonday(new Date()),
            targetDaysPerWeek: 5,
            completedDays: [],
            currentStreak: 0,
            totalWeeks: 0,
            courseStartDate: '',
        };
    }

    const allDays = [
        ...new Set(
            sessions.map((s) => toLocalDateString(new Date(s.timestamp))),
        ),
    ].sort();

    const weekStart = getMonday(new Date());
    const weekEndDate = parseLocalDate(weekStart);
    weekEndDate.setDate(weekEndDate.getDate() + 7);
    const weekEnd = toLocalDateString(weekEndDate);

    const completedDays = allDays.filter((d) => d >= weekStart && d < weekEnd);
    const courseStartDate = allDays[0];
    const firstDate = parseLocalDate(courseStartDate);
    const now = new Date();
    const totalWeeks = Math.max(
        1,
        Math.ceil(
            (now.getTime() - firstDate.getTime()) / (7 * 24 * 60 * 60 * 1000),
        ),
    );

    return {
        weekStart,
        targetDaysPerWeek: 5,
        completedDays,
        currentStreak: computeStreak(allDays),
        totalWeeks,
        courseStartDate,
    };
}

export function getAllCompletedDays(
    sessions: readonly SessionResult[],
): readonly string[] {
    return [
        ...new Set(
            sessions.map((s) => toLocalDateString(new Date(s.timestamp))),
        ),
    ].sort();
}

export function getDayStatus(
    schedule: WeeklySchedule,
    date: string,
): 'completed' | 'rest' | 'pending' | 'missed' {
    const dayStr = date.slice(0, 10);
    if (schedule.completedDays.includes(dayStr)) return 'completed';
    const dayOfWeek = parseLocalDate(dayStr).getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) return 'rest';
    const today = toLocalDateString();
    if (dayStr < today) return 'missed';
    return 'pending';
}

export function getWeekProgress(schedule: WeeklySchedule): number {
    if (schedule.targetDaysPerWeek === 0) return 0;
    return schedule.completedDays.length / schedule.targetDaysPerWeek;
}

export function getCourseProgress(
    schedule: WeeklySchedule,
    courseWeeks: number,
): number {
    if (courseWeeks === 0) return 0;
    return schedule.totalWeeks / courseWeeks;
}
