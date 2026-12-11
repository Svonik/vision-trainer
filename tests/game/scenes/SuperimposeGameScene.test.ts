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
    getLevelPrecision,
    isMatchingEnclosure,
    isSuperimposed,
    resolveSuperimposeChannels,
    SUPERIMPOSE_SHAPES,
} from '../../../src/game/scenes/SuperimposeGameScene';
import { COLORS } from '../../../src/modules/constants';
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
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            closePath: vi.fn(),
            fillPath: vi.fn(),
            strokePath: vi.fn(),
        };
        scene.figureShape = 'circle';
        scene.figX = 200;
        scene.figY = 200;
        scene.figureColor = 0xff0000;

        scene.updateFellowEyeAlpha(0.42);

        expect(scene.figureAlpha).toBe(0.42);
        expect(scene.figureGraphics.clear).toHaveBeenCalledTimes(1);
        expect(scene.figureGraphics.fillStyle).toHaveBeenCalledWith(
            0xff0000,
            0.42,
        );
    });

    it('renders drawProgressArc in neutral gray 0x808080 (never 0xffffff) on both heldCage and wrongHeldCage', () => {
        const scene = new SuperimposeGameScene() as any;
        scene.progressGraphics = {
            clear: vi.fn(),
            lineStyle: vi.fn(),
            beginPath: vi.fn(),
            arc: vi.fn(),
            strokePath: vi.fn(),
        };
        scene.level = 1;

        // Matching cage hold
        scene.heldCage = { x: 150, y: 220, shape: 'circle' };
        scene.wrongHeldCage = null;
        scene.drawProgressArc(0.5);

        expect(scene.progressGraphics.lineStyle).toHaveBeenCalledWith(
            3,
            COLORS.GRAY,
            0.45,
        );
        expect(scene.progressGraphics.arc).toHaveBeenCalledWith(
            150,
            220,
            46, // L1 cageRadius (38) + 8
            expect.any(Number),
            expect.any(Number),
            false,
        );

        // Decoy cage hold — identical gray ring, never white
        scene.progressGraphics.lineStyle.mockClear();
        scene.progressGraphics.arc.mockClear();
        scene.heldCage = null;
        scene.wrongHeldCage = { x: 410, y: 260, shape: 'square' };
        scene.drawProgressArc(0.5);

        expect(scene.progressGraphics.lineStyle).toHaveBeenCalledWith(
            3,
            0x808080,
            0.45,
        );
        expect(scene.progressGraphics.arc).toHaveBeenCalledWith(
            410,
            260,
            46,
            expect.any(Number),
            expect.any(Number),
            false,
        );
        for (const call of scene.progressGraphics.lineStyle.mock.calls) {
            expect(call[1]).not.toBe(0xffffff);
        }
    });

    it('scales precision smoothly from L1 (38/21/24) to L8+ (26/14/12)', () => {
        expect(SUPERIMPOSE_SHAPES).toEqual([
            'circle',
            'square',
            'triangle',
            'star',
        ]);
        expect(getLevelPrecision(1)).toEqual({
            cageRadius: 38,
            figureRadius: 21,
            alignTolerance: 24,
        });
        expect(getLevelPrecision(8)).toEqual({
            cageRadius: 26,
            figureRadius: 14,
            alignTolerance: 12,
        });
        expect(getLevelPrecision(12)).toEqual({
            cageRadius: 26,
            figureRadius: 14,
            alignTolerance: 12,
        });

        const mid = getLevelPrecision(4);
        expect(mid.cageRadius).toBeLessThan(38);
        expect(mid.cageRadius).toBeGreaterThan(26);
        expect(mid.figureRadius).toBeLessThan(21);
        expect(mid.figureRadius).toBeGreaterThan(14);
        expect(mid.alignTolerance).toBeLessThan(24);
        expect(mid.alignTolerance).toBeGreaterThan(12);
    });
});
