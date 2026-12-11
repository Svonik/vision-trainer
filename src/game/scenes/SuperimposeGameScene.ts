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
import {
    CUTOUT_BLACK,
    drawBird,
    drawBowl,
    drawButterfly,
    drawCage,
    drawFish,
    drawHangar,
    drawNetFrame,
    drawRocket,
} from '../vfx/DichopticShapes';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import { TouchControls } from '../vfx/TouchControls';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

export const SUPERIMPOSE_SHAPES = [
    'circle',
    'square',
    'triangle',
    'star',
] as const;

const ROUNDS_PER_LEVEL = 10;
const HOLD_MATCH_MS = 550;
const HOLD_WRONG_MS = 550;
const TRIAL_TIMEOUTS_MS = {
    slow: 18000,
    normal: 14000,
    fast: 10000,
    pro: 8000,
};

export interface LevelPrecision {
    cageRadius: number;
    figureRadius: number;
    alignTolerance: number;
}

export function getLevelPrecision(level: number): LevelPrecision {
    const clamped = Math.max(
        1,
        Math.min(8, Number.isFinite(level) ? level : 1),
    );
    const tLevel = (clamped - 1) / 7;
    return {
        cageRadius: Math.round(38 - (38 - 26) * tLevel),
        figureRadius: Math.round(21 - (21 - 14) * tLevel),
        alignTolerance: Math.round(24 - (24 - 12) * tLevel),
    };
}

export function isSuperimposed(
    figX: number,
    figY: number,
    targetX: number,
    targetY: number,
    tolerance: number,
): boolean {
    return Math.hypot(figX - targetX, figY - targetY) <= tolerance;
}

export function isMatchingEnclosure(
    figureShape: string,
    targetShape: string,
): boolean {
    return figureShape === targetShape;
}

export function resolveSuperimposeChannels(
    eyeConfig: string | undefined,
    glassesType: string | undefined,
): { figureColor: number; enclosureColor: number } {
    const colors = resolveEyeChannelColors(eyeConfig, glassesType);
    return {
        figureColor: colors.fellowColor,
        enclosureColor: colors.amblyopicColor,
    };
}

export default class SuperimposeGameScene extends DichopticScene {
    constructor() {
        super('SuperimposeGameScene');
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
                this.togglePause(data);
            }
        };

        EventBus.on('start-superimpose-game', this.startGameHandler);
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

        const { figureColor, enclosureColor } = resolveSuperimposeChannels(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.figureColor = figureColor;
        this.enclosureColor = enclosureColor;
        this.initDichoptics(this.settings);

        this.figureAlpha = this.fellowAlpha;
        this.enclosureAlpha = 1.0;

        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        // Frame & binocular fusion-lock anchor (gray — both eyes)
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        this.drawBinocularFusionFrame(this.field);
        this.drawFusionAnchors();

        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;
        const crossSize = Math.max(
            fw * GAME.FIXATION_CROSS_RATIO,
            GAME.FIXATION_CROSS_MIN_PX,
        );
        GameVisuals.styledCross(this, ccx, ccy, crossSize);

        // Game state
        this.level = 1;
        const precision = getLevelPrecision(this.level);
        this.currentCageRadius = precision.cageRadius;
        this.currentFigureRadius = precision.figureRadius;
        this.currentAlignTolerance = precision.alignTolerance;
        this.score = 0;
        this.totalAligned = 0;
        this.totalRounds = 0;
        this.trialTimeoutMs =
            TRIAL_TIMEOUTS_MS[this.settings.speed] || TRIAL_TIMEOUTS_MS.normal;
        this.trialElapsedMs = 0;
        this.holdElapsedMs = 0;
        this.heldCage = null;
        this.wrongHeldCage = null;
        this.cages = [];
        this.figureShape = SUPERIMPOSE_SHAPES[0];
        this.wingPhase = 0;
        this.figX = ccx;
        this.figY = ccy;
        this.figVX = 0;
        this.figVY = 0;
        this.pointerDragDX = 0;
        this.pointerDragDY = 0;
        this.lastPointerX = null;
        this.lastPointerY = null;
        this.resumeGraceUntil = 0;

        // HUD
        this.hud = GameVisuals.createHUD(this, this.field);
        this.add
            .text(ccx, fy + fh - 16, t('superimpose.hint'), {
                fontSize: '12px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0.5, 1)
            .setAlpha(0.75);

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

        // Graphics layers: cages (amblyopic), fusion arc (gray), movable figure (fellow)
        this.cagesGraphics = this.add.graphics();
        this.progressGraphics = this.add.graphics();
        this.figureGraphics = this.add.graphics();

        // Input
        this.cursors = this.input.keyboard?.createCursorKeys() || {};
        this.wasd = this.input.keyboard
            ? {
                  up: this.input.keyboard.addKey(
                      Phaser.Input.Keyboard.KeyCodes.W,
                  ),
                  down: this.input.keyboard.addKey(
                      Phaser.Input.Keyboard.KeyCodes.S,
                  ),
                  left: this.input.keyboard.addKey(
                      Phaser.Input.Keyboard.KeyCodes.A,
                  ),
                  right: this.input.keyboard.addKey(
                      Phaser.Input.Keyboard.KeyCodes.D,
                  ),
              }
            : null;
        this.spaceKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE,
        );
        this.escKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );

        this.input.on('pointermove', (pointer) => {
            if (this.isPaused || this.countdownActive || this.gameEnded) return;
            if (this.lastPointerX !== null && this.lastPointerY !== null) {
                this.pointerDragDX += pointer.x - this.lastPointerX;
                this.pointerDragDY += pointer.y - this.lastPointerY;
            }
            this.lastPointerX = pointer.x;
            this.lastPointerY = pointer.y;
        });
        this.input.on('pointerup', () => {
            const touchConsumedRecently =
                this.time.now - (this._touchConsumedAt ?? -1000) < 100;
            if (
                !this.isPaused &&
                !this.countdownActive &&
                !this.gameEnded &&
                !touchConsumedRecently &&
                this.time.now >= this.resumeGraceUntil
            ) {
                this.tryManualConfirm();
            }
        });

        this.touchDPad = TouchControls.createDPad(this, this.field);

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

        this.isPaused = true;
        this.countdownActive = true;
        this.pauseOverlay = null;
        this.gameEnded = false;

        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        this.spawnRound();

        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
        });
    }

    drawFusionAnchors() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const g = this.add.graphics();
        g.lineStyle(2, COLORS.GRAY, 0.35);
        const inset = 18;
        const bracket = 16;
        // 4 gray binocular registration brackets (fusion lock)
        const corners = [
            [fx + inset, fy + inset, 1, 1],
            [fx + fw - inset, fy + inset, -1, 1],
            [fx + inset, fy + fh - inset, 1, -1],
            [fx + fw - inset, fy + fh - inset, -1, -1],
        ];
        for (const [cx, cy, sx, sy] of corners) {
            g.beginPath();
            g.moveTo(cx + sx * bracket, cy);
            g.lineTo(cx, cy);
            g.lineTo(cx, cy + sy * bracket);
            g.strokePath();
        }
    }

    updateFellowEyeAlpha(alpha) {
        this.figureAlpha = alpha;
        if (this.figureGraphics) {
            this.drawFigure();
        }
    }

    spawnRound() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const precision = getLevelPrecision(this.level || 1);
        this.currentCageRadius = precision.cageRadius;
        this.currentFigureRadius = precision.figureRadius;
        this.currentAlignTolerance = precision.alignTolerance;
        const cageRadius = this.currentCageRadius;

        const cageCount = this.level >= 2 ? 3 : 2;
        const shapesPool = [...SUPERIMPOSE_SHAPES];
        const targetIdx = Math.floor(Math.random() * shapesPool.length);
        this.figureShape = shapesPool[targetIdx];

        const decoyShapes = shapesPool.filter((s) => s !== this.figureShape);
        const roundShapes = [this.figureShape];
        for (let i = 1; i < cageCount; i++) {
            roundShapes.push(decoyShapes[(i - 1) % decoyShapes.length]);
        }
        // Shuffle cage shapes so target side changes every round
        for (let i = roundShapes.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [roundShapes[i], roundShapes[j]] = [roundShapes[j], roundShapes[i]];
        }

        this.cages = [];
        const padX = cageRadius + 46;
        const padY = cageRadius + 62;
        const availW = fw - padX * 2;
        const minSep = cageRadius * 2.8;

        for (let i = 0; i < cageCount; i++) {
            let cx = fx + padX + ((i + 0.5) / cageCount) * availW;
            let cy = fy + padY + Math.random() * (fh - padY * 2);
            for (let attempt = 0; attempt < 20; attempt++) {
                const candX =
                    fx +
                    padX +
                    (i / cageCount) * availW +
                    Math.random() * (availW / cageCount);
                const candY = fy + padY + Math.random() * (fh - padY * 2);
                const tooCloseToOther = this.cages.some(
                    (c) => Math.hypot(c.x - candX, c.y - candY) < minSep,
                );
                if (!tooCloseToOther) {
                    cx = candX;
                    cy = candY;
                    break;
                }
            }
            this.cages.push({
                baseX: cx,
                baseY: cy,
                x: cx,
                y: cy,
                shape: roundShapes[i],
                driftPhase: Math.random() * Math.PI * 2,
            });
        }

        // Start player figure at center-bottom or opposite the target cage
        this.figX = fx + fw / 2;
        this.figY = fy + fh / 2;
        this.figVX = 0;
        this.figVY = 0;
        this.pointerDragDX = 0;
        this.pointerDragDY = 0;
        this.trialElapsedMs = 0;
        this.holdElapsedMs = 0;
        this.heldCage = null;
        this.wrongHeldCage = null;
        this.totalRounds++;

        this.drawCages();
        this.drawFigure();
        this.drawProgressArc(0);
    }

    drawCages() {
        if (!this.cagesGraphics) return;
        const g = this.cagesGraphics;
        g.clear();

        const cageRadius =
            this.currentCageRadius ??
            getLevelPrecision(this.level || 1).cageRadius;

        for (const cage of this.cages) {
            // Amblyopic eye always 100%: paired synoptophore enclosures
            switch (cage.shape) {
                case 'circle':
                    drawCage(
                        g,
                        cage.x,
                        cage.y,
                        cageRadius,
                        this.enclosureColor,
                        this.enclosureAlpha,
                    );
                    break;
                case 'triangle':
                    drawHangar(
                        g,
                        cage.x,
                        cage.y,
                        cageRadius,
                        this.enclosureColor,
                        this.enclosureAlpha,
                    );
                    break;
                case 'square':
                    drawBowl(
                        g,
                        cage.x,
                        cage.y,
                        cageRadius,
                        this.enclosureColor,
                        this.enclosureAlpha,
                    );
                    break;
                case 'star':
                    drawNetFrame(
                        g,
                        cage.x,
                        cage.y,
                        cageRadius,
                        this.enclosureColor,
                        this.enclosureAlpha,
                    );
                    break;
            }

            // Crisp bifoveal center pip at L3+ (100% amblyopic channel + #000000 center cutout)
            if ((this.level || 1) >= 3) {
                g.fillStyle(this.enclosureColor, this.enclosureAlpha);
                g.fillCircle(cage.x, cage.y, 3.5);
                g.fillStyle(CUTOUT_BLACK, 1);
                g.fillCircle(cage.x, cage.y, 1.5);
            }
        }
    }

    drawFigure() {
        if (!this.figureGraphics) return;
        const g = this.figureGraphics;
        g.clear();

        const figureRadius =
            this.currentFigureRadius ??
            getLevelPrecision(this.level || 1).figureRadius;

        // Fellow eye adaptive contrast: single-pass 1.0 * figureAlpha silhouette
        switch (this.figureShape) {
            case 'circle':
                drawBird(
                    g,
                    this.figX,
                    this.figY,
                    figureRadius,
                    this.figureColor,
                    this.figureAlpha,
                    { wingPhase: this.wingPhase ?? 0 },
                );
                break;
            case 'triangle':
                drawRocket(
                    g,
                    this.figX,
                    this.figY,
                    figureRadius,
                    this.figureColor,
                    this.figureAlpha,
                );
                break;
            case 'square':
                drawFish(
                    g,
                    this.figX,
                    this.figY,
                    figureRadius,
                    this.figureColor,
                    this.figureAlpha,
                );
                break;
            case 'star':
                drawButterfly(
                    g,
                    this.figX,
                    this.figY,
                    figureRadius,
                    this.figureColor,
                    this.figureAlpha,
                );
                break;
        }
    }

    drawProgressArc(fraction, cage = this.heldCage || this.wrongHeldCage) {
        if (!this.progressGraphics) return;
        const g = this.progressGraphics;
        g.clear();
        if (fraction <= 0 || !cage) return;

        const cageRadius =
            this.currentCageRadius ??
            getLevelPrecision(this.level || 1).cageRadius;

        // Neutral-gray binocular hold-timer arc (identical on correct vs decoy cages)
        g.lineStyle(3, COLORS.GRAY, 0.45);
        g.beginPath();
        g.arc(
            cage.x,
            cage.y,
            cageRadius + 8,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * Math.min(1, fraction),
            false,
        );
        g.strokePath();
    }

    tryManualConfirm() {
        const alignTolerance =
            this.currentAlignTolerance ??
            getLevelPrecision(this.level || 1).alignTolerance;
        for (const cage of this.cages) {
            if (
                isSuperimposed(
                    this.figX,
                    this.figY,
                    cage.x,
                    cage.y,
                    alignTolerance,
                )
            ) {
                if (isMatchingEnclosure(this.figureShape, cage.shape)) {
                    this.handleRoundSuccess(cage);
                } else {
                    this.handleRoundFail();
                }
                return;
            }
        }
    }

    handleRoundSuccess(cage) {
        SynthSounds.score();
        GameVFX.particleBurst(
            this,
            cage.x,
            cage.y,
            this.enclosureColor,
            10,
            this.enclosureAlpha,
        );
        const cageRadius =
            this.currentCageRadius ??
            getLevelPrecision(this.level || 1).cageRadius;
        GameVFX.channelFlash(
            this,
            cage.x,
            cage.y,
            cageRadius + 8,
            this.enclosureColor,
            0.85,
            180,
        );
        GameVFX.scorePopup(this, cage.x, cage.y - 25);

        this.recordDichopticTrial(true);
        this.score++;
        this.totalAligned++;
        if (this.hud) {
            this.hud.scoreText.setText(`★ ${this.score}/${ROUNDS_PER_LEVEL}`);
        }

        if (this.score >= ROUNDS_PER_LEVEL) {
            this.nextLevel();
        } else {
            this.spawnRound();
        }
    }

    handleRoundFail() {
        SynthSounds.miss();
        GameVFX.screenShake(this, 4, 150);
        this.recordDichopticTrial(false);
        this.spawnRound();
    }

    update(_time, delta) {
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused || this.gameEnded) return;
        if (!this.safetyTimer) return;

        const elapsed = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(elapsed);

        // Relative velocity-integrated control on both X and Y
        let cmdVx = 0;
        let cmdVy = 0;
        const leftDown =
            this.cursors.left?.isDown ||
            this.wasd?.left?.isDown ||
            this.touchDPad?.left?.isDown;
        const rightDown =
            this.cursors.right?.isDown ||
            this.wasd?.right?.isDown ||
            this.touchDPad?.right?.isDown;
        const upDown =
            this.cursors.up?.isDown ||
            this.wasd?.up?.isDown ||
            this.touchDPad?.up?.isDown;
        const downDown =
            this.cursors.down?.isDown ||
            this.wasd?.down?.isDown ||
            this.touchDPad?.down?.isDown;

        if (leftDown) cmdVx = -PLATFORM_KEYBOARD_SPEED;
        else if (rightDown) cmdVx = PLATFORM_KEYBOARD_SPEED;
        else {
            cmdVx = pointerDragToVelocity(
                this.pointerDragDX,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }

        if (upDown) cmdVy = -PLATFORM_KEYBOARD_SPEED;
        else if (downDown) cmdVy = PLATFORM_KEYBOARD_SPEED;
        else {
            cmdVy = pointerDragToVelocity(
                this.pointerDragDY,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }

        this.pointerDragDX = 0;
        this.pointerDragDY = 0;

        const figureRadius =
            this.currentFigureRadius ??
            getLevelPrecision(this.level || 1).figureRadius;
        const cageRadius =
            this.currentCageRadius ??
            getLevelPrecision(this.level || 1).cageRadius;
        const alignTolerance =
            this.currentAlignTolerance ??
            getLevelPrecision(this.level || 1).alignTolerance;

        const pad = figureRadius + 8;
        const nextX = stepControl(
            { x: this.figX, vx: this.figVX },
            cmdVx,
            {
                minX: this.field.x + pad,
                maxX: this.field.x + this.field.w - pad,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        const nextY = stepControl(
            { x: this.figY, vx: this.figVY },
            cmdVy,
            {
                minX: this.field.y + 36 + pad,
                maxX: this.field.y + this.field.h - pad,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        this.figX = nextX.x;
        this.figVX = nextX.vx;
        this.figY = nextY.x;
        this.figVY = nextY.vx;

        // Smooth wing animation for bird figure
        this.wingPhase = (this.wingPhase ?? 0) + (delta / 1000) * 6.5;

        // Gentle cage drift on Level 3+
        if (this.level >= 3) {
            const amp = Math.min(28, 12 + (this.level - 3) * 4);
            for (const cage of this.cages) {
                cage.driftPhase += (delta / 1000) * 1.4;
                cage.y = Phaser.Math.Clamp(
                    cage.baseY + Math.sin(cage.driftPhase) * amp,
                    this.field.y + cageRadius + 42,
                    this.field.y + this.field.h - cageRadius - 30,
                );
            }
            this.drawCages();
        }

        this.drawFigure();

        if (this.spaceKey && Phaser.Input.Keyboard.JustDown(this.spaceKey)) {
            this.tryManualConfirm();
            return;
        }

        // Hold-to-fuse detection (identical gray arc on correct vs decoy cages)
        const alignedCage = this.cages.find((cage) =>
            isSuperimposed(
                this.figX,
                this.figY,
                cage.x,
                cage.y,
                alignTolerance,
            ),
        );
        if (alignedCage) {
            const prevCage = this.heldCage || this.wrongHeldCage;
            if (prevCage !== alignedCage) {
                this.holdElapsedMs = 0;
            }
            this.holdElapsedMs += delta;
            if (isMatchingEnclosure(this.figureShape, alignedCage.shape)) {
                this.heldCage = alignedCage;
                this.wrongHeldCage = null;
                this.drawProgressArc(
                    this.holdElapsedMs / HOLD_MATCH_MS,
                    alignedCage,
                );
                if (this.holdElapsedMs >= HOLD_MATCH_MS) {
                    this.handleRoundSuccess(alignedCage);
                    return;
                }
            } else {
                this.heldCage = null;
                this.wrongHeldCage = alignedCage;
                this.drawProgressArc(
                    this.holdElapsedMs / HOLD_WRONG_MS,
                    alignedCage,
                );
                if (this.holdElapsedMs >= HOLD_WRONG_MS) {
                    this.handleRoundFail();
                    return;
                }
            }
        } else {
            this.heldCage = null;
            this.wrongHeldCage = null;
            this.holdElapsedMs = 0;
            this.drawProgressArc(0);
        }

        // Trial timeout
        this.trialElapsedMs += delta;
        if (this.trialElapsedMs >= this.trialTimeoutMs) {
            this.handleRoundFail();
            return;
        }

        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                elapsed,
                `★ ${this.score}/${ROUNDS_PER_LEVEL}`,
            );
        }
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
            this.pointerDragDX = 0;
            this.pointerDragDY = 0;
            this.lastPointerX = null;
            this.lastPointerY = null;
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
        this.isPaused = true;
        this.safetyTimer?.pause();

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
                this.isPaused = false;
                this.safetyTimer?.resume();
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.score = 0;
        this.trialTimeoutMs = Math.max(
            5500,
            Math.round(this.trialTimeoutMs * 0.9),
        );
        if (this.hud) {
            this.hud.scoreText.setText(`★ 0/${ROUNDS_PER_LEVEL}`);
        }
        this.spawnRound();
    }

    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer?.stop();
        const stats = this.getDichopticStats();

        const result = {
            game: 'superimpose',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.totalAligned,
            total_spawned: this.totalRounds,
            hit_rate:
                this.totalRounds > 0
                    ? Math.min(
                          1,
                          Math.round(
                              (this.totalAligned / this.totalRounds) * 100,
                          ) / 100,
                      )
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

    shutdown() {
        EventBus.removeListener(
            'start-superimpose-game',
            this.startGameHandler,
        );
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }
}
