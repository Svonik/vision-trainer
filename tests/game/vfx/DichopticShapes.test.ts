import { describe, expect, it, vi } from 'vitest';
import {
    CUTOUT_BLACK,
    drawBasketCatcher,
    drawBird,
    drawBowl,
    drawButterfly,
    drawCage,
    drawConcentricTarget,
    drawFish,
    drawHangar,
    drawLandoltC,
    drawMarkerRing,
    drawMemoryIcon,
    drawNetFrame,
    drawPipe,
    drawPrecisionCrosshair,
    drawRocket,
    drawSpikyHazard,
    drawStarGem,
    MEMORY_ICON_IDS,
    type ShapeGraphics,
} from '../../../src/game/vfx/DichopticShapes';

interface RecordedStyle {
    color: number;
    alpha: number;
}

function createRecordingGraphics() {
    const fills: RecordedStyle[] = [];
    const lines: RecordedStyle[] = [];

    const g: ShapeGraphics = {
        fillStyle: vi.fn((color: number, alpha = 1) => {
            fills.push({ color, alpha });
            return g;
        }),
        lineStyle: vi.fn((_w: number, color: number, alpha = 1) => {
            lines.push({ color, alpha });
            return g;
        }),
        fillCircle: vi.fn(() => g),
        strokeCircle: vi.fn(() => g),
        fillEllipse: vi.fn(() => g),
        strokeEllipse: vi.fn(() => g),
        fillRect: vi.fn(() => g),
        strokeRect: vi.fn(() => g),
        fillRoundedRect: vi.fn(() => g),
        strokeRoundedRect: vi.fn(() => g),
        fillTriangle: vi.fn(() => g),
        lineBetween: vi.fn(() => g),
        beginPath: vi.fn(() => g),
        moveTo: vi.fn(() => g),
        lineTo: vi.fn(() => g),
        closePath: vi.fn(() => g),
        fillPath: vi.fn(() => g),
        strokePath: vi.fn(() => g),
        arc: vi.fn(() => g),
    };

    return { g, fills, lines };
}

function assertStrictlyChannelPure(
    fills: RecordedStyle[],
    lines: RecordedStyle[],
    expectedColor: number,
    expectedAlpha: number,
) {
    expect(fills.length + lines.length).toBeGreaterThan(0);
    for (const call of [...fills, ...lines]) {
        const isCutout = call.color === CUTOUT_BLACK && call.alpha === 1;
        const isChannel =
            call.color === expectedColor &&
            Math.abs(call.alpha - expectedAlpha) < 1e-6;
        expect(isCutout || isChannel).toBe(true);
        expect(call.color).not.toBe(0xffffff);
    }
}

describe('DichopticShapes channel purity & optotypes', () => {
    const channelColor = 0xff0000;
    const channelAlpha = 0.25;

    it('renders every gameplay & synoptophore helper using only channel color or black cutouts', () => {
        const cases: Array<(g: ShapeGraphics) => void> = [
            (g) => drawBird(g, 50, 50, 20, channelColor, channelAlpha),
            (g) =>
                drawBird(g, 50, 50, 20, channelColor, channelAlpha, {
                    wingPhase: 1.2,
                    tiltRad: -0.2,
                }),
            (g) => drawCage(g, 50, 50, 32, channelColor, channelAlpha),
            (g) => drawRocket(g, 50, 50, 20, channelColor, channelAlpha),
            (g) => drawHangar(g, 50, 50, 32, channelColor, channelAlpha),
            (g) => drawFish(g, 50, 50, 20, channelColor, channelAlpha),
            (g) => drawBowl(g, 50, 50, 32, channelColor, channelAlpha),
            (g) => drawButterfly(g, 50, 50, 20, channelColor, channelAlpha),
            (g) => drawNetFrame(g, 50, 50, 32, channelColor, channelAlpha),
            (g) => drawPipe(g, 10, 0, 54, 180, channelColor, channelAlpha, 'bottom'),
            (g) => drawPipe(g, 10, 260, 54, 180, channelColor, channelAlpha, 'top'),
            (g) => drawConcentricTarget(g, 50, 50, 20, channelColor, channelAlpha, 3),
            (g) => drawLandoltC(g, 50, 50, 14, channelColor, channelAlpha, Math.PI / 2),
            (g) => drawPrecisionCrosshair(g, 50, 50, 14, channelColor, channelAlpha),
            (g) => drawMarkerRing(g, 50, 50, 30, channelColor, channelAlpha, 'active'),
            (g) => drawMarkerRing(g, 50, 50, 30, channelColor, channelAlpha, 'decoy'),
            (g) => drawBasketCatcher(g, 100, 300, 96, 18, channelColor, channelAlpha),
            (g) => drawStarGem(g, 50, 50, 18, channelColor, channelAlpha),
            (g) => drawSpikyHazard(g, 50, 50, 18, channelColor, channelAlpha),
        ];

        for (const drawFn of cases) {
            const { g, fills, lines } = createRecordingGraphics();
            drawFn(g);
            assertStrictlyChannelPure(fills, lines, channelColor, channelAlpha);
        }
    });

    it('renders all 12 memory icons using only channel color/alpha or black cutouts', () => {
        expect(MEMORY_ICON_IDS).toHaveLength(12);
        for (const iconId of MEMORY_ICON_IDS) {
            const { g, fills, lines } = createRecordingGraphics();
            drawMemoryIcon(g, iconId, 40, 40, 20, 0x00ffff, 0.35);
            assertStrictlyChannelPure(fills, lines, 0x00ffff, 0.35);
        }
    });
});
