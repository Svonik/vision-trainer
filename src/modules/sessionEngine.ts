// Therapy groups based on clinical research (all 22 games represented)
const THERAPY_GROUPS = {
    warmup: ['balloonpop', 'catchmonsters', 'whackmole', 'shootinggallery'], // Saccades & localization
    tracking: ['frogger', 'pong', 'runner', 'knifehit'], // Smooth pursuit & timing
    fusionSimple: ['catcher', 'flappy', 'pacman', 'mazerunner', 'superimpose'], // Basic binocular & Grade I superimposition
    fusionComplex: ['breakout', 'invaders', 'asteroid'], // Advanced binocular
    cognitive: [
        'memorytiles',
        'snake',
        'tetris',
        'game2048',
        'colorflood',
        'match3',
        'slidingpuzzle',
    ], // Memory + planning
} as const;

type GroupName = keyof typeof THERAPY_GROUPS;

// Slot 3 rotates through these groups in order
const ROTATING_GROUPS: GroupName[] = [
    'fusionSimple',
    'fusionComplex',
    'cognitive',
];

function normalizeGameId(id: string): string {
    return id === 'binocular-catcher' ? 'catcher' : id;
}

/**
 * Pick the least-recently-played game from a group, given session history.
 * Returns a game id (the route param form, e.g. 'catcher' not 'binocular-catcher').
 */
function pickLeastRecent(
    group: readonly string[],
    sessions: SessionRecord[],
): string {
    // Build a map of gameId → last played timestamp (ms)
    const lastPlayed: Record<string, number> = {};
    for (const session of sessions) {
        const gameId = normalizeGameId(session.game ?? '');
        const ts = session.timestamp
            ? new Date(session.timestamp).getTime()
            : 0;
        if (!lastPlayed[gameId] || ts > lastPlayed[gameId]) {
            lastPlayed[gameId] = ts;
        }
    }

    // Sort group members by last-played time ascending (never-played = 0 = first)
    const sorted = [...group].sort((a, b) => {
        const aTime = lastPlayed[a] ?? 0;
        const bTime = lastPlayed[b] ?? 0;
        return aTime - bTime;
    });

    return sorted[0];
}

/**
 * Determine which rotating group to use for slot 3, based on completed 3-game
 * training sessions (prevents modulo-3 trapping on fusionSimple).
 * Rotates: fusionSimple → fusionComplex → cognitive → repeat
 */
function getRotatingGroup(sessions: SessionRecord[]): GroupName {
    const trainingCount = sessions.filter((s) => s.mode !== 'freeplay').length;
    const completedTriplets = Math.floor(trainingCount / 3);
    const idx = completedTriplets % ROTATING_GROUPS.length;
    return ROTATING_GROUPS[idx];
}

export interface SessionRecord {
    game?: string;
    timestamp?: string;
    hit_rate?: number;
    mode?: 'training' | 'freeplay';
    /** @deprecated Use fellow_contrast_start/end */
    contrast_left?: number;
    /** @deprecated Use fellow_contrast_start/end */
    contrast_right?: number;
    duration_s?: number;
}

/**
 * Generate a 3-game training session: warmup → tracking → main (rotating fusion/cognitive).
 * Returns array of 3 gameIds (route-param form).
 */
export function generateSession(sessionHistory: SessionRecord[]): string[] {
    const warmupGame = pickLeastRecent(THERAPY_GROUPS.warmup, sessionHistory);
    const trackingGame = pickLeastRecent(
        THERAPY_GROUPS.tracking,
        sessionHistory,
    );
    const rotatingGroupName = getRotatingGroup(sessionHistory);
    const mainGame = pickLeastRecent(
        THERAPY_GROUPS[rotatingGroupName],
        sessionHistory,
    );

    return [warmupGame, trackingGame, mainGame];
}

/** Get the display title key for a game id (route-param form). */
export const GAME_TITLE_KEYS: Record<string, string> = {
    catcher: 'gameSelect.catcher.title',
    breakout: 'gameSelect.breakout.title',
    tetris: 'gameSelect.tetris.title',
    invaders: 'gameSelect.invaders.title',
    pong: 'gameSelect.pong.title',
    snake: 'gameSelect.snake.title',
    flappy: 'gameSelect.flappy.title',
    asteroid: 'gameSelect.asteroid.title',
    balloonpop: 'gameSelect.balloonpop.title',
    memorytiles: 'gameSelect.memorytiles.title',
    frogger: 'gameSelect.frogger.title',
    catchmonsters: 'gameSelect.catchmonsters.title',
    whackmole: 'gameSelect.whackmole.title',
    game2048: 'gameSelect.game2048.title',
    knifehit: 'gameSelect.knifehit.title',
    runner: 'gameSelect.runner.title',
    colorflood: 'gameSelect.colorflood.title',
    match3: 'gameSelect.match3.title',
    slidingpuzzle: 'gameSelect.slidingpuzzle.title',
    pacman: 'gameSelect.pacman.title',
    mazerunner: 'gameSelect.mazerunner.title',
    shootinggallery: 'gameSelect.shootinggallery.title',
    superimpose: 'gameSelect.superimpose.title',
};
