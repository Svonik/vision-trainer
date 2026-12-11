import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    Object.assign(globalThis, {
        Phaser: {
            Scene: class {},
            Input: {
                Keyboard: { JustDown: () => false, KeyCodes: { ESC: 27 } },
            },
        },
    });
});

vi.mock('phaser', () => ({
    Events: {
        EventEmitter: class {
            on = vi.fn();
            off = vi.fn();
            emit = vi.fn();
            removeListener = vi.fn();
        },
    },
}));

vi.mock('../../../src/game/audio/SynthSounds', () => ({
    SynthSounds: {
        resume: vi.fn(),
        score: vi.fn(),
        miss: vi.fn(),
        victory: vi.fn(),
    },
}));

const { channelFlashMock, flashMock, countdownMock } = vi.hoisted(() => ({
    channelFlashMock: vi.fn(),
    flashMock: vi.fn(),
    countdownMock: vi.fn(),
}));

vi.mock('../../../src/game/vfx/GameVFX', () => ({
    GameVFX: {
        countdown: countdownMock,
        flash: flashMock,
        channelFlash: channelFlashMock,
        scorePopup: vi.fn(),
    },
}));

vi.mock('../../../src/game/vfx/GameVisuals', () => ({
    GameVisuals: {
        drawBgGrid: vi.fn(),
        styledBorder: vi.fn(() => ({})),
        styledCross: vi.fn(() => ({ setAlpha: vi.fn() })),
        scoreText: vi.fn(() => ({ setText: vi.fn() })),
        createHUD: vi.fn(() => ({
            levelText: { setText: vi.fn() },
            timerText: { setText: vi.fn() },
            scoreText: { setText: vi.fn() },
        })),
        updateHUD: vi.fn(),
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

import MemoryTilesGameScene, {
    buildMemoryDeck,
} from '../../../src/game/scenes/MemoryTilesGameScene';
import { MEMORY_ICON_IDS } from '../../../src/game/vfx/DichopticShapes';

interface GraphicsCall {
    color: number;
    alpha?: number;
}

class MockGraphics {
    visible = true;
    fillCalls: GraphicsCall[] = [];
    lineCalls: GraphicsCall[] = [];

    setVisible = vi.fn((v: boolean) => {
        this.visible = v;
        return this;
    });
    clear = vi.fn(() => {
        this.fillCalls = [];
        this.lineCalls = [];
        return this;
    });
    fillStyle = vi.fn((color: number, alpha?: number) => {
        this.fillCalls.push({ color, alpha });
        return this;
    });
    lineStyle = vi.fn((_w: number, color: number, alpha?: number) => {
        this.lineCalls.push({ color, alpha });
        return this;
    });
    fillCircle = vi.fn(() => this);
    strokeCircle = vi.fn(() => this);
    fillEllipse = vi.fn(() => this);
    strokeEllipse = vi.fn(() => this);
    fillRect = vi.fn(() => this);
    strokeRect = vi.fn(() => this);
    fillRoundedRect = vi.fn(() => this);
    strokeRoundedRect = vi.fn(() => this);
    fillTriangle = vi.fn(() => this);
    lineBetween = vi.fn(() => this);
    beginPath = vi.fn(() => this);
    moveTo = vi.fn(() => this);
    lineTo = vi.fn(() => this);
    closePath = vi.fn(() => this);
    fillPath = vi.fn(() => this);
    strokePath = vi.fn(() => this);
    arc = vi.fn(() => this);
    destroy = vi.fn();
}

class MockContainer {
    visible = true;
    alpha = 1;
    scaleX = 1;
    scaleY = 1;
    children: unknown[] = [];

    constructor(
        public x: number,
        public y: number,
    ) {}

    add = vi.fn((child: unknown) => {
        if (Array.isArray(child)) {
            this.children.push(...child);
        } else {
            this.children.push(child);
        }
        return this;
    });
    setVisible = vi.fn((v: boolean) => {
        this.visible = v;
        return this;
    });
    setScale = vi.fn((sx: number, sy?: number) => {
        this.scaleX = sx;
        this.scaleY = sy ?? sx;
        return this;
    });
    destroy = vi.fn();
}

class MockRectangle {
    visible = true;
    alpha = 1;
    strokeCalls: Array<{ width: number; color: number; alpha?: number }> = [];

    constructor(
        public x: number,
        public y: number,
        public width: number,
        public height: number,
        public fillColor?: number,
        fillAlpha?: number,
    ) {
        if (fillAlpha !== undefined) {
            this.alpha = fillAlpha;
        }
    }

    setVisible = vi.fn((v: boolean) => {
        this.visible = v;
        return this;
    });
    setStrokeStyle = vi.fn((width: number, color: number, alpha?: number) => {
        this.strokeCalls.push({ width, color, alpha });
        return this;
    });
    setInteractive = vi.fn(() => this);
    disableInteractive = vi.fn(() => this);
    on = vi.fn(() => this);
    destroy = vi.fn();
}

class MockText {
    setInteractive = vi.fn(() => this);
    setOrigin = vi.fn(() => this);
    setAlpha = vi.fn(() => this);
    setText = vi.fn(() => this);
    on = vi.fn(() => this);
    destroy = vi.fn();
}

function createSceneHarness() {
    const scene = new MemoryTilesGameScene() as any;
    const tweenConfigs: any[] = [];
    const delayedCalls: Array<{ delay: number; callback: () => void }> = [];

    scene.settings = {
        speed: 'normal',
        eyeConfig: 'platform_left',
        glassesType: 'red-cyan',
        fellowEyeContrast: 30,
    };
    scene.add = {
        container: vi.fn((x: number, y: number) => new MockContainer(x, y)),
        graphics: vi.fn(() => new MockGraphics()),
        rectangle: vi.fn(
            (
                x: number,
                y: number,
                w: number,
                h: number,
                c?: number,
                a?: number,
            ) => new MockRectangle(x, y, w, h, c, a),
        ),
        text: vi.fn(() => new MockText()),
    };
    scene.tweens = {
        add: vi.fn((cfg: any) => {
            tweenConfigs.push(cfg);
            return cfg;
        }),
        killTweensOf: vi.fn(),
        pauseAll: vi.fn(),
        resumeAll: vi.fn(),
    };
    scene.time = {
        paused: false,
        delayedCall: vi.fn((delay: number, callback: () => void) => {
            const event = { remove: vi.fn() };
            delayedCalls.push({ delay, callback });
            return event;
        }),
    };
    scene.game = { events: { on: vi.fn(), off: vi.fn() } };
    scene.input = {
        keyboard: { addKey: vi.fn(() => ({})) },
        setDefaultCursor: vi.fn(),
    };
    scene.scene = { isActive: vi.fn(() => true) };
    scene.events = { on: vi.fn(), once: vi.fn(), off: vi.fn() };
    scene.cameras = { main: { centerX: 400, centerY: 300 } };

    return { scene, tweenConfigs, delayedCalls };
}

describe('buildMemoryDeck', () => {
    it('creates balanced cross-channel (fellow, amblyopic) pairs using MEMORY_ICON_IDS without out-of-bounds shapes', () => {
        for (const pairCount of [6, 8, 12, 24]) {
            const deck = buildMemoryDeck(pairCount);
            expect(deck).toHaveLength(pairCount * 2);

            const byPair = new Map<
                number,
                { fellow: number; amblyopic: number; symbols: Set<string> }
            >();
            for (const card of deck) {
                expect(MEMORY_ICON_IDS).toContain(card.symbol);
                expect(card.flipped).toBe(false);
                expect(card.matched).toBe(false);

                const entry = byPair.get(card.pairIndex) ?? {
                    fellow: 0,
                    amblyopic: 0,
                    symbols: new Set<string>(),
                };
                if (card.isColorA) entry.fellow += 1;
                else entry.amblyopic += 1;
                entry.symbols.add(card.symbol);
                byPair.set(card.pairIndex, entry);
            }

            expect(byPair.size).toBe(pairCount);
            for (const entry of byPair.values()) {
                expect(entry.fellow).toBe(1);
                expect(entry.amblyopic).toBe(1);
                expect(entry.symbols.size).toBe(1);
            }
        }

        // 6x4 (12 pairs) unlocks all 12 distinct optotypes
        const full12 = buildMemoryDeck(12);
        const uniqueIcons = new Set(full12.map((c) => c.symbol));
        expect(uniqueIcons.size).toBe(MEMORY_ICON_IDS.length);
    });
});

describe('MemoryTilesGameScene clinical & animation behavior', () => {
    it('updateFellowEyeAlpha(0.45) updates alphaA and redraws face-up colorA tiles while keeping colorB at 1.0', () => {
        const { scene } = createSceneHarness();
        scene.startGameplay();

        // Preview shows all tiles face-up initially; hide them, then flip one colorA and one colorB face-up
        scene.hideAllTilesFaceDown();
        const fellowIdx = scene.tileData.findIndex((t: any) => t.isColorA);
        const amblyopicIdx = scene.tileData.findIndex((t: any) => !t.isColorA);
        const faceDownFellowIdx = scene.tileData.findIndex(
            (t: any, i: number) => t.isColorA && i !== fellowIdx,
        );

        expect(fellowIdx).toBeGreaterThanOrEqual(0);
        expect(amblyopicIdx).toBeGreaterThanOrEqual(0);
        expect(faceDownFellowIdx).toBeGreaterThanOrEqual(0);

        scene.tileData[fellowIdx] = {
            ...scene.tileData[fellowIdx],
            flipped: true,
        };
        scene.tileObjects[fellowIdx].frontGraphics.setVisible(true);
        scene.drawTileFront(fellowIdx);

        scene.tileData[amblyopicIdx] = {
            ...scene.tileData[amblyopicIdx],
            flipped: true,
        };
        scene.tileObjects[amblyopicIdx].frontGraphics.setVisible(true);
        scene.drawTileFront(amblyopicIdx);

        const fellowGraphics = scene.tileObjects[fellowIdx].frontGraphics;
        const amblyopicGraphics = scene.tileObjects[amblyopicIdx].frontGraphics;
        const hiddenFellowGraphics =
            scene.tileObjects[faceDownFellowIdx].frontGraphics;

        const fellowClearBefore = fellowGraphics.clear.mock.calls.length;
        const amblyopicClearBefore = amblyopicGraphics.clear.mock.calls.length;
        const hiddenClearBefore = hiddenFellowGraphics.clear.mock.calls.length;

        scene.updateFellowEyeAlpha(0.45);

        expect(scene.alphaA).toBeCloseTo(0.45);
        expect(scene.alphaB).toBe(1.0);
        expect(fellowGraphics.clear).toHaveBeenCalledTimes(
            fellowClearBefore + 1,
        );
        expect(
            fellowGraphics.fillCalls.some(
                (call: GraphicsCall) =>
                    call.color === scene.colorA &&
                    Math.abs((call.alpha ?? 0) - 0.45) < 1e-6,
            ) ||
                fellowGraphics.lineCalls.some(
                    (call: GraphicsCall) =>
                        call.color === scene.colorA &&
                        Math.abs((call.alpha ?? 0) - 0.45) < 1e-6,
                ),
        ).toBe(true);

        // Amblyopic face-up tile stays untouched at 1.0 alpha; face-down fellow tile is not redrawn
        expect(amblyopicGraphics.clear).toHaveBeenCalledTimes(
            amblyopicClearBefore,
        );
        expect(
            amblyopicGraphics.fillCalls.some(
                (call: GraphicsCall) =>
                    call.color === scene.colorB && call.alpha === 1.0,
            ) ||
                amblyopicGraphics.lineCalls.some(
                    (call: GraphicsCall) =>
                        call.color === scene.colorB && call.alpha === 1.0,
                ),
        ).toBe(true);
        expect(hiddenFellowGraphics.clear).toHaveBeenCalledTimes(
            hiddenClearBefore,
        );
    });

    it('flipTileFaceUp tweens visible cardContainer (not invisible hitArea) in two 90ms phases', () => {
        const { scene, tweenConfigs } = createSceneHarness();
        scene.startGameplay();
        scene.hideAllTilesFaceDown();
        tweenConfigs.length = 0;

        const targetObj = scene.tileObjects[0];
        expect(targetObj.cardContainer.visible).toBe(true);
        expect(targetObj.cardContainer.alpha).toBe(1);
        expect(targetObj.hitArea.alpha).toBe(0);

        scene.flipTileFaceUp(0);

        expect(tweenConfigs).toHaveLength(1);
        expect(tweenConfigs[0].targets).toBe(targetObj.cardContainer);
        expect(tweenConfigs[0].targets).not.toBe(targetObj.hitArea);
        expect(tweenConfigs[0].scaleX).toBe(0);
        expect(tweenConfigs[0].duration).toBe(90);

        // Completing the first half swaps faces and reveals frontGraphics over 90ms
        tweenConfigs[0].onComplete();
        expect(targetObj.cardBack.visible).toBe(false);
        expect(targetObj.frontGraphics.visible).toBe(true);
        expect(tweenConfigs).toHaveLength(2);
        expect(tweenConfigs[1].targets).toBe(targetObj.cardContainer);
        expect(tweenConfigs[1].scaleX).toBe(1);
        expect(tweenConfigs[1].duration).toBe(90);
    });

    it('pauses Phaser time & tweens without opening Phaser pause menu when paused from React', () => {
        const { scene } = createSceneHarness();
        scene.startGameplay();
        scene.countdownActive = false;

        scene.togglePause({ source: 'react' });
        expect(scene.isPaused).toBe(true);
        expect(scene.time.paused).toBe(true);
        expect(scene.tweens.pauseAll).toHaveBeenCalledTimes(1);
        expect(scene.pauseOverlay).toBeNull();

        scene.togglePause({ source: 'react' });
        expect(scene.isPaused).toBe(false);
        expect(scene.time.paused).toBe(false);
        expect(scene.tweens.resumeAll).toHaveBeenCalledTimes(1);
    });

    it('emits channel-pure GameVFX.channelFlash bursts (never white GameVFX.flash) on match', () => {
        const { scene, delayedCalls } = createSceneHarness();
        scene.startGameplay();
        scene.hideAllTilesFaceDown();
        delayedCalls.length = 0;
        channelFlashMock.mockClear();
        flashMock.mockClear();

        const first = scene.tileData[0];
        const partnerIdx = scene.tileData.findIndex(
            (t: any, idx: number) =>
                idx !== 0 &&
                t.symbol === first.symbol &&
                t.isColorA !== first.isColorA,
        );
        expect(partnerIdx).toBeGreaterThan(0);

        scene.flippedTiles = [0, partnerIdx];
        scene.checkMatch();

        // Execute match clear timer
        expect(delayedCalls.length).toBeGreaterThanOrEqual(1);
        delayedCalls[0].callback();

        expect(flashMock).not.toHaveBeenCalled();
        expect(channelFlashMock).toHaveBeenCalledTimes(2);
    });

    it('shakes both mismatched cardContainers horizontally before flipping face down', () => {
        const { scene, tweenConfigs, delayedCalls } = createSceneHarness();
        scene.startGameplay();
        scene.hideAllTilesFaceDown();
        delayedCalls.length = 0;
        tweenConfigs.length = 0;

        const first = scene.tileData[0];
        const mismatchIdx = scene.tileData.findIndex(
            (t: any, idx: number) => idx !== 0 && t.symbol !== first.symbol,
        );
        expect(mismatchIdx).toBeGreaterThan(0);

        scene.flippedTiles = [0, mismatchIdx];
        scene.checkMatch();

        // Trigger the shake timer (first scheduled delay) and mismatch flip-back timer (second)
        expect(delayedCalls.length).toBeGreaterThanOrEqual(2);
        delayedCalls[0].callback();

        expect(tweenConfigs).toHaveLength(2);
        expect(tweenConfigs[0].targets).toBe(
            scene.tileObjects[0].cardContainer,
        );
        expect(tweenConfigs[1].targets).toBe(
            scene.tileObjects[mismatchIdx].cardContainer,
        );
        expect(tweenConfigs[0].x).not.toBe(scene.tileObjects[0].tx);

        tweenConfigs.length = 0;
        delayedCalls[1].callback();
        expect(tweenConfigs).toHaveLength(2);
        expect(tweenConfigs[0].scaleX).toBe(0);
    });
});
