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

const MONSTER_SPEEDS = { slow: 40, normal: 70, fast: 110, pro: 160 };
const MONSTER_COUNT = { slow: 2, normal: 3, fast: 3, pro: 4 };
const WIN_CATCHES = 25;
const DIRECTION_CHANGE_MIN_MS = 1000;
const DIRECTION_CHANGE_MAX_MS = 3000;
const CROSSHAIR_SIZE = 16;
// Difficulty progression: speed increase per 5 catches
const SPEED_BOOST_PER_TIER = 0.05; // 5%
const CATCHES_PER_TIER = 5;

export default class CatchMonstersGameScene extends DichopticScene {
    constructor() {
        super('CatchMonstersGameScene');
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

        EventBus.on('start-catchmonsters-game', this.startGameHandler);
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
        this.platformColor = eyeColors.fellowColor;
        this.ballColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (platform) uses clinical contrast; amblyopic eye (monsters) always 100%
        this.platformAlpha = this.fellowAlpha;
        this.ballAlpha = 1.0;

        this.level = 1;
        this.baseSpeed = MONSTER_SPEEDS[this.settings.speed] || 70;
        this.activeMonsterCount = MONSTER_COUNT[this.settings.speed] || 3;
        this.monstersCaught = 0;
        this.totalCaught = 0;
        this.bonusScore = 0;
        this.totalMonsters = 0;
        this.speedTier = 0; // tracks difficulty progression tier
        this.resumeGraceUntil = 0;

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

        // Crosshair (platformColor — one eye)
        this.crosshair = {
            h: this.add
                .rectangle(ccx, ccy, CROSSHAIR_SIZE * 2, 2, this.platformColor)
                .setAlpha(this.platformAlpha),
            v: this.add
                .rectangle(ccx, ccy, 2, CROSSHAIR_SIZE * 2, this.platformColor)
                .setAlpha(this.platformAlpha),
            ring: this.add
                .circle(ccx, ccy, CROSSHAIR_SIZE / 2, this.platformColor, 0)
                .setStrokeStyle(1.5, this.platformColor)
                .setAlpha(this.platformAlpha),
        };
        this.setFellowEyeTargets(
            this.crosshair.h,
            this.crosshair.v,
            this.crosshair.ring,
        );

        // Monsters
        this.monsters = [];
        for (let i = 0; i < this.activeMonsterCount; i++) {
            this.spawnMonster();
        }

        this.escKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );
        this.cursors = this.input.keyboard?.createCursorKeys() || {};
        this.spaceKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE,
        );

        // Relative 2D pointer control for fellow-eye crosshair (requires visual tracking)
        this.crosshairX = ccx;
        this.crosshairY = ccy;
        this.crosshairVX = 0;
        this.crosshairVY = 0;
        this.pointerDragDX = 0;
        this.pointerDragDY = 0;
        this.lastPointerX = null;
        this.lastPointerY = null;

        this.input.on('pointermove', (pointer) => {
            if (this.isPaused || this.countdownActive || this.gameEnded) return;
            if (this.lastPointerX !== null && this.lastPointerY !== null) {
                this.pointerDragDX += pointer.x - this.lastPointerX;
                this.pointerDragDY += pointer.y - this.lastPointerY;
            }
            this.lastPointerX = pointer.x;
            this.lastPointerY = pointer.y;
        });

        // Click / Space → catch monster at crosshair position
        this.input.on('pointerup', () => {
            if (
                !this.isPaused &&
                !this.countdownActive &&
                !this.gameEnded &&
                this.time.now >= this.resumeGraceUntil
            ) {
                this.tryClick(this.crosshairX, this.crosshairY);
            }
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
        this.trailCounter = 0;
        this.gameEnded = false;

        // Tab blur → auto-pause (store reference for cleanup)
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Pause gameplay until countdown finishes
        this.isPaused = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
        });
    }

    spawnMonster() {
        const { x: fx, y: fy, w: fw, h: fh } = this.field;
        const radius = 15 + Math.random() * 10; // 15–25
        const margin = radius + 10;
        const mx = fx + margin + Math.random() * (fw - margin * 2);
        const my = fy + margin + Math.random() * (fh - margin * 2);

        // Compute current speed tier multiplier
        const tierMultiplier =
            1 +
            Math.floor(this.monstersCaught / CATCHES_PER_TIER) *
                SPEED_BOOST_PER_TIER;
        const effectiveBaseSpeed = this.baseSpeed * tierMultiplier;

        const circle = GameVisuals.glowCircle(
            this,
            mx,
            my,
            radius,
            this.ballColor,
            this.ballAlpha,
        );
        circle.setInteractive(
            new Phaser.Geom.Circle(0, 0, radius),
            Phaser.Geom.Circle.Contains,
        );
        GameVisuals.pulse(this, circle, 0.94, 1.06, 600 + Math.random() * 400);

        // Eyes — use ballColor (monster body color) to preserve dichoptic separation
        const eyeOfsX = radius * 0.3;
        const eyeOfsY = radius * 0.2;
        const eyeRadius = Math.max(2, radius * 0.15);
        const eyeL = this.add.circle(
            mx - eyeOfsX,
            my - eyeOfsY,
            eyeRadius,
            this.ballColor,
            0.9,
        );
        const eyeR = this.add.circle(
            mx + eyeOfsX,
            my - eyeOfsY,
            eyeRadius,
            this.ballColor,
            0.9,
        );

        // Initial random velocity
        const angle = Math.random() * Math.PI * 2;
        const speed = effectiveBaseSpeed * (0.8 + Math.random() * 0.4);
        const vx = Math.cos(angle) * speed;
        const vy = Math.sin(angle) * speed;

        const monster = {
            circle,
            eyeL,
            eyeR,
            radius,
            vx,
            vy,
            sinePhase: Math.random() * Math.PI * 2,
            sineAmp: 20 + Math.random() * 30,
            sineFreq: 0.8 + Math.random() * 1.2,
            baseVx: vx,
            baseVy: vy,
            dirChangeTimer: this.getNextDirChange(),
        };

        this.monsters.push(monster);
        this.totalMonsters++;
    }

    getNextDirChange() {
        return (
            DIRECTION_CHANGE_MIN_MS +
            Math.random() * (DIRECTION_CHANGE_MAX_MS - DIRECTION_CHANGE_MIN_MS)
        );
    }

    moveCrosshair(px, py) {
        this.crosshair.h.x = px;
        this.crosshair.h.y = py;
        this.crosshair.v.x = px;
        this.crosshair.v.y = py;
        this.crosshair.ring.x = px;
        this.crosshair.ring.y = py;
    }

    tryClick(px, py) {
        for (let i = this.monsters.length - 1; i >= 0; i--) {
            const m = this.monsters[i];
            const dx = px - m.circle.x;
            const dy = py - m.circle.y;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (dist <= m.radius + 8) {
                this.catchMonster(i);
                return;
            }
        }
        // Missed click — no monster caught
        this.recordDichopticTrial(false);
    }

    catchMonster(index) {
        const m = this.monsters[index];
        const { x, y } = m.circle;
        const { radius } = m;
        const isSmall = radius < 20;

        // Points: small = +2, large = +1 (bonusScore tracks weighted points; monstersCaught tracks catches 1:1)
        const points = isSmall ? 2 : 1;
        this.monstersCaught++;
        this.totalCaught++;
        this.bonusScore += points;
        if (this.hud)
            this.hud.scoreText.setText(
                `★ ${this.monstersCaught}/${WIN_CATCHES}`,
            );

        SynthSounds.hit();
        GameVFX.particleBurst(this, x, y, this.ballColor, 8);
        GameVFX.scorePopup(this, x, y - 20, `+${points}`);

        this.recordDichopticTrial(true);

        // Remove monster graphics
        m.circle.destroy();
        m.eyeL.destroy();
        m.eyeR.destroy();
        this.monsters.splice(index, 1);

        // Check difficulty tier progression: every CATCHES_PER_TIER catches, bump speed
        const newTier = Math.floor(this.monstersCaught / CATCHES_PER_TIER);
        if (newTier > this.speedTier) {
            this.speedTier = newTier;
            // Update existing monsters' base speed
            for (const mon of this.monsters) {
                const angle = Math.atan2(mon.baseVy, mon.baseVx);
                const currentMagnitude = Math.hypot(mon.baseVx, mon.baseVy);
                // Scale up proportionally
                const newSpeed = currentMagnitude * (1 + SPEED_BOOST_PER_TIER);
                mon.baseVx = Math.cos(angle) * newSpeed;
                mon.baseVy = Math.sin(angle) * newSpeed;
            }
        }

        if (this.monstersCaught >= WIN_CATCHES) {
            this.nextLevel();
            return;
        }

        // Spawn replacement
        this.time.delayedCall(500, () => {
            if (
                !this.isPaused &&
                !this.gameEnded &&
                this.monsters.length < this.activeMonsterCount
            ) {
                this.spawnMonster();
            }
        });
    }

    shutdown() {
        EventBus.removeListener(
            'start-catchmonsters-game',
            this.startGameHandler,
        );
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update(_time, delta) {
        // ESC to toggle pause — checked BEFORE isPaused guard so ESC can also unpause
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused || !this.monsters) return;

        const dt = delta / 1000;
        const { x: fx, y: fy, w: fw, h: fh } = this.field;

        // Relative velocity-integrated crosshair movement
        let cmdVx = 0;
        let cmdVy = 0;
        if (this.cursors.left?.isDown) cmdVx = -PLATFORM_KEYBOARD_SPEED;
        else if (this.cursors.right?.isDown) cmdVx = PLATFORM_KEYBOARD_SPEED;
        else {
            cmdVx = pointerDragToVelocity(
                this.pointerDragDX,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }
        if (this.cursors.up?.isDown) cmdVy = -PLATFORM_KEYBOARD_SPEED;
        else if (this.cursors.down?.isDown) cmdVy = PLATFORM_KEYBOARD_SPEED;
        else {
            cmdVy = pointerDragToVelocity(
                this.pointerDragDY,
                delta,
                PLATFORM_POINTER_SENSITIVITY,
            );
        }
        this.pointerDragDX = 0;
        this.pointerDragDY = 0;

        const nextX = stepControl(
            { x: this.crosshairX, vx: this.crosshairVX },
            cmdVx,
            {
                minX: fx + CROSSHAIR_SIZE,
                maxX: fx + fw - CROSSHAIR_SIZE,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        const nextY = stepControl(
            { x: this.crosshairY, vx: this.crosshairVY },
            cmdVy,
            {
                minX: fy + CROSSHAIR_SIZE,
                maxX: fy + fh - CROSSHAIR_SIZE,
                smoothing: PLATFORM_CONTROL_SMOOTHING,
                maxSpeed: PLATFORM_KEYBOARD_SPEED,
            },
            delta,
        );
        this.crosshairX = nextX.x;
        this.crosshairVX = nextX.vx;
        this.crosshairY = nextY.x;
        this.crosshairVY = nextY.vx;
        this.moveCrosshair(this.crosshairX, this.crosshairY);

        if (this.spaceKey && Phaser.Input.Keyboard.JustDown(this.spaceKey)) {
            this.tryClick(this.crosshairX, this.crosshairY);
        }

        for (const m of this.monsters) {
            // Direction change countdown
            m.dirChangeTimer -= delta;
            if (m.dirChangeTimer <= 0) {
                const tierMultiplier =
                    1 + this.speedTier * SPEED_BOOST_PER_TIER;
                const effectiveBaseSpeed = this.baseSpeed * tierMultiplier;
                const angle = Math.random() * Math.PI * 2;
                const speed = effectiveBaseSpeed * (0.8 + Math.random() * 0.4);
                m.baseVx = Math.cos(angle) * speed;
                m.baseVy = Math.sin(angle) * speed;
                m.dirChangeTimer = this.getNextDirChange();
            }

            // Sine-wave drift perpendicular to main direction
            m.sinePhase += m.sineFreq * dt;
            const perpX = -m.baseVy / (this.baseSpeed || 1);
            const perpY = m.baseVx / (this.baseSpeed || 1);
            const sineOffset = Math.sin(m.sinePhase) * m.sineAmp * dt;

            m.circle.x += m.baseVx * dt + perpX * sineOffset;
            m.circle.y += m.baseVy * dt + perpY * sineOffset;

            // Wrap around field edges
            if (m.circle.x < fx - m.radius) m.circle.x = fx + fw + m.radius;
            else if (m.circle.x > fx + fw + m.radius)
                m.circle.x = fx - m.radius;
            if (m.circle.y < fy - m.radius) m.circle.y = fy + fh + m.radius;
            else if (m.circle.y > fy + fh + m.radius)
                m.circle.y = fy - m.radius;

            // Sync eye positions
            const eyeOfsX = m.radius * 0.3;
            const eyeOfsY = m.radius * 0.2;
            m.eyeL.x = m.circle.x - eyeOfsX;
            m.eyeL.y = m.circle.y - eyeOfsY;
            m.eyeR.x = m.circle.x + eyeOfsX;
            m.eyeR.y = m.circle.y - eyeOfsY;
        }

        // Fix: trail counter moved OUTSIDE the monsters loop
        this.trailCounter++;
        if (this.trailCounter % 4 === 0) {
            for (const m of this.monsters) {
                GameVFX.addTrailDot(
                    this,
                    m.circle.x,
                    m.circle.y,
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
                    `★ ${this.monstersCaught}/${WIN_CATCHES}`,
                );
            }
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
            this.pointerDragDX = 0;
            this.pointerDragDY = 0;
            this.lastPointerX = null;
            this.lastPointerY = null;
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
                this.resetForNextLevel();
            },
        });
    }

    resetForNextLevel() {
        this.monstersCaught = 0;
        this.speedTier = 0;
        if (this.hud)
            this.hud.scoreText.setText(
                `★ ${this.monstersCaught}/${WIN_CATCHES}`,
            );
        this.baseSpeed *= 1.15;
        // Update all existing monsters' speed
        for (const m of this.monsters) {
            const angle = Math.atan2(m.baseVy, m.baseVx);
            const currentMagnitude = Math.hypot(m.baseVx, m.baseVy);
            const newSpeed = currentMagnitude * 1.15;
            m.baseVx = Math.cos(angle) * newSpeed;
            m.baseVy = Math.sin(angle) * newSpeed;
        }
        // Replenish missing monsters so a new level can never start empty
        while (this.monsters.length < this.activeMonsterCount) {
            this.spawnMonster();
        }
    }

    endGame(won) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer?.stop();

        const result = {
            game: 'catchmonsters',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.totalCaught,
            total_spawned: this.totalMonsters,
            hit_rate:
                this.totalMonsters > 0
                    ? Math.min(
                          1,
                          Math.round(
                              (this.totalCaught / this.totalMonsters) * 100,
                          ) / 100,
                      )
                    : 0,
            score: this.bonusScore,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            level: this.level,
            completed: won,
            fellow_contrast_start: this.getDichopticStats().fellowContrastStart,
            fellow_contrast_end: this.getDichopticStats().fellowContrastEnd,
            window_accuracy: this.getDichopticStats().accuracy,
            total_trials: this.contrastState.totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }
}
