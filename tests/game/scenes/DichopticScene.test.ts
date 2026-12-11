import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    const globalWithPhaser = globalThis as typeof globalThis & {
        Phaser: { Scene: new () => object };
    };
    globalWithPhaser.Phaser = {
        Scene: class {},
    };
});

vi.mock('phaser', () => ({
    Events: {
        EventEmitter: class {
            on() {}
            off() {}
            emit() {}
        },
    },
}));

import DichopticScene from '../../../src/game/scenes/DichopticScene';

class TestDichopticScene extends DichopticScene {}

describe('DichopticScene contrast stats', () => {
    it('reports the clamped fellow contrast as the start and end before trials', () => {
        const scene = new TestDichopticScene();

        scene.initDichoptics({ fellowEyeContrast: 120 });

        expect(scene.getDichopticStats()).toEqual({
            accuracy: 0,
            totalTrials: 0,
            fellowContrastStart: 50,
            fellowContrastEnd: 50,
        });
        expect(scene.fellowAlpha).toBe(0.5);
    });

    it('stops only its own previous alpha tween on contrast step without killing unrelated animations', () => {
        const scene = new TestDichopticScene() as unknown as TestDichopticScene & {
            tweens: { add: ReturnType<typeof vi.fn>; killTweensOf: ReturnType<typeof vi.fn> };
            testShouldOpenPause: (p?: { source?: string }) => boolean;
        };
        const firstStop = vi.fn();
        const secondStop = vi.fn();
        const addMock = vi
            .fn()
            .mockReturnValueOnce({ stop: firstStop })
            .mockReturnValueOnce({ stop: secondStop });
        const killTweensOf = vi.fn();

        scene.tweens = { add: addMock, killTweensOf };
        scene.initDichoptics({ fellowEyeContrast: 30 });

        const target = { active: true, setAlpha: vi.fn() };
        scene.setFellowEyeTargets(target);

        // First contrast step up: 20 hits (>75%) moves 30% -> 35%
        for (let i = 0; i < 20; i++) scene.recordDichopticTrial(true);
        // Second contrast step up: 20 more hits moves 35% -> 40%
        for (let i = 0; i < 20; i++) scene.recordDichopticTrial(true);

        expect(killTweensOf).not.toHaveBeenCalled();
        expect(addMock).toHaveBeenCalledTimes(2);
        expect(firstStop).toHaveBeenCalledTimes(1);
    });

    it('skips Phaser pause overlay only when triggered by React UI', () => {
        class PauseCheckScene extends DichopticScene {
            check(payload?: { source?: string }) {
                return this.shouldOpenPhaserPauseMenu(payload);
            }
        }
        const scene = new PauseCheckScene();
        expect(scene.check({ source: 'react' })).toBe(false);
        expect(scene.check({ source: 'esc' })).toBe(true);
        expect(scene.check()).toBe(true);
    });
});
