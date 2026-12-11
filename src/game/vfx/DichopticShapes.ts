/**
 * Strictly channel-pure vector silhouettes, synoptophore pairs, clinical optotypes,
 * and 15%-alpha-legible reticles for dichoptic Phaser scenes.
 *
 * Every shape renders in at most TWO color inputs:
 *   1. `color` at the caller's clinical `alpha` (single-pass non-overlapping fill or stroke)
 *   2. `CUTOUT_BLACK` (`0x000000`) at alpha `1` for eyes, windows, stripes, and internal detail
 *
 * No white (`0xffffff`), no intermediate RGB hues, and no stacked translucent fills
 * are used anywhere, preserving strict `#FF0000` / `#00FFFF` separation and uniform
 * clinical fellow-eye luminance (15-50%).
 */

export const CUTOUT_BLACK = 0x000000;

/** Structural Graphics surface compatible with Phaser.GameObjects.Graphics and unit-test stubs. */
export interface ShapeGraphics {
    fillStyle(color: number, alpha?: number): unknown;
    lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
    fillCircle(x: number, y: number, radius: number): unknown;
    strokeCircle(x: number, y: number, radius: number): unknown;
    fillEllipse(x: number, y: number, width: number, height: number): unknown;
    strokeEllipse(x: number, y: number, width: number, height: number): unknown;
    fillRect(x: number, y: number, width: number, height: number): unknown;
    strokeRect(x: number, y: number, width: number, height: number): unknown;
    fillRoundedRect(
        x: number,
        y: number,
        width: number,
        height: number,
        radius?: number,
    ): unknown;
    strokeRoundedRect(
        x: number,
        y: number,
        width: number,
        height: number,
        radius?: number,
    ): unknown;
    fillTriangle(
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        x3: number,
        y3: number,
    ): unknown;
    lineBetween(x1: number, y1: number, x2: number, y2: number): unknown;
    beginPath(): unknown;
    moveTo(x: number, y: number): unknown;
    lineTo(x: number, y: number): unknown;
    closePath(): unknown;
    fillPath(): unknown;
    strokePath(): unknown;
    arc(
        x: number,
        y: number,
        radius: number,
        startAngle: number,
        endAngle: number,
        anticlockwise?: boolean,
    ): unknown;
}

export const MEMORY_ICON_IDS = [
    'bird',
    'cat',
    'fish',
    'rocket',
    'star',
    'crown',
    'house',
    'anchor',
    'umbrella',
    'butterfly',
    'moon',
    'clover',
] as const;

export type MemoryIconId = (typeof MEMORY_ICON_IDS)[number];

/** Trace a closed polygon transformed around `(cx, cy)` by optional rotation/flip/scale. */
function tracePolygon(
    g: ShapeGraphics,
    cx: number,
    cy: number,
    points: readonly (readonly [number, number])[],
    opts: {
        scale?: number;
        rotRad?: number;
        flipX?: number;
    } = {},
): void {
    const scale = opts.scale ?? 1;
    const rotRad = opts.rotRad ?? 0;
    const flipX = opts.flipX ?? 1;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);

    g.beginPath();
    for (let i = 0; i < points.length; i++) {
        const px = points[i][0] * flipX * scale;
        const py = points[i][1] * scale;
        const rx = cx + px * cos - py * sin;
        const ry = cy + px * sin + py * cos;
        if (i === 0) {
            g.moveTo(rx, ry);
        } else {
            g.lineTo(rx, ry);
        }
    }
    g.closePath();
}

function transformPoint(
    cx: number,
    cy: number,
    px: number,
    py: number,
    opts: { scale?: number; rotRad?: number; flipX?: number } = {},
): [number, number] {
    const scale = opts.scale ?? 1;
    const rotRad = opts.rotRad ?? 0;
    const flipX = opts.flipX ?? 1;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);
    const sx = px * flipX * scale;
    const sy = py * scale;
    return [cx + sx * cos - sy * sin, cy + sx * sin + sy * cos];
}

export function drawBird(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
    opts: { wingPhase?: number; tiltRad?: number; facing?: 1 | -1 } = {},
): void {
    const wingPhase = opts.wingPhase ?? 0;
    const tiltRad = opts.tiltRad ?? 0;
    const facing = opts.facing ?? 1;
    const wingTipY = -0.35 + Math.sin(wingPhase) * 0.45;
    const xform = { scale: r, rotRad: tiltRad, flipX: facing };

    // Single non-overlapping silhouette polygon (tail -> belly -> beak -> crown -> raised wing)
    const silhouette: [number, number][] = [
        [-1.08, -0.22],
        [-0.72, -0.14],
        [-0.58, -0.54],
        [-0.18, -0.82],
        [0.24, -0.86],
        [0.58, -0.58],
        [0.72, -0.22],
        [1.12, -0.06], // beak tip
        [0.72, 0.14],
        [0.62, 0.44],
        [0.28, 0.76],
        [-0.24, 0.8],
        [-0.64, 0.5],
        [-0.76, 0.18],
        [-1.08, 0.24],
        [-0.86, 0.0],
    ];

    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, silhouette, xform);
    g.fillPath();

    // Animated wing contour & cutout detail in pure black so core alpha stays 1x
    const [wx1, wy1] = transformPoint(x, y, -0.36, -0.06, xform);
    const [wx2, wy2] = transformPoint(x, y, -0.12, wingTipY, xform);
    const [wx3, wy3] = transformPoint(x, y, 0.16, 0.2, xform);
    g.lineStyle(Math.max(1.5, r * 0.12), CUTOUT_BLACK, 1);
    g.beginPath();
    g.moveTo(wx1, wy1);
    g.lineTo(wx2, wy2);
    g.lineTo(wx3, wy3);
    g.strokePath();

    // Eye & beak-line cutouts in pure black
    const [ex, ey] = transformPoint(x, y, 0.34, -0.3, xform);
    g.fillStyle(CUTOUT_BLACK, 1);
    g.fillCircle(ex, ey, Math.max(1.5, r * 0.14));

    const [bx1, by1] = transformPoint(x, y, 0.72, -0.02, xform);
    const [bx2, by2] = transformPoint(x, y, 1.0, -0.04, xform);
    g.lineStyle(Math.max(1, r * 0.08), CUTOUT_BLACK, 1);
    g.lineBetween(bx1, by1, bx2, by2);
}

export function drawCage(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const strokeW = Math.max(2.5, r * 0.08);
    g.lineStyle(strokeW, color, alpha);

    // Top hanging loop
    g.strokeCircle(x, y - r * 1.12, Math.max(3, r * 0.14));

    // Arched dome top
    g.beginPath();
    g.arc(x, y - r * 0.3, r * 0.85, Math.PI, 0, false);
    g.strokePath();

    // Cage walls & rounded bottom tray
    const left = x - r * 0.85;
    const right = x + r * 0.85;
    const topWallY = y - r * 0.3;
    const bottomY = y + r * 0.82;
    g.lineBetween(left, topWallY, left, bottomY);
    g.lineBetween(right, topWallY, right, bottomY);
    g.lineBetween(x - r * 0.96, topWallY, x + r * 0.96, topWallY);
    g.lineBetween(x - r * 0.98, bottomY, x + r * 0.98, bottomY);
    g.lineBetween(
        x - r * 0.82,
        bottomY + r * 0.16,
        x + r * 0.82,
        bottomY + r * 0.16,
    );

    // Vertical inner bars
    const innerBars = [-0.45, 0, 0.45];
    g.lineStyle(Math.max(1.6, strokeW * 0.65), color, alpha);
    for (const bx of innerBars) {
        const px = x + r * bx;
        const archLift = Math.sqrt(Math.max(0, 0.85 * 0.85 - bx * bx));
        g.lineBetween(px, y - r * 0.3 - r * archLift, px, bottomY);
    }
}

export function drawRocket(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const silhouette: [number, number][] = [
        [0, -1.06], // nose cone
        [0.42, -0.52],
        [0.46, 0.24],
        [0.84, 0.72], // right fin
        [0.42, 0.64],
        [0.24, 0.9],
        [-0.24, 0.9],
        [-0.42, 0.64],
        [-0.84, 0.72], // left fin
        [-0.46, 0.24],
        [-0.42, -0.52],
    ];
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, silhouette, { scale: r });
    g.fillPath();

    // Central porthole & collar stripe in pure black
    g.fillStyle(CUTOUT_BLACK, 1);
    g.fillCircle(x, y - r * 0.12, Math.max(2, r * 0.24));
    g.lineStyle(Math.max(1.2, r * 0.1), CUTOUT_BLACK, 1);
    g.lineBetween(x - r * 0.36, y - r * 0.52, x + r * 0.36, y - r * 0.52);
}

export function drawHangar(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const strokeW = Math.max(2.5, r * 0.08);
    g.lineStyle(strokeW, color, alpha);

    // Outer hangar arch gate
    g.beginPath();
    g.moveTo(x - r * 0.95, y + r * 0.9);
    g.lineTo(x - r * 0.95, y - r * 0.2);
    g.lineTo(x, y - r * 1.05);
    g.lineTo(x + r * 0.95, y - r * 0.2);
    g.lineTo(x + r * 0.95, y + r * 0.9);
    g.strokePath();

    // Base landing pad & inner bay brackets
    g.lineBetween(x - r * 1.06, y + r * 0.9, x + r * 1.06, y + r * 0.9);
    g.lineStyle(Math.max(1.6, strokeW * 0.65), color, alpha);
    g.lineBetween(x - r * 0.58, y + r * 0.86, x - r * 0.58, y - r * 0.36);
    g.lineBetween(x + r * 0.58, y + r * 0.86, x + r * 0.58, y - r * 0.36);
}

export function drawFish(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const silhouette: [number, number][] = [
        [0.98, 0.0], // nose
        [0.58, -0.42],
        [0.06, -0.58],
        [-0.14, -0.82], // dorsal fin
        [-0.36, -0.48],
        [-0.68, -0.2],
        [-1.08, -0.54], // top tail
        [-0.92, 0.0],
        [-1.08, 0.54], // bottom tail
        [-0.68, 0.2],
        [-0.24, 0.54],
        [0.36, 0.52],
        [0.74, 0.28],
    ];
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, silhouette, { scale: r });
    g.fillPath();

    // Eye & gill arc in pure black
    g.fillStyle(CUTOUT_BLACK, 1);
    g.fillCircle(x + r * 0.48, y - r * 0.14, Math.max(1.5, r * 0.14));
    g.lineStyle(Math.max(1.2, r * 0.09), CUTOUT_BLACK, 1);
    g.beginPath();
    g.arc(x + r * 0.12, y, r * 0.26, -Math.PI * 0.35, Math.PI * 0.35, false);
    g.strokePath();
}

export function drawBowl(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const strokeW = Math.max(2.5, r * 0.08);
    g.lineStyle(strokeW, color, alpha);

    // Top glass lip
    g.strokeEllipse(x, y - r * 0.72, r * 1.15, r * 0.28);

    // Rounded fishbowl body
    g.beginPath();
    g.arc(x, y + r * 0.05, r * 0.94, -Math.PI * 0.28, Math.PI * 1.28, false);
    g.strokePath();

    // Flat base + waterline wave
    g.lineBetween(x - r * 0.55, y + r * 0.95, x + r * 0.55, y + r * 0.95);
    g.lineStyle(Math.max(1.6, strokeW * 0.6), color, alpha);
    g.lineBetween(x - r * 0.76, y - r * 0.34, x - r * 0.24, y - r * 0.28);
    g.lineBetween(x + r * 0.24, y - r * 0.28, x + r * 0.76, y - r * 0.34);
}

export function drawButterfly(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const silhouette: [number, number][] = [
        [0, -0.58], // head
        [0.14, -0.44],
        [0.86, -0.88], // top-right wing
        [1.04, -0.32],
        [0.64, 0.06],
        [0.92, 0.44], // lower-right wing
        [0.54, 0.86],
        [0.14, 0.42],
        [0, 0.72], // body bottom
        [-0.14, 0.42],
        [-0.54, 0.86],
        [-0.92, 0.44], // lower-left wing
        [-0.64, 0.06],
        [-1.04, -0.32],
        [-0.86, -0.88], // top-left wing
        [-0.14, -0.44],
    ];
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, silhouette, { scale: r });
    g.fillPath();

    // Wing spot cutouts + antennae lines in pure black
    g.fillStyle(CUTOUT_BLACK, 1);
    g.fillCircle(x - r * 0.54, y - r * 0.38, Math.max(1.5, r * 0.16));
    g.fillCircle(x + r * 0.54, y - r * 0.38, Math.max(1.5, r * 0.16));
    g.fillCircle(x - r * 0.44, y + r * 0.38, Math.max(1.2, r * 0.11));
    g.fillCircle(x + r * 0.44, y + r * 0.38, Math.max(1.2, r * 0.11));
    g.lineStyle(Math.max(1.2, r * 0.09), CUTOUT_BLACK, 1);
    g.lineBetween(x, y - r * 0.45, x, y + r * 0.48);

    // Short colored antennae above head
    g.lineStyle(Math.max(1.5, r * 0.08), color, alpha);
    g.lineBetween(x - r * 0.08, y - r * 0.55, x - r * 0.28, y - r * 0.88);
    g.lineBetween(x + r * 0.08, y - r * 0.55, x + r * 0.28, y - r * 0.88);
}

export function drawNetFrame(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const strokeW = Math.max(2.5, r * 0.08);
    g.lineStyle(strokeW, color, alpha);
    g.strokeCircle(x, y, r * 0.94);

    // Subtle mesh ticks along hoop rim (outer perimeter only)
    g.lineStyle(Math.max(1.6, strokeW * 0.65), color, alpha);
    for (let i = 0; i < 8; i++) {
        const angle = (Math.PI * 2 * i) / 8 + Math.PI / 8;
        g.lineBetween(
            x + Math.cos(angle) * r * 0.78,
            y + Math.sin(angle) * r * 0.78,
            x + Math.cos(angle) * r * 0.94,
            y + Math.sin(angle) * r * 0.94,
        );
    }
    // Short net handle at bottom-right
    g.lineStyle(strokeW, color, alpha);
    g.lineBetween(x + r * 0.66, y + r * 0.66, x + r * 1.05, y + r * 1.05);
}

export function drawPipe(
    g: ShapeGraphics,
    x: number,
    y: number,
    w: number,
    h: number,
    color: number,
    alpha: number,
    capAt: 'top' | 'bottom',
): void {
    if (w <= 0 || h <= 0) return;
    const capH = Math.min(h, Math.max(14, Math.round(w * 0.34)));
    const overhang = Math.max(4, Math.round(w * 0.09));
    const shaftY = capAt === 'top' ? y + capH : y;
    const shaftH = Math.max(0, h - capH);
    const capY = capAt === 'top' ? y : y + shaftH;

    g.fillStyle(color, alpha);
    if (shaftH > 0) {
        g.fillRect(x, shaftY, w, shaftH);
    }
    g.fillRoundedRect(x - overhang, capY, w + overhang * 2, capH, 4);

    // Spatial-frequency contrast cutouts: lip divider + crisp vertical shaft flutes
    g.lineStyle(2.5, CUTOUT_BLACK, 1);
    const seamY = capAt === 'top' ? y + capH : capY;
    g.lineBetween(x - overhang, seamY, x + w + overhang, seamY);

    if (shaftH > 8) {
        const stripeW = Math.max(3, Math.round(w * 0.09));
        g.fillStyle(CUTOUT_BLACK, 1);
        g.fillRect(x + Math.round(w * 0.22), shaftY + 3, stripeW, shaftH - 6);
        g.fillRect(x + Math.round(w * 0.7), shaftY + 3, stripeW, shaftH - 6);
    }
}

export function drawConcentricTarget(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
    rings: number = 3,
): void {
    const count = Math.max(2, Math.min(4, Math.round(rings)));
    g.fillStyle(color, alpha);
    g.fillCircle(x, y, r);

    // Alternating pure-black concentric cutouts create high-spatial-frequency bullseye bands
    for (let i = 1; i < count; i++) {
        const bandR = r * (1 - i / count);
        g.fillStyle(CUTOUT_BLACK, 1);
        g.fillCircle(x, y, bandR);
        const innerR = r * (1 - (i + 0.52) / count);
        if (innerR >= 2.2) {
            g.fillStyle(color, alpha);
            g.fillCircle(x, y, innerR);
        }
    }
}

export function drawLandoltC(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
    gapAngleRad: number,
): void {
    const strokeW = Math.max(2.5, r * 0.36);
    const ringR = Math.max(2, r - strokeW * 0.5);
    const halfGap = 0.36; // ~41° gap (standard clinical C proportions ~1/5 outer diameter)

    g.lineStyle(strokeW, color, alpha);
    g.beginPath();
    g.arc(
        x,
        y,
        ringR,
        gapAngleRad + halfGap,
        gapAngleRad + Math.PI * 2 - halfGap,
        false,
    );
    g.strokePath();
}

export function drawPrecisionCrosshair(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const strokeW = Math.max(2.5, r * 0.14);
    const tickIn = r * 0.45;
    const tickOut = r * 1.18;

    // Thick high-contrast segmented ring + cardinal ticks readable at 15% fellow contrast
    g.lineStyle(strokeW, color, alpha);
    for (let q = 0; q < 4; q++) {
        const start = q * (Math.PI / 2) + 0.25;
        const end = (q + 1) * (Math.PI / 2) - 0.25;
        g.beginPath();
        g.arc(x, y, r * 0.86, start, end, false);
        g.strokePath();
    }

    g.lineBetween(x - tickOut, y, x - tickIn, y);
    g.lineBetween(x + tickIn, y, x + tickOut, y);
    g.lineBetween(x, y - tickOut, x, y - tickIn);
    g.lineBetween(x, y + tickIn, x, y + tickOut);

    g.fillStyle(color, alpha);
    g.fillCircle(x, y, Math.max(2, strokeW * 0.75));
}

export function drawMarkerRing(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
    style: 'active' | 'decoy' = 'active',
): void {
    const strokeW = Math.max(3.5, r * 0.1);
    g.lineStyle(strokeW, color, alpha);

    if (style === 'active') {
        g.strokeCircle(x, y, r);
        const tick = Math.max(5, r * 0.22);
        g.lineBetween(x, y - r - tick * 0.4, x, y - r + tick * 0.6);
        g.lineBetween(x, y + r - tick * 0.6, x, y + r + tick * 0.4);
        g.lineBetween(x - r - tick * 0.4, y, x - r + tick * 0.6, y);
        g.lineBetween(x + r - tick * 0.6, y, x + r + tick * 0.4, y);
        return;
    }

    // Decoy ring uses 4 broken quadrant arcs so it stays distinct while sharing 15%-alpha legibility
    for (let q = 0; q < 4; q++) {
        const start = q * (Math.PI / 2) + 0.28;
        const end = (q + 1) * (Math.PI / 2) - 0.28;
        g.beginPath();
        g.arc(x, y, r, start, end, false);
        g.strokePath();
    }
}

export function drawBasketCatcher(
    g: ShapeGraphics,
    x: number,
    y: number,
    w: number,
    h: number,
    color: number,
    alpha: number,
): void {
    const halfW = w / 2;
    const halfH = h / 2;
    const bumperH = Math.max(4, h * 0.35);

    // Single closed tray polygon with raised left/right bumpers (zero overlapping fills)
    const tray: [number, number][] = [
        [-halfW, -halfH - bumperH],
        [-halfW + Math.max(8, w * 0.12), -halfH - bumperH],
        [-halfW + Math.max(10, w * 0.14), -halfH * 0.35],
        [halfW - Math.max(10, w * 0.14), -halfH * 0.35],
        [halfW - Math.max(8, w * 0.12), -halfH - bumperH],
        [halfW, -halfH - bumperH],
        [halfW - Math.max(4, w * 0.05), halfH],
        [-halfW + Math.max(4, w * 0.05), halfH],
    ];
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, tray);
    g.fillPath();

    // Pure black center alignment notch for bifoveal target alignment
    g.fillStyle(CUTOUT_BLACK, 1);
    g.fillRect(x - 3, y - halfH * 0.1, 6, Math.max(3, halfH * 0.75));
}

export function drawStarGem(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const pts: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (Math.PI * i) / 5;
        const rad = i % 2 === 0 ? 1.0 : 0.46;
        pts.push([Math.cos(angle) * rad, Math.sin(angle) * rad]);
    }
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, pts, { scale: r });
    g.fillPath();

    // Inner diamond cutout in pure black
    g.fillStyle(CUTOUT_BLACK, 1);
    tracePolygon(
        g,
        x,
        y,
        [
            [0, -0.28],
            [0.24, 0],
            [0, 0.28],
            [-0.24, 0],
        ],
        { scale: r },
    );
    g.fillPath();
}

export function drawSpikyHazard(
    g: ShapeGraphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    const spikes = 8;
    const pts: [number, number][] = [];
    for (let i = 0; i < spikes * 2; i++) {
        const angle = (Math.PI * i) / spikes;
        const rad = i % 2 === 0 ? 1.05 : 0.56;
        pts.push([Math.cos(angle) * rad, Math.sin(angle) * rad]);
    }
    g.fillStyle(color, alpha);
    tracePolygon(g, x, y, pts, { scale: r });
    g.fillPath();

    // Clear X-cutout in pure black signaling "avoid"
    const s = r * 0.28;
    g.lineStyle(Math.max(2, r * 0.16), CUTOUT_BLACK, 1);
    g.lineBetween(x - s, y - s, x + s, y + s);
    g.lineBetween(x - s, y + s, x + s, y - s);
}

/**
 * Draw any of the 12 single-pass, high-detail child-friendly optotypes for MemoryTiles.
 * All shapes guarantee uniform clinical `alpha` (no double-composited translucent layers)
 * and crisp `0x000000` interior cutouts to train visual crowding and detail discrimination.
 */
export function drawMemoryIcon(
    g: ShapeGraphics,
    iconId: MemoryIconId,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
): void {
    switch (iconId) {
        case 'bird':
            drawBird(g, x, y, r, color, alpha, { wingPhase: 0.4 });
            return;
        case 'fish':
            drawFish(g, x, y, r, color, alpha);
            return;
        case 'rocket':
            drawRocket(g, x, y, r, color, alpha);
            return;
        case 'star':
            drawStarGem(g, x, y, r, color, alpha);
            return;
        case 'butterfly':
            drawButterfly(g, x, y, r, color, alpha);
            return;
        case 'cat': {
            const catPoly: [number, number][] = [
                [-0.78, -0.92], // left ear tip
                [-0.28, -0.58],
                [0.28, -0.58],
                [0.78, -0.92], // right ear tip
                [0.86, -0.1],
                [0.74, 0.56],
                [0.32, 0.86],
                [-0.32, 0.86],
                [-0.74, 0.56],
                [-0.86, -0.1],
            ];
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, catPoly, { scale: r });
            g.fillPath();
            g.fillStyle(CUTOUT_BLACK, 1);
            g.fillCircle(x - r * 0.3, y - r * 0.08, Math.max(1.5, r * 0.13));
            g.fillCircle(x + r * 0.3, y - r * 0.08, Math.max(1.5, r * 0.13));
            g.fillTriangle(
                x - r * 0.14,
                y + r * 0.16,
                x + r * 0.14,
                y + r * 0.16,
                x,
                y + r * 0.34,
            );
            g.lineStyle(Math.max(1, r * 0.07), CUTOUT_BLACK, 1);
            g.lineBetween(
                x - r * 0.64,
                y + r * 0.16,
                x - r * 0.24,
                y + r * 0.22,
            );
            g.lineBetween(
                x + r * 0.24,
                y + r * 0.22,
                x + r * 0.64,
                y + r * 0.16,
            );
            return;
        }
        case 'crown': {
            const crownPoly: [number, number][] = [
                [-0.95, 0.68],
                [-0.98, -0.46],
                [-0.46, 0.06],
                [0, -0.78],
                [0.46, 0.06],
                [0.98, -0.46],
                [0.95, 0.68],
            ];
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, crownPoly, { scale: r });
            g.fillPath();
            g.fillStyle(CUTOUT_BLACK, 1);
            g.fillCircle(x - r * 0.48, y + r * 0.34, Math.max(1.4, r * 0.12));
            g.fillCircle(x, y + r * 0.22, Math.max(1.5, r * 0.14));
            g.fillCircle(x + r * 0.48, y + r * 0.34, Math.max(1.4, r * 0.12));
            return;
        }
        case 'house': {
            const housePoly: [number, number][] = [
                [0, -0.94],
                [0.98, -0.14],
                [0.72, -0.14],
                [0.72, 0.86],
                [-0.72, 0.86],
                [-0.72, -0.14],
                [-0.98, -0.14],
            ];
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, housePoly, { scale: r });
            g.fillPath();
            g.fillStyle(CUTOUT_BLACK, 1);
            g.fillRect(x - r * 0.2, y + r * 0.22, r * 0.4, r * 0.64);
            g.fillCircle(x, y - r * 0.26, Math.max(1.6, r * 0.16));
            return;
        }
        case 'anchor': {
            const strokeW = Math.max(2.5, r * 0.2);
            g.lineStyle(strokeW, color, alpha);
            g.strokeCircle(x, y - r * 0.66, Math.max(2, r * 0.2));
            g.lineBetween(x, y - r * 0.46, x, y + r * 0.82);
            g.lineBetween(
                x - r * 0.56,
                y - r * 0.18,
                x + r * 0.56,
                y - r * 0.18,
            );
            g.beginPath();
            g.arc(x, y + r * 0.18, r * 0.72, 0.18, Math.PI - 0.18, false);
            g.strokePath();
            return;
        }
        case 'umbrella': {
            // Single-pass dome arc polygon + non-overlapping handle
            const pts: [number, number][] = [];
            for (let i = 0; i <= 12; i++) {
                const a = Math.PI + (Math.PI * i) / 12;
                pts.push([Math.cos(a) * 0.96, -0.02 + Math.sin(a) * 0.82]);
            }
            pts.push(
                [0.62, -0.12],
                [0.32, -0.02],
                [0, -0.12],
                [-0.32, -0.02],
                [-0.62, -0.12],
            );
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, pts, { scale: r });
            g.fillPath();

            // Rib cutouts + J-handle starting cleanly below canopy bottom
            g.lineStyle(Math.max(1.2, r * 0.08), CUTOUT_BLACK, 1);
            g.lineBetween(x, y - r * 0.82, x - r * 0.3, y - r * 0.08);
            g.lineBetween(x, y - r * 0.82, x + r * 0.3, y - r * 0.08);

            g.lineStyle(Math.max(2, r * 0.16), color, alpha);
            g.lineBetween(x, y - r * 0.02, x, y + r * 0.68);
            g.beginPath();
            g.arc(x - r * 0.2, y + r * 0.68, r * 0.2, 0, Math.PI, false);
            g.strokePath();
            return;
        }
        case 'moon': {
            const pts: [number, number][] = [];
            for (let i = 0; i <= 14; i++) {
                const a = -Math.PI * 0.68 + (Math.PI * 1.36 * i) / 14;
                pts.push([Math.cos(a) * 0.9, Math.sin(a) * 0.92]);
            }
            for (let i = 14; i >= 0; i--) {
                const a = -Math.PI * 0.68 + (Math.PI * 1.36 * i) / 14;
                pts.push([0.34 + Math.cos(a) * 0.56, Math.sin(a) * 0.72]);
            }
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, pts, { scale: r });
            g.fillPath();
            return;
        }
        case 'clover': {
            // 4-leaf single continuous scalloped contour + black center hub
            const pts: [number, number][] = [];
            const lobes = 4;
            for (let l = 0; l < lobes; l++) {
                const baseAngle = (Math.PI * 2 * l) / lobes + Math.PI / 4;
                for (let step = 0; step <= 6; step++) {
                    const localA = baseAngle - 0.62 + (1.24 * step) / 6;
                    const env = Math.sin((Math.PI * step) / 6);
                    const rad = 0.24 + env * 0.74;
                    pts.push([Math.cos(localA) * rad, Math.sin(localA) * rad]);
                }
            }
            g.fillStyle(color, alpha);
            tracePolygon(g, x, y, pts, { scale: r });
            g.fillPath();

            g.fillStyle(CUTOUT_BLACK, 1);
            g.fillCircle(x, y, Math.max(1.5, r * 0.16));
            return;
        }
    }
}
