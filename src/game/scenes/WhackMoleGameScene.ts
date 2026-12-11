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

const WIN_COUNT = 20;
const GRID_COLS = 4;
const GRID_ROWS = 3;
const HOLE_RADIUS = 28;
const MOLE_RADIUS = 22;

const LIFESPAN_MS = { slow: 3000, normal: 2500, fast: 2000, pro: 1500 };
const SPAWN_INTERVAL_MS = { slow: 1800, normal: 1400, fast: 1000, pro: 700 };
const MAX_MOLES = { slow: 1, normal: 2, fast: 2, pro: 3 };
const MARKER_EXTRA_RADIUS = 10;

/**
 * Dichoptic target gate — a whack only counts when it lands on a mole in
 * the hole that currently carries the strong-eye "active hole" marker. The
 * mole body (weak eye) and the marker (strong eye) are rendered in
 * different anaglyph channels, so this can only be satisfied by a player
 * fusing both channels.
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
 * "active hole" marker carries the ADAPTIVE (clinical-contrast) alpha, so
 * it is the fellow/strong-eye object; the mole body is fixed at alpha 1.0
 * (amblyopic/weak eye). Delegates to the shared DichopticScene
 * implementation — kept as a named export here for the existing unit test
 * (WhackMoleGameScene.test.ts).
 */
export function resolveChannelColors(
    eyeConfig: string,
    glassesType: 'red-cyan' | 'cyan-red',
) {
    const { fellowColor, amblyopicColor } = resolveEyeChannelColors(
        eyeConfig,
        glassesType,
    );
    return { crosshairColor: fellowColor, moleColor: amblyopicColor };
}

export default class WhackMoleGameScene extends DichopticScene {
    constructor() {
        super('WhackMoleGameScene');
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

        EventBus.on('start-whackmole-game', this.startGameHandler);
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
        this.moleColor = channelColors.moleColor;
        this.crosshairColor = channelColors.crosshairColor;
        this.initDichoptics(this.settings);

        // Fellow eye (active-hole marker) uses clinical contrast; amblyopic
        // eye (moles) always 100% — mole must always be visible per protocol.
        this.moleAlpha = 1.0;
        this.crosshairAlpha = this.fellowAlpha;
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        this.level = 1;
        const speed = this.settings.speed || 'normal';
        this.moleLifespan = LIFESPAN_MS[speed] || LIFESPAN_MS.normal;
        this.spawnInterval =
            SPAWN_INTERVAL_MS[speed] || SPAWN_INTERVAL_MS.normal;
        this.maxMoles = MAX_MOLES[speed] || MAX_MOLES.normal;

        // Background grid + border (both eyes)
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

        // Build grid of holes (gray — both eyes)
        this.holes = this.buildHoleGrid();

        // Score tracking
        this.hits = 0;
        this.totalHits = 0;
        this.totalSpawned = 0;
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

        // Crosshair cursor (fellow eye)
        this.crosshair = this.add.graphics();
        this.drawCrosshair(ccx, ccy);

        // Active moles: { holeIndex, container, popTween, spawnTime }
        this.moles = [];
        // Track which holes have moles to prevent double-spawn
        this.occupiedHoles = new Set();
        // The one mole currently in the "active hole" (strong-eye marker) —
        // only this mole is a valid whack (dichoptic fusion requirement).
        this.markedMole = null;
        // Empty decoy markers on unoccupied holes prevent strong-eye-only whacks.
        this.decoyMarkers = [];

        // Input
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
                this.tryHitMole(pointer.x, pointer.y);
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
        this.lastSpawnTime = 0;

        // Tab blur -> auto-pause
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Countdown, then start
        this.isPaused = true;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive()) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.spawnMole();
        });
    }

    buildHoleGrid() {
        const holes = [];
        const gridW = this.field.w * 0.8;
        const gridH = this.field.h * 0.65;
        const gridX = this.field.x + (this.field.w - gridW) / 2;
        const gridY = this.field.y + (this.field.h - gridH) / 2 + 15;

        const cellW = gridW / GRID_COLS;
        const cellH = gridH / GRID_ROWS;

        for (let row = 0; row < GRID_ROWS; row++) {
            for (let col = 0; col < GRID_COLS; col++) {
                const cx = gridX + cellW * col + cellW / 2;
                const cy = gridY + cellH * row + cellH / 2;

                // Hole base: dark ellipse (gray, both eyes)
                const holeG = this.add.graphics();
                holeG.fillStyle(COLORS.GRAY, 0.15);
                holeG.fillEllipse(
                    cx,
                    cy + HOLE_RADIUS * 0.3,
                    HOLE_RADIUS * 2.2,
                    HOLE_RADIUS * 1.2,
                );

                // Hole ring
                holeG.lineStyle(1.5, COLORS.GRAY, 0.25);
                holeG.strokeEllipse(
                    cx,
                    cy + HOLE_RADIUS * 0.3,
                    HOLE_RADIUS * 2.2,
                    HOLE_RADIUS * 1.2,
                );

                holes.push({ x: cx, y: cy, graphics: holeG });
            }
        }

        return holes;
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
        if (this.markedMole?.marker) {
            this.markedMole.marker.setAlpha(alpha);
        }
        for (const d of this.decoyMarkers || []) {
            d.ring?.setAlpha?.(alpha);
        }
    }

    spawnMole() {
        if (this.isPaused || this.gameEnded) return;
        if (this.moles.length >= this.maxMoles) return;

        // Pick a random unoccupied hole
        const availableIndices = [];
        for (let i = 0; i < this.holes.length; i++) {
            if (!this.occupiedHoles.has(i)) {
                availableIndices.push(i);
            }
        }
        if (availableIndices.length === 0) return;

        const holeIndex = Phaser.Math.RND.pick(availableIndices);
        // Remove any decoy ring on the hole where a new mole emerges
        this.decoyMarkers = (this.decoyMarkers || []).filter((d) => {
            if (d.holeIndex === holeIndex) {
                d.ring?.destroy?.();
                return false;
            }
            return true;
        });
        const hole = this.holes[holeIndex];

        // Mole visual: colored circle with glow (target eye only)
        const container = this.add.container(hole.x, hole.y);
        container.setScale(0);

        // Mole body — glow circle
        const glowOuter = this.add.circle(
            0,
            0,
            MOLE_RADIUS * 1.5,
            this.moleColor,
            this.moleAlpha * 0.08,
        );
        const glowMid = this.add.circle(
            0,
            0,
            MOLE_RADIUS * 1.2,
            this.moleColor,
            this.moleAlpha * 0.12,
        );
        const body = this.add.circle(
            0,
            0,
            MOLE_RADIUS,
            this.moleColor,
            this.moleAlpha,
        );
        const highlight = this.add.circle(
            0,
            -MOLE_RADIUS * 0.3,
            MOLE_RADIUS * 0.35,
            this.moleColor,
            Math.min(this.moleAlpha * 1.3, 1),
        );

        // Eyes & nose strictly on mole/black channel (no gray binocular leak)
        const eyeL = this.add.circle(-7, -5, 3.5, COLORS.BLACK, 0.9);
        const eyeR = this.add.circle(7, -5, 3.5, COLORS.BLACK, 0.9);
        const nose = this.add.circle(0, 3, 2.5, this.moleColor, 0.65);

        container.add([glowOuter, glowMid, body, highlight, eyeL, eyeR, nose]);

        // Pop-up tween (scale 0 -> 1)
        const popTween = this.tweens.add({
            targets: container,
            scaleX: 1,
            scaleY: 1,
            duration: 200,
            ease: 'Back.easeOut',
        });

        const entry = {
            holeIndex,
            container,
            popTween,
            spawnTime: this.safetyTimer.getElapsedMs(),
        };

        this.moles.push(entry);
        this.occupiedHoles.add(holeIndex);
        this.totalSpawned++;
        this.ensureMarkedHole();
    }

    // Attach the strong-eye "active hole" marker (ring) to a mole \u2014 this is
    // the only mole that is a valid whack until it's hit or expires.
    attachMarker(entry) {
        const marker = this.add.circle(
            entry.container.x,
            entry.container.y,
            MOLE_RADIUS + MARKER_EXTRA_RADIUS,
            this.crosshairColor,
            0,
        );
        marker.setStrokeStyle(3, this.crosshairColor, 1);
        marker.setAlpha(this.crosshairAlpha);
        marker.setDepth(50);
        entry.marker = marker;
        entry.hasMarker = true;
        this.markedMole = entry;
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
        if (!this.holes?.length) return;
        const emptyIndices = [];
        for (let i = 0; i < this.holes.length; i++) {
            if (!this.occupiedHoles.has(i)) {
                emptyIndices.push(i);
            }
        }
        const decoyCount = Math.min(
            emptyIndices.length,
            this.level >= 2 ? 2 : 1,
        );
        for (let i = 0; i < decoyCount; i++) {
            const pickPos = Math.floor(Math.random() * emptyIndices.length);
            const [holeIdx] = emptyIndices.splice(pickPos, 1);
            const hole = this.holes[holeIdx];
            const ring = this.add
                .circle(
                    hole.x,
                    hole.y,
                    MOLE_RADIUS + MARKER_EXTRA_RADIUS,
                    this.crosshairColor,
                    0,
                )
                .setStrokeStyle(3, this.crosshairColor, 1)
                .setAlpha(this.crosshairAlpha)
                .setDepth(50);
            this.decoyMarkers.push({ holeIndex: holeIdx, ring });
        }
    }

    // Guarantee exactly one active mole carries the marker whenever any
    // mole is up (keeps the game playable for 4-7 year olds).
    ensureMarkedHole() {
        if (this.markedMole && this.moles.includes(this.markedMole)) return;
        this.markedMole = null;
        if (this.moles.length === 0) return;
        this.attachMarker(Phaser.Math.RND.pick(this.moles));
    }

    tryHitMole(px, py) {
        for (let i = this.moles.length - 1; i >= 0; i--) {
            const m = this.moles[i];
            const dx = px - m.container.x;
            const dy = py - m.container.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const hitRadius = HOLE_RADIUS + 8;
            if (dist <= hitRadius) {
                // Topmost mole under the tap \u2014 only counts if its hole
                // carries the strong-eye marker (fusion required to see it).
                if (isValidHit(m.hasMarker, dist, hitRadius)) {
                    this.hitMole(i);
                } else {
                    SynthSounds.miss();
                    this.recordDichopticTrial(false);
                }
                return;
            }
        }
        // Whacking an unoccupied fellow-eye decoy ring counts as a miss
        for (const d of this.decoyMarkers || []) {
            const hole = this.holes?.[d.holeIndex];
            if (
                hole &&
                Math.hypot(px - hole.x, py - hole.y) <= HOLE_RADIUS + 8
            ) {
                SynthSounds.miss();
                this.recordDichopticTrial(false);
                return;
            }
        }
    }

    hitMole(index) {
        const m = this.moles[index];
        const { x, y } = m.container;

        m.popTween.stop();
        this.occupiedHoles.delete(m.holeIndex);
        if (m.marker) m.marker.destroy();
        if (this.markedMole === m) this.markedMole = null;

        // Squash animation then destroy
        this.tweens.add({
            targets: m.container,
            scaleX: 1.3,
            scaleY: 0.2,
            alpha: 0,
            duration: 150,
            ease: 'Power2',
            onComplete: () => m.container.destroy(),
        });
        this.moles.splice(index, 1);

        SynthSounds.hit();
        GameVFX.particleBurst(this, x, y, this.moleColor, 8);
        GameVFX.scorePopup(this, x, y);

        this.recordDichopticTrial(true);
        this.ensureMarkedHole();

        this.hits++;
        this.totalHits++;
        if (this.hud)
            this.hud.scoreText.setText(`\u2605 ${this.hits}/${WIN_COUNT}`);

        if (this.hits >= WIN_COUNT) {
            this.nextLevel();
            return;
        }
    }

    expireMole(index) {
        const m = this.moles[index];

        m.popTween.stop();
        this.occupiedHoles.delete(m.holeIndex);
        if (m.marker) m.marker.destroy();
        if (this.markedMole === m) this.markedMole = null;

        // Sink back down
        this.tweens.add({
            targets: m.container,
            scaleX: 0,
            scaleY: 0,
            duration: 200,
            ease: 'Power2',
            onComplete: () => m.container.destroy(),
        });
        this.moles.splice(index, 1);

        SynthSounds.miss();

        this.recordDichopticTrial(false);
        this.ensureMarkedHole();
    }

    shutdown() {
        EventBus.removeListener('start-whackmole-game', this.startGameHandler);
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
        if (this.isPaused || this.gameEnded) return;
        if (!this.safetyTimer) return;

        const now = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(now);

        // Check mole lifespans
        for (let i = this.moles.length - 1; i >= 0; i--) {
            const m = this.moles[i];
            const age = now - m.spawnTime;
            if (age >= this.moleLifespan) {
                this.expireMole(i);
            }
        }

        // Spawn new moles at intervals
        if (
            now - this.lastSpawnTime >= this.spawnInterval &&
            this.moles.length < this.maxMoles
        ) {
            this.lastSpawnTime = now;
            this.spawnMole();
        }

        // HUD update
        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                this.safetyTimer.getElapsedMs(),
                `\u2605 ${this.hits}/${WIN_COUNT}`,
            );
        }
    }

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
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
                this.isPaused = false;
                this.safetyTimer.resume();
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.clearDecoyMarkers();
        this.hits = 0;
        if (this.hud)
            this.hud.scoreText.setText(`\u2605 ${this.hits}/${WIN_COUNT}`);
        // Increase difficulty: shorter lifespan, faster spawns
        this.moleLifespan = Math.max(600, Math.round(this.moleLifespan * 0.85));
        this.spawnInterval = Math.max(
            400,
            Math.round(this.spawnInterval * 0.85),
        );
        this.maxMoles = Math.min(this.maxMoles + 1, GRID_COLS * GRID_ROWS - 2);
    }

    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer.stop();
        const stats = this.getDichopticStats();

        const result = {
            game: 'whackmole',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(this.safetyTimer.getElapsedMs() / 1000),
            caught: this.totalHits,
            total_spawned: this.totalSpawned,
            hit_rate:
                this.totalSpawned > 0
                    ? Math.round((this.totalHits / this.totalSpawned) * 100) /
                      100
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
