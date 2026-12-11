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
import { TouchControls } from '../vfx/TouchControls';
import DichopticScene, { resolveEyeChannelColors } from './DichopticScene';

// Fall intervals in ms per speed level
const FALL_INTERVALS = { slow: 1000, normal: 600, fast: 400, pro: 250 };

const COLS = 10;
const ROWS = 20;

// SRS shape tables: 4 rotation states per piece, cells as [col, row] in bounding box
const SRS_SHAPES = {
    I: [
        [
            [0, 1],
            [1, 1],
            [2, 1],
            [3, 1],
        ], // state 0
        [
            [2, 0],
            [2, 1],
            [2, 2],
            [2, 3],
        ], // state R
        [
            [0, 2],
            [1, 2],
            [2, 2],
            [3, 2],
        ], // state 2
        [
            [1, 0],
            [1, 1],
            [1, 2],
            [1, 3],
        ], // state L
    ],
    O: [
        [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ],
        [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ],
        [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ],
        [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ],
    ],
    T: [
        [
            [1, 0],
            [0, 1],
            [1, 1],
            [2, 1],
        ],
        [
            [1, 0],
            [1, 1],
            [2, 1],
            [1, 2],
        ],
        [
            [0, 1],
            [1, 1],
            [2, 1],
            [1, 2],
        ],
        [
            [1, 0],
            [0, 1],
            [1, 1],
            [1, 2],
        ],
    ],
    S: [
        [
            [1, 0],
            [2, 0],
            [0, 1],
            [1, 1],
        ],
        [
            [1, 0],
            [1, 1],
            [2, 1],
            [2, 2],
        ],
        [
            [1, 1],
            [2, 1],
            [0, 2],
            [1, 2],
        ],
        [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 2],
        ],
    ],
    Z: [
        [
            [0, 0],
            [1, 0],
            [1, 1],
            [2, 1],
        ],
        [
            [2, 0],
            [1, 1],
            [2, 1],
            [1, 2],
        ],
        [
            [0, 1],
            [1, 1],
            [1, 2],
            [2, 2],
        ],
        [
            [1, 0],
            [0, 1],
            [1, 1],
            [0, 2],
        ],
    ],
    J: [
        [
            [0, 0],
            [0, 1],
            [1, 1],
            [2, 1],
        ],
        [
            [1, 0],
            [2, 0],
            [1, 1],
            [1, 2],
        ],
        [
            [0, 1],
            [1, 1],
            [2, 1],
            [2, 2],
        ],
        [
            [1, 0],
            [1, 1],
            [0, 2],
            [1, 2],
        ],
    ],
    L: [
        [
            [2, 0],
            [0, 1],
            [1, 1],
            [2, 1],
        ],
        [
            [1, 0],
            [1, 1],
            [1, 2],
            [2, 2],
        ],
        [
            [0, 1],
            [1, 1],
            [2, 1],
            [0, 2],
        ],
        [
            [0, 0],
            [1, 0],
            [1, 1],
            [1, 2],
        ],
    ],
};

const _PIECE_COLORS = {
    I: 0x00ffff,
    O: 0xffff00,
    T: 0x800080,
    S: 0x00ff00,
    Z: 0xff0000,
    L: 0xff7f00,
    J: 0x0000ff,
};

const PIECE_KEYS = Object.keys(SRS_SHAPES);

// SRS wall kick tables — Y positive = down (screen coords)
// Standard kicks for J, L, S, T, Z pieces
const JLSTZ_KICKS = {
    '0>1': [
        [0, 0],
        [-1, 0],
        [-1, -1],
        [0, 2],
        [-1, 2],
    ],
    '1>0': [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, -2],
        [1, -2],
    ],
    '1>2': [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, -2],
        [1, -2],
    ],
    '2>1': [
        [0, 0],
        [-1, 0],
        [-1, -1],
        [0, 2],
        [-1, 2],
    ],
    '2>3': [
        [0, 0],
        [1, 0],
        [1, -1],
        [0, 2],
        [1, 2],
    ],
    '3>2': [
        [0, 0],
        [-1, 0],
        [-1, 1],
        [0, -2],
        [-1, -2],
    ],
    '3>0': [
        [0, 0],
        [-1, 0],
        [-1, 1],
        [0, -2],
        [-1, -2],
    ],
    '0>3': [
        [0, 0],
        [1, 0],
        [1, -1],
        [0, 2],
        [1, 2],
    ],
};

// I-piece has its own kick table
const I_KICKS = {
    '0>1': [
        [0, 0],
        [-2, 0],
        [1, 0],
        [-2, 1],
        [1, -2],
    ],
    '1>0': [
        [0, 0],
        [2, 0],
        [-1, 0],
        [2, -1],
        [-1, 2],
    ],
    '1>2': [
        [0, 0],
        [-1, 0],
        [2, 0],
        [-1, -2],
        [2, 1],
    ],
    '2>1': [
        [0, 0],
        [1, 0],
        [-2, 0],
        [1, 2],
        [-2, -1],
    ],
    '2>3': [
        [0, 0],
        [2, 0],
        [-1, 0],
        [2, -1],
        [-1, 2],
    ],
    '3>2': [
        [0, 0],
        [-2, 0],
        [1, 0],
        [-2, 1],
        [1, -2],
    ],
    '3>0': [
        [0, 0],
        [1, 0],
        [-2, 0],
        [1, 2],
        [-2, -1],
    ],
    '0>3': [
        [0, 0],
        [-1, 0],
        [2, 0],
        [-1, -2],
        [2, 1],
    ],
};

// Fisher-Yates shuffle (returns new array)
function shuffleArray(arr) {
    const result = [...arr];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

export default class TetrisGameScene extends DichopticScene {
    constructor() {
        super('TetrisGameScene');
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
                if (this.pendingLineClearRows) {
                    this.finishPendingLineClear();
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
                this.togglePause();
            }
        };

        EventBus.on('start-tetris-game', this.startGameHandler);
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

        // Dichoptic color assignment
        const eyeColors = resolveEyeChannelColors(
            this.settings.eyeConfig,
            this.settings.glassesType,
        );
        this.activeColor = eyeColors.fellowColor;
        this.placedColor = eyeColors.amblyopicColor;
        this.initDichoptics(this.settings);

        // Fellow eye (active piece) uses clinical contrast; amblyopic eye (placed cells) always 100%
        this.activeAlpha = this.fellowAlpha;
        this.placedAlpha = 1.0; // Amblyopic eye always 100% per clinical protocol
        this.onFellowAlphaChange((alpha) => this.updateFellowEyeAlpha(alpha));

        // Grid cell size — fit COLS x ROWS inside field with some padding
        const gridPadX = 10;
        const gridPadY = 40; // room for score at top
        const maxCellW = Math.floor((fw - gridPadX * 2) / COLS);
        const maxCellH = Math.floor((fh - gridPadY - 10) / ROWS);
        this.cellSize = Math.min(maxCellW, maxCellH);

        // Grid origin (top-left of grid)
        this.gridOriginX = fx + Math.floor((fw - this.cellSize * COLS) / 2);
        this.gridOriginY = fy + gridPadY;

        // Board state: null = empty, 'placed' = locked cell
        this.board = Array.from({ length: ROWS }, () =>
            new Array(COLS).fill(null),
        );

        // Graphics layers
        this.gridGraphics = this.add.graphics();
        this.placedGraphics = this.add.graphics();
        this.ghostGraphics = this.add.graphics();
        this.activeGraphics = this.add.graphics();

        // Game state
        this.linesCleared = 0;
        this.piecesPlaced = 0;
        this.fallAccum = 0;
        this.fallInterval = FALL_INTERVALS[this.settings.speed] || 600;
        this.level = 1;
        this.gameOver = false;
        this.isPaused = true; // freeze during countdown
        this.countdownActive = true;
        this.gameEnded = false;
        this.pauseOverlay = null;
        this.flashingRows = null;
        this.pendingLineClearRows = null;
        this.lineClearTimer = null;

        // Frame (both eyes)
        GameVisuals.drawBgGrid(this, fx, fy, fw, fh);
        GameVisuals.styledBorder(this, fx, fy, fw, fh);

        // HUD
        this.hud = GameVisuals.createHUD(this, this.field);

        // Next piece label + preview area
        const previewX = this.gridOriginX + this.cellSize * COLS + 12;
        const previewY = this.gridOriginY + 10;
        this.add
            .text(previewX, previewY, t('tetris.nextPiece'), {
                fontSize: '11px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0, 0);
        this.previewGraphics = this.add.graphics();
        this.previewX = previewX;
        this.previewY = previewY + 16;

        // Hold piece label + preview area (above next piece, to the left of grid)
        const holdX = this.gridOriginX - 12 - this.cellSize * 4;
        const holdY = this.gridOriginY + 10;
        this.add
            .text(holdX, holdY, 'Запас', {
                fontSize: '11px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setOrigin(0, 0);
        this.holdGraphics = this.add.graphics();
        this.holdPreviewX = holdX;
        this.holdPreviewY = holdY + 16;

        // Hold piece state
        this.holdType = null;
        this.holdUsed = false;

        // 7-bag randomizer state
        this.bag = [];

        // Pause button
        const pauseBtn = this.add
            .text(fx + 10, fy + fh - 20, t('game.pause'), {
                fontSize: '13px',
                color: COLORS.GRAY_HEX,
                fontFamily: 'Arial, sans-serif',
            })
            .setInteractive({ useHandCursor: true });
        pauseBtn.on('pointerup', () => this.togglePause());

        // Input
        this.cursors = this.input.keyboard.createCursorKeys();
        this.wKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.W,
        );
        this.aKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.A,
        );
        this.sKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.S,
        );
        this.dKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.D,
        );
        this.spaceKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE,
        );
        this.escKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.ESC,
        );
        this.zKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.Z,
        );
        this.xKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.X,
        );
        this.cKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.C,
        );
        this.shiftKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.SHIFT,
        );

        // Touch controls (tablet support — only shown when touch device detected)
        this.touchDPad = TouchControls.createDPad(this, this.field);
        this.touchAction = TouchControls.createActionButton(
            this,
            this.field,
            '↻',
        );
        this._touchActionFired = false;
        this._touchUpFired = false;

        // DAS (delayed auto shift) state
        this.das = {
            left: false,
            right: false,
            timer: 0,
            delay: 150,
            rate: 50,
            accum: 0,
        };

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

        // Tab blur → auto-pause (named handler for cleanup)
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

        // Prepare first piece from bag (for preview) but don't start falling yet
        this.nextPieceKey = this.nextPieceFromBag();
        this.activePiece = null;
        this.drawAll();

        // Countdown before first piece starts falling
        const cx = this.field.x + this.field.w / 2;
        const cy = this.field.y + this.field.h / 2;
        GameVFX.countdown(this, cx, cy, () => {
            this.countdownActive = false;
            if (!this.scene.isActive() || this.gameEnded) return;
            this.isPaused = false;
            this.input.setDefaultCursor('none');
            this.safetyTimer.start();
            this.spawnPiece();
            this.drawAll();
        });
    }

    scoreLabel() {
        return `${t('tetris.linesCleared')}: ${this.linesCleared} | Ур. ${this.level}`;
    }

    nextPieceFromBag() {
        if (!this.bag || this.bag.length === 0) {
            this.bag = shuffleArray(PIECE_KEYS);
        }
        return this.bag.pop();
    }

    // Active piece: { key, cells, col, row, rotation }
    spawnPiece() {
        const key = this.nextPieceKey;
        this.nextPieceKey = this.nextPieceFromBag();

        const spawnCol = Math.floor((COLS - 4) / 2);
        const spawnRow = 0;
        const rotation = 0;
        const template = SRS_SHAPES[key][rotation];
        const cells = template.map(([c, r]) => [c + spawnCol, r + spawnRow]);

        this.activePiece = {
            key,
            cells,
            col: spawnCol,
            row: spawnRow,
            rotation,
        };

        // Check game over: if spawn position overlaps existing board cells
        if (!this.isValidPosition(cells)) {
            this.recordDichopticTrial(false);
            this.endGame();
            return;
        }

        this.drawAll();
    }

    isValidPosition(cells) {
        for (const [c, r] of cells) {
            if (c < 0 || c >= COLS || r >= ROWS) return false;
            if (r >= 0 && this.board[r][c] !== null) return false;
        }
        return true;
    }

    // SRS rotation: direction = 1 (CW) or -1 (CCW)
    tryRotate(direction) {
        if (!this.activePiece) return false;
        const { key, col, row, rotation } = this.activePiece;

        const from = rotation;
        const to = (from + direction + 4) % 4;
        const newTemplate = SRS_SHAPES[key][to];

        // Select kick table
        const kickKey = `${from}>${to}`;
        const kicks =
            key === 'I'
                ? I_KICKS[kickKey]
                : key === 'O'
                  ? [[0, 0]]
                  : JLSTZ_KICKS[kickKey];

        for (const [dx, dy] of kicks) {
            const testCol = col + dx;
            const testRow = row + dy;
            const testCells = newTemplate.map(([c, r]) => [
                c + testCol,
                r + testRow,
            ]);
            if (this.isValidPosition(testCells)) {
                this.activePiece = {
                    key,
                    cells: testCells,
                    col: testCol,
                    row: testRow,
                    rotation: to,
                };
                this.drawAll();
                return true;
            }
        }
        return false;
    }

    getGhostCells() {
        if (!this.activePiece) return [];
        const { key, col, row, rotation } = this.activePiece;
        const template = SRS_SHAPES[key][rotation];
        let testRow = row;
        while (true) {
            const nextRow = testRow + 1;
            const testCells = template.map(([c, r]) => [c + col, r + nextRow]);
            if (!this.isValidPosition(testCells)) break;
            testRow = nextRow;
        }
        return template.map(([c, r]) => [c + col, r + testRow]);
    }

    lockPiece() {
        if (!this.activePiece) return;
        const pieceCells = this.activePiece.cells;
        for (const [c, r] of pieceCells) {
            if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
                this.board[r][c] = 'placed';
            }
        }
        // Evaluate placement quality before clearing: did locking create an enclosed
        // hole directly beneath any placed cell or stack into top-out danger?
        let createdHoleOrDanger = false;
        for (const [c, r] of pieceCells) {
            if (r <= 2) {
                createdHoleOrDanger = true;
                break;
            }
            if (r >= 0 && r + 1 < ROWS && this.board[r + 1][c] === null) {
                createdHoleOrDanger = true;
                break;
            }
        }

        this.piecesPlaced++;
        this.holdUsed = false; // allow hold again after lock
        SynthSounds.tick();
        this.activePiece = null;
        this.checkLines(createdHoleOrDanger);
    }

    checkLines(createdHoleOrDanger = false) {
        const fullRows = [];
        for (let r = 0; r < ROWS; r++) {
            if (this.board[r].every((cell) => cell !== null)) {
                fullRows.push(r);
            }
        }

        if (fullRows.length === 0) {
            this.recordDichopticTrial(!createdHoleOrDanger);
            this.spawnPiece();
            return;
        }

        // Flash animation then clear
        this.flashingRows = fullRows;
        this.pendingLineClearRows = fullRows;
        this.drawAll(); // draw with flash

        this.lineClearTimer = this.time.delayedCall(200, () => {
            this.finishPendingLineClear();
        });
    }

    finishPendingLineClear() {
        if (
            !this.pendingLineClearRows ||
            this.isPaused ||
            this.gameOver ||
            this.gameEnded
        ) {
            return;
        }
        const rows = this.pendingLineClearRows;
        this.pendingLineClearRows = null;
        if (this.lineClearTimer) {
            this.lineClearTimer.remove(false);
            this.lineClearTimer = null;
        }
        this.clearLines(rows);
        this.flashingRows = null;
        this.drawAll(); // immediately render cleared board
        this.spawnPiece();
    }

    clearLines(rows) {
        const count = rows.length;
        // Filter out full rows in one pass (no index shifting bugs)
        const rowSet = new Set(rows);
        const remaining = this.board.filter((_, i) => !rowSet.has(i));
        // Prepend empty rows to maintain board height
        const emptyRows = Array.from({ length: count }, () =>
            new Array(COLS).fill(null),
        );
        this.board = [...emptyRows, ...remaining];

        // Scoring: +1 per line, +4 bonus for tetris
        const bonus = count === 4 ? 4 : 0;
        this.linesCleared += count + bonus;
        if (this.hud) this.hud.scoreText.setText(`${this.linesCleared} линий`);
        SynthSounds.score();

        this.recordDichopticTrial(true);

        if (count === 4) {
            GameVFX.screenShake(this, 4, 150);
        }

        // Level up every 10 lines
        if (this.linesCleared >= this.level * 10) {
            this.level++;
            this.fallInterval = Math.max(100, this.fallInterval * 0.85);
            if (this.hud)
                this.hud.scoreText.setText(`${this.linesCleared} линий`);
            SynthSounds.score();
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

    // Draw everything
    drawAll() {
        this.drawGrid();
        this.drawPlaced();
        this.drawGhost();
        this.drawActive();
        this.drawPreview();
        this.drawHoldPreview();
    }

    drawGrid() {
        const g = this.gridGraphics;
        g.clear();
        g.lineStyle(0.5, COLORS.GRAY, 0.15);
        const ox = this.gridOriginX;
        const oy = this.gridOriginY;
        const cs = this.cellSize;
        // Vertical lines
        for (let c = 0; c <= COLS; c++) {
            g.moveTo(ox + c * cs, oy);
            g.lineTo(ox + c * cs, oy + ROWS * cs);
        }
        // Horizontal lines
        for (let r = 0; r <= ROWS; r++) {
            g.moveTo(ox, oy + r * cs);
            g.lineTo(ox + COLS * cs, oy + r * cs);
        }
        g.strokePath();

        // Grid border (styled corners via styledBorder-like accents)
        g.lineStyle(1.5, COLORS.GRAY, 0.4);
        g.strokeRect(ox, oy, COLS * cs, ROWS * cs);
    }

    drawPlaced() {
        const g = this.placedGraphics;
        g.clear();
        const ox = this.gridOriginX;
        const oy = this.gridOriginY;
        const cs = this.cellSize;

        for (let r = 0; r < ROWS; r++) {
            for (let c = 0; c < COLS; c++) {
                if (this.board[r][c] !== null) {
                    // Flash rows shown in white
                    const isFlashing = this.flashingRows?.includes(r);
                    const fillColor = isFlashing
                        ? COLORS.WHITE
                        : this.placedColor;
                    const fillAlpha = isFlashing ? 1.0 : this.placedAlpha;
                    g.fillStyle(fillColor, fillAlpha);
                    g.fillRect(
                        ox + c * cs + 1,
                        oy + r * cs + 1,
                        cs - 2,
                        cs - 2,
                    );
                }
            }
        }
    }

    drawGhost() {
        const g = this.ghostGraphics;
        g.clear();
        if (!this.activePiece) return;

        const cells = this.getGhostCells();
        const ox = this.gridOriginX;
        const oy = this.gridOriginY;
        const cs = this.cellSize;

        g.fillStyle(this.activeColor, this.activeAlpha * 0.2);
        for (const [c, r] of cells) {
            if (r >= 0) {
                g.fillRect(ox + c * cs + 1, oy + r * cs + 1, cs - 2, cs - 2);
            }
        }
    }

    drawActive() {
        const g = this.activeGraphics;
        g.clear();
        if (!this.activePiece) return;

        const ox = this.gridOriginX;
        const oy = this.gridOriginY;
        const cs = this.cellSize;

        // Subtle outer glow for active piece
        g.fillStyle(this.activeColor, this.activeAlpha * 0.12);
        for (const [c, r] of this.activePiece.cells) {
            if (r >= 0) {
                g.fillRect(ox + c * cs - 2, oy + r * cs - 2, cs + 2, cs + 2);
            }
        }
        // Core fill
        g.fillStyle(this.activeColor, this.activeAlpha);
        for (const [c, r] of this.activePiece.cells) {
            if (r >= 0) {
                g.fillRect(ox + c * cs + 1, oy + r * cs + 1, cs - 2, cs - 2);
            }
        }
        // Inner highlight strip capped at clinical activeAlpha
        g.fillStyle(this.activeColor, this.activeAlpha);
        for (const [c, r] of this.activePiece.cells) {
            if (r >= 0) {
                g.fillRect(ox + c * cs + 2, oy + r * cs + 2, cs - 4, 2);
            }
        }
    }

    drawPreview() {
        const g = this.previewGraphics;
        g.clear();
        if (!this.nextPieceKey) return;

        const template = SRS_SHAPES[this.nextPieceKey][0]; // state 0
        const smallCell = Math.max(10, this.cellSize - 4);
        const px = this.previewX;
        const py = this.previewY;

        // Draw in gray (both eyes)
        g.fillStyle(COLORS.GRAY, 1);
        for (const [c, r] of template) {
            g.fillRect(
                px + c * smallCell + 1,
                py + r * smallCell + 1,
                smallCell - 2,
                smallCell - 2,
            );
        }
    }

    drawHoldPreview() {
        const g = this.holdGraphics;
        g.clear();
        if (!this.holdType) return;

        const template = SRS_SHAPES[this.holdType][0]; // always state 0
        const smallCell = Math.max(10, this.cellSize - 4);
        const px = this.holdPreviewX;
        const py = this.holdPreviewY;

        // Draw dimmed if hold was already used this turn
        const alpha = this.holdUsed ? 0.3 : 1;
        g.fillStyle(COLORS.GRAY, alpha);
        for (const [c, r] of template) {
            g.fillRect(
                px + c * smallCell + 1,
                py + r * smallCell + 1,
                smallCell - 2,
                smallCell - 2,
            );
        }
    }

    // Input handling
    tryMove(dc, dr) {
        if (!this.activePiece) return false;
        const { key, col, row, rotation } = this.activePiece;
        const newCol = col + dc;
        const newRow = row + dr;
        const template = SRS_SHAPES[key][rotation];
        const newCells = template.map(([c, r]) => [c + newCol, r + newRow]);
        if (this.isValidPosition(newCells)) {
            this.activePiece = {
                key,
                cells: newCells,
                col: newCol,
                row: newRow,
                rotation,
            };
            this.drawAll();
            return true;
        }
        return false;
    }

    hardDrop() {
        if (!this.activePiece) return;
        const { key, col, row, rotation } = this.activePiece;
        const template = SRS_SHAPES[key][rotation];
        // Drop row until invalid
        let testRow = row;
        while (true) {
            const nextRow = testRow + 1;
            const testCells = template.map(([c, r]) => [c + col, r + nextRow]);
            if (!this.isValidPosition(testCells)) break;
            testRow = nextRow;
        }
        const finalCells = template.map(([c, r]) => [c + col, r + testRow]);
        this.activePiece = {
            key,
            cells: finalCells,
            col,
            row: testRow,
            rotation,
        };
        this.lockPiece();
        this.fallAccum = 0;
    }

    holdPiece() {
        if (!this.activePiece || this.holdUsed) return;

        const currentType = this.activePiece.key;

        if (this.holdType === null) {
            // First hold: stash current, spawn next from bag
            this.holdType = currentType;
            this.activePiece = null;
            this.spawnPiece();
        } else {
            // Swap: stash current, spawn held piece
            const heldType = this.holdType;
            this.holdType = currentType;

            const spawnCol = Math.floor((COLS - 4) / 2);
            const spawnRow = 0;
            const rotation = 0;
            const template = SRS_SHAPES[heldType][rotation];
            const cells = template.map(([c, r]) => [
                c + spawnCol,
                r + spawnRow,
            ]);

            this.activePiece = {
                key: heldType,
                cells,
                col: spawnCol,
                row: spawnRow,
                rotation,
            };

            if (!this.isValidPosition(cells)) {
                this.recordDichopticTrial(false);
                this.endGame();
                return;
            }
        }

        this.holdUsed = true;
        this.fallAccum = 0;
        this.drawAll();
    }

    update(_time, delta) {
        if (this.gameOver) return;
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
        if (this.safetyTimer) {
            this.emitTimerTick(this.safetyTimer.getElapsedMs());
        }
        if (this.isPaused) return;
        if (!this.activePiece) return;
        if (this.flashingRows) return; // wait for flash animation

        // CW Rotate: Up arrow, W, or X — use JustDown to avoid repeat
        // Touch rotate: action button with one-shot cooldown
        const touchRotate = this.touchAction?.isDown && !this._touchActionFired;
        if (touchRotate) this._touchActionFired = true;
        if (!this.touchAction?.isDown) this._touchActionFired = false;
        if (
            Phaser.Input.Keyboard.JustDown(this.cursors.up) ||
            Phaser.Input.Keyboard.JustDown(this.wKey) ||
            Phaser.Input.Keyboard.JustDown(this.xKey) ||
            touchRotate
        ) {
            this.tryRotate(1); // CW
        }

        // CCW Rotate: Z key
        if (Phaser.Input.Keyboard.JustDown(this.zKey)) {
            this.tryRotate(-1); // CCW
        }

        // Hold piece: C or Shift
        if (
            Phaser.Input.Keyboard.JustDown(this.cKey) ||
            Phaser.Input.Keyboard.JustDown(this.shiftKey)
        ) {
            this.holdPiece();
        }

        // Hard drop: Space or touch D-pad up tap (one-shot)
        const touchHardDrop = this.touchDPad?.up?.isDown && !this._touchUpFired;
        if (touchHardDrop) this._touchUpFired = true;
        if (!this.touchDPad?.up?.isDown) this._touchUpFired = false;
        if (Phaser.Input.Keyboard.JustDown(this.spaceKey) || touchHardDrop) {
            this.hardDrop();
            return;
        }

        // Horizontal movement with DAS
        const leftDown =
            this.cursors.left.isDown ||
            this.aKey.isDown ||
            this.touchDPad?.left?.isDown;
        const rightDown =
            this.cursors.right.isDown ||
            this.dKey.isDown ||
            this.touchDPad?.right?.isDown;

        if (leftDown && !rightDown) {
            if (!this.das.left) {
                this.das.left = true;
                this.das.right = false; // explicit reset of opposing direction
                this.das.timer = 0;
                this.das.accum = 0;
                this.tryMove(-1, 0);
            } else {
                this.das.timer += delta;
                if (this.das.timer >= this.das.delay) {
                    this.das.accum += delta;
                    while (this.das.accum >= this.das.rate) {
                        this.tryMove(-1, 0);
                        this.das.accum -= this.das.rate;
                    }
                }
            }
        } else if (rightDown && !leftDown) {
            if (!this.das.right) {
                this.das.right = true;
                this.das.left = false; // explicit reset of opposing direction
                this.das.timer = 0;
                this.das.accum = 0;
                this.tryMove(1, 0);
            } else {
                this.das.timer += delta;
                if (this.das.timer >= this.das.delay) {
                    this.das.accum += delta;
                    while (this.das.accum >= this.das.rate) {
                        this.tryMove(1, 0);
                        this.das.accum -= this.das.rate;
                    }
                }
            }
        } else {
            // Neither or both pressed — reset both
            this.das.left = false;
            this.das.right = false;
        }

        // Soft drop: Down arrow or S (2× speed) or touch D-pad down
        const isSoftDrop =
            this.cursors.down.isDown ||
            this.sKey.isDown ||
            this.touchDPad?.down?.isDown;
        const effectiveInterval = isSoftDrop
            ? this.fallInterval / 5
            : this.fallInterval;

        // Auto-fall
        this.fallAccum += delta;
        if (this.fallAccum >= effectiveInterval) {
            this.fallAccum = 0;
            const moved = this.tryMove(0, 1);
            if (!moved) {
                this.lockPiece();
            }
        }

        // HUD update
        if (this.safetyTimer && this.hud) {
            GameVisuals.updateHUD(
                this.hud,
                this.level,
                this.safetyTimer.getElapsedMs(),
                `${this.linesCleared} линий`,
            );
        }
    }

    updateFellowEyeAlpha(alpha) {
        // Update active piece (fellow eye) alpha — placed cells (amblyopic eye) stay at 1.0
        this.activeAlpha = alpha;
        if (this.ghostGraphics && this.activeGraphics) {
            this.drawGhost();
            this.drawActive();
        }
    }

    togglePause() {
        this.isPaused = !this.isPaused;
        if (this.isPaused) {
            this.safetyTimer.pause();
            this.input.setDefaultCursor('default');
            this.showPauseMenu();
        } else {
            this.safetyTimer.resume();
            this.input.setDefaultCursor('none');
            if (this.pauseOverlay) {
                this.pauseOverlay.forEach((el) => el.destroy());
                this.pauseOverlay = null;
            }
            if (this.pendingLineClearRows) {
                this.finishPendingLineClear();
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

    endGame() {
        if (this.gameEnded) return;
        this.gameEnded = true;
        this.gameOver = true;

        SynthSounds.gameOver();
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.lineClearTimer) {
            this.lineClearTimer.remove(false);
            this.lineClearTimer = null;
        }

        const result = {
            game: 'tetris',
            timestamp: new Date().toISOString(),
            duration_s: this.safetyTimer
                ? Math.round(this.safetyTimer.getElapsedMs() / 1000)
                : 0,
            caught: this.linesCleared,
            total_spawned: this.piecesPlaced,
            hit_rate:
                this.piecesPlaced > 0
                    ? Math.min(
                          1,
                          Math.round(
                              (this.linesCleared / this.piecesPlaced) * 100,
                          ) / 100,
                      )
                    : 0,
            contrast_left: this.settings.contrastLeft,
            contrast_right: this.settings.contrastRight,
            speed: this.settings.speed,
            eye_config: this.settings.eyeConfig,
            level: this.level,
            fellow_contrast_start: this.getDichopticStats().fellowContrastStart,
            fellow_contrast_end: this.getDichopticStats().fellowContrastEnd,
            window_accuracy: this.getDichopticStats().accuracy,
            total_trials: this.getDichopticStats().totalTrials,
        };

        EventBus.emit('game-complete', { result, settings: this.settings });
    }

    shutdown() {
        EventBus.removeListener('start-tetris-game', this.startGameHandler);
        EventBus.removeListener('safety-finish', this.safetyFinishHandler);
        EventBus.removeListener('safety-extend', this.safetyExtendHandler);
        EventBus.removeListener('toggle-pause', this.reactPauseHandler);
        if (this.lineClearTimer) {
            this.lineClearTimer.remove(false);
            this.lineClearTimer = null;
        }
        if (this.safetyTimer) this.safetyTimer.stop();
        if (this.blurHandler) this.game.events.off('blur', this.blurHandler);
        this.input.setDefaultCursor('default');
    }
}
