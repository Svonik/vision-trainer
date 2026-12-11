// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { EventBus } from '../EventBus';
import {
    drawConcentricTarget,
    drawLandoltC,
    drawMarkerRing,
    drawPrecisionCrosshair,
} from '../vfx/DichopticShapes';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

// --- Target type definitions ---
const TARGET_TYPES = [
    { key: 'slow', radius: 20, speed: 60, points: 1 },
    { key: 'medium', radius: 14, speed: 110, points: 2 },
    { key: 'fast', radius: 9, speed: 170, points: 3 },
];

const LANE_COUNT = 3;
const MAX_TARGETS = 6;
const AMMO_PER_ROUND = 20;
const POINTS_TO_ADVANCE_BASE = 15;
const SPAWN_INTERVAL_MS = 1200;
const MARKER_EXTRA_RADIUS = 8;

/**
 * Dichoptic target gate — a shot only counts when it lands on a target that
 * currently carries the strong-eye marker. The target body (weak eye) and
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
 * fellow/strong-eye object; the target body is fixed at alpha 1.0
 * (amblyopic/weak eye). Delegates to the shared DichopticScene
 * implementation — kept as a named export here for the existing unit test
 * (ShootingGalleryGameScene.test.ts).
 */
export function resolveChannelColors(
    eyeConfig: string,
    glassesType: 'red-cyan' | 'cyan-red',
) {
    const { fellowColor, amblyopicColor } = resolveEyeChannelColors(
        eyeConfig,
        glassesType,
    );
    return { crosshairColor: fellowColor, targetColor: amblyopicColor };
}

export default class ShootingGalleryGameScene extends DichopticScene {
    constructor() {
        super('ShootingGalleryGameScene');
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
                if (this.pauseOverlay) {
                    this.pauseOverlay.forEach((el) => el.destroy());
                    this.pauseOverlay = null;
                }
            }
        };
        this.reactPauseHandler = (payload) => {
            if (this.safetyTimer && !this.countdownActive && !this.gameEnded) {
                this.togglePause(this.shouldOpenPhaserPauseMenu(payload));
            }
        };

        EventBus.on('start-shootinggallery-game', this.startGameHandler);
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

        // --- Dichoptic color setup ---
        const channelColors = resolveChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType || 'red-cyan',
        );
        this.targetColor = channelColors.targetColor;
        this.crosshairColor = channelColors.crosshairColor;
        this.initDichoptics(this.settings);

        // Fellow eye (crosshair) uses clinical contrast; amblyopic eye (targets) always 100%
        this.crosshairAlpha = this.fellowAlpha;
        this.targetAlpha = 1.0; // Amblyopic eye always 100% per clinical protocol

        // Game state
        this.level = 1;
        this.score = 0;
        this.ammo = AMMO_PER_ROUND;
        this.totalShots = 0;
        this.totalHits = 0;
        this.totalSpawned = 0;
        this.pointsToAdvance = POINTS_TO_ADVANCE_BASE;
        this.targets = [];
        // The one target currently carrying the strong-eye marker — only
        // this target is a valid shot (dichoptic fusion requirement).
        this.markedTarget = null;
        this.lastSpawnTime = 0;
        this.spawnInterval = SPAWN_INTERVAL_MS;

        // Speed multiplier from settings
        const speedMultipliers = {
            slow: 0.7,
            normal: 1.0,
            fast: 1.3,
            pro: 1.6,
        };
        this.speedMul = speedMultipliers[this.settings.speed] || 1.0;

        // --- Lane Y positions ---
        this.laneYs = this.computeLaneYs();

        // --- Background (both eyes — gray) ---
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        this.drawBinocularFusionFrame(this.field);

        // Draw lane fences (gray, both eyes)
        this.drawLaneFences();

        // Fixation cross (both eyes)
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        GameVisuals.styledCross(this, ccx, ccy, crossSize);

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

        // Crosshair cursor (other eye color — follows mouse/touch)
        this.crosshair = this.add.graphics();
        this.drawCrosshair(ccx, ccy);
        this.crosshairPosition = { x: ccx, y: ccy };
        this.decoyMarkers = [];
        this.onFellowAlphaChange((alpha) => {
            this.crosshairAlpha = alpha;
            if (this.crosshairPosition) {
                this.drawCrosshair(
                    this.crosshairPosition.x,
                    this.crosshairPosition.y,
                );
            }
            if (this.markedTarget?.marker) {
                this.markedTarget.marker.clear();
                drawMarkerRing(
                    this.markedTarget.marker,
                    0,
                    0,
                    this.markedTarget.markerRadius ||
                        this.markedTarget.radius + MARKER_EXTRA_RADIUS,
                    this.crosshairColor,
                    alpha,
                    'active',
                );
            }
            for (const d of this.decoyMarkers || []) {
                if (d.ring) {
                    d.ring.clear();
                    drawMarkerRing(
                        d.ring,
                        0,
                        0,
                        d.r,
                        this.crosshairColor,
                        alpha,
                        'decoy',
                    );
                }
            }
        });

        // Input: mouse move updates crosshair, click shoots
        this.resumeGraceUntil = 0;
        this.input.on('pointermove', (pointer) => {
            if (!this.isPaused) {
                this.crosshairPosition = { x: pointer.x, y: pointer.y };
                this.drawCrosshair(pointer.x, pointer.y);
            }
        });
        this.input.on('pointerup', (pointer) => {
            if (
                !this.isPaused &&
                !this.countdownActive &&
                this.time.now >= this.resumeGraceUntil
            ) {
                this.shoot(pointer.x, pointer.y);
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

        // Tab blur -> auto-pause
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Countdown then start
        this.isPaused = true;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive()) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.lastSpawnTime = 0;
        });
    }

    // --- Compute lane Y positions evenly distributed ---
    computeLaneYs() {
        const topMargin = this.field.y + 40;
        const bottomMargin = this.field.y + this.field.h - 40;
        const spacing = (bottomMargin - topMargin) / (LANE_COUNT - 1);
        const lanes = [];
        for (let i = 0; i < LANE_COUNT; i++) {
            lanes.push(topMargin + spacing * i);
        }
        return lanes;
    }

    // --- Draw lane fences (gray, both eyes) ---
    drawLaneFences() {
        const g = this.add.graphics();
        g.lineStyle(1, COLORS.GRAY, 0.12);
        for (const ly of this.laneYs) {
            // Dashed line across the lane
            const dashLen = 8;
            const gapLen = 6;
            let cx = this.field.x;
            while (cx < this.field.x + this.field.w) {
                g.moveTo(cx, ly + 25);
                g.lineTo(
                    Math.min(cx + dashLen, this.field.x + this.field.w),
                    ly + 25,
                );
                cx += dashLen + gapLen;
            }
        }
        g.strokePath();

        // Small fence posts at lane edges
        for (const ly of this.laneYs) {
            this.add.rectangle(
                this.field.x + 6,
                ly + 25,
                3,
                12,
                COLORS.GRAY,
                0.15,
            );
            this.add.rectangle(
                this.field.x + this.field.w - 6,
                ly + 25,
                3,
                12,
                COLORS.GRAY,
                0.15,
            );
        }
    }

    // --- Draw the crosshair (other eye color) ---
    drawCrosshair(x, y) {
        this.crosshair.clear();
        drawPrecisionCrosshair(
            this.crosshair,
            x,
            y,
            14,
            this.crosshairColor,
            this.crosshairAlpha,
        );
        // Bring crosshair to top
        this.crosshair.setDepth(100);
    }

    // --- Spawn a new target ---
    spawnTarget() {
        if (this.targets.length >= MAX_TARGETS) return;

        // Pick random lane
        const laneIndex = Phaser.Math.Between(0, LANE_COUNT - 1);
        const laneY = this.laneYs[laneIndex];

        // Pick random target type, weighted by level (more fast targets at higher levels)
        const typeIndex = this.pickTargetType();
        const ttype = TARGET_TYPES[typeIndex];

        // Direction: left-to-right or right-to-left
        const goingRight = Math.random() > 0.5;
        const startX = goingRight
            ? this.field.x - ttype.radius
            : this.field.x + this.field.w + ttype.radius;

        // Scale speed by level and settings
        const levelSpeedBoost = 1 + (this.level - 1) * 0.12;
        const speed =
            ttype.speed *
            this.speedMul *
            levelSpeedBoost *
            (goingRight ? 1 : -1);

        // Scale radius down slightly at higher levels
        const levelRadiusShrink = Math.max(0.7, 1 - (this.level - 1) * 0.04);
        const radius = Math.max(
            6,
            Math.round(ttype.radius * levelRadiusShrink),
        );

        // Create target visual (amblyopic eye clinical optotype, alpha=1.0)
        const visual = this.add.graphics({ x: startX, y: laneY });
        if (
            ttype.key === 'fast' ||
            (ttype.key === 'medium' && this.level >= 3)
        ) {
            const gapAngleRad = (Math.floor(Math.random() * 4) * Math.PI) / 2;
            drawLandoltC(
                visual,
                0,
                0,
                radius,
                this.targetColor,
                this.targetAlpha,
                gapAngleRad,
            );
        } else {
            const rings = ttype.key === 'slow' ? 3 : 2;
            drawConcentricTarget(
                visual,
                0,
                0,
                radius,
                this.targetColor,
                this.targetAlpha,
                rings,
            );
        }

        // Points badge placed outside target (strictly amblyopic channel, never same-color-on-fill)
        const targetHex =
            this.targetColor === COLORS.RED ? COLORS.RED_HEX : COLORS.CYAN_HEX;
        const labelOffsetY = radius + 9;
        const label = this.add
            .text(startX, laneY - labelOffsetY, `+${ttype.points}`, {
                fontSize: '11px',
                color: targetHex,
                fontFamily: 'Arial, sans-serif',
                fontStyle: 'bold',
            })
            .setOrigin(0.5);

        const entry = {
            visual,
            label,
            labelOffsetY,
            x: startX,
            y: laneY,
            radius,
            speed,
            points: ttype.points,
            typeKey: ttype.key,
        };

        this.targets.push(entry);
        this.totalSpawned++;
        this.ensureMarkedTarget();
    }

    // Attach the strong-eye marker (ring) to a target — this is the only
    // target that is a valid shot until it's hit or leaves the field.
    attachMarker(entry) {
        const r = entry.radius + MARKER_EXTRA_RADIUS;
        const marker = this.add.graphics({ x: entry.x, y: entry.y });
        drawMarkerRing(
            marker,
            0,
            0,
            r,
            this.crosshairColor,
            this.crosshairAlpha,
            'active',
        );
        marker.setDepth(50);
        entry.marker = marker;
        entry.markerRadius = r;
        entry.hasMarker = true;
        this.markedTarget = entry;
        this.ensureDecoyMarkers();
    }

    clearDecoyMarkers() {
        for (const d of this.decoyMarkers || []) {
            d.ring?.destroy?.();
        }
        this.decoyMarkers = [];
    }

    ensureDecoyMarkers() {
        if (!this.field || !this.laneYs?.length || this.laneYs.length < 2) {
            return;
        }
        const desired = this.level >= 2 ? 2 : 1;
        while (this.decoyMarkers.length < desired) {
            const gapIdx = Math.floor(Math.random() * (this.laneYs.length - 1));
            const y = (this.laneYs[gapIdx] + this.laneYs[gapIdx + 1]) / 2;
            const goingRight = Math.random() > 0.5;
            const r = 18 + MARKER_EXTRA_RADIUS;
            const x = goingRight
                ? this.field.x - r
                : this.field.x + this.field.w + r;
            const speed =
                100 *
                (this.speedMul || 1) *
                (1 + (this.level - 1) * 0.1) *
                (goingRight ? 1 : -1);
            const ring = this.add.graphics({ x, y });
            drawMarkerRing(
                ring,
                0,
                0,
                r,
                this.crosshairColor,
                this.crosshairAlpha,
                'decoy',
            );
            ring.setDepth(50);
            this.decoyMarkers.push({ ring, x, y, speed, r });
        }
    }

    // Guarantee exactly one active target carries the marker whenever any
    // target is on screen (keeps the game playable for 4-7 year olds).
    ensureMarkedTarget() {
        if (this.markedTarget && this.targets.includes(this.markedTarget))
            return;
        this.markedTarget = null;
        if (this.targets.length === 0) return;
        this.attachMarker(Phaser.Math.RND.pick(this.targets));
    }

    // --- Pick target type index, biased by level ---
    pickTargetType() {
        // At level 1: mostly slow/medium. Higher levels: more fast targets.
        const fastWeight = Math.min(0.5, 0.1 + (this.level - 1) * 0.08);
        const medWeight = Math.min(0.4, 0.3 + (this.level - 1) * 0.02);
        const slowWeight = 1 - fastWeight - medWeight;
        const r = Math.random();
        if (r < slowWeight) return 0;
        if (r < slowWeight + medWeight) return 1;
        return 2;
    }

    // --- Shoot at position ---
    shoot(px, py) {
        if (this.ammo <= 0) return;

        this.ammo--;
        this.totalShots++;
        SynthSounds.launch();

        // Channel-pure muzzle flash VFX at click position
        GameVFX.channelFlash(
            this,
            px,
            py,
            10,
            this.crosshairColor,
            this.crosshairAlpha,
            120,
        );

        // Check hits (iterate backward for safe removal)
        let hitAny = false;
        let hitUnmarkedTarget = null;
        for (let i = this.targets.length - 1; i >= 0; i--) {
            const tgt = this.targets[i];
            const dx = px - tgt.x;
            const dy = py - tgt.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const hitRadius = tgt.radius + 8;
            // Only the target carrying the strong-eye marker is a valid
            // hit — a target without it is not counted, per dichoptic gate.
            if (isValidHit(tgt.hasMarker, dist, hitRadius)) {
                this.hitTarget(i);
                hitAny = true;
                break; // Only hit one target per shot
            }
            if (!tgt.hasMarker && dist <= hitRadius && !hitUnmarkedTarget) {
                hitUnmarkedTarget = tgt;
            }
        }

        if (!hitAny) {
            SynthSounds.miss();
            this.recordDichopticTrial(false);

            const hitDecoy = (this.decoyMarkers || []).find((d) => {
                const dx = px - d.x;
                const dy = py - d.y;
                return Math.sqrt(dx * dx + dy * dy) <= d.r + 6;
            });

            if (hitDecoy) {
                GameVFX.screenShake(this, 3, 90);
                GameVFX.channelFlash(
                    this,
                    hitDecoy.x,
                    hitDecoy.y,
                    hitDecoy.r,
                    this.crosshairColor,
                    this.crosshairAlpha,
                    150,
                );
                if (hitDecoy.ring) {
                    hitDecoy.ring.setScale(1);
                    this.tweens.add({
                        targets: hitDecoy.ring,
                        scaleX: 1.25,
                        scaleY: 1.25,
                        duration: 90,
                        yoyo: true,
                    });
                }
            } else if (hitUnmarkedTarget) {
                GameVFX.screenShake(this, 3, 90);
                GameVFX.channelFlash(
                    this,
                    hitUnmarkedTarget.x,
                    hitUnmarkedTarget.y,
                    hitUnmarkedTarget.radius + 8,
                    this.targetColor,
                    this.targetAlpha,
                    150,
                );
                if (this.markedTarget?.marker) {
                    this.markedTarget.marker.setScale(1);
                    this.tweens.add({
                        targets: this.markedTarget.marker,
                        scaleX: 1.25,
                        scaleY: 1.25,
                        duration: 90,
                        yoyo: true,
                    });
                }
            }
        }

        // Out of ammo with no advance -> check if round ends
        if (this.ammo <= 0 && this.score < this.pointsToAdvance) {
            this.time.delayedCall(500, () => {
                if (!this.gameEnded) this.endGame(false);
            });
        }
    }

    // --- Hit a target ---
    hitTarget(index) {
        const tgt = this.targets[index];
        const { x, y, points } = tgt;

        // Destroy visuals
        tgt.visual.destroy();
        tgt.label.destroy();
        if (tgt.marker) tgt.marker.destroy();
        if (this.markedTarget === tgt) this.markedTarget = null;
        this.targets.splice(index, 1);

        // Effects
        SynthSounds.hit();
        GameVFX.particleBurst(
            this,
            x,
            y,
            this.targetColor,
            10,
            this.targetAlpha,
        );
        GameVFX.scorePopup(this, x, y, `+${points}`);
        GameVFX.screenShake(this, 2, 80);

        // Record hit
        this.totalHits++;
        this.recordDichopticTrial(true);
        this.ensureMarkedTarget();

        // Score
        this.score += points;

        // Check level advance
        if (this.score >= this.pointsToAdvance) {
            this.nextLevel();
        }
    }

    // --- Update loop ---
    update(_time, delta) {
        if (this.gameEnded) return;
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

        const elapsed = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(elapsed);

        // Spawn targets at intervals
        if (
            elapsed - this.lastSpawnTime >= this.spawnInterval &&
            this.targets.length < MAX_TARGETS
        ) {
            this.spawnTarget();
            this.lastSpawnTime = elapsed;
        }

        // Move targets horizontally
        const dtSec = delta / 1000;
        for (let i = this.targets.length - 1; i >= 0; i--) {
            const tgt = this.targets[i];
            tgt.x += tgt.speed * dtSec;
            tgt.visual.setPosition(tgt.x, tgt.y);
            tgt.label.setPosition(tgt.x, tgt.y - (tgt.labelOffsetY ?? 0));
            if (tgt.marker) tgt.marker.setPosition(tgt.x, tgt.y);

            // Remove if off-screen
            const offRight =
                tgt.speed > 0 &&
                tgt.x > this.field.x + this.field.w + tgt.radius + 10;
            const offLeft =
                tgt.speed < 0 && tgt.x < this.field.x - tgt.radius - 10;
            if (offRight || offLeft) {
                tgt.visual.destroy();
                tgt.label.destroy();
                if (tgt.marker) tgt.marker.destroy();
                if (this.markedTarget === tgt) this.markedTarget = null;
                this.targets.splice(i, 1);
            }
        }
        this.ensureMarkedTarget();

        // Move drifting empty fellow-eye decoy rings and wrap across field
        for (const d of this.decoyMarkers || []) {
            d.x += d.speed * dtSec;
            if (d.speed > 0 && d.x > this.field.x + this.field.w + d.r + 10) {
                d.x = this.field.x - d.r;
            } else if (d.speed < 0 && d.x < this.field.x - d.r - 10) {
                d.x = this.field.x + this.field.w + d.r;
            }
            d.ring?.setPosition(d.x, d.y);
        }

        // HUD
        if (this.hud) {
            const ammoStr = `${this.score}pt | ${this.ammo}`;
            GameVisuals.updateHUD(this.hud, this.level, elapsed, ammoStr);
        }
    }

    // --- Toggle pause ---
    togglePause(openMenu = true) {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            if (openMenu) {
                this.showPauseMenu();
            }
        } else {
            this.resumeGraceUntil = this.time.now + 80;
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

    // --- Next level ---
    nextLevel() {
        this.level++;
        this.isPaused = true;
        this.safetyTimer?.pause();

        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;

        const levelText = this.add
            .text(
                cx,
                cy,
                `\u0423\u0440\u043E\u0432\u0435\u043D\u044C ${this.level}!`,
                {
                    fontSize: '36px',
                    color: '#FFFFFF',
                    fontFamily: 'Arial, sans-serif',
                    fontStyle: 'bold',
                },
            )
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
                this.isPaused = false;
                this.safetyTimer?.resume();
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.clearDecoyMarkers();
        this.score = 0;
        this.ammo = AMMO_PER_ROUND;
        // Increase difficulty: more points needed, faster spawns
        this.pointsToAdvance = POINTS_TO_ADVANCE_BASE + (this.level - 1) * 5;
        this.spawnInterval = Math.max(
            400,
            SPAWN_INTERVAL_MS - (this.level - 1) * 100,
        );
    }

    // --- End game ---
    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer.stop();

        const stats = this.getDichopticStats();
        const result = {
            game: 'shootinggallery',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(this.safetyTimer.getElapsedMs() / 1000),
            caught: this.totalHits,
            total_spawned: this.totalSpawned,
            hit_rate:
                this.totalShots > 0
                    ? Math.round((this.totalHits / this.totalShots) * 100) / 100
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

    // --- Cleanup ---
    shutdown() {
        EventBus.removeListener(
            'start-shootinggallery-game',
            this.startGameHandler,
        );
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        this.clearDecoyMarkers();
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }
}
