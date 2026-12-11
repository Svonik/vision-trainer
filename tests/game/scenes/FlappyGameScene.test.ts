import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    Object.assign(globalThis, {
        Phaser: {
            Scene: class {},
            Math: {
                Between: (min: number, max: number) =>
                    Math.round((min + max) / 2),
                Clamp: (value: number, min: number, max: number) =>
                    Math.min(max, Math.max(min, value)),
            },
            Input: {
                Keyboard: {
                    JustDown: () => false,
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

vi.mock('../../../src/game/audio/SynthSounds', () => ({
    SynthSounds: {
        resume: vi.fn(),
        score: vi.fn(),
        miss: vi.fn(),
        launch: vi.fn(),
        victory: vi.fn(),
        gameOver: vi.fn(),
    },
}));

vi.mock('../../../src/game/vfx/GameVFX', () => ({
    GameVFX: {
        countdown: vi.fn(),
        flash: vi.fn(),
        channelFlash: vi.fn(),
        scorePopup: vi.fn(),
        screenShake: vi.fn(),
        particleBurst: vi.fn(),
    },
}));

vi.mock('../../../src/game/vfx/GameVisuals', () => ({
    GameVisuals: {
        drawBgGrid: vi.fn(),
        styledBorder: vi.fn(),
        styledCross: vi.fn(),
        createHUD: vi.fn(() => ({
            scoreText: { setText: vi.fn() },
            levelText: { setText: vi.fn() },
        })),
        updateHUD: vi.fn(),
        pulse: vi.fn(),
    },
}));

vi.mock('../../../src/modules/storage', () => ({
    getCalibration: vi.fn(() => ({ age_group: '8-12' })),
}));

vi.mock('../../../src/modules/therapyProtocol', () => ({
    getProtocol: vi.fn(() => ({})),
}));

vi.mock('../../../src/modules/safetyTimer', () => ({
    createSafetyTimer: vi.fn(() => ({
        start: vi.fn(),
        stop: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        extend: vi.fn(),
        canExtend: vi.fn(() => true),
        getElapsedMs: vi.fn(() => 0),
    })),
}));

import FlappyGameScene, {
    computeNextGapSize,
} from '../../../src/game/scenes/FlappyGameScene';

function createMockGraphics() {
    return {
        x: 0,
        y: 0,
        clear: vi.fn(),
        fillStyle: vi.fn(),
        lineStyle: vi.fn(),
        fillCircle: vi.fn(),
        strokeCircle: vi.fn(),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillRoundedRect: vi.fn(),
        strokeRoundedRect: vi.fn(),
        lineBetween: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        fillPath: vi.fn(),
        strokePath: vi.fn(),
        arc: vi.fn(),
        destroy: vi.fn(),
    };
}

function createSceneForUpdate() {
    const scene = new FlappyGameScene() as any;
    scene.field = { x: 80, y: 30, w: 640, h: 540 };
    scene.groundY = scene.field.y + scene.field.h - 4;
    scene.birdColor = 0xff0000;
    scene.pipeColor = 0x00ffff;
    scene.pipeAlpha = 1.0;
    scene.initDichoptics({ fellowEyeContrast: 30 });
    scene.bird = { x: 240, y: 300, vy: 0, radius: 19 };
    scene.wingPhase = 0;
    scene.flapBoostMs = 0;
    scene.birdVisual = {
        x: 240,
        y: 300,
        visible: true,
        setAlpha: vi.fn(),
    };
    scene.birdShapeGfx = createMockGraphics();
    scene.horizonTicksGraphics = createMockGraphics();
    scene.horizonTickOffset = 0;
    scene.pipes = [];
    scene.pipeGraphics = [];
    scene.pipeSpawnElapsedMs = 0;
    scene.scrollSpeed = 150;
    scene.score = 0;
    scene.level = 1;
    scene.pipesForNextLevel = 5;
    scene.gapSize = scene.field.h * 0.4;
    scene.lives = 3;
    scene.invulnerableUntilMs = 0;
    scene.isPaused = false;
    scene.gameOver = false;
    scene.gameEnded = false;
    scene.countdownActive = false;
    scene.hud = {
        scoreText: { setText: vi.fn() },
        levelText: { setText: vi.fn() },
    };
    scene.add = {
        graphics: vi.fn(() => createMockGraphics()),
        text: vi.fn(() => ({
            setOrigin: vi.fn().mockReturnThis(),
            setAlpha: vi.fn().mockReturnThis(),
            destroy: vi.fn(),
        })),
    };
    scene.tweens = {
        add: vi.fn(),
        killTweensOf: vi.fn(),
    };
    scene.cameras = { main: { shake: vi.fn() } };
    scene.time = { delayedCall: vi.fn() };
    return scene;
}

describe('FlappyGameScene mechanics & clinical integrity', () => {
    it('executes update(1000, 16) cleanly, applies flap velocity, and clamps to ceiling', () => {
        const scene = createSceneForUpdate();

        // Flap gives upward impulse and triggers wing boost
        scene.flap();
        expect(scene.bird.vy).toBe(-200);
        expect(scene.flapBoostMs).toBeGreaterThan(0);

        // Execute update(1000, 16) — previously threw ReferenceError on undeclared `time`
        expect(() => scene.update(1000, 16)).not.toThrow();
        expect(scene.bird.y).toBeLessThan(300);
        expect(scene.birdShapeGfx.clear).toHaveBeenCalled();
        expect(scene.birdShapeGfx.fillStyle).toHaveBeenCalledWith(0xff0000, 1);

        // Move bird above ceiling and verify clamping + vy reset
        scene.bird.y = scene.field.y - 10;
        scene.bird.vy = -180;
        scene.update(1016, 16);
        expect(scene.bird.y).toBe(scene.field.y + scene.bird.radius);
        expect(scene.bird.vy).toBe(0);
    });

    it('narrows pipe gap across levels while respecting the 0.25 * fh floor', () => {
        const fh = 540;
        const floor = fh * 0.25;
        let gap = fh * 0.4;

        for (let lvl = 1; lvl <= 40; lvl++) {
            const next = computeNextGapSize(gap, fh);
            expect(next).toBeGreaterThanOrEqual(floor);
            expect(next).toBeLessThanOrEqual(gap);
            gap = next;
        }
        expect(gap).toBe(floor);

        // Verify in-scene level-up narrows gapSize via update()
        const scene = createSceneForUpdate();
        scene.score = 4;
        scene.pipesForNextLevel = 5;
        scene.gapSize = fh * 0.4;
        scene.pipes = [
            {
                x: scene.bird.x - scene.bird.radius - scene.field.w * 0.1,
                gapCenterY: 300,
                gapHeight: scene.gapSize,
                topH: 150,
                botY: 400,
                botH: 100,
                scored: false,
            },
        ];
        scene.pipeGraphics = [[createMockGraphics(), createMockGraphics()]];

        scene.update(2000, 16);

        expect(scene.level).toBe(2);
        expect(scene.gapSize).toBeCloseTo(fh * 0.4 * 0.97, 5);
        expect(scene.gapSize).toBeGreaterThanOrEqual(floor);
    });

    it('keeps fellowAlpha clinically bounded and never overrides birdVisual alpha to 0.5 on game over', () => {
        const scene = createSceneForUpdate();
        scene.setFellowEyeTargets(scene.birdVisual);
        scene.birdVisual.setAlpha.mockClear();

        // Step fellow contrast up across 20 successful trials → stays <= 0.50 ceiling
        for (let i = 0; i < 20; i++) {
            scene.recordDichopticTrial(true);
        }
        expect(scene.fellowAlpha).toBe(0.35);
        expect(scene.fellowAlpha).toBeGreaterThanOrEqual(0.15);
        expect(scene.fellowAlpha).toBeLessThanOrEqual(0.5);

        // Explicit updateFellowEyeAlpha updates both birdAlpha and birdVisual
        scene.updateFellowEyeAlpha(0.45);
        expect(scene.birdAlpha).toBe(0.45);
        expect(scene.birdVisual.setAlpha).toHaveBeenCalledWith(0.45);

        // Game over must NOT call setAlpha(0.5)
        scene.birdVisual.setAlpha.mockClear();
        scene.triggerGameOver();
        expect(scene.gameOver).toBe(true);
        expect(scene.birdVisual.setAlpha).not.toHaveBeenCalledWith(0.5);
        expect(scene.birdVisual.setAlpha).not.toHaveBeenCalled();
    });
});
