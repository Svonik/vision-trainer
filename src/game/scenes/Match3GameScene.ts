// @ts-nocheck

import { COLORS, GAME } from '../../modules/constants';
import { createGameSettings } from '../../modules/gameState';
import { t } from '../../modules/i18n';
import { createSafetyTimer } from '../../modules/safetyTimer';
import { getCalibration } from '../../modules/storage';
import { getProtocol } from '../../modules/therapyProtocol';
import { SynthSounds } from '../audio/SynthSounds';
import { isValidMatchRun } from '../crossChannelMatch';
import { EventBus } from '../EventBus';
import { GameVFX } from '../vfx/GameVFX';
import { GameVisuals } from '../vfx/GameVisuals';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

// Grid size per speed
const GRID_CONFIG = {
    slow: 6,
    normal: 6,
    fast: 7,
    pro: 7,
};

// Shape (symbol) is INDEPENDENT of the anaglyph channel: any shape can appear
// in either channel. A match therefore needs the same shape AND both channels
// present, so it can never be solved with a single eye. Four shapes keep
// same-shape runs frequent enough that cross-channel matches stay available.
const GEM_SHAPES = ['circle', 'square', 'triangle', 'diamond'] as const;
type GemShape = (typeof GEM_SHAPES)[number];

const CELL_SIZE = 56;
const CELL_GAP = 4;
const SWAP_DURATION = 180;
const FALL_DURATION = 150;
const POP_DURATION = 200;

// Score thresholds per level
const LEVEL_SCORE_BASE = 500;

interface GemData {
    readonly shape: GemShape;
    readonly isColorA: boolean;
}

interface CellPos {
    readonly row: number;
    readonly col: number;
}

export default class Match3GameScene extends DichopticScene {
    constructor() {
        super('Match3GameScene');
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

        EventBus.on('start-match3-game', this.startGameHandler);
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
        this.colorA = eyeColors.fellowColor;
        this.colorB = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);
        this.alphaA = this.fellowAlpha;
        this.alphaB = 1.0; // Amblyopic eye always 100% per clinical protocol

        this.level = 1;
        this.gridSize = GRID_CONFIG[this.settings.speed] || GRID_CONFIG.normal;
        this.score = 0;
        this.totalMatches = 0;
        this.totalFailedSwaps = 0;
        this.levelTarget = LEVEL_SCORE_BASE;

        // Field visuals
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        GameVisuals.styledBorder(this, fx, fy, fw, fh);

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

        // Score bar under HUD
        this.scoreBarBg = this.add.rectangle(
            fx + fw / 2,
            fy + 28,
            fw - 20,
            6,
            COLORS.GRAY,
            0.15,
        );
        this.scoreBarFill = this.add
            .rectangle(fx + 11, fy + 28, 0, 6, COLORS.WHITE, 0.3)
            .setOrigin(0, 0.5);
        this.scoreBarMaxW = fw - 22;

        // Build grid
        this.grid = []; // 2D array [row][col] of GemData | null
        this.gemObjects = []; // 2D array [row][col] of { container, graphics }
        this.selectedCell = null; // CellPos | null
        this.isLocked = true;
        this.isPaused = false;
        this.countdownActive = true;
        this.pauseOverlay = null;
        this.gameEnded = false;
        this.escKey = this.input.keyboard?.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );

        this.initGrid();
        this.renderAllGems();

        // Remove initial matches silently and ensure at least one valid cross-channel swap exists
        this.resolveInitialMatches();
        if (!this.hasAnyValidCrossChannelSwap()) {
            this.reshuffleBoard();
        }

        // Redraw colorA (fellow-eye) gems whenever the clinical contrast steps.
        this.onFellowAlphaChange((alpha) => {
            this.alphaA = alpha;
            this.redrawGemAlpha();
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

        // Tab blur -> auto-pause
        this.blurHandler = () => {
            if (!this.isPaused && !this.countdownActive && !this.gameEnded) {
                this.togglePause();
            }
        };
        this.game.events.on('blur', this.blurHandler);

        const ccx = fx + fw / 2;
        const ccy = fy + fh / 2;

        GameVFX.countdown(this, ccx, ccy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isLocked = false;
            this.safetyTimer.start();
        });
    }

    // --- Grid geometry ---

    getGridOrigin(): { x: number; y: number } {
        const totalW = this.gridSize * (CELL_SIZE + CELL_GAP) - CELL_GAP;
        const totalH = this.gridSize * (CELL_SIZE + CELL_GAP) - CELL_GAP;
        return {
            x: this.field.x + (this.field.w - totalW) / 2,
            y: this.field.y + (this.field.h - totalH) / 2 + 18,
        };
    }

    getCellCenter(row: number, col: number): { x: number; y: number } {
        const origin = this.getGridOrigin();
        return {
            x: origin.x + col * (CELL_SIZE + CELL_GAP) + CELL_SIZE / 2,
            y: origin.y + row * (CELL_SIZE + CELL_GAP) + CELL_SIZE / 2,
        };
    }

    // --- Grid initialization ---

    randomGem(): GemData {
        const shapeIndex = Math.floor(Math.random() * GEM_SHAPES.length);
        return {
            shape: GEM_SHAPES[shapeIndex],
            isColorA: Math.random() < 0.5,
        };
    }

    initGrid() {
        this.grid = [];
        for (let r = 0; r < this.gridSize; r++) {
            const row: (GemData | null)[] = [];
            for (let c = 0; c < this.gridSize; c++) {
                row.push(this.randomGem());
            }
            this.grid.push(row);
        }
    }

    resolveInitialMatches() {
        // Keep replacing gems that form matches until board is clean
        let hasMatches = true;
        let iterations = 0;
        while (hasMatches && iterations < 100) {
            const matches = this.findAllMatches();
            if (matches.length === 0) {
                hasMatches = false;
            } else {
                for (const cell of matches) {
                    this.grid[cell.row][cell.col] = this.randomGem();
                }
                iterations++;
            }
        }
        // Re-render after cleanup
        this.destroyAllGemObjects();
        this.renderAllGems();
    }

    // --- Rendering ---

    renderAllGems() {
        this.gemObjects = [];
        for (let r = 0; r < this.gridSize; r++) {
            const row = [];
            for (let c = 0; c < this.gridSize; c++) {
                const gem = this.grid[r][c];
                if (gem) {
                    row.push(this.createGemObject(r, c, gem));
                } else {
                    row.push(null);
                }
            }
            this.gemObjects.push(row);
        }
    }

    /** Repaint colorA (fellow-eye) gem graphics in place after a contrast step —
     *  avoids tearing down cellBg/hitArea (and their listeners) mid-game. */
    redrawGemAlpha() {
        for (let r = 0; r < this.gemObjects.length; r++) {
            for (let c = 0; c < (this.gemObjects[r]?.length || 0); c++) {
                const obj = this.gemObjects[r][c];
                const gem = this.grid[r]?.[c];
                if (!obj || !gem || !gem.isColorA) continue;
                const pos = this.getCellCenter(r, c);
                this.drawGemShape(
                    obj.graphics,
                    pos.x,
                    pos.y,
                    gem.shape,
                    this.colorA,
                    this.alphaA,
                );
            }
        }
    }

    createGemObject(row: number, col: number, gem: GemData) {
        const pos = this.getCellCenter(row, col);

        // Cell background (gray, both eyes)
        const cellBg = this.add.rectangle(
            pos.x,
            pos.y,
            CELL_SIZE - 2,
            CELL_SIZE - 2,
            COLORS.GRAY,
            0.08,
        );

        // Gem graphics
        const graphics = this.add.graphics();
        const color = gem.isColorA ? this.colorA : this.colorB;
        const alpha = gem.isColorA ? this.alphaA : this.alphaB;
        this.drawGemShape(graphics, pos.x, pos.y, gem.shape, color, alpha);

        // Hit area
        const hitArea = this.add
            .rectangle(pos.x, pos.y, CELL_SIZE - 2, CELL_SIZE - 2, 0x000000, 0)
            .setInteractive({ useHandCursor: true });
        hitArea.on('pointerup', () => {
            if (!this.isPaused && !this.isLocked) {
                this.onCellClick(row, col);
            }
        });
        hitArea.on('pointerover', () => {
            if (!this.isLocked) cellBg.setFillStyle(COLORS.GRAY, 0.18);
        });
        hitArea.on('pointerout', () => {
            cellBg.setFillStyle(COLORS.GRAY, 0.08);
        });

        return { cellBg, graphics, hitArea, row, col };
    }

    drawGemShape(
        graphics: Phaser.GameObjects.Graphics,
        x: number,
        y: number,
        shape: GemShape,
        color: number,
        alpha: number,
    ) {
        graphics.clear();
        graphics.fillStyle(color, alpha);
        graphics.lineStyle(1.5, color, alpha * 0.7);

        const s = CELL_SIZE * 0.28;

        switch (shape) {
            case 'circle':
                graphics.fillCircle(x, y, s);
                graphics.strokeCircle(x, y, s);
                break;
            case 'square':
                graphics.fillRect(x - s, y - s, s * 2, s * 2);
                graphics.strokeRect(x - s, y - s, s * 2, s * 2);
                break;
            case 'triangle': {
                const pts = [
                    { x: x, y: y - s * 1.1 },
                    { x: x + s, y: y + s * 0.7 },
                    { x: x - s, y: y + s * 0.7 },
                ];
                graphics.fillTriangle(
                    pts[0].x,
                    pts[0].y,
                    pts[1].x,
                    pts[1].y,
                    pts[2].x,
                    pts[2].y,
                );
                graphics.strokeTriangle(
                    pts[0].x,
                    pts[0].y,
                    pts[1].x,
                    pts[1].y,
                    pts[2].x,
                    pts[2].y,
                );
                break;
            }
            case 'diamond': {
                const dPts = [
                    { x: x, y: y - s * 1.2 },
                    { x: x + s * 0.8, y: y },
                    { x: x, y: y + s * 1.2 },
                    { x: x - s * 0.8, y: y },
                ];
                graphics.fillPoints(dPts, true);
                graphics.beginPath();
                graphics.moveTo(dPts[0].x, dPts[0].y);
                for (let i = 1; i < dPts.length; i++)
                    graphics.lineTo(dPts[i].x, dPts[i].y);
                graphics.closePath();
                graphics.strokePath();
                break;
            }
            case 'star': {
                const outerR = s;
                const innerR = s * 0.45;
                const starPts = [];
                for (let i = 0; i < 10; i++) {
                    const r = i % 2 === 0 ? outerR : innerR;
                    const angle = (Math.PI / 5) * i - Math.PI / 2;
                    starPts.push({
                        x: x + Math.cos(angle) * r,
                        y: y + Math.sin(angle) * r,
                    });
                }
                graphics.fillPoints(starPts, true);
                graphics.beginPath();
                graphics.moveTo(starPts[0].x, starPts[0].y);
                for (let i = 1; i < starPts.length; i++)
                    graphics.lineTo(starPts[i].x, starPts[i].y);
                graphics.closePath();
                graphics.strokePath();
                break;
            }
            case 'hexagon': {
                const hexPts = [];
                for (let i = 0; i < 6; i++) {
                    const angle = (Math.PI / 3) * i - Math.PI / 6;
                    hexPts.push({
                        x: x + Math.cos(angle) * s,
                        y: y + Math.sin(angle) * s,
                    });
                }
                graphics.fillPoints(hexPts, true);
                graphics.beginPath();
                graphics.moveTo(hexPts[0].x, hexPts[0].y);
                for (let i = 1; i < hexPts.length; i++)
                    graphics.lineTo(hexPts[i].x, hexPts[i].y);
                graphics.closePath();
                graphics.strokePath();
                break;
            }
            default:
                graphics.fillCircle(x, y, s);
        }
    }

    destroyGemObject(row: number, col: number) {
        const obj = this.gemObjects[row]?.[col];
        if (!obj) return;
        obj.cellBg.destroy();
        obj.graphics.destroy();
        obj.hitArea.destroy();
        this.gemObjects[row][col] = null;
    }

    destroyAllGemObjects() {
        for (let r = 0; r < this.gemObjects.length; r++) {
            for (let c = 0; c < (this.gemObjects[r]?.length || 0); c++) {
                this.destroyGemObject(r, c);
            }
        }
        this.gemObjects = [];
    }

    // --- Selection & Swapping ---

    onCellClick(row: number, col: number) {
        if (!this.grid[row][col]) return;

        if (!this.selectedCell) {
            // First selection
            this.selectedCell = { row, col };
            this.highlightCell(row, col, true);
            SynthSounds.tick();
            return;
        }

        const prev = this.selectedCell;
        this.highlightCell(prev.row, prev.col, false);

        // Clicked same cell -> deselect
        if (prev.row === row && prev.col === col) {
            this.selectedCell = null;
            return;
        }

        // Check adjacency
        const dr = Math.abs(prev.row - row);
        const dc = Math.abs(prev.col - col);
        if ((dr === 1 && dc === 0) || (dr === 0 && dc === 1)) {
            // Adjacent -> try swap
            this.selectedCell = null;
            this.isLocked = true;
            this.trySwap(prev, { row, col });
        } else {
            // Not adjacent -> select new cell
            this.selectedCell = { row, col };
            this.highlightCell(row, col, true);
            SynthSounds.tick();
        }
    }

    highlightCell(row: number, col: number, active: boolean) {
        const obj = this.gemObjects[row]?.[col];
        if (!obj) return;
        if (active) {
            obj.cellBg.setStrokeStyle(2, COLORS.WHITE, 0.6);
        } else {
            obj.cellBg.setStrokeStyle(0);
        }
    }

    async trySwap(cellA: CellPos, cellB: CellPos) {
        // Animate swap
        await this.animateSwap(cellA, cellB);
        if (!this.scene?.isActive() || this.gameEnded) return;

        // Swap in grid
        const newGrid = this.grid.map((row) => [...row]);
        const temp = newGrid[cellA.row][cellA.col];
        newGrid[cellA.row][cellA.col] = newGrid[cellB.row][cellB.col];
        newGrid[cellB.row][cellB.col] = temp;
        this.grid = newGrid;

        // Check for matches
        const matches = this.findAllMatches();
        if (matches.length > 0) {
            // Valid swap
            this.recordDichopticTrial(true);
            await this.resolveMatches(matches);
            if (!this.scene?.isActive() || this.gameEnded) return;
        } else {
            // Invalid swap -> swap back
            SynthSounds.miss();
            this.totalFailedSwaps++;
            this.recordDichopticTrial(false);

            // Swap back in grid
            const revertGrid = this.grid.map((row) => [...row]);
            const tmp = revertGrid[cellA.row][cellA.col];
            revertGrid[cellA.row][cellA.col] = revertGrid[cellB.row][cellB.col];
            revertGrid[cellB.row][cellB.col] = tmp;
            this.grid = revertGrid;

            await this.animateSwap(cellA, cellB, true);
            if (!this.scene?.isActive() || this.gameEnded) return;
        }

        // Prevent deadlocks if cascading left no valid cross-channel moves
        if (!this.hasAnyValidCrossChannelSwap()) {
            this.reshuffleBoard();
        } else {
            // Rebuild visuals after all settling
            this.destroyAllGemObjects();
            this.renderAllGems();
        }
        this.isLocked = false;
    }

    hasAnyValidCrossChannelSwap(): boolean {
        const tryPair = (r1: number, c1: number, r2: number, c2: number) => {
            const g1 = this.grid[r1]?.[c1];
            const g2 = this.grid[r2]?.[c2];
            if (!g1 || !g2) return false;
            this.grid[r1][c1] = g2;
            this.grid[r2][c2] = g1;
            const found = this.findAllMatches().length > 0;
            this.grid[r1][c1] = g1;
            this.grid[r2][c2] = g2;
            return found;
        };

        for (let r = 0; r < this.gridSize; r++) {
            for (let c = 0; c < this.gridSize; c++) {
                if (c + 1 < this.gridSize && tryPair(r, c, r, c + 1)) {
                    return true;
                }
                if (r + 1 < this.gridSize && tryPair(r, c, r + 1, c)) {
                    return true;
                }
            }
        }
        return false;
    }

    reshuffleBoard() {
        for (let attempt = 0; attempt < 50; attempt++) {
            this.initGrid();
            // Clear initial matches without destroying objects each time
            let iterations = 0;
            while (iterations < 50) {
                const matches = this.findAllMatches();
                if (matches.length === 0) break;
                for (const cell of matches) {
                    this.grid[cell.row][cell.col] = this.randomGem();
                }
                iterations++;
            }
            if (
                this.findAllMatches().length === 0 &&
                this.hasAnyValidCrossChannelSwap()
            ) {
                this.destroyAllGemObjects();
                this.renderAllGems();
                return;
            }
        }
        // Fallback: force a valid cross-channel 3-match swap on row 1 if random draws missed
        if (this.gridSize >= 4) {
            const shape = GEM_SHAPES[0];
            this.grid[0][0] = { shape, isColorA: true };
            this.grid[0][1] = { shape, isColorA: false };
            this.grid[1][2] = { shape, isColorA: true };
        }
        this.destroyAllGemObjects();
        this.renderAllGems();
    }

    animateSwap(
        cellA: CellPos,
        cellB: CellPos,
        reverse = false,
    ): Promise<void> {
        return new Promise((resolve) => {
            const objA = this.gemObjects[cellA.row]?.[cellA.col];
            const objB = this.gemObjects[cellB.row]?.[cellB.col];

            if (!objA || !objB) {
                resolve();
                return;
            }

            const posA = this.getCellCenter(cellA.row, cellA.col);
            const posB = this.getCellCenter(cellB.row, cellB.col);
            const factor = reverse ? -1 : 1;
            const dx = (posB.x - posA.x) * factor;
            const dy = (posB.y - posA.y) * factor;

            let completed = 0;
            const checkDone = () => {
                completed++;
                if (completed >= 2) resolve();
            };

            // Move A (or revert A back from B to A when reverse=true)
            this.tweens.add({
                targets: [objA.cellBg, objA.graphics, objA.hitArea],
                x: `+=${dx}`,
                y: `+=${dy}`,
                duration: SWAP_DURATION,
                ease: 'Power2',
                onComplete: checkDone,
            });
            // Move B (or revert B back from A to B when reverse=true)
            this.tweens.add({
                targets: [objB.cellBg, objB.graphics, objB.hitArea],
                x: `-=${dx}`,
                y: `-=${dy}`,
                duration: SWAP_DURATION,
                ease: 'Power2',
                onComplete: checkDone,
            });
        });
    }

    // --- Match detection ---

    findAllMatches(): CellPos[] {
        const matched = new Set<string>();

        // Scan a line, split it into maximal same-shape runs, and keep only the
        // runs that are a valid cross-channel match (>=3, same shape, both eyes).
        const scanLine = (
            cells: { gem: GemData | null; row: number; col: number }[],
        ) => {
            let run: { gem: GemData; row: number; col: number }[] = [];
            const flush = () => {
                if (isValidMatchRun(run.map((c) => c.gem))) {
                    for (const c of run) matched.add(`${c.row},${c.col}`);
                }
                run = [];
            };
            for (const cell of cells) {
                if (
                    cell.gem &&
                    (run.length === 0 || cell.gem.shape === run[0].gem.shape)
                ) {
                    run.push(cell);
                } else {
                    flush();
                    if (cell.gem) run.push(cell);
                }
            }
            flush();
        };

        // Horizontal lines
        for (let r = 0; r < this.gridSize; r++) {
            const line = [];
            for (let c = 0; c < this.gridSize; c++) {
                line.push({ gem: this.grid[r][c], row: r, col: c });
            }
            scanLine(line);
        }

        // Vertical lines
        for (let c = 0; c < this.gridSize; c++) {
            const line = [];
            for (let r = 0; r < this.gridSize; r++) {
                line.push({ gem: this.grid[r][c], row: r, col: c });
            }
            scanLine(line);
        }

        return Array.from(matched).map((key) => {
            const [row, col] = key.split(',').map(Number);
            return { row, col };
        });
    }

    // --- Match resolution with cascading ---

    async resolveMatches(matches: CellPos[]) {
        let currentMatches = matches;
        let chainMultiplier = 1;

        while (currentMatches.length > 0) {
            // Score
            const points = currentMatches.length * 10 * chainMultiplier;
            this.score += points;
            this.totalMatches += currentMatches.length;

            // Pop VFX + sound
            SynthSounds.score();
            for (const cell of currentMatches) {
                const pos = this.getCellCenter(cell.row, cell.col);
                const gem = this.grid[cell.row][cell.col];
                const color = gem?.isColorA ? this.colorA : this.colorB;
                GameVFX.particleBurst(this, pos.x, pos.y, color, 6);
                GameVFX.flash(
                    this,
                    pos.x,
                    pos.y,
                    CELL_SIZE - 4,
                    CELL_SIZE - 4,
                    POP_DURATION,
                );
            }

            // Score popup for chain
            if (chainMultiplier > 1) {
                const midCell =
                    currentMatches[Math.floor(currentMatches.length / 2)];
                const midPos = this.getCellCenter(midCell.row, midCell.col);
                GameVFX.scorePopup(
                    this,
                    midPos.x,
                    midPos.y,
                    `x${chainMultiplier}`,
                    '#FFFFFF',
                );
            }

            // Clear matched cells
            const newGrid = this.grid.map((row) => [...row]);
            for (const cell of currentMatches) {
                newGrid[cell.row][cell.col] = null;
            }
            this.grid = newGrid;

            // Wait for pop animation
            await this.delay(POP_DURATION + 50);
            if (!this.scene?.isActive() || this.gameEnded) return;

            // Gravity: drop gems down
            this.applyGravity();

            // Fill empty top cells with new gems
            this.fillEmptyCells();

            // Re-render
            this.destroyAllGemObjects();
            this.renderAllGems();

            // Wait for visual settle
            await this.delay(FALL_DURATION + 50);
            if (!this.scene?.isActive() || this.gameEnded) return;

            // Check for new cascading matches
            currentMatches = this.findAllMatches();
            chainMultiplier++;
        }

        // Check level progression
        if (this.score >= this.levelTarget) {
            this.advanceLevel();
        }
    }

    applyGravity() {
        // Process column by column: gems fall to fill gaps
        const newGrid = this.grid.map((row) => [...row]);

        for (let c = 0; c < this.gridSize; c++) {
            // Collect non-null gems from bottom to top
            const gems: GemData[] = [];
            for (let r = this.gridSize - 1; r >= 0; r--) {
                if (newGrid[r][c] !== null) {
                    gems.push(newGrid[r][c]);
                }
            }
            // Place them at the bottom
            for (let r = this.gridSize - 1; r >= 0; r--) {
                const idx = this.gridSize - 1 - r;
                newGrid[r][c] = idx < gems.length ? gems[idx] : null;
            }
        }

        this.grid = newGrid;
    }

    fillEmptyCells() {
        const newGrid = this.grid.map((row) => [...row]);
        for (let r = 0; r < this.gridSize; r++) {
            for (let c = 0; c < this.gridSize; c++) {
                if (newGrid[r][c] === null) {
                    newGrid[r][c] = this.randomGem();
                }
            }
        }
        this.grid = newGrid;
    }

    delay(ms: number): Promise<void> {
        return new Promise((resolve) => {
            if (!this.scene.isActive()) {
                resolve();
                return;
            }
            this.time.delayedCall(ms, resolve);
        });
    }

    // --- Level progression ---

    advanceLevel() {
        this.level++;
        this.levelTarget = this.level * LEVEL_SCORE_BASE;

        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;

        SynthSounds.victory();

        const levelText = this.add
            .text(cx, cy, `Уровень ${this.level}!`, {
                fontSize: '36px',
                color: '#FFFFFF',
                fontFamily: 'Arial, sans-serif',
                fontStyle: 'bold',
            })
            .setOrigin(0.5)
            .setAlpha(0);

        this.tweens.add({
            targets: levelText,
            alpha: 1,
            scaleX: 1.3,
            scaleY: 1.3,
            duration: 300,
            yoyo: true,
            hold: 1200,
            onComplete: () => levelText.destroy(),
        });
    }

    // --- Score bar ---

    updateScoreBar() {
        if (!this.scoreBarFill) return;
        const progress = Math.min(this.score / this.levelTarget, 1);
        this.scoreBarFill.width = this.scoreBarMaxW * progress;
    }

    // --- Pause ---

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.showPauseMenu();
        } else {
            this.safetyTimer.resume();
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

    // --- Game loop ---

    update() {
        if (!this.safetyTimer) return;
        if (
            this.escKey &&
            Phaser.Input.Keyboard.JustDown(this.escKey) &&
            !this.countdownActive &&
            !this.gameEnded
        ) {
            this.togglePause();
            return;
        }

        const elapsed = this.safetyTimer.getElapsedMs();
        this.emitTimerTick(elapsed);
        if (this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                elapsed,
                `${this.score}/${this.levelTarget}`,
            );
        }

        this.updateScoreBar();
    }

    // --- End game ---

    endGame(won: boolean) {
        if (this.gameEnded) return;
        this.gameEnded = true;

        this.safetyTimer?.stop();

        const totalSwaps = this.totalMatches + this.totalFailedSwaps;

        const result = {
            game: 'match3',
            timestamp: new Date().toISOString(),
            duration_s: Math.round(
                (this.safetyTimer?.getElapsedMs() ?? 0) / 1000,
            ),
            caught: this.totalMatches,
            total_spawned: totalSwaps,
            hit_rate:
                totalSwaps > 0
                    ? Math.min(
                          1,
                          Math.round((this.totalMatches / totalSwaps) * 100) /
                              100,
                      )
                    : 0,
            score: this.score,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            level: this.level,
            completed: won,
            fellow_contrast_start: this.getDichopticStats().fellowContrastStart,
            fellow_contrast_end: this.getDichopticStats().fellowContrastEnd,
            window_accuracy: this.getDichopticStats().accuracy,
            total_trials: this.getDichopticStats().totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }

    // --- Cleanup ---

    shutdown() {
        EventBus.removeListener('start-match3-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
    }
}
