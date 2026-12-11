import { describe, expect, it } from 'vitest';
import { GAMES } from '@/config/games';
import {
    GAME_TITLE_KEYS,
    generateSession,
    type SessionRecord,
} from '@/modules/sessionEngine';

function makeTrainingSessions(count: number): SessionRecord[] {
    return Array.from({ length: count }, (_, i) => ({
        game: i % 2 === 0 ? 'catcher' : 'flappy',
        mode: 'training',
        timestamp: new Date(2026, 2, 1, 10, i).toISOString(),
    }));
}

describe('sessionEngine', () => {
    it('registers all 23 configured games in GAME_TITLE_KEYS', () => {
        expect(Object.keys(GAME_TITLE_KEYS)).toHaveLength(23);
        for (const g of GAMES) {
            const routeId = g.id === 'binocular-catcher' ? 'catcher' : g.id;
            expect(GAME_TITLE_KEYS[routeId]).toBe(g.titleKey);
        }
    });

    it('normalizes legacy binocular-catcher id when picking least recent fusionSimple game', () => {
        const [, , firstPick] = generateSession([]);
        expect(firstPick).toBe('catcher');

        const history: SessionRecord[] = [
            {
                game: 'binocular-catcher',
                mode: 'training',
                timestamp: '2026-03-10T10:00:00.000Z',
            },
        ];
        const [, , secondPick] = generateSession(history);
        expect(secondPick).toBe('flappy');
    });

    it('rotates slot 3 across fusionSimple, fusionComplex, and cognitive every 3 training games', () => {
        const slot3At0 = generateSession(makeTrainingSessions(0))[2];
        const slot3At3 = generateSession(makeTrainingSessions(3))[2];
        const slot3At6 = generateSession(makeTrainingSessions(6))[2];
        const slot3At9 = generateSession(makeTrainingSessions(9))[2];

        expect([
            'catcher',
            'flappy',
            'pacman',
            'mazerunner',
            'superimpose',
        ]).toContain(slot3At0);
        expect(['breakout', 'invaders', 'asteroid']).toContain(slot3At3);
        expect([
            'memorytiles',
            'snake',
            'tetris',
            'game2048',
            'colorflood',
            'match3',
            'slidingpuzzle',
        ]).toContain(slot3At6);
        expect([
            'catcher',
            'flappy',
            'pacman',
            'mazerunner',
            'superimpose',
        ]).toContain(slot3At9);
    });
});
