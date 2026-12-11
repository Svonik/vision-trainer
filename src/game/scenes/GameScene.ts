// @ts-nocheck

import {
    COLORS,
    GAME,
    PLATFORM_CONTROL_SMOOTHING,
    PLATFORM_KEYBOARD_SPEED,
    PLATFORM_POINTER_SENSITIVITY,
    SPEEDS,
} from '../../modules/constants';
import {
    createGameSettings,
    createSessionResult,
} from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { EventBus } from '../EventBus';
import { pointerDragToVelocity, stepControl } from '../relativeControl';
import {
    drawBasketCatcher,
    drawSpikyHazard,
    drawStarGem,
} from '../vfx/DichopticShapes';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

/**
 * Spatial target scale factor across levels: tightens from 1.0 at Level 1
 * down to a 0.72 floor so acuity demand grows alongside fall speed.
 */
export function computeTargetScaleForLevel(level: number): number {
    return Math.max(0.72, 1 - (level - 1) * 0.05);
}

/**
 * Hazards unlock from Level 3 onward at a 25% spawn probability.
 */
export function shouldSpawnHazard(level: number, roll: number): boolean {
    return level >= 3 && roll < 0.25;
}

export default class GameScene extends DichopticScene {
    constructor() {
        super('GameScene');
    }

    create() {
        // Store named handler references for cleanup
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
                if (this.spawnTimer) this.spawnTimer.paused = false;
                if (this.pauseOverlay) {
                    this.pauseOverlay.forEach((el) => el.destroy());
                    this.pauseOverlay = null;
                }
            }
        };

        this.handleTogglePause = (payload) => {
            if (!this.safetyTimer || this.countdownActive || this.gameEnded) {
                return;
            }
            if (!this.shouldOpenPhaserPauseMenu(payload)) {
                // React manages pause UI — don't show Phaser overlay
                this.isPaused = !this.isPaused;
                if (this.isPaused) {
                    this.physics.pause();
                    if (this.spawnTimer) this.spawnTimer.paused = true;
                    this.safetyTimer.pause();
                    this.input.setDefaultCursor('default');
                } else {
                    this.physics.resume();
                    if (this.spawnTimer) this.spawnTimer.paused = false;
                    this.safetyTimer.resume();
                    this.input.setDefaultCursor('none');
                    if (this.pauseOverlay) {
                        this.pauseOverlay.forEach((el) => el.destroy());
                        this.pauseOverlay = null;
                    }
                }
            } else {
                this.togglePause();
            }
        };

        SynthSounds.resume();

        // Register EventBus listeners
        EventBus.on('start-game', this.startGameHandler);
        EventBus.on('safety-finish', this.safetyFinishHandler);
        EventBus.on('safety-extend', this.safetyExtendHandler);
        EventBus.on('toggle-pause', this.handleTogglePause);

        // Register shutdown cleanup
        this.registerLifecycleCleanup(() => this.shutdown());

        // Signal to React that the scene is ready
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
        this.platformColor = eyeColors.fellowColor;
        this.targetColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (platform) uses clinical contrast; amblyopic eye (targets) always 100%
        this.platformAlpha = this.fellowAlpha;
        this.targetAlpha = 1.0;

        // Frame (both eyes)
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

        // Platform — single-pass Graphics catcher pod inside a Container so
        // fellow-eye clinical alpha applies once with zero double-compositing.
        const pw = fw * GAME.PLATFORM_WIDTH_RATIO;
        const ph = fh * GAME.PLATFORM_HEIGHT_RATIO;
        const py = fy + fh - ph / 2 - 10;

        const paddleGraphics = this.add.graphics();
        drawBasketCatcher(paddleGraphics, 0, 0, pw, ph, this.platformColor, 1);
        this.paddle = this.add.container(ccx, py, [paddleGraphics]);
        this.paddle.setAlpha(this.platformAlpha);
        this.setFellowEyeTargets(this.paddle);
        // Create a plain rectangle for physics (invisible, same bounds)
        this.platform = this.add.rectangle(
            ccx,
            py,
            pw,
            ph,
            this.platformColor,
            0,
        );
        this.physics.add.existing(this.platform, false);
        this.platform.body.setImmovable(true);
        // Keep the visual container synced in update
        this.platformVisual = this.paddle;

        // Score
        this.caught = 0;
        this.totalSpawned = 0;
        this.totalCaught = 0;
        this.totalTargetsSpawned = 0;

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
        pauseBtn.on('pointerup', (pointer) => {
            pointer?.event?.stopPropagation?.();
            this.togglePause();
        });

        // Targets group
        this.targets = this.physics.add.group();

        // Overlap detection
        this.physics.add.overlap(
            this.platform,
            this.targets,
            this.onCatch,
            null,
            this,
        );

        // Input
        this.cursors = this.input.keyboard.createCursorKeys();
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );
        // Relative pointer control: accumulate drag DELTA (not absolute pos) so
        // proprioception alone cannot place the low-contrast fellow-eye platform.
        this.platformVX = 0;
        this.pointerDragDX = 0;
        this.lastPointerX = null;
        this.input.on('pointermove', (pointer) => {
            if (this.isPaused) return;
            if (this.lastPointerX !== null) {
                this.pointerDragDX += pointer.x - this.lastPointerX;
            }
            this.lastPointerX = pointer.x;
        });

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
                    if (this.spawnTimer) this.spawnTimer.paused = true;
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

        // Level
        this.level = 1;

        // Pause state
        this.isPaused = true; // freeze during countdown
        this.countdownActive = true;
        this.pauseOverlay = null;
        this.gameEnded = false;

        // Tab blur → auto-pause (named handler for cleanup)
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Countdown before gameplay starts
        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;
        GameVFX.countdown(this, cx, cy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');

            // Spawn timer
            const speedConfig = SPEEDS[this.settings.speed];
            this.fallSpeed = speedConfig.fallSpeed;
            this.spawnTimer = this.time.addEvent({
                delay: speedConfig.spawnInterval,
                callback: this.spawnTarget,
                callbackScope: this,
                loop: true,
            });

            this.safetyTimer.start();

            // Spawn first target
            this.spawnTarget();
        });
    }

    shutdown() {
        EventBus.removeListener('start-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.handleTogglePause);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.spawnTimer) {
            this.spawnTimer.remove();
            this.spawnTimer = null;
        }
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update(_time, delta) {
        if (this.gameEnded) return;
        // ESC to toggle pause
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused) return;
        if (!this.platform) return;

        // Relative velocity-integrated control (keyboard hold or pointer drag delta)
        let commandVx = 0;
        if (this.cursors.left.isDown) {
            commandVx = -PLATFORM_KEYBOARD_SPEED;
        } else if (this.cursors.right.isDown) {
            commandVx = PLATFORM_KEYBOARD_SPEED;
        } else {
            commandVx = pointerDragToVelocity(
                this.pointerDragDX,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }
        this.pointerDragDX = 0;
        const nextControl = stepControl(
            { x: this.platform.x, vx: this.platformVX },
            commandVx,
            {
                minX: this.field.x + this.platform.width / 2,
                maxX: this.field.x + this.field.w - this.platform.width / 2,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        this.platform.x = nextControl.x;
        this.platformVX = nextControl.vx;
        this.platform.body.reset(this.platform.x, this.platform.y);

        // Sync platform visual container
        if (this.platformVisual) {
            this.platformVisual.x = this.platform.x;
            this.platformVisual.y = this.platform.y;
        }

        // Check misses (objects off bottom) + sync visuals
        this.targets.getChildren().forEach((target) => {
            if (target.active) {
                if (target._visual) {
                    target._visual.x = target.x;
                    target._visual.y = target.y;
                }
                if (target.y > this.field.y + this.field.h + 20) {
                    this.onMiss(target);
                }
            }
        });

        // Update HUD
        if (this.safetyTimer) {
            const elapsed = this.safetyTimer.getElapsedMs();
            this.emitTimerTick(elapsed);
            if (this.hud) {
                GameVisuals.updateHUD(
                    this.hud,
                    this.level,
                    elapsed,
                    `★ ${this.caught}/${GAME.TARGET_CATCHES}`,
                );
            }
        }
    }

    spawnTarget() {
        if (this.isPaused || this.gameEnded) return;
        if (this.targets.countActive() >= GAME.MAX_OBJECTS) return;

        const levelScale = computeTargetScaleForLevel(this.level);
        const objDiameter =
            this.field.w * GAME.OBJECT_DIAMETER_RATIO * levelScale;
        const radius = objDiameter / 2;
        const isHazard = shouldSpawnHazard(this.level, Math.random());
        const minX = this.field.x + this.field.w * GAME.SPAWN_X_MIN_RATIO;
        const maxX = this.field.x + this.field.w * GAME.SPAWN_X_MAX_RATIO;
        const minSpacing = this.field.w * GAME.MIN_OBJECT_SPACING_RATIO;

        let x = 0;
        let attempts = 0;
        do {
            x = Phaser.Math.Between(minX, maxX);
            attempts++;
        } while (
            attempts < 20 &&
            this.targets
                .getChildren()
                .some((t) => t.active && Math.abs(t.x - x) < minSpacing)
        );

        // Create a plain circle for physics collision detection
        const spawnY = this.field.y - objDiameter;
        const target = this.add.circle(x, spawnY, radius, this.targetColor, 0);
        this.physics.add.existing(target);
        target.body.setCircle(radius);
        target._isHazard = isHazard;

        // Channel-pure vector star gem or spiky hazard rendered at 100% amblyopic contrast
        const targetVisual = this.add.graphics({ x, y: spawnY });
        if (isHazard) {
            drawSpikyHazard(
                targetVisual,
                0,
                0,
                radius,
                this.targetColor,
                this.targetAlpha,
            );
        } else {
            drawStarGem(
                targetVisual,
                0,
                0,
                radius,
                this.targetColor,
                this.targetAlpha,
            );
        }
        target._visual = targetVisual;
        GameVisuals.pulse(
            this,
            targetVisual,
            0.93,
            1.07,
            700 + Math.random() * 300,
        );
        this.targets.add(target);
        // Set velocity AFTER adding to group (group.add resets velocity)
        target.body.setVelocityY(this.fallSpeed);
        if (!isHazard) {
            this.totalSpawned++;
            this.totalTargetsSpawned++;
        }
    }

    onCatch(platform, target) {
        if (!target.active) return;
        if (this.caught >= GAME.TARGET_CATCHES) return;

        // SPEC COLLISION: center X in platform bounds AND bottom edge >= platform top
        const targetCenterX = target.x;
        const targetBottom = target.y + (target.radius || target.height / 2);
        const platLeft = platform.x - platform.width / 2;
        const platRight = platform.x + platform.width / 2;
        const platTop = platform.y - platform.height / 2;

        if (targetCenterX < platLeft || targetCenterX > platRight) return;
        if (targetBottom < platTop) return;

        const isHazard = Boolean(target._isHazard);
        const catchX = target.x;
        const catchY = target.y;

        if (target._visual) {
            target._visual.destroy();
            target._visual = null;
        }
        target.destroy();

        if (isHazard) {
            SynthSounds.miss();
            GameVFX.screenShake(this, 4, 120);
            GameVFX.channelFlash(
                this,
                catchX,
                catchY,
                18,
                this.targetColor,
                0.8,
                150,
            );
            this.recordDichopticTrial(false);
            return;
        }

        this.caught++;
        this.totalCaught++;
        if (this.hud)
            this.hud.scoreText.setText(
                `★ ${this.caught}/${GAME.TARGET_CATCHES}`,
            );

        if (this.paddle) {
            this.paddle.scaleY = 0.85;
            this.tweens.add({
                targets: this.paddle,
                scaleY: 1,
                duration: 110,
                ease: 'Back.easeOut',
            });
        }

        GameVFX.channelFlash(
            this,
            catchX,
            catchY,
            18,
            this.targetColor,
            0.8,
            150,
        );
        SynthSounds.hit();
        GameVFX.particleBurst(
            this,
            catchX,
            catchY,
            this.targetColor,
            8,
            this.targetAlpha,
        );
        GameVFX.scorePopup(this, catchX, catchY);
        this.recordDichopticTrial(true);

        if (this.caught >= GAME.TARGET_CATCHES) {
            this.nextLevel();
        }
    }

    onMiss(target) {
        if (!target.active) return;
        const isHazard = Boolean(target._isHazard);
        const missX = target.x;
        if (target._visual) {
            target._visual.destroy();
            target._visual = null;
        }
        target.destroy();
        if (isHazard) return;

        SynthSounds.miss();
        GameVFX.channelFlash(
            this,
            missX,
            this.field.y + this.field.h - 10,
            14,
            this.targetColor,
            0.65,
            160,
        );
        this.recordDichopticTrial(false);
    }
    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.physics.pause();
            if (this.spawnTimer) this.spawnTimer.paused = true;
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
        } else {
            this.platformVX = 0;
            this.pointerDragDX = 0;
            this.lastPointerX = null;
            this.physics.resume();
            if (this.spawnTimer) this.spawnTimer.paused = false;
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

    nextLevel() {
        this.level++;
        this.isPaused = true;
        this.physics.pause();
        if (this.spawnTimer) this.spawnTimer.paused = true;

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
        this.caught = 0;
        this.totalSpawned = 0;
        if (this.hud)
            this.hud.scoreText.setText(
                `★ ${this.caught}/${GAME.TARGET_CATCHES}`,
            );
        this.fallSpeed *= 1.15;
        // Reduce spawn interval by 10%: remove old timer and add new one with 90% delay
        if (this.spawnTimer) {
            const oldDelay = this.spawnTimer.delay;
            this.spawnTimer.remove();
            const newDelay = Math.max(200, Math.round(oldDelay * 0.9));
            this.spawnTimer = this.time.addEvent({
                delay: newDelay,
                callback: this.spawnTarget,
                callbackScope: this,
                loop: true,
            });
        }
    }

    endGame() {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer?.stop();
        if (this.spawnTimer) this.spawnTimer.remove();

        const stats = this.getDichopticStats();
        const result = createSessionResult({
            settings: this.settings,
            caught: this.totalCaught,
            totalSpawned: this.totalTargetsSpawned,
            durationMs: this.safetyTimer?.getElapsedMs() ?? 0,
            level: this.level,
            fellowContrastStart: stats.fellowContrastStart,
            fellowContrastEnd: stats.fellowContrastEnd,
            windowAccuracy: stats.accuracy,
            totalTrials: stats.totalTrials,
        });

        EventBus.emit('game-complete', { result, settings: this.settings });
    }
}
