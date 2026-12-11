// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { RUNNER_CHANNELS, roleColor } from '../dichoptic/winChannels';
import { EventBus } from '../EventBus';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

const SCROLL_SPEEDS = { slow: 140, normal: 200, fast: 270, pro: 350 };
const GRAVITY = 900; // px/s² — snappy jump feel
const JUMP_IMPULSE = -380; // px/s (first jump)
const DOUBLE_JUMP_IMPULSE = -340; // px/s (second jump — slightly weaker)
const OBSTACLE_SPAWN_MIN = 1200; // ms
const OBSTACLE_SPAWN_MAX = 2400; // ms
const RUNNER_X_RATIO = 0.18; // runner horizontal position within field
const GROUND_THICKNESS = 4;
const TRIAL_INTERVAL = 5; // record a "hit" trial every N obstacles passed

// Coins live on the fellow (runner) eye at variable, jump-required heights and
// are mandatory for level progress — so obstacle-avoidance alone (amblyopic eye
// only) can no longer level up. See RUNNER_CHANNELS / winChannels.ts.
const COIN_SPAWN_MIN = 900; // ms
const COIN_SPAWN_MAX = 1800; // ms
const COIN_SCORE = 5;
const COINS_PER_LEVEL = 3; // coins that must be collected to advance a level
const COIN_MIN_ALPHA = 0.4; // visibility floor even at low fellow-eye contrast

export default class RunnerGameScene extends DichopticScene {
    constructor() {
        super('RunnerGameScene');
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

        EventBus.on('start-runner-game', this.startGameHandler);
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

        // Eye colors — dichoptic split
        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        // Runner → fellowColor (one eye), Obstacles → amblyopicColor (other eye)
        this.runnerColor = eyeColors.fellowColor;
        this.obstacleColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);
        this.runnerAlpha = this.fellowAlpha;
        this.obstacleAlpha = 1.0;

        // Dichoptic channel paint — coins resolve to the fellow (runner) eye,
        // obstacles to the amblyopic eye (see RUNNER_CHANNELS / winChannels.ts).
        this.channelPaint = {
            fellowColor: this.runnerColor,
            amblyopicColor: this.obstacleColor,
            fellowAlpha: this.runnerAlpha,
            amblyopicAlpha: this.obstacleAlpha,
        };

        // Game state
        this.scrollSpeed = SCROLL_SPEEDS[this.settings.speed] || 200;
        this.score = 0;
        this.lives = 3;
        this.invulnerableUntilMs = 0;
        this.obstaclesPassed = 0;
        this.totalSpawned = 0;
        this.isPaused = false;
        this.pauseOverlay = null;
        this.gameOver = false;
        this.gameEnded = false;
        this.level = 1;
        this.obstaclesForNextLevel = 10;
        this.jumpsRemaining = 2;
        this.trailTimer = 0;

        // Background (BLACK — both eyes)
        this.add.rectangle(fx + fw / 2, fy + fh / 2, fw, fh, COLORS.BLACK);

        // Field border & grid (GRAY — both eyes)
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

        // Ground line (GRAY — both eyes)
        this.groundY = fy + fh - GROUND_THICKNESS;
        this.add.rectangle(
            fx + fw / 2,
            this.groundY + GROUND_THICKNESS / 2,
            fw,
            GROUND_THICKNESS,
            COLORS.GRAY,
            0.4,
        );

        // Runner character (platformColor — one eye)
        const runnerSize = Math.round(fw * 0.04);
        const runnerX = fx + fw * RUNNER_X_RATIO;
        const runnerStartY = this.groundY - runnerSize / 2;
        this.runner = { x: runnerX, y: runnerStartY, vy: 0, size: runnerSize };
        // Pass alpha 1 to glowRect; setFellowEyeTargets applies fellowAlpha cleanly (avoids alpha^2)
        this.runnerVisual = GameVisuals.glowRect(
            this,
            runnerX,
            runnerStartY,
            runnerSize,
            runnerSize,
            this.runnerColor,
            1,
            3,
        );
        GameVisuals.pulse(this, this.runnerVisual, 0.94, 1.06, 500);
        this.setFellowEyeTargets(this.runnerVisual);
        // Keep runnerAlpha / channelPaint / in-flight coins in sync when
        // clinical contrast steps (setFellowEyeTargets only covers runnerVisual).
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        // Obstacles array
        this.obstacles = [];
        this.obstacleGraphics = [];
        this.obstacleSpawnElapsedMs = 0;
        this.nextSpawnDelay = this.randomSpawnDelay();
        this.resumeGraceUntil = 0;

        // Coins (fellow eye) — mandatory for level progress
        this.coins = [];
        this.coinGraphics = [];
        this.coinsCollected = 0;
        this.levelCoins = 0;
        this.coinSpawnElapsedMs = 0;
        this.nextCoinDelay = this.randomCoinDelay();

        // HUD (GRAY — both eyes)
        this.hud = GameVisuals.createHUD(this, this.field, 3);

        // Pause button
        const pauseBtn = this.add
            .text(fx + 10, fy + fh - 20, t('game.pause'), {
                fontSize: '14px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setInteractive({ useHandCursor: true });
        pauseBtn.on('pointerup', (pointer, _lx, _ly, event) => {
            pointer?.event?.stopPropagation?.();
            event?.stopPropagation?.();
            this.togglePause();
        });

        // Input: click / tap to jump
        this.input.on('pointerup', () => {
            if (
                this.isPaused ||
                this.gameOver ||
                this.time.now < this.resumeGraceUntil
            )
                return;
            this.jump();
        });

        // Keyboard input
        this.spaceKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE,
        );
        this.upKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.UP,
        );
        this.wKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.W,
        );
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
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

        // Tab blur → auto-pause
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        // Pause until countdown finishes
        this.isPaused = true;
        this.countdownActive = true;
        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive()) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.obstacleSpawnElapsedMs = 0;
            this.coinSpawnElapsedMs = 0;
        });
    }

    shutdown() {
        EventBus.removeListener('start-runner-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }

    update(time, delta) {
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive
        ) {
            this.togglePause();
            return;
        }
        if (this.isPaused || this.gameOver) return;
        if (!this.runner) return;

        const dt = delta / 1000;
        if (this.runnerVisual) {
            this.runnerVisual.visible =
                time >= this.invulnerableUntilMs ||
                Math.floor(time / 120) % 2 === 0;
        }

        // Jump input (Space / Up / W)
        if (
            (this.spaceKey && Phaser.Input.Keyboard.JustDown(this.spaceKey)) ||
            (this.upKey && Phaser.Input.Keyboard.JustDown(this.upKey)) ||
            (this.wKey && Phaser.Input.Keyboard.JustDown(this.wKey))
        ) {
            this.jump();
        }

        // Runner physics — gravity
        const newVy = this.runner.vy + GRAVITY * dt;
        const newY = this.runner.y + newVy * dt;
        this.runner = { ...this.runner, vy: newVy, y: newY };

        // Ground collision
        const groundHitY = this.groundY - this.runner.size / 2;
        if (this.runner.y >= groundHitY) {
            this.runner = { ...this.runner, y: groundHitY, vy: 0 };
            this.jumpsRemaining = 2;
        }

        // Ceiling collision
        const ceilY = this.field.y + this.runner.size / 2;
        if (this.runner.y < ceilY) {
            this.runner = { ...this.runner, y: ceilY, vy: 0 };
        }

        // Update runner visual position
        if (this.runnerVisual) {
            this.runnerVisual.y = this.runner.y;
        }

        // Particle trail behind runner (throttled)
        this.trailTimer += delta;
        if (this.trailTimer > 60) {
            this.trailTimer = 0;
            const isAirborne = this.runner.y < groundHitY - 2;
            if (isAirborne) {
                GameVFX.addTrailDot(
                    this,
                    this.runner.x - this.runner.size / 2,
                    this.runner.y,
                    this.runnerColor,
                    2,
                    this.runnerAlpha * 0.5,
                );
            }
        }

        // Spawn obstacles (delta-accumulated so pause doesn't cause instant spawn)
        this.obstacleSpawnElapsedMs += delta;
        if (this.obstacleSpawnElapsedMs >= this.nextSpawnDelay) {
            this.spawnObstacle();
            this.obstacleSpawnElapsedMs = 0;
            this.nextSpawnDelay = this.randomSpawnDelay();
        }

        // Move obstacles and check collisions
        const moveAmount = this.scrollSpeed * dt;
        const toRemove = [];

        for (let i = 0; i < this.obstacles.length; i++) {
            const obs = this.obstacles[i];
            const updated = { ...obs, x: obs.x - moveAmount };
            this.obstacles[i] = updated;

            // Update graphic position
            const gfx = this.obstacleGraphics[i];
            if (gfx) gfx.x = updated.x;

            // Score: runner passed the obstacle
            if (
                !updated.scored &&
                updated.x + updated.w / 2 < this.runner.x - this.runner.size / 2
            ) {
                this.obstacles[i] = { ...updated, scored: true };
                this.obstaclesPassed++;
                this.score++;
                if (this.hud) this.hud.scoreText.setText(this.formatScoreHud());
                SynthSounds.score();

                // Record trial every TRIAL_INTERVAL obstacles
                if (this.obstaclesPassed % TRIAL_INTERVAL === 0) {
                    this.recordDichopticTrial(true);
                }

                // Level up requires enough coins too (see maybeLevelUp)
                this.maybeLevelUp();
            }

            // Collision detection (AABB)
            if (
                time >= this.invulnerableUntilMs &&
                this.checkCollision(this.runner, updated)
            ) {
                this.loseLife(time);
                return;
            }

            // Remove off-screen obstacles
            if (updated.x + updated.w / 2 < this.field.x) {
                toRemove.push(i);
            }
        }

        this.updateCoins(delta, moveAmount);

        // Remove off-screen (reverse order)
        for (let ri = toRemove.length - 1; ri >= 0; ri--) {
            const idx = toRemove[ri];
            if (this.obstacleGraphics[idx])
                this.obstacleGraphics[idx].destroy();
            this.obstacles.splice(idx, 1);
            this.obstacleGraphics.splice(idx, 1);
        }

        // Distance-based score (increases with time)
        const distanceScore = Math.floor(
            (this.scrollSpeed * (this.safetyTimer?.getElapsedMs() ?? 0)) / 5000,
        );
        this.score = Math.max(this.score, distanceScore);

        // HUD update
        if (this.safetyTimer) {
            const elapsed = this.safetyTimer.getElapsedMs();
            this.emitTimerTick(elapsed);
            if (this.hud) {
                GameVisuals.updateHUD(
                    this.hud,
                    this.level,
                    elapsed,
                    this.formatScoreHud(),
                    this.lives,
                );
            }
        }
    }

    formatScoreHud() {
        return `${this.score}m · ${this.levelCoins}/${COINS_PER_LEVEL}`;
    }

    jump() {
        if (!this.runner || this.jumpsRemaining <= 0) return;

        const isFirstJump = this.jumpsRemaining === 2;
        const impulse = isFirstJump ? JUMP_IMPULSE : DOUBLE_JUMP_IMPULSE;
        this.runner = { ...this.runner, vy: impulse };
        this.jumpsRemaining--;

        SynthSounds.launch();

        // Double-jump VFX — channel-pure expanding ring at feet
        if (!isFirstJump) {
            GameVFX.channelFlash(
                this,
                this.runner.x,
                this.runner.y + this.runner.size / 2,
                this.runner.size * 0.6,
                this.runnerColor,
                this.runnerAlpha,
                150,
            );
        }
    }

    spawnObstacle() {
        const { x: fx, w: fw, h: fh } = this.field;

        // Randomize obstacle type: short, medium, tall
        const types = [
            { wRatio: 0.03, hRatio: 0.06 }, // short
            { wRatio: 0.03, hRatio: 0.1 }, // medium
            { wRatio: 0.04, hRatio: 0.14 }, // tall
        ];

        // Higher levels can spawn taller obstacles
        const maxType = this.level >= 3 ? 3 : this.level >= 2 ? 2 : 2;
        const typeIdx = Phaser.Math.Between(0, maxType - 1);
        const obsType = types[typeIdx];

        const obsW = Math.round(fw * obsType.wRatio);
        const obsH = Math.round(fh * obsType.hRatio);
        const obsX = fx + fw + obsW;
        const obsY = this.groundY - obsH / 2;

        // Create glow rect for obstacle (obstacleColor — other eye)
        const gfx = GameVisuals.glowRect(
            this,
            obsX,
            obsY,
            obsW,
            obsH,
            this.obstacleColor,
            this.obstacleAlpha,
            2,
        );

        this.obstacles.push({
            x: obsX,
            y: obsY,
            w: obsW,
            h: obsH,
            scored: false,
        });
        this.obstacleGraphics.push(gfx);
        this.totalSpawned++;
    }

    randomSpawnDelay() {
        // Decrease spawn interval as level increases
        const levelFactor = Math.max(0.4, 1 - (this.level - 1) * 0.08);
        const min = OBSTACLE_SPAWN_MIN * levelFactor;
        const max = OBSTACLE_SPAWN_MAX * levelFactor;
        return Phaser.Math.Between(Math.round(min), Math.round(max));
    }

    randomCoinDelay() {
        return Phaser.Math.Between(COIN_SPAWN_MIN, COIN_SPAWN_MAX);
    }

    spawnCoin() {
        const { x: fx, w: fw, h: fh } = this.field;
        const coinR = Math.round(fw * 0.018);
        // Variable height above the running runner — always requires a jump, so
        // the coin cannot be collected without perceiving it (fellow eye).
        const coinY =
            this.groundY -
            Phaser.Math.Between(Math.round(fh * 0.08), Math.round(fh * 0.2));
        const coinX = fx + fw + coinR;

        // Fellow-eye contrast, floored so children can still see the coin.
        // Pass 1 to glowCircle and apply setAlpha(coinAlpha) once (avoids alpha^2).
        const coinAlpha = Math.max(
            this.contrastState.fellowEyeContrast / 100,
            COIN_MIN_ALPHA,
        );
        const gfx = GameVisuals.glowCircle(
            this,
            coinX,
            coinY,
            coinR,
            roleColor(RUNNER_CHANNELS, 'coins', this.channelPaint),
            1,
        );
        gfx.setAlpha(coinAlpha);
        GameVisuals.pulse(this, gfx, 0.85, 1.15, 500);

        this.coins.push({ x: coinX, y: coinY, r: coinR, collected: false });
        this.coinGraphics.push(gfx);
    }

    updateCoins(delta, moveAmount) {
        // Spawn
        this.coinSpawnElapsedMs += delta;
        if (this.coinSpawnElapsedMs >= this.nextCoinDelay) {
            this.spawnCoin();
            this.coinSpawnElapsedMs = 0;
            this.nextCoinDelay = this.randomCoinDelay();
        }

        // Move, collect, cull
        const remove = [];
        for (let i = 0; i < this.coins.length; i++) {
            const coin = this.coins[i];
            const updated = { ...coin, x: coin.x - moveAmount };
            this.coins[i] = updated;

            const cg = this.coinGraphics[i];
            if (cg) cg.x = updated.x;

            if (!updated.collected && this.checkCoinCollect(updated)) {
                this.coins[i] = { ...updated, collected: true };
                this.collectCoin(updated);
                remove.push(i);
                continue;
            }

            if (updated.x + updated.r < this.field.x) {
                if (!updated.collected) {
                    this.recordDichopticTrial(false);
                }
                remove.push(i);
            }
        }

        for (let ri = remove.length - 1; ri >= 0; ri--) {
            const idx = remove[ri];
            if (this.coinGraphics[idx]) this.coinGraphics[idx].destroy();
            this.coins.splice(idx, 1);
            this.coinGraphics.splice(idx, 1);
        }
    }

    checkCoinCollect(coin) {
        const dx = Math.abs(this.runner.x - coin.x);
        const dy = Math.abs(this.runner.y - coin.y);
        return (
            dx < this.runner.size / 2 + coin.r &&
            dy < this.runner.size / 2 + coin.r
        );
    }

    collectCoin(coin) {
        this.coinsCollected++;
        this.levelCoins++;
        this.score += COIN_SCORE;
        if (this.hud) this.hud.scoreText.setText(this.formatScoreHud());

        SynthSounds.score();
        GameVFX.scorePopup(this, coin.x, coin.y - 10, `+${COIN_SCORE}`);
        const coinColor = roleColor(
            RUNNER_CHANNELS,
            'coins',
            this.channelPaint,
        );
        const coinAlpha = Math.max(this.runnerAlpha, COIN_MIN_ALPHA);
        GameVFX.channelFlash(
            this,
            coin.x,
            coin.y,
            coin.r * 1.6,
            coinColor,
            coinAlpha,
            150,
        );

        // Hit trial — coin collected
        this.recordDichopticTrial(true);

        this.maybeLevelUp();
    }

    maybeLevelUp() {
        if (
            this.obstaclesPassed >= this.obstaclesForNextLevel &&
            this.levelCoins >= COINS_PER_LEVEL
        ) {
            this.levelUp();
        }
    }

    checkCollision(runner, obstacle) {
        const rHalfW = runner.size / 2;
        const rHalfH = runner.size / 2;
        const oHalfW = obstacle.w / 2;
        const oHalfH = obstacle.h / 2;

        // Shrink hitbox slightly for forgiving collisions
        const margin = rHalfW * 0.2;

        const rLeft = runner.x - rHalfW + margin;
        const rRight = runner.x + rHalfW - margin;
        const rTop = runner.y - rHalfH + margin;
        const rBot = runner.y + rHalfH;

        const oLeft = obstacle.x - oHalfW;
        const oRight = obstacle.x + oHalfW;
        const oTop = obstacle.y - oHalfH;
        const oBot = obstacle.y + oHalfH;

        return rRight > oLeft && rLeft < oRight && rBot > oTop && rTop < oBot;
    }

    levelUp() {
        this.level++;
        this.obstaclesForNextLevel += 10;
        this.levelCoins = 0; // fresh coin quota for the next level
        this.scrollSpeed *= 1.08;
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

    updateFellowEyeAlpha(alpha) {
        this.runnerAlpha = alpha;
        if (this.channelPaint) {
            this.channelPaint.fellowAlpha = alpha;
        }
        const coinAlpha = Math.max(alpha, COIN_MIN_ALPHA);
        for (const gfx of this.coinGraphics || []) {
            if (!gfx || gfx.active === false) continue;
            gfx.setAlpha?.(coinAlpha);
        }
    }

    loseLife(time) {
        this.lives--;
        SynthSounds.miss();
        GameVFX.screenShake(this, 4, 150);
        this.recordDichopticTrial(false);

        if (this.lives <= 0) {
            this.triggerGameOver();
            return;
        }
        this.invulnerableUntilMs = time + 1500;
    }

    triggerGameOver() {
        if (this.gameOver) return;
        this.gameOver = true;

        if (this.runnerVisual) {
            this.tweens.killTweensOf(this.runnerVisual);
            this.runnerVisual.visible = true;
        }

        SynthSounds.gameOver();
        GameVFX.screenShake(this, 5, 150);
        GameVFX.particleBurst(
            this,
            this.runner.x,
            this.runner.y,
            this.runnerColor,
            10,
            this.runnerAlpha,
        );

        this.time.delayedCall(400, () => {
            this.endGame();
        });
    }

    togglePause(payload) {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            if (this.shouldOpenPhaserPauseMenu(payload)) {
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
        resumeBtn.on('pointerup', (pointer, _lx, _ly, event) => {
            pointer?.event?.stopPropagation?.();
            event?.stopPropagation?.();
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
        quitBtn.on('pointerup', (pointer, _lx, _ly, event) => {
            pointer?.event?.stopPropagation?.();
            event?.stopPropagation?.();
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
            game: 'runner',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.obstaclesPassed,
            total_spawned: this.totalSpawned,
            hit_rate:
                this.totalSpawned > 0
                    ? Math.round(
                          (this.obstaclesPassed / this.totalSpawned) * 100,
                      ) / 100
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
