import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    (globalThis as unknown as { Phaser: unknown }).Phaser = {
        Scene: class {},
    };
});
vi.mock('phaser', () => ({
    Events: {
        EventEmitter: class {
            on() {}
            off() {}
            emit() {}
            removeListener() {}
            removeAllListeners() {}
        },
    },
}));

import GameScene, {
    computeTargetScaleForLevel,
    shouldSpawnHazard,
} from '../../../src/game/scenes/GameScene';

describe('GameScene module & difficulty helpers', () => {
    it('imports GameScene cleanly', () => {
        expect(typeof GameScene).toBe('function');
    });

    describe('computeTargetScaleForLevel', () => {
        it('starts at 1.0 on Level 1 and shrinks by 0.05 per level', () => {
            expect(computeTargetScaleForLevel(1)).toBeCloseTo(1.0);
            expect(computeTargetScaleForLevel(2)).toBeCloseTo(0.95);
            expect(computeTargetScaleForLevel(3)).toBeCloseTo(0.9);
            expect(computeTargetScaleForLevel(6)).toBeCloseTo(0.75);
        });

        it('clamps at the 0.72 clinical floor for high levels', () => {
            expect(computeTargetScaleForLevel(7)).toBeCloseTo(0.72);
            expect(computeTargetScaleForLevel(15)).toBeCloseTo(0.72);
        });
    });

    describe('shouldSpawnHazard', () => {
        it('never spawns hazards before Level 3 even on roll 0', () => {
            expect(shouldSpawnHazard(1, 0)).toBe(false);
            expect(shouldSpawnHazard(2, 0)).toBe(false);
            expect(shouldSpawnHazard(2, 0.24)).toBe(false);
        });

        it('spawns hazards from Level 3+ strictly when roll < 0.25', () => {
            expect(shouldSpawnHazard(3, 0)).toBe(true);
            expect(shouldSpawnHazard(3, 0.249)).toBe(true);
            expect(shouldSpawnHazard(3, 0.25)).toBe(false);
            expect(shouldSpawnHazard(5, 0.1)).toBe(true);
            expect(shouldSpawnHazard(5, 0.99)).toBe(false);
        });
    });
});
