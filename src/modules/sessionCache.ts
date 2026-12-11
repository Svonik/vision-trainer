import type { SessionResult } from './gameState';
import { getSessions, writeSessions } from './storage';

const MAX_CACHED_SESSIONS = 500;

let cache: SessionResult[] | null = null;

export function getCachedSessions(): SessionResult[] {
    if (!cache) {
        cache = getSessions() as SessionResult[];
    }
    return cache;
}

export function addCachedSession(session: SessionResult): void {
    const current = getCachedSessions();
    const updated = [...current, session];
    cache =
        updated.length > MAX_CACHED_SESSIONS
            ? updated.slice(-MAX_CACHED_SESSIONS)
            : updated;
    writeSessions(cache);
}

export function updateLastSessionWellness(
    postEyeStrain: boolean,
    postHeadache: boolean,
    postDiplopia = false,
): void {
    const current = getCachedSessions();
    if (current.length === 0) return;
    const last = current[current.length - 1];
    const baseWellness = last.wellness ?? {
        preSession: 'okay',
        postEyeStrain: false,
        postHeadache: false,
        postDiplopia: false,
        timestamp: new Date().toISOString(),
    };
    const updated = [
        ...current.slice(0, -1),
        {
            ...last,
            wellness: {
                ...baseWellness,
                postEyeStrain,
                postHeadache,
                postDiplopia,
            },
        },
    ];
    cache = updated;
    writeSessions(cache);
}

export function invalidateSessionCache(): void {
    cache = null;
}
