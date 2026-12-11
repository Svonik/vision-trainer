// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { EventBus } from '../EventBus';
import { drawBird, drawPipe } from '../vfx/DichopticShapes';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const SCROLL_SPEEDS = { slow: 100, normal: 150, fast: 200, pro: 260 };
const GRAVITY = 400; // px/s²
const FLAP_IMPULSE = -200; // px/s (upward)
const PIPE_SPAWN_INTERVAL = 2500; // ms
const GAP_RATIO = 0.4; // 40% of field height
const MIN_GAP_RATIO = 0.25; // floor at 25% of field height
const MAX_LIVES = 3;
const INVULNERABLE_MS = 1500;

export function computeNextGapSize(
    currentGap: number,
    fieldHeight: number,
): number {
    return Math.max(fieldHeight * MIN_GAP_RATIO, currentGap * 0.97);
}

export default class FlappyGameScene extends DichopticScene {
    constructor() {
        super('FlappyGameScene');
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
                !this.gameOver &&
                !this.gameEnded
            ) {
                this.togglePause(data);
            }
        };

        EventBus.on('start-flappy-game', this.startGameHandler);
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
        // Bird → fellowColor (one eye), Pipes → amblyopicColor (other eye)
        this.birdColor = eyeColors.fellowColor;
        this.pipeColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (bird) uses clinical contrast; amblyopic eye (pipes) always 100%
        this.birdAlpha = this.fellowAlpha;
        this.pipeAlpha = 1.0; // Amblyopic eye always 100% per clinical protocol
        this.onFellowAlphaChange((alpha) => {
            this.birdAlpha = alpha;
        });

        this.scrollSpeed = SCROLL_SPEEDS[this.settings.speed] || 150;
        this.score = 0;
        this.lives = MAX_LIVES;
        this.invulnerableUntilMs = 0;
        this.totalSpawned = 0;
        this.isPaused = false;
        this.pauseOverlay = null;
        this.gameOver = false;
        this.gameEnded = false;
        this.level = 1;
        this.pipesForNextLevel = 5;
        this.gapSize = fh * GAP_RATIO;

        // Background (BLACK — both eyes)
        this.add.rectangle(fx + fw / 2, fy + fh / 2, fw, fh, COLORS.BLACK);

        // Field border (GRAY — both eyes)
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        this.drawBinocularFusionFrame(this.field);

        // Fixation cross (both eyes)
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        GameVisuals.styledCross(this, ccx, ccy, crossSize);

        // Ground line & scrolling horizon depth ticks (GRAY — both eyes)
        this.groundY = fy + fh - 4;
        this.groundLine = this.add.rectangle(
            fx + fw / 2,
            this.groundY,
            fw,
            2,
            COLORS.GRAY,
        );
        this.horizonTickOffset = 0;
        this.horizonTicksGraphics = this.add.graphics();
        this.drawHorizonTicks();

        // Bird (fellowColor — Container applies fellowAlpha cleanly without double-compositing)
        const birdRadius = Math.round(fw * 0.03);
        const birdX = fx + fw * 0.25;
        const birdStartY = fy + fh / 2;
        this.bird = { x: birdX, y: birdStartY, vy: 0, radius: birdRadius };
        this.wingPhase = 0;
        this.flapBoostMs = 0;
        this.birdVisual = this.add.container(birdX, birdStartY);
        this.birdShapeGfx = this.add.graphics();
        this.birdVisual.add(this.birdShapeGfx);
        this.drawBirdVisual();
        this.setFellowEyeTargets(this.birdVisual);

        // HUD
        this.hud = GameVisuals.createHUD(this, this.field, MAX_LIVES);

        // Pause button
        const pauseBtn = this.add
            .text(fx + 10, fy + fh - 20, t('game.pause'), {
                fontSize: '14px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setInteractive({ useHandCursor: true });
        pauseBtn.on('pointerup', (pointer) => {
            pointer?.event?.stopPropagation?.();
            if (!this.countdownActive && !this.gameOver && !this.gameEnded) {
                this.togglePause();
            }
        });

        // Pipe container
        this.pipes = [];
        this.pipeGraphics = [];
        this.pipeSpawnElapsedMs = 0;
        this.resumeGraceUntil = 0;

        // Input: click / tap — guard against pause click-through
        this.input.on('pointerup', () => {
            if (
                this.isPaused ||
                this.gameOver ||
                this.time.now < this.resumeGraceUntil
            )
                return;
            this.flap();
        });

        // Input: Space / ArrowUp
        this.spaceKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE,
        );
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );
        this.upKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.UP,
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

        // Tab blur → auto-pause (store reference for cleanup)
        this.blurHandler = () => {
            if (
                !this.isPaused &&
                !this.countdownActive &&
                !this.gameOver &&
                !this.gameEnded
            ) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Pause gameplay until countdown finishes
        this.isPaused = true;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive()) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.pipeSpawnElapsedMs = 0;
        });
    }

    shutdown() {
        EventBus.removeListener('start-flappy-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    updateFellowEyeAlpha(alpha) {
        this.birdAlpha = alpha;
        if (this.birdVisual) {
            this.birdVisual.setAlpha?.(alpha);
        }
    }

    drawBirdVisual() {
        if (!this.birdShapeGfx || !this.bird) return;
        this.birdShapeGfx.clear();
        const tiltRad = Phaser.Math.Clamp(
            (this.bird.vy || 0) / 500,
            -0.45,
            0.55,
        );
        drawBird(this.birdShapeGfx, 0, 0, this.bird.radius, this.birdColor, 1, {
            wingPhase: this.wingPhase ?? 0,
            tiltRad,
        });
    }

    drawHorizonTicks() {
        if (!this.horizonTicksGraphics || !this.field) return;
        const g = this.horizonTicksGraphics;
        g.clear();
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const spacing = 48;
        const offset = this.horizonTickOffset ?? 0;
        const ceilingY = fy + 2;
        const groundY = this.groundY ?? fy + fh - 4;
        g.lineStyle(2, COLORS.GRAY, 0.35);
        g.lineBetween(fx, ceilingY, fx + fw, ceilingY);
        for (let x = fx + spacing - offset; x < fx + fw; x += spacing) {
            g.lineBetween(x, ceilingY, x, ceilingY + 8);
            g.lineBetween(x, groundY - 8, x, groundY);
        }
    }

    update(time, delta) {
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.gameOver &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused || this.gameOver || this.gameEnded) return;
        if (!this.bird) return;

        const dt = delta / 1000;

        // Space / ArrowUp to flap
        if (
            (this.spaceKey && Phaser.Input.Keyboard.JustDown(this.spaceKey)) ||
            (this.upKey && Phaser.Input.Keyboard.JustDown(this.upKey))
        ) {
            this.flap();
        }

        // Bird physics
        this.bird = { ...this.bird, vy: this.bird.vy + GRAVITY * dt };
        const newY = this.bird.y + this.bird.vy * dt;
        this.bird = { ...this.bird, y: newY };
        if (this.birdVisual) {
            this.birdVisual.x = this.bird.x;
            this.birdVisual.y = this.bird.y;
        }

        // Boundary: ceiling collision
        const ceilY = this.field.y + this.bird.radius;
        if (this.bird.y < ceilY) {
            this.bird = { ...this.bird, y: ceilY, vy: 0 };
            if (this.birdVisual) this.birdVisual.y = this.bird.y;
        }

        // Boundary: ground collision
        const groundHitY = this.groundY - this.bird.radius;
        if (this.bird.y >= groundHitY) {
            this.bird = { ...this.bird, y: groundHitY };
            if (this.birdVisual) this.birdVisual.y = this.bird.y;
            this.loseLife(time);
            return;
        }

        // Animate wing beat (accelerates briefly after flap) & velocity tilt
        const wingSpeed = (this.flapBoostMs ?? 0) > 0 ? 18 : 7;
        if (this.flapBoostMs > 0) {
            this.flapBoostMs = Math.max(0, this.flapBoostMs - delta);
        }
        this.wingPhase = (this.wingPhase ?? 0) + dt * wingSpeed;
        this.drawBirdVisual();

        if (this.birdVisual) {
            this.birdVisual.visible =
                time >= this.invulnerableUntilMs ||
                Math.floor(time / 120) % 2 === 0;
        }

        // Spawn pipes using delta-accumulated timer (pauses cleanly with gameplay)
        this.pipeSpawnElapsedMs += delta;
        if (this.pipeSpawnElapsedMs >= PIPE_SPAWN_INTERVAL) {
            this.spawnPipe();
            this.pipeSpawnElapsedMs -= PIPE_SPAWN_INTERVAL;
        }

        // Scroll horizon depth ticks (binocular fusion anchors)
        const moveAmount = this.scrollSpeed * dt;
        this.horizonTickOffset =
            ((this.horizonTickOffset ?? 0) + moveAmount) % 48;
        this.drawHorizonTicks();

        // Move pipes and check collisions
        const pipeWidth = this.field.w * 0.1;
        const toRemove = [];

        for (let i = 0; i < this.pipes.length; i++) {
            const pipe = this.pipes[i];
            const updatedPipe = { ...pipe, x: pipe.x - moveAmount };
            this.pipes[i] = updatedPipe;

            const [topGfx, botGfx] = this.pipeGraphics[i];
            topGfx.x = updatedPipe.x;
            botGfx.x = updatedPipe.x;

            // Score: bird passed the right edge of pipe
            if (
                !updatedPipe.scored &&
                updatedPipe.x + pipeWidth / 2 < this.bird.x - this.bird.radius
            ) {
                this.pipes[i] = { ...updatedPipe, scored: true };
                this.score++;
                if (this.hud) this.hud.scoreText.setText(`★ ${this.score}`);
                SynthSounds.score();
                GameVFX.scorePopup(this, this.bird.x, this.bird.y);

                const cleanPass =
                    Math.abs(this.bird.y - updatedPipe.gapCenterY) <=
                    updatedPipe.gapHeight * 0.42;
                if (cleanPass) {
                    GameVFX.channelFlash(
                        this,
                        updatedPipe.x,
                        updatedPipe.gapCenterY,
                        Math.max(20, this.bird.radius * 1.4),
                        this.pipeColor,
                        0.75,
                        160,
                    );
                }
                this.recordDichopticTrial(cleanPass);

                // Level up every pipesForNextLevel pipes
                if (this.score >= this.pipesForNextLevel) {
                    this.level++;
                    this.pipesForNextLevel += 5;
                    this.scrollSpeed *= 1.1;
                    this.gapSize = computeNextGapSize(
                        this.gapSize,
                        this.field.h,
                    );
                    if (this.hud)
                        this.hud.levelText.setText(`Ур.${this.level}`);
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

            // Collision detection (AABB vs circle)
            if (
                time >= this.invulnerableUntilMs &&
                this.checkBirdPipeCollision(this.bird, updatedPipe, pipeWidth)
            ) {
                this.loseLife(time);
                return;
            }

            // Remove pipes that scrolled fully off-screen
            if (updatedPipe.x + pipeWidth / 2 < this.field.x) {
                toRemove.push(i);
            }
        }

        // Remove off-screen pipes (reverse order to keep indices stable)
        for (let i = toRemove.length - 1; i >= 0; i--) {
            const idx = toRemove[i];
            this.pipeGraphics[idx][0].destroy();
            this.pipeGraphics[idx][1].destroy();
            this.pipes.splice(idx, 1);
            this.pipeGraphics.splice(idx, 1);
        }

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
                    this.lives,
                );
            }
        }
    }

    flap() {
        if (!this.bird) return;
        this.bird = { ...this.bird, vy: FLAP_IMPULSE };
        this.flapBoostMs = 260;
        SynthSounds.launch();
    }

    spawnPipe() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const pipeWidth = fw * 0.1;
        const gapHeight =
            this.gapSize !== undefined ? this.gapSize : fh * GAP_RATIO;
        const groundLineThickness = 6;
        const usableFh = fh - groundLineThickness;

        // Random gap center within bounds (keep some margin)
        const margin = gapHeight * 0.5 + 20;
        const minCenter = fy + margin;
        const maxCenter = fy + usableFh - margin;
        const gapCenterY = Phaser.Math.Between(
            Math.round(minCenter),
            Math.round(maxCenter),
        );

        const topH = gapCenterY - gapHeight / 2 - fy;
        const botY = gapCenterY + gapHeight / 2;
        const botH = fy + usableFh - botY;
        const startX = fx + fw + pipeWidth / 2;

        // Top & bottom flanged spatial-frequency pipes (amblyopic eye at 100%)
        const topGfx = this.add.graphics();
        topGfx.x = startX;
        drawPipe(
            topGfx,
            -pipeWidth / 2,
            fy,
            pipeWidth,
            topH,
            this.pipeColor,
            this.pipeAlpha ?? 1.0,
            'bottom',
        );

        const botGfx = this.add.graphics();
        botGfx.x = startX;
        drawPipe(
            botGfx,
            -pipeWidth / 2,
            botY,
            pipeWidth,
            botH,
            this.pipeColor,
            this.pipeAlpha ?? 1.0,
            'top',
        );

        this.pipes.push({
            x: startX,
            gapCenterY,
            gapHeight,
            topH,
            botY,
            botH,
            scored: false,
        });
        this.pipeGraphics.push([topGfx, botGfx]);
        this.totalSpawned++;
    }

    checkBirdPipeCollision(bird, pipe, pipeWidth) {
        const halfPW = pipeWidth / 2;
        const r = bird.radius;

        const bLeft = bird.x - r;
        const bRight = bird.x + r;
        const pLeft = pipe.x - halfPW;
        const pRight = pipe.x + halfPW;

        // No horizontal overlap → no collision
        if (bRight < pLeft || bLeft > pRight) return false;

        // Horizontal overlap — check vertical gap
        const gapTop = pipe.gapCenterY - pipe.gapHeight / 2;
        const gapBot = pipe.gapCenterY + pipe.gapHeight / 2;

        // Bird circle intersects top pipe or bottom pipe
        const bTop = bird.y - r;
        const bBot = bird.y + r;

        if (bTop < gapTop || bBot > gapBot) return true;

        return false;
    }

    loseLife(time) {
        this.lives--;
        SynthSounds.miss();
        GameVFX.particleBurst(
            this,
            this.bird.x,
            this.bird.y,
            this.birdColor,
            8,
            this.fellowAlpha,
        );
        GameVFX.channelFlash(
            this,
            this.bird.x,
            this.bird.y,
            Math.max(18, this.bird.radius * 1.6),
            this.birdColor,
            this.fellowAlpha,
            180,
        );
        GameVFX.screenShake(this, 4, 150);
        this.recordDichopticTrial(false);

        if (this.lives <= 0) {
            this.triggerGameOver();
            return;
        }

        const resetY = this.field.y + this.field.h / 2;
        this.bird = { ...this.bird, y: resetY, vy: 0 };
        if (this.birdVisual) this.birdVisual.y = resetY;
        this.invulnerableUntilMs = time + INVULNERABLE_MS;
    }

    triggerGameOver() {
        if (this.gameOver) return;
        this.gameOver = true;
        if (this.birdVisual) {
            this.tweens?.killTweensOf?.(this.birdVisual);
            this.birdVisual.visible = true;
        }
        SynthSounds.gameOver();
        GameVFX.screenShake(this);

        this.time.delayedCall(300, () => {
            this.endGame();
        });
    }

    togglePause(payload?) {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer?.pause();
            this.input.setDefaultCursor('default');
            if (this.shouldOpenPhaserPauseMenu(payload)) {
                this.showPauseMenu();
            }
        } else {
            this.resumeGraceUntil = this.time.now + 80;
            this.safetyTimer?.resume();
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
        bg.on('pointerup', (pointer) => {
            pointer?.event?.stopPropagation?.();
        });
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

        if (this.safetyTimer) this.safetyTimer.stop();
        const stats = this.getDichopticStats();

        const result = {
            game: 'flappy',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.score,
            total_spawned: this.totalSpawned,
            hit_rate:
                this.totalSpawned > 0
                    ? Math.round((this.score / this.totalSpawned) * 100) / 100
                    : 0,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            completed: false,
            level: this.level,
            fellow_contrast_start: stats.fellowContrastStart,
            fellow_contrast_end: stats.fellowContrastEnd,
            window_accuracy: stats.accuracy,
            total_trials: stats.totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }
}
