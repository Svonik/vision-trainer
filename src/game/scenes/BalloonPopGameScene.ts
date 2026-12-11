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
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const BALLOON_RADIUS = 25;
const WIN_COUNT = 30;
const MAX_BALLOONS = 3;
const MARKER_RADIUS = BALLOON_RADIUS + 8;

const LIFESPAN_MS = { slow: 4000, normal: 3000, fast: 2000, pro: 1500 };

/**
 * Dichoptic target gate — a tap only counts when it lands on a balloon that
 * currently carries the strong-eye marker. The balloon body (weak eye) and
 * the marker (strong eye) are rendered in different anaglyph channels, so
 * this can only be satisfied by a player fusing both channels.
 */
export function isValidHit(
    hasMarker: boolean,
    dist: number,
    hitRadius: number,
): boolean {
    return hasMarker === true && dist <= hitRadius;
}

/**
 * Resolve the anaglyph channel for each dichoptic object. The crosshair
 * marker carries the ADAPTIVE (clinical-contrast) alpha, so it is the
 * fellow/strong-eye object; the balloon body is fixed at alpha 1.0
 * (amblyopic/weak eye). Delegates to the shared DichopticScene
 * implementation — kept as a named export here for the existing unit test
 * (BalloonPopGameScene.test.ts).
 */
export function resolveChannelColors(
    eyeConfig: string,
    glassesType: 'red-cyan' | 'cyan-red',
) {
    const { fellowColor, amblyopicColor } = resolveEyeChannelColors(
        eyeConfig,
        glassesType,
    );
    return { crosshairColor: fellowColor, balloonColor: amblyopicColor };
}

export default class BalloonPopGameScene extends DichopticScene {
    constructor() {
        super('BalloonPopGameScene');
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
                this.balloons?.forEach((b) => b.tweenY.resume());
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
                this.togglePause();
            }
        };

        EventBus.on('start-balloonpop-game', this.startGameHandler);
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

        const channelColors = resolveChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType || 'red-cyan',
        );
        this.balloonColor = channelColors.balloonColor;
        this.crosshairColor = channelColors.crosshairColor;
        this.initDichoptics(this.settings);

        // Fellow eye (crosshair) uses clinical contrast; amblyopic eye (balloons) always 100%
        this.crosshairAlpha = this.fellowAlpha;
        this.balloonAlpha = 1.0; // Amblyopic eye always 100% per clinical protocol
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        this.level = 1;
        this.balloonLifespan =
            LIFESPAN_MS[this.settings.speed] || LIFESPAN_MS.normal;

        // Frame (both eyes)
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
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
        this.popped = 0;
        this.totalPopped = 0;
        this.totalBalloons = 0;
        this.pendingSpawns = 0;
        this.resumeGraceUntil = 0;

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

        // Crosshair cursor (tracks mouse — other eye)
        this.crosshair = this.add.graphics();
        this.drawCrosshair(ccx, ccy);

        // Active balloons list: { circle, timerBar, tweenY, spawnTime }
        this.balloons = [];
        // The one balloon currently carrying the strong-eye marker — only
        // this balloon is a valid pop target (dichoptic fusion requirement).
        this.markedBalloon = null;
        // Empty strong-eye decoy rings close strong-eye-only solving bypasses.
        this.decoyMarkers = [];

        // Input: click/tap pops balloon
        this.input.on('pointermove', (pointer) => {
            if (!this.isPaused) {
                this.drawCrosshair(pointer.x, pointer.y);
            }
        });
        this.input.on('pointerup', (pointer) => {
            if (
                !this.isPaused &&
                !this.countdownActive &&
                this.time.now >= this.resumeGraceUntil
            ) {
                this.tryPopBalloon(pointer.x, pointer.y);
            }
        });
        this.escKey =
            this.input.keyboard?.addKey(Phaser.Input.Keyboard.KeyCodes.ESC) ||
            null;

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
                    this.balloons?.forEach((b) => b.tweenY.pause());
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
        this.pauseOverlay = null;
        this.gameEnded = false;

        // Tab blur → auto-pause (store reference for cleanup)
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Pause gameplay until countdown finishes, then spawn first balloon
        this.isPaused = true;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive()) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.spawnBalloon();
        });
    }

    drawCrosshair(x, y) {
        this.crosshairPosition = { x, y };
        this.crosshair.clear();
        this.crosshair.lineStyle(2, this.crosshairColor, this.crosshairAlpha);
        const size = 12;
        this.crosshair.beginPath();
        this.crosshair.moveTo(x - size, y);
        this.crosshair.lineTo(x + size, y);
        this.crosshair.strokePath();
        this.crosshair.beginPath();
        this.crosshair.moveTo(x, y - size);
        this.crosshair.lineTo(x, y + size);
        this.crosshair.strokePath();
        // Circle around crosshair
        this.crosshair.strokeCircle(x, y, size + 2);
    }

    updateFellowEyeAlpha(alpha) {
        this.crosshairAlpha = alpha;
        if (this.crosshair && this.crosshairPosition) {
            this.drawCrosshair(
                this.crosshairPosition.x,
                this.crosshairPosition.y,
            );
        }
        if (this.markedBalloon?.marker) {
            this.markedBalloon.marker.setAlpha(alpha);
        }
        for (const d of this.decoyMarkers || []) {
            d.ring?.setAlpha?.(alpha);
        }
    }

    spawnBalloon() {
        if (this.isPaused) return;
        if (this.balloons.length >= MAX_BALLOONS) return;

        const margin = BALLOON_RADIUS + 10;
        const bx = Phaser.Math.Between(
            this.field.x + margin,
            this.field.x + this.field.w - margin,
        );
        const by = Phaser.Math.Between(
            this.field.y + margin + 30,
            this.field.y + this.field.h - margin - 30,
        );

        // Balloon — glow circle container (replaces plain circle)
        const circle = GameVisuals.glowCircle(
            this,
            bx,
            by,
            BALLOON_RADIUS,
            this.balloonColor,
            this.balloonAlpha,
        );
        // Attach pulse — slight breathing effect
        GameVisuals.pulse(this, circle, 0.92, 1.08, 900 + Math.random() * 400);

        // Balloon string (strictly amblyopic eye — closes binocular leak)
        const string = this.add
            .line(
                0,
                0,
                bx,
                by + BALLOON_RADIUS,
                bx,
                by + BALLOON_RADIUS + 18,
                this.balloonColor,
                0.7,
            )
            .setLineWidth(1);

        // Life timer bar (strictly amblyopic eye — closes binocular leak)
        const barW = BALLOON_RADIUS * 2;
        const barBg = this.add.rectangle(
            bx,
            by + BALLOON_RADIUS + 6,
            barW,
            4,
            this.balloonColor,
            0.25,
        );
        const barFill = this.add
            .rectangle(
                bx - barW / 2,
                by + BALLOON_RADIUS + 6,
                barW,
                4,
                this.balloonColor,
                0.85,
            )
            .setOrigin(0, 0.5);

        // Floating Y oscillation tween
        const tweenY = this.tweens.add({
            targets: [circle, string, barBg, barFill],
            y: `-=${6}`,
            duration: 800 + Math.random() * 400,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut',
        });

        const entry = {
            circle,
            string,
            barBg,
            barFill,
            tweenY,
            spawnTime: this.safetyTimer.getElapsedMs(),
            barW,
        };

        this.balloons.push(entry);
        this.totalBalloons++;
        this.ensureMarkedTarget();
    }

    // Attach the strong-eye marker (ring) to a balloon — this is the only
    // balloon that is a valid pop target until it pops/expires.
    attachMarker(entry) {
        const marker = this.add.circle(
            entry.circle.x,
            entry.circle.y,
            MARKER_RADIUS,
            this.crosshairColor,
            0,
        );
        marker.setStrokeStyle(3, this.crosshairColor, 1);
        marker.setAlpha(this.crosshairAlpha);
        marker.setDepth(50);
        entry.marker = marker;
        entry.hasMarker = true;
        this.markedBalloon = entry;
        this.refreshDecoyMarkers();
    }

    clearDecoyMarkers() {
        for (const d of this.decoyMarkers || []) {
            d.ring?.destroy?.();
        }
        this.decoyMarkers = [];
    }

    refreshDecoyMarkers() {
        this.clearDecoyMarkers();
        if (!this.field || this.balloons.length === 0) return;
        const margin = MARKER_RADIUS + 14;
        const decoyCount = this.level >= 2 ? 2 : 1;
        for (let i = 0; i < decoyCount; i++) {
            for (let attempt = 0; attempt < 20; attempt++) {
                const dx = Phaser.Math.Between(
                    Math.round(this.field.x + margin),
                    Math.round(this.field.x + this.field.w - margin),
                );
                const dy = Phaser.Math.Between(
                    Math.round(this.field.y + margin + 25),
                    Math.round(this.field.y + this.field.h - margin - 25),
                );
                const overlapsBalloon = this.balloons.some(
                    (b) =>
                        Math.hypot(b.circle.x - dx, b.circle.y - dy) <
                        BALLOON_RADIUS * 2.8,
                );
                const overlapsDecoy = this.decoyMarkers.some(
                    (d) => Math.hypot(d.x - dx, d.y - dy) < MARKER_RADIUS * 3,
                );
                if (!overlapsBalloon && !overlapsDecoy) {
                    const ring = this.add
                        .circle(dx, dy, MARKER_RADIUS, this.crosshairColor, 0)
                        .setStrokeStyle(3, this.crosshairColor, 1)
                        .setAlpha(this.crosshairAlpha)
                        .setDepth(50);
                    this.decoyMarkers.push({ ring, x: dx, y: dy });
                    break;
                }
            }
        }
    }

    // Guarantee exactly one active balloon carries the marker whenever any
    // balloon is on screen (keeps the game playable for 4-7 year olds).
    ensureMarkedTarget() {
        if (this.markedBalloon && this.balloons.includes(this.markedBalloon))
            return;
        this.markedBalloon = null;
        if (this.balloons.length === 0) return;
        this.attachMarker(Phaser.Math.RND.pick(this.balloons));
    }

    tryPopBalloon(px, py) {
        for (let i = this.balloons.length - 1; i >= 0; i--) {
            const b = this.balloons[i];
            const dx = px - b.circle.x;
            const dy = py - b.circle.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const hitRadius = BALLOON_RADIUS + 6;
            if (dist <= hitRadius) {
                // Topmost balloon under the tap — only pops if it carries
                // the strong-eye marker (fusion required to identify it).
                if (isValidHit(b.hasMarker, dist, hitRadius)) {
                    this.popBalloon(i);
                } else {
                    SynthSounds.miss();
                    this.recordDichopticTrial(false);
                }
                return;
            }
        }
        // Tapping an empty fellow-eye decoy ring counts as a dichoptic miss
        for (const d of this.decoyMarkers || []) {
            if (Math.hypot(px - d.x, py - d.y) <= MARKER_RADIUS + 6) {
                SynthSounds.miss();
                this.recordDichopticTrial(false);
                return;
            }
        }
    }

    popBalloon(index) {
        const b = this.balloons[index];
        const { x, y } = b.circle;

        b.tweenY.stop();
        b.circle.destroy();
        b.string.destroy();
        b.barBg.destroy();
        b.barFill.destroy();
        if (b.marker) b.marker.destroy();
        if (this.markedBalloon === b) this.markedBalloon = null;
        this.balloons.splice(index, 1);

        SynthSounds.hit();
        GameVFX.particleBurst(this, x, y, this.balloonColor, 8);
        GameVFX.scorePopup(this, x, y);

        this.recordDichopticTrial(true);
        this.ensureMarkedTarget();

        this.popped++;
        this.totalPopped++;
        if (this.hud)
            this.hud.scoreText.setText(`★ ${this.popped}/${WIN_COUNT}`);

        if (this.popped >= WIN_COUNT) {
            this.nextLevel();
            return;
        }

        // Spawn a replacement soon
        this.pendingSpawns++;
        this.time.delayedCall(300, () => {
            this.pendingSpawns = Math.max(0, this.pendingSpawns - 1);
            if (!this.isPaused) this.spawnBalloon();
        });
    }

    expireBalloon(index) {
        const b = this.balloons[index];
        b.tweenY.stop();
        b.circle.destroy();
        b.string.destroy();
        b.barBg.destroy();
        b.barFill.destroy();
        if (b.marker) b.marker.destroy();
        if (this.markedBalloon === b) this.markedBalloon = null;
        this.balloons.splice(index, 1);

        SynthSounds.miss();

        this.recordDichopticTrial(false);
        this.ensureMarkedTarget();

        this.pendingSpawns++;
        this.time.delayedCall(200, () => {
            this.pendingSpawns = Math.max(0, this.pendingSpawns - 1);
            if (!this.isPaused) this.spawnBalloon();
        });
    }

    shutdown() {
        EventBus.removeListener('start-balloonpop-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        this.clearDecoyMarkers();
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update(_time, _delta) {
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused) return;
        if (!this.safetyTimer) return;

        const now = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(now);

        // Check balloon lifespans and update life bars
        for (let i = this.balloons.length - 1; i >= 0; i--) {
            const b = this.balloons[i];
            const age = now - b.spawnTime;
            const ratio = Math.max(0, 1 - age / this.balloonLifespan);

            // Update life bar width
            b.barFill.width = b.barW * ratio;

            // Keep the marker glued to its balloon through the float tween
            if (b.marker) b.marker.setPosition(b.circle.x, b.circle.y);

            if (age >= this.balloonLifespan) {
                this.expireBalloon(i);
            }
        }

        // Refill up to MAX_BALLOONS respecting pending delayed spawns
        if (this.balloons.length + this.pendingSpawns < MAX_BALLOONS) {
            this.spawnBalloon();
        }

        // HUD update
        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                this.safetyTimer.getElapsedMs(),
                `★ ${this.popped}/${WIN_COUNT}`,
            );
        }
    }

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            // Pause all balloon oscillation tweens
            this.balloons.forEach((b) => b.tweenY.pause());
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
        } else {
            this.resumeGraceUntil = this.time.now + 80;
            this.safetyTimer.resume();
            this.balloons.forEach((b) => b.tweenY.resume());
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
            .setDepth(1000);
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
        resumeBtn.on('pointerup', () => this.togglePause());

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
        quitBtn.on('pointerup', () => this.endGame(false));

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
        this.safetyTimer.pause();
        // Pause oscillation tweens
        this.balloons.forEach((b) => b.tweenY.pause());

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
                this.isPaused = false;
                this.safetyTimer.resume();
                this.balloons.forEach((b) => b.tweenY.resume());
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.clearDecoyMarkers();
        this.popped = 0;
        if (this.hud)
            this.hud.scoreText.setText(`★ ${this.popped}/${WIN_COUNT}`);
        this.balloonLifespan = Math.max(
            500,
            Math.round(this.balloonLifespan * 0.85),
        );
    }

    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer.stop();
        const stats = this.getDichopticStats();

        const result = {
            game: 'balloonpop',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(this.safetyTimer.getElapsedMs() / 1000),
            caught: this.totalPopped,
            total_spawned: this.totalBalloons,
            hit_rate:
                this.totalBalloons > 0
                    ? Math.round(
                          (this.totalPopped / this.totalBalloons) * 100,
                      ) / 100
                    : 0,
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
