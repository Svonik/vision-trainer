import { STORAGE_KEYS } from './constants';
import { type AgeGroup, getProtocol } from './therapyProtocol';

export interface TherapyCourse {
    readonly id: string;
    readonly startDate: string;
    readonly ageGroup: AgeGroup;
    readonly initialFellowContrast: number;
    readonly targetWeeks: number;
    readonly status: 'active' | 'completed' | 'paused';
}

function generateId(): string {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function readCourse(): TherapyCourse | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_COURSE);
        if (!raw) return null;
        return JSON.parse(raw) as TherapyCourse;
    } catch {
        return null;
    }
}

function writeCourse(course: TherapyCourse): void {
    try {
        localStorage.setItem(
            STORAGE_KEYS.ACTIVE_COURSE,
            JSON.stringify(course),
        );
    } catch {
        console.warn('Failed to write active therapy course to localStorage');
    }
}

export function getLatestCourse(): TherapyCourse | null {
    return readCourse();
}

export function getActiveCourse(): TherapyCourse | null {
    const course = readCourse();
    return course?.status === 'active' ? course : null;
}

export function startCourse(
    ageGroup: AgeGroup,
    initialFellowContrast: number,
): TherapyCourse {
    const protocol = getProtocol(ageGroup);
    const course: TherapyCourse = {
        id: generateId(),
        startDate: new Date().toISOString(),
        ageGroup,
        initialFellowContrast,
        targetWeeks: protocol.recommendedCourseWeeks,
        status: 'active',
    };

    writeCourse(course);
    return course;
}

export function completeCourse(): TherapyCourse | null {
    const course = getActiveCourse();
    if (!course) return null;

    const completed: TherapyCourse = { ...course, status: 'completed' };
    writeCourse(completed);
    return completed;
}

export function pauseCourse(): TherapyCourse | null {
    const course = getActiveCourse();
    if (!course) return null;

    const paused: TherapyCourse = { ...course, status: 'paused' };
    writeCourse(paused);
    return paused;
}

export function getCourseProgress(
    course: TherapyCourse,
    completedTrainingSessions: number = 0,
): {
    elapsedWeeks: number;
    targetSessions: number;
    completedSessions: number;
    progressPercent: number;
} {
    const startMs = new Date(course.startDate).getTime();
    const elapsedMs = Date.now() - startMs;
    const msPerWeek = 7 * 24 * 60 * 60 * 1000;
    const elapsedWeeks = Math.max(0, Math.floor(elapsedMs / msPerWeek));
    const targetSessions = course.targetWeeks * 5; // 5 sessions per week
    const completedSessions = completedTrainingSessions;
    const progressPercent =
        targetSessions > 0
            ? Math.min(
                  100,
                  Math.round((completedSessions / targetSessions) * 100),
              )
            : 0;

    return { elapsedWeeks, targetSessions, completedSessions, progressPercent };
}
