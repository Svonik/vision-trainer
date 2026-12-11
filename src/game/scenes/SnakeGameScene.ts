// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { EventBus } from '../EventBus';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import { TouchControls } from '../vfx/TouchControls';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const GRID_COLS = 20;
const GRID_ROWS = 15;
const MOVE_INTERVALS = { slow: 200, normal: 150, fast: 100, pro: 70 };

const DIR = {
    UP: { x: 0, y: -1 },
    DOWN: { x: 0, y: 1 },
    LEFT: { x: -1, y: 0 },
    RIGHT: { x: 1, y: 0 },
};

export default class SnakeGameScene extends DichopticScene {
    constructor() {
        super('SnakeGameScene');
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
        this.reactPauseHandler = (data) => {
            if (
                data?.source === 'react' &&
                this.safetyTimer &&
                !this.countdownActive &&
                !this.isGameOver &&
                !this.gameEnded
            ) {
                this.togglePause();
            }
        };

        EventBus.on('start-snake-game', this.startGameHandler);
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

        // Cell dimensions
        this.cellW = fw / GRID_COLS;
        this.cellH = fh / GRID_ROWS;

        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.platformColor = eyeColors.fellowColor;
        this.ballColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (snake) uses clinical contrast; amblyopic eye (food) always 100%
        this.platformAlpha = this.fellowAlpha;
        this.ballAlpha = 1.0; // Amblyopic eye always 100% per clinical protocol

        // Background fill
        this.add.rectangle(fx + fw / 2, fy + fh / 2, fw, fh, COLORS.BLACK, 1);

        // Grid lines (very subtle)
        const gridGraphics = this.add.graphics();
        gridGraphics.lineStyle(1, COLORS.GRAY, 0.1);
        for (let col = 0; col <= GRID_COLS; col++) {
            const lx = fx + col * this.cellW;
            gridGraphics.lineBetween(lx, fy, lx, fy + fh);
        }
        for (let row = 0; row <= GRID_ROWS; row++) {
            const ly = fy + row * this.cellH;
            gridGraphics.lineBetween(fx, ly, fx + fw, ly);
        }

        // Field border (both eyes)
        GameVisuals.styledBorder(this, fx, fy, fw, fh);

        // Fixation cross (both eyes)
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        GameVisuals.styledCross(this, ccx, ccy, crossSize);

        // Score
        this.score = 0;
        this.level = 1;
        this.nextLevelAt = 5;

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
        pauseBtn.on('pointerup', () => this.togglePause());

        // Snake graphics container
        this.snakeGraphics = this.add.graphics();
        this.foodGraphics = this.add.graphics();

        // Initialize snake: length 3, center, moving right
        const startCol = Math.floor(GRID_COLS / 2) - 1;
        const startRow = Math.floor(GRID_ROWS / 2);
        this.snake = [
            { x: startCol, y: startRow },
            { x: startCol - 1, y: startRow },
            { x: startCol - 2, y: startRow },
        ];
        this.direction = { ...DIR.RIGHT };
        this.nextDirection = { ...DIR.RIGHT };

        // Food
        this.food = null;
        this.totalSpawned = 0;
        this.spawnFood();

        // Food pulse tween (scale-based via a container)
        this.foodPulseScale = 1.0;
        this.foodPulseDir = 1;

        // Move timer — starts frozen, enabled after countdown
        this.moveInterval = MOVE_INTERVALS[this.settings.speed] || 150;
        this.timeSinceLastMove = 0;

        // Input
        this.cursors = this.input.keyboard.createCursorKeys();
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );
        this.wasd = {
            up: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
            down: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
            left: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
            right: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
        };

        // Touch controls (tablet support — only shown when touch device detected)
        this.touchDPad = TouchControls.createDPad(this, this.field);
        // Track per-direction one-shot so isDown doesn't repeatedly fire direction changes
        this._touchDirFired = null;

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

        this.isPaused = true; // freeze during countdown
        this.countdownActive = true;
        this.gameEnded = false;
        this.isGameOver = false;
        this.pauseOverlay = null;

        // Tab blur → auto-pause (named handler for cleanup)
        this.blurHandler = () => {
            if (
                !this.isPaused &&
                !this.countdownActive &&
                !this.isGameOver &&
                !this.gameEnded
            ) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        this.renderSnake();
        this.renderFood();

        // Redraw the snake (fellow eye) whenever the clinical contrast steps.
        this.onFellowAlphaChange((alpha) => {
            this.updateFellowEyeAlpha(alpha);
            this.renderSnake();
        });

        // Countdown before snake starts moving
        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;
        GameVFX.countdown(this, cx, cy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
        });
    }

    shutdown() {
        EventBus.removeListener('start-snake-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update(_time, delta) {
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.isGameOver &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused || this.isGameOver) return;
        if (!this.snake) return;

        // Handle direction input — check opposite against active `this.direction` (not buffered nextDirection)
        // to block 180-degree self-collisions caused by rapid two-key taps within one tick.
        // Touch: use one-shot flag per direction to avoid repeating each frame
        const touchUpJust =
            this.touchDPad?.up?.isDown && this._touchDirFired !== 'up';
        const touchDownJust =
            this.touchDPad?.down?.isDown && this._touchDirFired !== 'down';
        const touchLeftJust =
            this.touchDPad?.left?.isDown && this._touchDirFired !== 'left';
        const touchRightJust =
            this.touchDPad?.right?.isDown && this._touchDirFired !== 'right';
        // Reset fired state when button is released
        if (
            !this.touchDPad?.up?.isDown &&
            !this.touchDPad?.down?.isDown &&
            !this.touchDPad?.left?.isDown &&
            !this.touchDPad?.right?.isDown
        ) {
            this._touchDirFired = null;
        }

        if (
            (Phaser.Input.Keyboard.JustDown(this.cursors.up) ||
                Phaser.Input.Keyboard.JustDown(this.wasd.up) ||
                touchUpJust) &&
            this.direction.y !== 1
        ) {
            this.nextDirection = { ...DIR.UP };
            if (touchUpJust) this._touchDirFired = 'up';
        } else if (
            (Phaser.Input.Keyboard.JustDown(this.cursors.down) ||
                Phaser.Input.Keyboard.JustDown(this.wasd.down) ||
                touchDownJust) &&
            this.direction.y !== -1
        ) {
            this.nextDirection = { ...DIR.DOWN };
            if (touchDownJust) this._touchDirFired = 'down';
        } else if (
            (Phaser.Input.Keyboard.JustDown(this.cursors.left) ||
                Phaser.Input.Keyboard.JustDown(this.wasd.left) ||
                touchLeftJust) &&
            this.direction.x !== 1
        ) {
            this.nextDirection = { ...DIR.LEFT };
            if (touchLeftJust) this._touchDirFired = 'left';
        } else if (
            (Phaser.Input.Keyboard.JustDown(this.cursors.right) ||
                Phaser.Input.Keyboard.JustDown(this.wasd.right) ||
                touchRightJust) &&
            this.direction.x !== -1
        ) {
            this.nextDirection = { ...DIR.RIGHT };
            if (touchRightJust) this._touchDirFired = 'right';
        }

        // Move timer — use while loop to handle frame spikes correctly
        this.timeSinceLastMove += delta;
        while (this.timeSinceLastMove >= this.moveInterval) {
            this.timeSinceLastMove -= this.moveInterval;
            this.moveSnake();
            // Stop processing moves if game ended mid-loop
            if (this.isGameOver) break;
        }

        // Timed food budget: taking too long to visually locate opposite-eye food
        // records a miss trial so fellow contrast adapts fairly during long runs.
        if (!this.isGameOver && this.foodBudgetMs > 0) {
            this.foodElapsedMs = (this.foodElapsedMs || 0) + delta;
            if (this.foodElapsedMs >= this.foodBudgetMs) {
                this.foodElapsedMs = 0;
                this.recordDichopticTrial(false);
            }
        }

        // Food pulse animation
        this.foodPulseScale += this.foodPulseDir * delta * 0.002;
        if (this.foodPulseScale >= 1.2) {
            this.foodPulseScale = 1.2;
            this.foodPulseDir = -1;
        }
        if (this.foodPulseScale <= 0.8) {
            this.foodPulseScale = 0.8;
            this.foodPulseDir = 1;
        }
        this.renderFood();

        // HUD update
        if (this.safetyTimer) {
            const elapsed = this.safetyTimer.getElapsedMs();
            this.emitTimerTick(elapsed);
            if (this.hud) {
                GameVisuals.updateHUD(
                    this.hud,
                    this.level,
                    elapsed,
                    `★ ${this.score}`,
                );
            }
        }
    }

    moveSnake() {
        // Apply next direction
        this.direction = { ...this.nextDirection };

        const head = this.snake[0];
        const newHead = {
            x: head.x + this.direction.x,
            y: head.y + this.direction.y,
        };

        // Wall collision
        if (
            newHead.x < 0 ||
            newHead.x >= GRID_COLS ||
            newHead.y < 0 ||
            newHead.y >= GRID_ROWS
        ) {
            this.isGameOver = true;
            SynthSounds.gameOver();
            GameVFX.screenShake(this, 5, 200);
            this.recordDichopticTrial(false);
            this.endGame();
            return;
        }

        // Self collision
        for (const seg of this.snake) {
            if (seg.x === newHead.x && seg.y === newHead.y) {
                this.isGameOver = true;
                SynthSounds.gameOver();
                GameVFX.screenShake(this, 5, 200);
                this.recordDichopticTrial(false);
                this.endGame();
                return;
            }
        }

        // Build new snake (immutable: prepend head, conditionally drop tail)
        let ate = false;
        if (
            this.food &&
            newHead.x === this.food.x &&
            newHead.y === this.food.y
        ) {
            ate = true;
            this.score++;
            if (this.hud) this.hud.scoreText.setText(`★ ${this.score}`);
            const { x: foodPx, y: foodPy } = this.cellToPixel(
                this.food.x,
                this.food.y,
            );
            SynthSounds.score();
            GameVFX.particleBurst(this, foodPx, foodPy, this.ballColor);
            GameVFX.scorePopup(this, foodPx, foodPy);

            this.recordDichopticTrial(true);

            // Level up every nextLevelAt food
            if (this.score >= this.nextLevelAt) {
                this.level++;
                this.nextLevelAt += 5;
                this.moveInterval = Math.max(40, this.moveInterval * 0.85);
                if (this.hud) this.hud.levelText.setText(`Ур.${this.level}`);
                const cx = this.field.x + this.field.w / 2;
                const cy = this.field.y + this.field.h / 2;
                const flashText = this.add
                    .text(cx, cy, `Уровень ${this.level}!`, {
                        fontSize: '32px',
                        color: '#FFFFFF',
                        fontFamily: 'Arial, sans-serif',
                        fontStyle: 'bold',
                    })
                    .setOrigin(0.5)
                    .setAlpha(0);
                this.tweens.add({
                    targets: flashText,
                    alpha: 1,
                    scaleX: 1.2,
                    scaleY: 1.2,
                    duration: 200,
                    yoyo: true,
                    hold: 1000,
                    onComplete: () => flashText.destroy(),
                });
            }
        }

        const newSnake = ate
            ? [newHead, ...this.snake]
            : [newHead, ...this.snake.slice(0, -1)];

        this.snake = newSnake;

        if (ate) {
            this.spawnFood();
        }

        this.renderSnake();
    }

    spawnFood() {
        // Collect occupied cells
        const occupied = new Set(this.snake.map((seg) => `${seg.x},${seg.y}`));

        // Collect all empty cells
        const empty = [];
        for (let col = 0; col < GRID_COLS; col++) {
            for (let row = 0; row < GRID_ROWS; row++) {
                if (!occupied.has(`${col},${row}`)) {
                    empty.push({ x: col, y: row });
                }
            }
        }

        if (empty.length === 0) {
            // Snake fills the entire board — player wins
            this.isGameOver = true;
            this.endGame();
            return;
        }

        const idx = Phaser.Math.Between(0, empty.length - 1);
        this.food = empty[idx];
        this.totalSpawned++;
        this.foodPulseScale = 1.0;
        this.foodPulseDir = 1;
        const head = this.snake?.[0];
        const manhattan = head
            ? Math.abs(this.food.x - head.x) + Math.abs(this.food.y - head.y)
            : 12;
        this.foodElapsedMs = 0;
        this.foodBudgetMs = Math.max(
            7000,
            (manhattan + 8) * (this.moveInterval || 150) * 2,
        );
    }

    cellToPixel(col, row) {
        return {
            x: this.field.x + col * this.cellW + this.cellW / 2,
            y: this.field.y + row * this.cellH + this.cellH / 2,
        };
    }

    renderSnake() {
        if (!this.snakeGraphics) return;
        this.snakeGraphics.clear();

        const pad = 2;
        const w = this.cellW - pad * 2;
        const h = this.cellH - pad * 2;

        this.snake.forEach((seg, index) => {
            const { x: px, y: py } = this.cellToPixel(seg.x, seg.y);
            if (index === 0) {
                // Head — outer glow layer
                this.snakeGraphics.fillStyle(
                    this.platformColor,
                    this.platformAlpha * 0.15,
                );
                this.snakeGraphics.fillRect(
                    px - w / 2 - 3,
                    py - h / 2 - 3,
                    w + 6,
                    h + 6,
                );
                // Head — core capped at clinical fellowAlpha (never >1x fellowAlpha)
                this.snakeGraphics.fillStyle(
                    this.platformColor,
                    this.platformAlpha,
                );
                this.snakeGraphics.fillRect(px - w / 2, py - h / 2, w, h);
                // Head highlight strip (same fellowAlpha ceiling)
                this.snakeGraphics.fillStyle(
                    this.platformColor,
                    this.platformAlpha,
                );
                this.snakeGraphics.fillRect(
                    px - w / 2 + 2,
                    py - h / 2 + 2,
                    w - 4,
                    2,
                );
            } else {
                // Body — subtle outer glow
                this.snakeGraphics.fillStyle(
                    this.platformColor,
                    this.platformAlpha * 0.08,
                );
                this.snakeGraphics.fillRect(
                    px - w / 2 - 2,
                    py - h / 2 - 2,
                    w + 4,
                    h + 4,
                );
                // Body fill
                this.snakeGraphics.fillStyle(
                    this.platformColor,
                    this.platformAlpha,
                );
                this.snakeGraphics.fillRect(px - w / 2, py - h / 2, w, h);
            }
        });
    }

    renderFood() {
        if (!this.foodGraphics || !this.food) return;
        this.foodGraphics.clear();

        const { x: px, y: py } = this.cellToPixel(this.food.x, this.food.y);
        const radius =
            (Math.min(this.cellW, this.cellH) / 2 - 2) * this.foodPulseScale;

        // Outer glow layers
        this.foodGraphics.fillStyle(this.ballColor, this.ballAlpha * 0.06);
        this.foodGraphics.fillCircle(px, py, radius * 2.0);
        this.foodGraphics.fillStyle(this.ballColor, this.ballAlpha * 0.1);
        this.foodGraphics.fillCircle(px, py, radius * 1.5);
        this.foodGraphics.fillStyle(this.ballColor, this.ballAlpha * 0.14);
        this.foodGraphics.fillCircle(px, py, radius * 1.2);
        // Core
        this.foodGraphics.fillStyle(this.ballColor, this.ballAlpha);
        this.foodGraphics.fillCircle(px, py, radius);
        // Inner highlight
        this.foodGraphics.fillStyle(
            this.ballColor,
            Math.min(this.ballAlpha * 1.3, 1),
        );
        this.foodGraphics.fillCircle(px, py, radius * 0.4);
    }

    updateFellowEyeAlpha(alpha) {
        // Update snake (fellow eye) alpha — food (amblyopic eye) stays at 1.0
        this.platformAlpha = alpha;
    }

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
        } else {
            this.safetyTimer.resume();
            this.input.setDefaultCursor('none');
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

    endGame() {
        if (this.gameEnded) return;
        this.gameEnded = true;
        this.isGameOver = true;

        if (this.safetyTimer) this.safetyTimer.stop();

        // total_spawned = food eaten + 1 (the uneaten food when game ends counts as 1 miss)
        const totalSpawned = this.score + 1;

        const result = {
            game: 'snake',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer ? this.safetyTimer.getElapsedMs() : 0) / 1000,
            ),
            caught: this.score,
            total_spawned: totalSpawned,
            hit_rate: Math.round((this.score / totalSpawned) * 100) / 100,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            level: this.level,
            fellow_contrast_start: this.getDichopticStats().fellowContrastStart,
            fellow_contrast_end: this.getDichopticStats().fellowContrastEnd,
            window_accuracy: this.getDichopticStats().accuracy,
            total_trials: this.getDichopticStats().totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }
}
