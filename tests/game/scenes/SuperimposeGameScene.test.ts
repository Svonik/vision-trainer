import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    Object.assign(globalThis, {
        Phaser: {
            Scene: class {},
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

import SuperimposeGameScene, {
    isMatchingEnclosure,
    isSuperimposed,
    resolveSuperimposeChannels,
} from '../../../src/game/scenes/SuperimposeGameScene';
import {
    deriveEyeConfig,
    getEyeColors,
} from '../../../src/modules/glassesColors';

describe('SuperimposeGameScene pure mechanics', () => {
    it('detects superimposition within tolerance', () => {
        expect(isSuperimposed(100, 100, 112, 108, 22)).toBe(true);
        expect(isSuperimposed(100, 100, 130, 100, 22)).toBe(false);
    });

    it('requires matching shape between fellow figure and amblyopic cage', () => {
        expect(isMatchingEnclosure('circle', 'circle')).toBe(true);
        expect(isMatchingEnclosure('circle', 'square')).toBe(false);
    });

    it('assigns figure to fellow eye and enclosure to amblyopic eye across all 4 glasses configs', () => {
        for (const glassesType of ['red-cyan', 'cyan-red'] as const) {
            for (const weakEye of ['left', 'right'] as const) {
                const eyeConfig = deriveEyeConfig(glassesType, weakEye);
                const eyeColors = getEyeColors(glassesType);
                const strongEye = weakEye === 'left' ? 'right' : 'left';
                const strongColor =
                    strongEye === 'left'
                        ? eyeColors.leftColor
                        : eyeColors.rightColor;
                const weakColor =
                    weakEye === 'left'
                        ? eyeColors.leftColor
                        : eyeColors.rightColor;

                const { figureColor, enclosureColor } =
                    resolveSuperimposeChannels(eyeConfig, glassesType);
                expect(figureColor).toBe(strongColor);
                expect(enclosureColor).toBe(weakColor);
            }
        }
    });

    it('syncs fellow figure alpha via updateFellowEyeAlpha', () => {
        const scene = new SuperimposeGameScene() as any;
        scene.figureGraphics = {
            clear: vi.fn(),
            fillStyle: vi.fn(),
            lineStyle: vi.fn(),
            lineBetween: vi.fn(),
            fillCircle: vi.fn(),
            strokeCircle: vi.fn(),
        };
        scene.figureShape = 'circle';
        scene.figX = 200;
        scene.figY = 200;
        scene.figureColor = 0xff0000;

        scene.updateFellowEyeAlpha(0.42);

        expect(scene.figureAlpha).toBe(0.42);
        expect(scene.figureGraphics.clear).toHaveBeenCalledTimes(1);
    });
});
