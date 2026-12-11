// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { canMergeTiles } from '../crossChannelMatch';
import { EventBus } from '../EventBus';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const GRID_SIZE = 4;
const TILE_SPACING = 8;
const TWEEN_SPEED = 100;
const SWIPE_THRESHOLD = 30;
const SWIPE_MAX_TIME = 800;

// Tile value → display label
const TILE_LABELS: Record<number, string> = {
    1: '2',
    2: '4',
    3: '8',
    4: '16',
    5: '32',
    6: '64',
    7: '128',
    8: '256',
    9: '512',
    10: '1024',
    11: '2048',
};

// Each tile carries its OWN anaglyph channel (isColorA), independent of its
// value. Two equal-value tiles only merge when they occupy different channels
// (see canMergeTiles) — so the child must fuse both eyes to advance.
function randomChannel(): boolean {
    return Math.random() < 0.5;
}

interface TileSprite {
    bg: Phaser.GameObjects.Graphics;
    label: Phaser.GameObjects.Text;
}

export default class Game2048Scene extends DichopticScene {
    constructor() {
        super('Game2048Scene');
    }

    create() {
        SynthSounds.resume();

        this.startGameHandler = (settings) => {
            this.settings = createGameSettings(settings || {});
            this.startGameplay();
        };
        this.safetyFinishHandler = () => {
            this.endGame();
        };
        this.safetyExtendHandler = () => {
            if (this.safetyTimer?.canExtend()) {
                this.safetyTimer.extend();
                this.safetyTimer.resume();
                this.isPaused = false;
                if (this.pauseOverlay) {
                    this.pauseOverlay.forEach((el) => el.destroy());
                    this.pauseOverlay = null;
                }
            }
        };
        this.reactPauseHandler = (payload) => {
            if (
                payload?.source === 'react' &&
                this.safetyTimer &&
                !this.countdownActive &&
                !this.gameEnded
            ) {
                this.togglePause(payload);
            }
        };

        EventBus.on('start-game2048-game', this.startGameHandler);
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

        // Eye color setup
        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.colorA = eyeColors.fellowColor;
        this.colorB = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);
        this.alphaA = this.fellowAlpha;
        this.alphaB = 1.0; // Amblyopic eye always 100% per clinical protocol

        // Background + border
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        this.drawBinocularFusionFrame(this.field);

        // Compute grid dimensions (square tiles within field)
        const availW = fw - 40;
        const availH = fh - 80;
        const maxCellSize = Math.min(
            (availW - (GRID_SIZE + 1) * TILE_SPACING) / GRID_SIZE,
            (availH - (GRID_SIZE + 1) * TILE_SPACING) / GRID_SIZE,
        );
        this.cellSize = Math.floor(maxCellSize);
        const gridW =
            this.cellSize * GRID_SIZE + TILE_SPACING * (GRID_SIZE + 1);
        const gridH = gridW;
        this.gridX = fx + (fw - gridW) / 2;
        this.gridY = fy + (fh - gridH) / 2 + 15;

        // Draw grid background
        const gridBg = this.add.graphics();
        gridBg.fillStyle(COLORS.GRAY, 0.12);
        gridBg.fillRoundedRect(this.gridX, this.gridY, gridW, gridH, 6);

        // Draw empty cell slots
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                const { x: cx, y: cy } = this.cellCenter(r, c);
                const slot = this.add.graphics();
                slot.fillStyle(COLORS.GRAY, 0.06);
                slot.fillRoundedRect(
                    cx - this.cellSize / 2,
                    cy - this.cellSize / 2,
                    this.cellSize,
                    this.cellSize,
                    4,
                );
            }
        }

        // Game state
        this.score = 0;
        this.mergeCount = 0;
        this.moveCount = 0;
        this.canMove = false;
        this.movingTiles = 0;
        this.gameEnded = false;
        this.isPaused = false;
        this.pauseOverlay = null;

        // Initialize grid (immutable 2D array of CellData)
        this.grid = [];
        this.tileSprites = [];
        for (let r = 0; r < GRID_SIZE; r++) {
            this.grid[r] = [];
            this.tileSprites[r] = [];
            for (let c = 0; c < GRID_SIZE; c++) {
                this.grid[r][c] = {
                    tileValue: 0,
                    canUpgrade: true,
                    isColorA: false,
                };
                this.tileSprites[r][c] = null;
            }
        }

        // Refresh existing tile visuals whenever the clinical contrast steps.
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        // HUD
        this.hud = GameVisuals.createHUD(this, this.field);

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
                this.isPaused = true;
                this.safetyTimer?.pause();
                EventBus.emit('safety-timer-warning', {
                    type: 'break',
                    canExtend: this.safetyTimer?.canExtend() ?? false,
                });
            },
            protocol,
            initialElapsedMs: this.settings.sessionElapsedMs ?? 0,
        });

        // Input: keyboard
        this.input.keyboard.on('keydown', this.handleKey, this);

        // Input: swipe (touch/mouse)
        this.input.on('pointerdown', this.onPointerDown, this);
        this.input.on('pointerup', this.onPointerUp, this);

        // Tab blur → auto-pause
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Countdown then start
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.safetyTimer.start();
            this.addTile();
            this.addTile();
            this.canMove = true;
        });
    }

    cellCenter(row: number, col: number): { x: number; y: number } {
        return {
            x:
                this.gridX +
                TILE_SPACING +
                col * (this.cellSize + TILE_SPACING) +
                this.cellSize / 2,
            y:
                this.gridY +
                TILE_SPACING +
                row * (this.cellSize + TILE_SPACING) +
                this.cellSize / 2,
        };
    }

    getTileColor(isColorA: boolean): { color: number; alpha: number } {
        if (isColorA) {
            return { color: this.colorA, alpha: this.alphaA };
        }
        return { color: this.colorB, alpha: this.alphaB };
    }

    drawTileBg(
        bg: Phaser.GameObjects.Graphics,
        tileValue: number,
        color: number,
        alpha: number,
    ) {
        const size = this.cellSize - 4;
        const half = size / 2;
        bg.clear();
        bg.fillStyle(color, alpha * 0.65);
        bg.fillRoundedRect(-half, -half, size, size, 4);
        bg.lineStyle(2, color, alpha);
        bg.strokeRoundedRect(-half, -half, size, size, 4);

        // Subtle 0x000000 corner pips for tile value hierarchy (never double-composited)
        const inset = 7;
        const pipRadius = 2;
        const corners = [
            [-half + inset, -half + inset],
            [half - inset, -half + inset],
            [-half + inset, half - inset],
            [half - inset, half - inset],
        ];
        bg.fillStyle(COLORS.BLACK, 1);
        const primaryCount = Math.min(tileValue, corners.length);
        for (let i = 0; i < primaryCount; i++) {
            bg.fillCircle(corners[i][0], corners[i][1], pipRadius);
        }
        if (tileValue > 4) {
            const extraCount = Math.min(tileValue - 4, corners.length);
            for (let i = 0; i < extraCount; i++) {
                const offsetX = corners[i][0] < 0 ? 5 : -5;
                bg.fillCircle(
                    corners[i][0] + offsetX,
                    corners[i][1],
                    pipRadius * 0.85,
                );
            }
        }
    }

    createTileSprite(
        row: number,
        col: number,
        tileValue: number,
        isColorA: boolean,
    ): TileSprite {
        const { x, y } = this.cellCenter(row, col);
        const { color, alpha } = this.getTileColor(isColorA);

        const bg = this.add.graphics({ x, y });
        this.drawTileBg(bg, tileValue, color, alpha);

        const labelText = TILE_LABELS[tileValue] ?? String(2 ** tileValue);
        const fontSize =
            tileValue >= 10 ? '16px' : tileValue >= 7 ? '20px' : '26px';

        const label = this.add
            .text(x, y, labelText, {
                fontSize,
                color: `rgba(${color === COLORS.RED ? '255,0,0' : '0,255,255'},${alpha})`,
                fontFamily: '"JetBrains Mono", "Courier New", monospace',
                fontStyle: 'bold',
                stroke: '#000000',
                strokeThickness: 3,
            })
            .setOrigin(0.5);

        // Spawn animation
        bg.setScale(0);
        label.setScale(0);
        this.tweens.add({
            targets: [bg, label],
            scaleX: 1,
            scaleY: 1,
            duration: 120,
            ease: 'Back.easeOut',
        });

        return { bg, label };
    }

    destroyTileSprite(row: number, col: number) {
        const sprite = this.tileSprites[row][col];
        if (sprite) {
            sprite.bg.destroy();
            sprite.label.destroy();
            this.tileSprites[row][col] = null;
        }
    }

    updateTileSpriteVisual(row: number, col: number) {
        const tileValue = this.grid[row][col].tileValue;
        if (tileValue === 0) return;

        const sprite = this.tileSprites[row][col];
        if (!sprite) return;

        const { color, alpha } = this.getTileColor(
            this.grid[row][col].isColorA,
        );
        const labelText = TILE_LABELS[tileValue] ?? String(2 ** tileValue);
        const fontSize =
            tileValue >= 10 ? '16px' : tileValue >= 7 ? '20px' : '26px';

        this.drawTileBg(sprite.bg, tileValue, color, alpha);

        // Update text color — build hex string from the exact RGB anaglyph color
        const colorHex =
            color === COLORS.RED
                ? `rgba(255,0,0,${alpha})`
                : `rgba(0,255,255,${alpha})`;
        sprite.label.setStyle({
            fontSize,
            color: colorHex,
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 3,
        });
        sprite.label.setText(labelText);
    }

    addTile() {
        const emptyTiles = [];
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                if (this.grid[r][c].tileValue === 0) {
                    emptyTiles.push({ row: r, col: c });
                }
            }
        }
        if (emptyTiles.length === 0) return;

        const chosen = Phaser.Utils.Array.GetRandom(emptyTiles);
        // 90% chance of 2 (value=1), 10% chance of 4 (value=2)
        const newValue = Math.random() < 0.9 ? 1 : 2;
        const isColorA = randomChannel();
        this.grid[chosen.row][chosen.col] = {
            tileValue: newValue,
            canUpgrade: true,
            isColorA,
        };
        this.tileSprites[chosen.row][chosen.col] = this.createTileSprite(
            chosen.row,
            chosen.col,
            newValue,
            isColorA,
        );
    }

    handleKey(e: KeyboardEvent) {
        // ESC to toggle pause (must run even when paused so user can unpause)
        if (e.code === 'Escape' && !this.countdownActive && !this.gameEnded) {
            this.togglePause();
            return;
        }

        if (this.isPaused) return;
        if (!this.canMove) return;

        switch (e.code) {
            case 'ArrowLeft':
            case 'KeyA':
                this.handleMove(0, -1);
                break;
            case 'ArrowRight':
            case 'KeyD':
                this.handleMove(0, 1);
                break;
            case 'ArrowUp':
            case 'KeyW':
                this.handleMove(-1, 0);
                break;
            case 'ArrowDown':
            case 'KeyS':
                this.handleMove(1, 0);
                break;
        }
    }

    onPointerDown(pointer: Phaser.Input.Pointer) {
        if (this.isPaused || this.gameOver || this.gameEnded) return;
        this.swipeStart = {
            x: pointer.x,
            y: pointer.y,
            time: pointer.downTime,
        };
    }

    onPointerUp(pointer: Phaser.Input.Pointer) {
        if (!this.swipeStart || this.isPaused || !this.canMove) return;

        const dx = pointer.x - this.swipeStart.x;
        const dy = pointer.y - this.swipeStart.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const elapsed = pointer.upTime - this.swipeStart.time;

        if (dist < SWIPE_THRESHOLD || elapsed > SWIPE_MAX_TIME) return;

        const angle = Math.atan2(dy, dx);
        // Determine direction from angle
        if (Math.abs(angle) < Math.PI / 4) {
            this.handleMove(0, 1); // right
        } else if (Math.abs(angle) > (3 * Math.PI) / 4) {
            this.handleMove(0, -1); // left
        } else if (angle < 0) {
            this.handleMove(-1, 0); // up
        } else {
            this.handleMove(1, 0); // down
        }

        this.swipeStart = null;
    }

    handleMove(deltaRow: number, deltaCol: number) {
        this.canMove = false;
        let somethingMoved = false;
        this.movingTiles = 0;
        let moveScore = 0;
        let mergedThisMove = false;

        // Reset canUpgrade for all cells (immutable update)
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                this.grid[r][c] = { ...this.grid[r][c], canUpgrade: true };
            }
        }

        for (let i = 0; i < GRID_SIZE; i++) {
            for (let j = 0; j < GRID_SIZE; j++) {
                const colToWatch = deltaCol === 1 ? GRID_SIZE - 1 - j : j;
                const rowToWatch = deltaRow === 1 ? GRID_SIZE - 1 - i : i;
                const tileValue = this.grid[rowToWatch][colToWatch].tileValue;

                if (tileValue === 0) continue;

                let colSteps = deltaCol;
                let rowSteps = deltaRow;

                // Slide as far as possible into empty cells
                while (
                    this.isInsideBoard(
                        rowToWatch + rowSteps,
                        colToWatch + colSteps,
                    ) &&
                    this.grid[rowToWatch + rowSteps][colToWatch + colSteps]
                        .tileValue === 0
                ) {
                    colSteps += deltaCol;
                    rowSteps += deltaRow;
                }

                // Check if we can merge: equal value AND opposite anaglyph
                // channels (cross-eye) — same-channel equal tiles never merge.
                const src = this.grid[rowToWatch][colToWatch];
                const destInside = this.isInsideBoard(
                    rowToWatch + rowSteps,
                    colToWatch + colSteps,
                );
                const dest = destInside
                    ? this.grid[rowToWatch + rowSteps][colToWatch + colSteps]
                    : null;
                if (
                    dest?.canUpgrade &&
                    src.canUpgrade &&
                    canMergeTiles(
                        { value: src.tileValue, isColorA: src.isColorA },
                        { value: dest.tileValue, isColorA: dest.isColorA },
                    )
                ) {
                    // Merge — merged tile is assigned a fresh channel so both
                    // channels stay available at every value level.
                    const newVal = tileValue + 1;
                    this.grid[rowToWatch + rowSteps][colToWatch + colSteps] = {
                        tileValue: newVal,
                        canUpgrade: false,
                        isColorA: randomChannel(),
                    };
                    this.grid[rowToWatch][colToWatch] = {
                        tileValue: 0,
                        canUpgrade: true,
                        isColorA: false,
                    };
                    moveScore += 2 ** newVal;
                    mergedThisMove = true;

                    this.animateTileMove(
                        rowToWatch,
                        colToWatch,
                        rowToWatch + rowSteps,
                        colToWatch + colSteps,
                        Math.abs(rowSteps + colSteps),
                        true,
                    );
                    somethingMoved = true;
                } else {
                    // Slide without merge
                    colSteps -= deltaCol;
                    rowSteps -= deltaRow;

                    if (colSteps !== 0 || rowSteps !== 0) {
                        this.grid[rowToWatch + rowSteps][
                            colToWatch + colSteps
                        ] = {
                            tileValue,
                            canUpgrade:
                                this.grid[rowToWatch][colToWatch].canUpgrade,
                            isColorA:
                                this.grid[rowToWatch][colToWatch].isColorA,
                        };
                        this.grid[rowToWatch][colToWatch] = {
                            tileValue: 0,
                            canUpgrade: true,
                            isColorA: false,
                        };

                        this.animateTileMove(
                            rowToWatch,
                            colToWatch,
                            rowToWatch + rowSteps,
                            colToWatch + colSteps,
                            Math.abs(rowSteps + colSteps),
                            false,
                        );
                        somethingMoved = true;
                    }
                }
            }
        }

        if (!somethingMoved) {
            this.canMove = true;
            return;
        }

        this.moveCount++;
        SynthSounds.move();

        // Record trial for contrastEngine
        if (mergedThisMove) {
            this.mergeCount++;
            this.recordDichopticTrial(true);
        } else {
            this.recordDichopticTrial(false);
        }

        this.score += moveScore;

        // If no animations are pending (shouldn't happen, but safety), finalize
        if (this.movingTiles === 0) {
            this.finalizeTurn();
        }
    }

    animateTileMove(
        fromRow: number,
        fromCol: number,
        toRow: number,
        toCol: number,
        distance: number,
        isMerge: boolean,
    ) {
        this.movingTiles++;
        const sprite = this.tileSprites[fromRow][fromCol];
        if (!sprite) {
            this.movingTiles--;
            return;
        }

        // Clear the source slot
        this.tileSprites[fromRow][fromCol] = null;

        const { x: targetX, y: targetY } = this.cellCenter(toRow, toCol);

        this.tweens.add({
            targets: [sprite.bg, sprite.label],
            x: targetX,
            y: targetY,
            duration: TWEEN_SPEED * distance,
            ease: 'Power1',
            onComplete: () => {
                this.movingTiles--;

                if (isMerge) {
                    // Destroy the moving sprite
                    sprite.bg.destroy();
                    sprite.label.destroy();

                    // Destroy existing sprite at destination (the one that was already there)
                    this.destroyTileSprite(toRow, toCol);

                    // Create new merged tile
                    const newValue = this.grid[toRow][toCol].tileValue;
                    this.tileSprites[toRow][toCol] = this.createTileSprite(
                        toRow,
                        toCol,
                        newValue,
                        this.grid[toRow][toCol].isColorA,
                    );

                    // Merge pop animation
                    const mergedSprite = this.tileSprites[toRow][toCol];
                    if (mergedSprite) {
                        // Override spawn anim with pop
                        this.tweens.killTweensOf(mergedSprite.bg);
                        this.tweens.killTweensOf(mergedSprite.label);
                        mergedSprite.bg.setScale(1);
                        mergedSprite.label.setScale(1);

                        this.tweens.add({
                            targets: [mergedSprite.bg, mergedSprite.label],
                            scaleX: 1.15,
                            scaleY: 1.15,
                            duration: 80,
                            yoyo: true,
                            ease: 'Quad.easeOut',
                        });
                    }

                    SynthSounds.score();

                    // Score popup
                    const { x, y } = this.cellCenter(toRow, toCol);
                    GameVFX.scorePopup(
                        this,
                        x,
                        y - this.cellSize / 2,
                        `+${2 ** newValue}`,
                    );
                } else {
                    // Just place sprite at new location
                    this.tileSprites[toRow][toCol] = sprite;
                }

                if (this.movingTiles === 0) {
                    this.finalizeTurn();
                }
            },
        });
    }

    finalizeTurn() {
        // Sync all sprite positions and visuals to grid state
        this.syncSprites();
        this.addTile();

        // Check game over
        if (!this.hasMovesLeft()) {
            this.endGame();
            return;
        }

        this.canMove = true;
    }

    syncSprites() {
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                const val = this.grid[r][c].tileValue;
                const sprite = this.tileSprites[r][c];

                if (val === 0 && sprite) {
                    this.destroyTileSprite(r, c);
                } else if (val > 0 && sprite) {
                    const { x, y } = this.cellCenter(r, c);
                    sprite.bg.setPosition(x, y);
                    sprite.label.setPosition(x, y);
                    this.updateTileSpriteVisual(r, c);
                }
            }
        }
    }

    isInsideBoard(row: number, col: number): boolean {
        return row >= 0 && col >= 0 && row < GRID_SIZE && col < GRID_SIZE;
    }

    hasMovesLeft(): boolean {
        // Check for any empty cell
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                if (this.grid[r][c].tileValue === 0) return true;
            }
        }
        // Check for any adjacent MERGEABLE pair (equal value + opposite channel)
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                const cell = this.grid[r][c];
                const a = { value: cell.tileValue, isColorA: cell.isColorA };
                if (c < GRID_SIZE - 1) {
                    const right = this.grid[r][c + 1];
                    if (
                        canMergeTiles(a, {
                            value: right.tileValue,
                            isColorA: right.isColorA,
                        })
                    )
                        return true;
                }
                if (r < GRID_SIZE - 1) {
                    const down = this.grid[r + 1][c];
                    if (
                        canMergeTiles(a, {
                            value: down.tileValue,
                            isColorA: down.isColorA,
                        })
                    )
                        return true;
                }
            }
        }
        return false;
    }

    updateFellowEyeAlpha(alpha: number) {
        this.alphaA = alpha;
        // Refresh all tile visuals with new alpha
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                if (this.grid[r][c].tileValue > 0 && this.tileSprites[r][c]) {
                    this.updateTileSpriteVisual(r, c);
                }
            }
        }
    }

    togglePause(payload?: { source?: string }) {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            if (!this.shouldOpenPhaserPauseMenu(payload)) return;
            this.showPauseMenu();
        } else {
            this.safetyTimer.resume();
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
            this.endGame();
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

    update() {
        if (!this.safetyTimer) return;

        const elapsed = this.safetyTimer.getElapsedMs();
        if (!this.isPaused && !this.gameEnded) {
            this.emitTimerTick(elapsed);
        }

        // HUD update
        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                1, // 2048 has no levels — always "1"
                elapsed,
                `${this.score}`,
            );
        }
    }

    endGame() {
        if (this.gameEnded) return;
        this.gameEnded = true;

        if (this.safetyTimer) this.safetyTimer.stop();

        // Find highest tile on the board
        let maxTileValue = 0;
        for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
                if (this.grid[r][c].tileValue > maxTileValue) {
                    maxTileValue = this.grid[r][c].tileValue;
                }
            }
        }

        const stats = this.getDichopticStats();
        const result = {
            game: 'game2048',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.mergeCount,
            total_spawned: this.moveCount,
            hit_rate:
                this.moveCount > 0
                    ? Math.round((this.mergeCount / this.moveCount) * 100) / 100
                    : 0,
            score: this.score,
            max_tile: 2 ** maxTileValue,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            completed: maxTileValue >= 11, // reached 2048
            fellow_contrast_start: stats.fellowContrastStart,
            fellow_contrast_end: stats.fellowContrastEnd,
            window_accuracy: stats.accuracy,
            total_trials: stats.totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }

    shutdown() {
        EventBus.removeListener('start-game2048-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        if (this.input.keyboard)
            this.input.keyboard.off('keydown', this.handleKey, this);
        this.input.off('pointerdown', this.onPointerDown, this);
        this.input.off('pointerup', this.onPointerUp, this);
    }
}
