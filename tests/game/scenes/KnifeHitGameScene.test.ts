import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    Object.assign(globalThis, {
        Phaser: {
            Scene: class {},
            Math: {
                Angle: {
                    ShortestBetween: (a: number, b: number) => {
                        let diff = ((b - a + 180) % 360) - 180;
                        if (diff < -180) diff += 360;
                        return diff;
                    },
                },
            },
        },
    });
});

vi.mock('phaser', () => ({
    Events: {
        EventEmitter: class {
            on() {}
            off() {}
            emit() {}
            removeListener() {}
        },
    },
}));

import KnifeHitGameScene from '../../../src/game/scenes/KnifeHitGameScene';

describe('KnifeHitGameScene collision angle mapping', () => {
    it('detects collision at impactAngle = (180 - targetAngle) mod 360', () => {
        const scene = new KnifeHitGameScene() as any;
        scene.targetAngle = 45; // displayAngle = sk.angle + 45 === 180 => sk.angle === 135
        scene.stuckKnives = [{ angle: 135 }];
        scene.onCollision = vi.fn();
        scene.onSuccessfulStick = vi.fn();

        scene.onKnifeArrived();

        expect(scene.onCollision).toHaveBeenCalledTimes(1);
        expect(scene.onSuccessfulStick).not.toHaveBeenCalled();
    });

    it('sticks safely at (180 - targetAngle) mod 360 when existing knives are opposite', () => {
        const scene = new KnifeHitGameScene() as any;
        scene.targetAngle = 270; // (180 - 270 + 360) % 360 = 270
        scene.stuckKnives = [{ angle: 90 }];
        scene.onCollision = vi.fn();
        scene.onSuccessfulStick = vi.fn();

        scene.onKnifeArrived();

        expect(scene.onCollision).not.toHaveBeenCalled();
        expect(scene.onSuccessfulStick).toHaveBeenCalledWith(270);
    });
});
