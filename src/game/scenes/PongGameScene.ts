// @ts-nocheck

import {
    COLORS,
    GAME,
    PLATFORM_CONTROL_SMOOTHING,
    PLATFORM_KEYBOARD_SPEED,
    PLATFORM_POINTER_SENSITIVITY,
} from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { EventBus } from '../EventBus';
import { pointerDragToVelocity, stepControl } from '../relativeControl';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const BALL_SPEEDS = { slow: 180, normal: 260, fast: 360, pro: 460 };
const AI_TRACKING = { slow: 0.4, normal: 0.6, fast: 0.8, pro: 0.95 };
const WINNING_SCORE = 11;
const BALL_SPEED_INCREMENT = 8;

// Paddle dimensions: 3% field width × 20% field height
const PADDLE_W_RATIO = 0.03;
const PADDLE_H_RATIO = 0.2;
const PADDLE_EDGE_RATIO = 0.05;

export default class PongGameScene extends DichopticScene {
    constructor() {
        super('PongGameScene');
    }

    preload() {
        this.load.image('ball', 'assets/sprites/ball.png');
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
                this.physics.resume();
                if (this.pauseOverlay) {
                    this.pauseOverlay.forEach((el) => el.destroy());
                    this.pauseOverlay = null;
                }
                if (this.pendingServe && !this.ballActive && !this.gameEnded) {
                    this.pendingServe = false;
                    this.serveBall();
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
                this.togglePause();
            }
        };

        EventBus.on('start-pong-game', this.startGameHandler);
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

        // Dichoptic color assignment:
        // Left paddle (player) → platformColor (fellow eye)
        // Right paddle (AI)    → ballColor (amblyopic eye)
        // Ball                 → ballColor (amblyopic eye) — requires binocular integration
        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.platformColor = eyeColors.fellowColor;
        this.ballColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (platform) uses clinical contrast; amblyopic eye (ball) always 100%
        this.platformAlpha = this.fellowAlpha;
        this.ballAlpha = 1.0;

        this.level = 1;
        this.playerScore = 0;
        this.aiScore = 0;
        this.totalPlayerScore = 0;
        this.totalAiScore = 0;
        this.volleyCount = 0;
        this.ballSpeed = BALL_SPEEDS[this.settings.speed] || 260;
        this.aiTracking = AI_TRACKING[this.settings.speed] || 0.6;
        this.isPaused = true; // freeze during countdown
        this.countdownActive = true;
        this.gameEnded = false;
        this.pauseOverlay = null;
        this.ballActive = false;
        this.pendingServe = false;

        this.buildField();
        this.buildPaddles();
        this.buildBall();
        this.buildUI();
        this.buildInput();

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
                    this.physics.pause();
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

        // Tab blur → auto-pause (named handler for cleanup)
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        this.trailFrameCounter = 0;

        // Countdown before first serve
        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;
        GameVFX.countdown(this, cx, cy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            // Launch the ball after a short delay post-countdown
            this.pendingServe = true;
            this.time.delayedCall(400, () => {
                if (!this.isPaused && !this.gameEnded && this.pendingServe) {
                    this.pendingServe = false;
                    this.serveBall();
                }
            });
        });
    }

    buildField() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;

        // Border (both eyes — gray)
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        GameVisuals.styledBorder(this, fx, fy, fw, fh);

        // Center dashed line (both eyes — gray, with subtle glow)
        const dashCount = 15;
        const dashH = (fh / dashCount) * 0.5;
        for (let i = 0; i < dashCount; i++) {
            const dy = fy + (fh / dashCount) * i + dashH / 2;
            // Glow layer
            this.add.rectangle(ccx, dy, 4, dashH + 2, COLORS.GRAY, 0.08);
            // Main dash
            this.add.rectangle(ccx, dy, 2, dashH, COLORS.GRAY, 0.5);
        }

        // Fixation cross (both eyes)
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        GameVisuals.styledCross(this, ccx, ccy, crossSize);
    }

    buildPaddles() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const pw = fw * PADDLE_W_RATIO;
        const ph = fh * PADDLE_H_RATIO;
        const ccy = fy + fh / 2;
        const edgeOffset = fw * PADDLE_EDGE_RATIO;
        this.paddleW = pw;
        this.paddleH = ph;

        // Vertical anaglyph rectangles keep exact AABB alignment and pure hex colors
        const lx = fx + edgeOffset + pw / 2;
        this.playerPaddle = this.add.rectangle(
            lx,
            ccy,
            pw,
            ph,
            this.platformColor,
            1,
        );
        this.physics.add.existing(this.playerPaddle, false);
        this.playerPaddle.body.setImmovable(true);
        this.setFellowEyeTargets(this.playerPaddle);

        const rx = fx + fw - edgeOffset - pw / 2;
        this.aiPaddle = this.add.rectangle(
            rx,
            ccy,
            pw,
            ph,
            this.ballColor,
            this.ballAlpha,
        );
        this.physics.add.existing(this.aiPaddle, false);
        this.aiPaddle.body.setImmovable(true);
    }

    buildBall() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const ballR = fw * 0.015;
        this.ballR = ballR;
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        const useBallSprite = this.textures.exists('ball');

        // Ball — ballColor (amblyopic eye only) — sprite IS the visual, with physics circle
        if (useBallSprite) {
            this.ball = this.add.image(ccx, ccy, 'ball');
            this.applyAnaglyphTint(this.ball, 'ball', this.ballColor);
            this.ball.setAlpha(this.ballAlpha);
            const ballScale = (ballR * 2) / this.ball.width;
            this.ball.setScale(ballScale);
        } else {
            this.ball = this.add.circle(
                ccx,
                ccy,
                ballR,
                this.ballColor,
                this.ballAlpha,
            );
        }
        this.physics.add.existing(this.ball);
        this.ball.body.setCircle(useBallSprite ? this.ball.width / 2 : ballR);
        this.ball.body.setCollideWorldBounds(false);

        // Colliders
        this.physics.add.collider(
            this.ball,
            this.playerPaddle,
            this.onBallHitPlayer,
            null,
            this,
        );
        this.physics.add.collider(
            this.ball,
            this.aiPaddle,
            this.onBallHitAI,
            null,
            this,
        );
    }

    buildUI() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const ccx = fx + fw / 2;
        const scoreY = fy + 20;

        this.playerScoreText = this.add
            .text(ccx - 60, scoreY, '0', {
                fontSize: '28px',
                color: '#808080',
                fontFamily: '"JetBrains Mono", "Courier New", monospace',
            })
            .setOrigin(0.5, 0);

        this.aiScoreText = this.add
            .text(ccx + 60, scoreY, '0', {
                fontSize: '28px',
                color: '#808080',
                fontFamily: '"JetBrains Mono", "Courier New", monospace',
            })
            .setOrigin(0.5, 0);

        this.hud = GameVisuals.createHUD(this, this.field);

        const pauseBtn = this.add
            .text(fx + 10, fy + fh - 20, t('game.pause'), {
                fontSize: '14px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setInteractive({ useHandCursor: true });
        pauseBtn.on('pointerup', () => this.togglePause());

        this.serveHint = this.add
            .text(ccx, fy + fh / 2 + 50, t('pong.serveHint') || 'Подача…', {
                fontSize: '13px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0.5);
    }

    buildInput() {
        this.cursors = this.input.keyboard.createCursorKeys();
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );

        // Relative vertical pointer control (velocity-integrated delta — no proprioception bypass)
        this.paddleVY = 0;
        this.pointerDragDY = 0;
        this.lastPointerY = null;
        this.input.on('pointermove', (pointer) => {
            if (this.isPaused) return;
            if (this.lastPointerY !== null) {
                this.pointerDragDY += pointer.y - this.lastPointerY;
            }
            this.lastPointerY = pointer.y;
        });
    }

    serveBall() {
        if (this.isPaused || this.gameEnded) return; // guard: don't serve during pause
        this.pendingServe = false;

        if (this.serveHint) {
            this.serveHint.destroy();
            this.serveHint = null;
        }

        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        this.ball.x = fx + fw / 2;
        this.ball.y = fy + fh / 2;
        this.ball.body.setVelocity(0, 0);

        // Random horizontal direction, non-extreme vertical angle
        const dirX = Math.random() < 0.5 ? 1 : -1;
        const angleDeg = Phaser.Math.Between(-30, 30);
        const rad = angleDeg * (Math.PI / 180);
        this.ball.body.setVelocity(
            dirX * Math.cos(rad) * this.ballSpeed,
            Math.sin(rad) * this.ballSpeed,
        );
        this.volleyCount = 0;
        this.ballActive = true;
    }

    onBallHitPlayer(ball, paddle) {
        this.volleyCount++;
        const currentSpeed =
            this.ballSpeed + this.volleyCount * BALL_SPEED_INCREMENT;
        const hitFraction = (ball.y - paddle.y) / (this.paddleH / 2);
        const angleDeg = Phaser.Math.Clamp(hitFraction * 60, -60, 60);
        const rad = angleDeg * (Math.PI / 180);
        ball.body.setVelocity(
            Math.abs(Math.cos(rad) * currentSpeed),
            Math.sin(rad) * currentSpeed,
        );
        SynthSounds.tick();
    }

    onBallHitAI(ball, paddle) {
        this.volleyCount++;
        const currentSpeed =
            this.ballSpeed + this.volleyCount * BALL_SPEED_INCREMENT;
        const hitFraction = (ball.y - paddle.y) / (this.paddleH / 2);
        const angleDeg = Phaser.Math.Clamp(hitFraction * 60, -60, 60);
        const rad = angleDeg * (Math.PI / 180);
        ball.body.setVelocity(
            -Math.abs(Math.cos(rad) * currentSpeed),
            Math.sin(rad) * currentSpeed,
        );
        SynthSounds.tick();
    }

    updateAI(delta) {
        if (!this.aiPaddle || !this.ball) return;
        const { y: fy, h: fh } = this.field;
        const ph = this.paddleH;
        const lerp = this.aiTracking;
        const targetY = this.ball.y;
        const newY = Phaser.Math.Linear(
            this.aiPaddle.y,
            targetY,
            lerp * (delta / 1000) * 6,
        );
        this.aiPaddle.y = Phaser.Math.Clamp(
            newY,
            fy + ph / 2,
            fy + fh - ph / 2,
        );
        this.aiPaddle.body.reset(this.aiPaddle.x, this.aiPaddle.y);
    }

    checkBallOutOfBounds() {
        if (!this.ballActive) return;
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const r = this.ballR;

        // Top / bottom wall bounce (gray border)
        if (this.ball.y - r <= fy) {
            this.ball.body.setVelocityY(Math.abs(this.ball.body.velocity.y));
        }
        if (this.ball.y + r >= fy + fh) {
            this.ball.body.setVelocityY(-Math.abs(this.ball.body.velocity.y));
        }

        // Left edge → AI scores
        if (this.ball.x - r <= fx) {
            this.ballActive = false;
            this.aiScore++;
            this.totalAiScore++;
            SynthSounds.miss();
            this.aiScoreText.setText(String(this.aiScore));
            this.recordDichopticTrial(false);
            this.checkWinCondition();
            return;
        }

        // Right edge → Player scores
        if (this.ball.x + r >= fx + fw) {
            this.ballActive = false;
            this.playerScore++;
            this.totalPlayerScore++;
            SynthSounds.score();
            this.playerScoreText.setText(String(this.playerScore));
            this.recordDichopticTrial(true);
            this.checkWinCondition();
        }
    }

    checkWinCondition() {
        if (this.playerScore >= WINNING_SCORE) {
            this.nextLevel();
            return;
        }
        if (this.aiScore >= WINNING_SCORE) {
            this.endGame();
            return;
        }
        // Re-serve after short delay, guarded against pause
        this.ball.body.setVelocity(0, 0);
        this.ball.x = this.field.x + this.field.w / 2;
        this.ball.y = this.field.y + this.field.h / 2;
        this.pendingServe = true;
        this.time.delayedCall(1000, () => {
            if (!this.isPaused && !this.gameEnded && this.pendingServe) {
                this.pendingServe = false;
                this.serveBall();
            }
        });
    }

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.physics.pause();
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
        } else {
            this.paddleVY = 0;
            this.pointerDragDY = 0;
            this.lastPointerY = null;
            this.physics.resume();
            this.safetyTimer.resume();
            this.input.setDefaultCursor('none');
            if (this.pauseOverlay) {
                this.pauseOverlay.forEach((el) => el.destroy());
                this.pauseOverlay = null;
            }
            if (this.pendingServe && !this.ballActive && !this.gameEnded) {
                this.pendingServe = false;
                this.serveBall();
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

    update(_time, delta) {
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
        if (this.isPaused) return;
        if (!this.playerPaddle) return;

        // Relative velocity-integrated vertical movement for player paddle
        const ph = this.paddleH;
        const { y: fy, h: fh } = this.field;
        let commandVy = 0;
        if (this.cursors.up.isDown) {
            commandVy = -PLATFORM_KEYBOARD_SPEED;
        } else if (this.cursors.down.isDown) {
            commandVy = PLATFORM_KEYBOARD_SPEED;
        } else {
            commandVy = pointerDragToVelocity(
                this.pointerDragDY,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }
        this.pointerDragDY = 0;
        const nextControl = stepControl(
            { x: this.playerPaddle.y, vx: this.paddleVY },
            commandVy,
            {
                minX: fy + ph / 2,
                maxX: fy + fh - ph / 2,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        this.playerPaddle.y = nextControl.x;
        this.paddleVY = nextControl.vx;
        this.playerPaddle.body.reset(this.playerPaddle.x, this.playerPaddle.y);

        // AI update
        this.updateAI(delta);

        // Ball boundary checks (walls + scoring)
        this.checkBallOutOfBounds();

        // Ball trail every 3rd frame
        if (this.ball && this.ballActive) {
            this.trailFrameCounter = (this.trailFrameCounter || 0) + 1;
            if (this.trailFrameCounter % 3 === 0) {
                GameVFX.addTrailDot(
                    this,
                    this.ball.x,
                    this.ball.y,
                    this.ballColor,
                    2,
                );
            }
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
                    `${this.playerScore} : ${this.aiScore}`,
                );
            }
        }
    }

    nextLevel() {
        this.level++;
        this.isPaused = true;
        this.physics.pause();
        this.ballActive = false;
        this.ball.body.setVelocity(0, 0);

        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;

        const levelText = this.add
            .text(cx, cy, `Уровень ${this.level}!`, {
                fontSize: '36px',
                color: '#FFFFFF',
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
                if (!this.scene.isActive() || this.gameEnded) return;
                this.physics.resume();
                this.isPaused = false;
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.playerScore = 0;
        this.aiScore = 0;
        this.playerScoreText.setText('0');
        this.aiScoreText.setText('0');
        this.ballSpeed += 30;
        this.aiTracking = Math.min(0.99, this.aiTracking + 0.03);
        this.pendingServe = true;
        this.time.delayedCall(400, () => {
            if (!this.isPaused && !this.gameEnded && this.pendingServe) {
                this.pendingServe = false;
                this.serveBall();
            }
        });
    }

    endGame() {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer?.stop();
        SynthSounds.gameOver();

        const total = this.totalPlayerScore + this.totalAiScore;
        const stats = this.getDichopticStats();
        const result = {
            game: 'pong',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.totalPlayerScore,
            total_spawned: total,
            hit_rate:
                total > 0
                    ? Math.round((this.totalPlayerScore / total) * 100) / 100
                    : 0,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            player_score: this.totalPlayerScore,
            ai_score: this.totalAiScore,
            level: this.level,
            completed: false,
            fellow_contrast_start: stats.fellowContrastStart,
            fellow_contrast_end: stats.fellowContrastEnd,
            window_accuracy: stats.accuracy,
            total_trials: stats.totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }

    shutdown() {
        EventBus.removeListener('start-pong-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }
}
