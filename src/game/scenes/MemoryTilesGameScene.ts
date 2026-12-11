// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { isMemoryPair } from '../crossChannelMatch';
import { EventBus } from '../EventBus';
import { drawMemoryIcon, MEMORY_ICON_IDS } from '../vfx/DichopticShapes';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const TILE_SIZE = 60;
const TILE_GAP = 10;

// Grid configs per speed: { cols, rows }
const GRID_CONFIG = {
    slow: { cols: 4, rows: 3 },
    normal: { cols: 4, rows: 4 },
    fast: { cols: 5, rows: 4 },
    pro: { cols: 6, rows: 4 },
};

// Flip animation half-duration (hide old face 90ms + reveal new face 90ms)
const FLIP_HALF_MS = 90;

// How long (ms) a mismatched pair stays face-up before flipping back
const MISMATCH_SHOW_MS = 900;

// How long tiles are shown face-up at start before flipping face-down
const PREVIEW_MS = 2000;

/**
 * Build a shuffled deck of cross-channel memory pairs.
 * Each pair shares one optotype from `iconPool` across opposite anaglyph
 * channels (`isColorA: true` fellow eye and `isColorA: false` amblyopic eye).
 */
export function buildMemoryDeck(
    pairCount,
    iconPool = MEMORY_ICON_IDS,
    rng = Math.random,
) {
    const safePairs = Math.max(0, Math.floor(pairCount));
    const pool = iconPool?.length > 0 ? iconPool : MEMORY_ICON_IDS;
    const tiles = [];

    for (let pairIndex = 0; pairIndex < safePairs; pairIndex++) {
        const symbol = pool[pairIndex % pool.length];
        tiles.push({
            symbol,
            pairIndex,
            isColorA: true,
            flipped: false,
            matched: false,
        });
        tiles.push({
            symbol,
            pairIndex,
            isColorA: false,
            flipped: false,
            matched: false,
        });
    }

    const shuffled = [...tiles];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const temp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = temp;
    }
    return shuffled;
}

export default class MemoryTilesGameScene extends DichopticScene {
    constructor() {
        super('MemoryTilesGameScene');
    }

    create() {
        SynthSounds.resume();

        this.startGameHandler = (settings) => {
            this.settings = createGameSettings(settings || {});
            this.startGameplay();
        };
        this.safetyFinishHandler = () => {
            this.endGame(false);
        };
        this.safetyExtendHandler = () => {
            if (this.safetyTimer?.canExtend()) {
                this.safetyTimer.extend();
                this.safetyTimer.resume();
                this.isPaused = false;
                if (this.time) {
                    this.time.paused = false;
                }
                this.tweens?.resumeAll?.();
                if (this.pauseOverlay) {
                    this.pauseOverlay.forEach((el) => el.destroy());
                    this.pauseOverlay = null;
                }
            }
        };
        this.reactPauseHandler = (data) => {
            if (
                data?.source === 'react' &&
                this.safetyTimer &&
                !this.countdownActive &&
                !this.gameEnded
            ) {
                this.togglePause(data);
            }
        };

        EventBus.on('start-memorytiles-game', this.startGameHandler);
        EventBus.on('safety-finish', this.safetyFinishHandler);
        EventBus.on('safety-extend', this.safetyExtendHandler);
        EventBus.on('toggle-pause', this.reactPauseHandler);

        this.registerLifecycleCleanup(() => this.shutdown());

        EventBus.emit('current-scene-ready', this);
    }

    startGameplay() {
        const fw = GAME.WIDTH * GAME.FIELD_WIDTH_RATIO;
        const fh = GAME.HEIGHT * GAME.FIELD_HEIGHT_RATIO;
        const fx = (GAME.WIDTH - fw) / 2;
        const fy = (GAME.HEIGHT - fh) / 2;
        this.field = { x: fx, y: fy, w: fw, h: fh };

        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.colorA = eyeColors.fellowColor;
        this.colorB = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (colorA tiles) uses clinical contrast; amblyopic eye (colorB tiles) always 100%
        this.alphaA = this.fellowAlpha;
        this.alphaB = 1.0; // Amblyopic eye always 100% per clinical protocol
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        this.level = 1;
        const gridConfig =
            GRID_CONFIG[this.settings.speed] || GRID_CONFIG.normal;
        this.cols = gridConfig.cols;
        this.rows = gridConfig.rows;
        this.totalPairs = (this.cols * this.rows) / 2;
        this.tileSize = this.computeTileSize();
        this.pendingTimers = [];
        if (this.time) {
            this.time.paused = false;
        }

        // Frame & binocular fusion anchors
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        this.drawBinocularFusionFrame(this.field);

        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        const fixationCross = GameVisuals.styledCross(
            this,
            ccx,
            ccy,
            crossSize,
        );
        fixationCross?.setAlpha?.(0.5);

        // Score / moves
        this.pairsMatched = 0;
        this.totalPairsMatched = 0;
        this.totalPairsSpawned = this.totalPairs;
        this.moves = 0;
        this.movesText = GameVisuals.scoreText(
            this,
            fx + 10,
            fy + 28,
            'Ходы: 0',
            0,
        );

        // HUD
        this.hud = GameVisuals.createHUD(this, this.field);

        // Pause button
        const pauseBtn = this.add
            .text(fx + 10, fy + fh - 20, t('game.pause'), {
                fontSize: '14px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setInteractive({ useHandCursor: true });
        pauseBtn.on('pointerup', () => {
            if (!this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        });

        // Build shuffled tile data
        this.tileData = this.buildTileData();

        // Render grid
        this.tileObjects = [];
        this.renderGrid();

        // Flip state
        this.flippedTiles = []; // indices of currently face-up (unmatched) tiles
        this.isLocked = true; // locked during preview
        this.escKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );

        // Safety timer
        const calibration = getCalibration();
        const protocol = getProtocol(calibration.age_group || '8-12');
        this.safetyTimer = createSafetyTimer({
            onWarning: () =>
                EventBus.emit('safety-timer-warning', {
                    type: 'warning',
                    canExtend: this.safetyTimer?.canExtend() ?? false,
                }),
            onBreak: () => {
                if (!this.isPaused) {
                    this.isPaused = true;
                    if (this.time) {
                        this.time.paused = true;
                    }
                    this.tweens?.pauseAll?.();
                    this.safetyTimer?.pause();
                }
                EventBus.emit('safety-timer-warning', {
                    type: 'break',
                    canExtend: this.safetyTimer?.canExtend() ?? false,
                });
            },
            protocol,
            initialElapsedMs: this.settings.sessionElapsedMs ?? 0,
        });

        this.isPaused = false;
        this.countdownActive = true;
        this.pauseOverlay = null;
        this.gameEnded = false;

        // Tab blur → auto-pause (store reference for cleanup)
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Show all tiles face-up for PREVIEW_MS, then countdown, then start
        this.showAllTilesFaceUp();
        this.scheduleDelay(PREVIEW_MS, () => {
            if (
                (this.scene?.isActive && !this.scene.isActive()) ||
                this.gameEnded
            ) {
                return;
            }
            this.hideAllTilesFaceDown();
            GameVFX.countdown(this, ccx, ccy, () => {
                this.countdownActive = false;
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                this.isLocked = false;
                this.safetyTimer.start();
            });
        });
    }

    scheduleDelay(delayMs, callback) {
        if (!this.time?.delayedCall) return null;
        const event = this.time.delayedCall(delayMs, () => {
            if (this.pendingTimers) {
                this.pendingTimers = this.pendingTimers.filter(
                    (timer) => timer !== event,
                );
            }
            callback();
        });
        if (event) {
            if (!this.pendingTimers) {
                this.pendingTimers = [];
            }
            this.pendingTimers.push(event);
        }
        return event;
    }

    clearPendingTimers() {
        for (const event of this.pendingTimers || []) {
            event?.remove?.(false);
        }
        this.pendingTimers = [];
    }

    computeTileSize() {
        const availW = this.field.w - 32;
        const availH = this.field.h - 76;
        return Math.max(
            24,
            Math.min(
                TILE_SIZE,
                Math.floor(
                    Math.min(
                        (availW - (this.cols - 1) * TILE_GAP) / this.cols,
                        (availH - (this.rows - 1) * TILE_GAP) / this.rows,
                    ),
                ),
            ),
        );
    }

    showAllTilesFaceUp() {
        for (let i = 0; i < this.tileData.length; i++) {
            const obj = this.tileObjects[i];
            if (!obj) continue;
            this.tweens?.killTweensOf?.(obj.cardContainer);
            obj.cardContainer.x = obj.tx;
            obj.cardContainer.scaleX = 1;
            obj.cardContainer.scaleY = 1;
            obj.cardBack.setVisible(false);
            obj.frontGraphics.setVisible(true);
            this.drawTileFront(i);
        }
    }

    hideAllTilesFaceDown() {
        for (let i = 0; i < this.tileData.length; i++) {
            const obj = this.tileObjects[i];
            if (!obj) continue;
            this.tweens?.killTweensOf?.(obj.cardContainer);
            obj.cardContainer.x = obj.tx;
            obj.cardContainer.scaleX = 1;
            obj.cardContainer.scaleY = 1;
            obj.frontGraphics.setVisible(false);
            obj.frontGraphics.clear();
            obj.cardBack.setVisible(true);
            obj.cardBack.setStrokeStyle(1, COLORS.GRAY, 0.3);
        }
    }

    buildTileData() {
        const total = this.cols * this.rows;
        const pairs = total / 2;
        return buildMemoryDeck(pairs, MEMORY_ICON_IDS);
    }

    renderGrid() {
        const tileSize = this.tileSize || TILE_SIZE;
        const gridW = this.cols * (tileSize + TILE_GAP) - TILE_GAP;
        const gridH = this.rows * (tileSize + TILE_GAP) - TILE_GAP;
        const startX = this.field.x + (this.field.w - gridW) / 2 + tileSize / 2;
        const startY =
            this.field.y + (this.field.h - gridH) / 2 + tileSize / 2 + 15;

        for (let i = 0; i < this.tileData.length; i++) {
            const col = i % this.cols;
            const row = Math.floor(i / this.cols);
            const tx = startX + col * (tileSize + TILE_GAP);
            const ty = startY + row * (tileSize + TILE_GAP);

            const tileObj = this.createTileObject(tx, ty, i);
            this.tileObjects.push(tileObj);
        }
    }

    createTileObject(tx, ty, index) {
        const tileSize = this.tileSize || TILE_SIZE;
        // Subtle glow backdrop for each tile slot (drawn below card container)
        const tileGlow = this.add.graphics();
        tileGlow.fillStyle(COLORS.GRAY, 0.04);
        tileGlow.fillRoundedRect(
            tx - tileSize / 2 - 4,
            ty - tileSize / 2 - 4,
            tileSize + 8,
            tileSize + 8,
            8,
        );

        // Visible card container holds both faces so flip tweens animate visibly
        const cardContainer = this.add.container(tx, ty);

        // Back face (neutral gray, visible to both eyes)
        const cardBack = this.add
            .rectangle(0, 0, tileSize - 4, tileSize - 4, COLORS.GRAY, 0.28)
            .setStrokeStyle(1, COLORS.GRAY, 0.3);

        // Front face graphics (hidden until flipped)
        const frontGraphics = this.add.graphics();
        frontGraphics.setVisible(false);

        cardContainer.add([cardBack, frontGraphics]);

        // Hit area for clicks
        const hitArea = this.add
            .rectangle(tx, ty, tileSize - 4, tileSize - 4, 0x000000, 0)
            .setInteractive({ useHandCursor: true });
        hitArea.on('pointerup', () => {
            if (!this.isPaused && !this.isLocked && !this.gameEnded) {
                this.onTileClick(index);
            }
        });
        // Neutral-gray hover highlight (zero binocular white leak)
        hitArea.on('pointerover', () => {
            if (
                !this.tileData[index].flipped &&
                !this.tileData[index].matched
            ) {
                cardBack.setStrokeStyle(2, COLORS.GRAY, 0.55);
            }
        });
        hitArea.on('pointerout', () => {
            if (
                !this.tileData[index].flipped &&
                !this.tileData[index].matched
            ) {
                cardBack.setStrokeStyle(1, COLORS.GRAY, 0.3);
            }
        });

        return {
            tileGlow,
            cardContainer,
            cardBack,
            frontGraphics,
            hitArea,
            tx,
            ty,
        };
    }

    drawTileFront(index) {
        const data = this.tileData[index];
        const obj = this.tileObjects[index];
        if (!data || !obj) return;

        const color = data.isColorA ? this.colorA : this.colorB;
        const alpha = data.isColorA ? this.alphaA : this.alphaB;
        const tileSize = this.tileSize || TILE_SIZE;
        const cardSize = tileSize - 4;
        const half = cardSize / 2;
        const iconRadius = Math.max(8, cardSize * 0.33);

        obj.frontGraphics.clear();
        // Pure-black card fill masks background grid lines without diluting channel purity
        obj.frontGraphics.fillStyle(COLORS.BLACK, 1);
        obj.frontGraphics.fillRoundedRect(-half, -half, cardSize, cardSize, 6);
        obj.frontGraphics.lineStyle(1.5, COLORS.GRAY, 0.35);
        obj.frontGraphics.strokeRoundedRect(
            -half,
            -half,
            cardSize,
            cardSize,
            6,
        );
        drawMemoryIcon(
            obj.frontGraphics,
            data.symbol,
            0,
            0,
            iconRadius,
            color,
            alpha,
        );
    }

    onTileClick(index) {
        const data = this.tileData[index];
        if (data.matched || data.flipped) return;

        // Flip tile face-up
        this.flipTileFaceUp(index);

        this.flippedTiles.push(index);

        if (this.flippedTiles.length === 2) {
            this.moves++;
            this.movesText.setText(`Ходы: ${this.moves}`);
            this.checkMatch();
        }
    }

    flipTileFaceUp(index) {
        const data = this.tileData[index];
        const obj = this.tileObjects[index];
        if (!data || !obj) return;

        // Immutably update tileData entry
        this.tileData[index] = { ...data, flipped: true };

        if (!this.tweens?.add) {
            obj.cardBack.setVisible(false);
            obj.frontGraphics.setVisible(true);
            this.drawTileFront(index);
            return;
        }

        this.tweens.killTweensOf?.(obj.cardContainer);
        obj.cardContainer.x = obj.tx;
        obj.cardContainer.scaleX = 1;
        obj.cardContainer.scaleY = 1;

        this.tweens.add({
            targets: obj.cardContainer,
            scaleX: 0,
            duration: FLIP_HALF_MS,
            ease: 'Quad.easeIn',
            onComplete: () => {
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                obj.cardBack.setVisible(false);
                obj.frontGraphics.setVisible(true);
                this.drawTileFront(index);
                this.tweens.add({
                    targets: obj.cardContainer,
                    scaleX: 1,
                    duration: FLIP_HALF_MS,
                    ease: 'Quad.easeOut',
                });
            },
        });
    }

    flipTileFaceDown(index) {
        const data = this.tileData[index];
        const obj = this.tileObjects[index];
        if (!data || !obj) return;

        this.tileData[index] = { ...data, flipped: false };

        if (!this.tweens?.add) {
            obj.frontGraphics.setVisible(false);
            obj.frontGraphics.clear();
            obj.cardBack.setVisible(true);
            obj.cardBack.setStrokeStyle(1, COLORS.GRAY, 0.3);
            obj.cardContainer.x = obj.tx;
            obj.cardContainer.scaleX = 1;
            obj.cardContainer.scaleY = 1;
            return;
        }

        this.tweens.killTweensOf?.(obj.cardContainer);
        obj.cardContainer.x = obj.tx;
        obj.cardContainer.scaleX = 1;
        obj.cardContainer.scaleY = 1;

        this.tweens.add({
            targets: obj.cardContainer,
            scaleX: 0,
            duration: FLIP_HALF_MS,
            ease: 'Quad.easeIn',
            onComplete: () => {
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                obj.frontGraphics.setVisible(false);
                obj.frontGraphics.clear();
                obj.cardBack.setVisible(true);
                obj.cardBack.setStrokeStyle(1, COLORS.GRAY, 0.3);
                this.tweens.add({
                    targets: obj.cardContainer,
                    scaleX: 1,
                    duration: FLIP_HALF_MS,
                    ease: 'Quad.easeOut',
                });
            },
        });
    }

    checkMatch() {
        const [idxA, idxB] = this.flippedTiles;
        const dA = this.tileData[idxA];
        const dB = this.tileData[idxB];

        // A pair requires the SAME symbol AND opposite anaglyph channels (one
        // tile per eye) — two same-channel tiles never count as a pair, even at
        // higher difficulties where a symbol may appear on more than one pair.
        if (isMemoryPair(dA, dB)) {
            // Match!
            SynthSounds.score();
            this.pairsMatched++;
            this.totalPairsMatched++;

            this.recordDichopticTrial(true);
            if (this.hud) {
                this.hud.scoreText.setText(
                    `★ ${this.pairsMatched}/${this.totalPairs}`,
                );
            }

            // Channel-pure flashes matching each card's eye channel & alpha, then remove
            const tileSize = this.tileSize || TILE_SIZE;
            const flashRadius = Math.max(12, (tileSize - 4) * 0.45);
            this.isLocked = true;

            this.scheduleDelay(240, () => {
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                [idxA, idxB].forEach((idx) => {
                    const obj = this.tileObjects[idx];
                    const tile = this.tileData[idx];
                    const color = tile.isColorA ? this.colorA : this.colorB;
                    const alpha = tile.isColorA ? this.alphaA : this.alphaB;
                    GameVFX.channelFlash(
                        this,
                        obj.tx,
                        obj.ty,
                        flashRadius,
                        color,
                        alpha,
                        200,
                    );
                    this.tweens?.killTweensOf?.(obj.cardContainer);
                    obj.frontGraphics.setVisible(false);
                    obj.frontGraphics.clear();
                    obj.cardBack.setVisible(false);
                    obj.cardContainer.setVisible(false);
                    obj.tileGlow?.setVisible?.(false);
                    obj.hitArea.disableInteractive();
                    // Immutable update
                    this.tileData[idx] = {
                        ...tile,
                        matched: true,
                        flipped: false,
                    };
                });

                this.flippedTiles = [];
                this.isLocked = false;

                if (this.pairsMatched >= this.totalPairs) {
                    this.nextLevel();
                }
            });
        } else {
            // Mismatch — brief shake then flip back
            this.recordDichopticTrial(false);
            this.isLocked = true;

            this.scheduleDelay(220, () => {
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                [idxA, idxB].forEach((idx) => {
                    const obj = this.tileObjects[idx];
                    if (!obj?.cardContainer) return;
                    this.tweens?.add({
                        targets: obj.cardContainer,
                        x: obj.tx + 5,
                        duration: 45,
                        yoyo: true,
                        repeat: 2,
                        ease: 'Sine.easeInOut',
                        onComplete: () => {
                            obj.cardContainer.x = obj.tx;
                        },
                    });
                });
            });

            this.scheduleDelay(MISMATCH_SHOW_MS, () => {
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                SynthSounds.miss();
                [idxA, idxB].forEach((idx) => this.flipTileFaceDown(idx));
                this.flippedTiles = [];
                this.isLocked = false;
            });
        }
    }

    destroyTileObjects() {
        for (const obj of this.tileObjects || []) {
            this.tweens?.killTweensOf?.(obj.cardContainer);
            obj.tileGlow?.destroy();
            obj.cardBack?.destroy();
            obj.frontGraphics?.destroy();
            obj.cardContainer?.destroy();
            obj.hitArea?.destroy();
        }
        this.tileObjects = [];
    }

    shutdown() {
        EventBus.removeListener(
            'start-memorytiles-game',
            this.startGameHandler,
        );
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        this.clearPendingTimers();
        if (this.time) {
            this.time.paused = false;
        }
        this.tweens?.resumeAll?.();
        this.destroyTileObjects();
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update() {
        if (!this.safetyTimer) return;
        // ESC to toggle pause
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }

        const elapsed = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(elapsed);
        // HUD update
        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                elapsed,
                `★ ${this.pairsMatched}/${this.totalPairs}`,
            );
        }
    }

    updateFellowEyeAlpha(alpha) {
        // Update fellow-eye alpha immediately on all face-up preview/flipped colorA tiles
        this.alphaA = alpha;
        this.alphaB = 1.0;
        if (!this.tileData || !this.tileObjects) return;

        for (let i = 0; i < this.tileData.length; i++) {
            const data = this.tileData[i];
            const obj = this.tileObjects[i];
            if (!data || !obj) continue;
            if (
                data.isColorA &&
                !data.matched &&
                (data.flipped || obj.frontGraphics?.visible)
            ) {
                this.drawTileFront(i);
            }
        }
    }

    togglePause(payload) {
        this.isPaused = !this.isPaused;
        if (this.time) {
            this.time.paused = this.isPaused;
        }
        if (this.tweens) {
            if (this.isPaused) {
                this.tweens.pauseAll?.();
            } else {
                this.tweens.resumeAll?.();
            }
        }
        if (this.isPaused) {
            this.safetyTimer?.pause();
            if (this.shouldOpenPhaserPauseMenu(payload)) {
                this.showPauseMenu();
            }
        } else {
            this.safetyTimer?.resume();
            if (this.pauseOverlay) {
                this.pauseOverlay.forEach((el) => el.destroy());
                this.pauseOverlay = null;
            }
        }
    }

    showPauseMenu() {
        const cx = this.cameras.main.centerX;
        const cy = this.cameras.main.centerY;

        const bg = this.add
            .rectangle(cx, cy, 300, 200, COLORS.BLACK, 0.85)
            .setStrokeStyle(2, COLORS.GRAY)
            .setDepth(1000)
            .setInteractive();
        const title = this.add
            .text(cx, cy - 50, t('game.pause'), {
                fontSize: '24px',
                color: COLORS.WHITE_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0.5)
            .setDepth(1001);

        const resumeBtn = this.add
            .rectangle(cx, cy + 10, 200, 40, COLORS.GRAY, 0.2)
            .setStrokeStyle(1, COLORS.GRAY)
            .setDepth(1001)
            .setInteractive({ useHandCursor: true });
        const resumeText = this.add
            .text(cx, cy + 10, t('game.resume'), {
                fontSize: '16px',
                color: COLORS.WHITE_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0.5)
            .setDepth(1002);
        resumeBtn.on('pointerup', (pointer) => {
            pointer?.event?.stopPropagation?.();
            this.togglePause();
        });

        const quitBtn = this.add
            .rectangle(cx, cy + 60, 200, 40, COLORS.GRAY, 0.2)
            .setStrokeStyle(1, COLORS.GRAY)
            .setDepth(1001)
            .setInteractive({ useHandCursor: true });
        const quitText = this.add
            .text(cx, cy + 60, t('game.quit'), {
                fontSize: '16px',
                color: COLORS.WHITE_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0.5)
            .setDepth(1002);
        quitBtn.on('pointerup', (pointer) => {
            pointer?.event?.stopPropagation?.();
            this.endGame(false);
        });

        this.pauseOverlay = [
            bg,
            title,
            resumeBtn,
            resumeText,
            quitBtn,
            quitText,
        ];
    }

    nextLevel() {
        this.level++;
        this.isLocked = true;
        this.clearPendingTimers();
        this.safetyTimer?.pause();

        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;

        const levelText = this.add
            .text(cx, cy, `Уровень ${this.level}!`, {
                fontSize: '36px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
                fontStyle: 'bold',
            })
            .setOrigin(0.5)
            .setAlpha(0);

        SynthSounds.victory();

        this.tweens.add({
            targets: levelText,
            alpha: 1,
            scaleX: 1.3,
            scaleY: 1.3,
            duration: 300,
            yoyo: true,
            hold: 1500,
            onComplete: () => {
                levelText.destroy();
                if (
                    (this.scene?.isActive && !this.scene.isActive()) ||
                    this.gameEnded
                ) {
                    return;
                }
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.clearPendingTimers();
        this.destroyTileObjects();

        // Increase grid up to 8x6 so tiles stay legible inside field
        if (this.cols <= this.rows && this.cols < 8) {
            this.cols += 1;
        } else if (this.rows < 6) {
            this.rows += 1;
        } else if (this.cols < 8) {
            this.cols += 1;
        }
        // Ensure total tiles remains even
        if ((this.cols * this.rows) % 2 !== 0) {
            if (this.rows < 6) this.rows += 1;
            else this.cols = Math.max(4, this.cols - 1);
        }

        this.tileSize = this.computeTileSize();
        this.totalPairs = (this.cols * this.rows) / 2;
        this.totalPairsSpawned += this.totalPairs;
        this.pairsMatched = 0;
        this.flippedTiles = [];
        if (this.hud) {
            this.hud.scoreText.setText(
                `★ ${this.pairsMatched}/${this.totalPairs}`,
            );
        }

        // Rebuild tile data and grid
        this.tileData = this.buildTileData();
        this.renderGrid();

        // Show all face-up briefly, then flip down and unlock
        this.showAllTilesFaceUp();
        this.scheduleDelay(PREVIEW_MS, () => {
            if (
                (this.scene?.isActive && !this.scene.isActive()) ||
                this.gameEnded
            ) {
                return;
            }
            this.hideAllTilesFaceDown();
            this.isLocked = false;
            if (!this.isPaused) {
                this.safetyTimer?.resume();
            }
        });
    }

    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.clearPendingTimers();
        if (this.time) {
            this.time.paused = false;
        }
        this.tweens?.resumeAll?.();
        this.safetyTimer?.stop();

        const stats = this.getDichopticStats();
        const result = {
            game: 'memorytiles',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.totalPairsMatched,
            total_spawned: this.totalPairsSpawned,
            hit_rate:
                this.totalPairsSpawned > 0
                    ? Math.round(
                          (this.totalPairsMatched / this.totalPairsSpawned) *
                              100,
                      ) / 100
                    : 0,
            moves: this.moves,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            level: this.level,
            completed: won,
            fellow_contrast_start: stats.fellowContrastStart,
            fellow_contrast_end: stats.fellowContrastEnd,
            window_accuracy: stats.accuracy,
            total_trials: stats.totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }
}
