import { describe, expect, it } from 'vitest';
import {
    applyDichopticMaskToImageData,
    computeMaskWeights,
    createCheckInChallenge,
    resolveVideoChannelMapping,
} from '@/modules/dichopticVideo';

describe('dichopticVideo', () => {
    describe('resolveVideoChannelMapping', () => {
        it('maps all four glassesType × weakEye combinations with pure anaglyph hex', () => {
            expect(resolveVideoChannelMapping('red-cyan', 'left', 30)).toEqual({
                amblyopicIsRed: true,
                amblyopicHex: '#FF0000',
                fellowHex: '#00FFFF',
                amblyopicAlpha: 1,
                fellowAlpha: 0.3,
            });
            expect(resolveVideoChannelMapping('red-cyan', 'right', 30)).toEqual({
                amblyopicIsRed: false,
                amblyopicHex: '#00FFFF',
                fellowHex: '#FF0000',
                amblyopicAlpha: 1,
                fellowAlpha: 0.3,
            });
            expect(resolveVideoChannelMapping('cyan-red', 'left', 40)).toEqual({
                amblyopicIsRed: false,
                amblyopicHex: '#00FFFF',
                fellowHex: '#FF0000',
                amblyopicAlpha: 1,
                fellowAlpha: 0.4,
            });
            expect(resolveVideoChannelMapping('cyan-red', 'right', 40)).toEqual({
                amblyopicIsRed: true,
                amblyopicHex: '#FF0000',
                fellowHex: '#00FFFF',
                amblyopicAlpha: 1,
                fellowAlpha: 0.4,
            });
        });

        it('clamps fellow eye contrast strictly within clinical [15, 50]% bounds', () => {
            expect(resolveVideoChannelMapping('red-cyan', 'left', 0).fellowAlpha).toBeCloseTo(0.15);
            expect(resolveVideoChannelMapping('red-cyan', 'left', 100).fellowAlpha).toBeCloseTo(0.5);
            expect(resolveVideoChannelMapping('red-cyan', 'left', 35).fellowAlpha).toBeCloseTo(0.35);
        });
    });

    describe('computeMaskWeights & applyDichopticMaskToImageData', () => {
        const patterns = ['foveal', 'checkerboard', 'stripes'] as const;

        it('outputs bounded mask weights in [0, 1]', () => {
            for (const pattern of patterns) {
                for (const phase of [0, 0.5, 1.5]) {
                    const { ambMask, felMask } = computeMaskWeights(0.5, 0.5, pattern, phase);
                    expect(ambMask).toBeGreaterThanOrEqual(0);
                    expect(ambMask).toBeLessThanOrEqual(1);
                    expect(felMask).toBeGreaterThanOrEqual(0);
                    expect(felMask).toBeLessThanOrEqual(1);
                }
            }
        });

        it('enforces pure red/cyan channel separation and fellow alpha cap when amblyopic eye is red', () => {
            const width = 4;
            const height = 4;
            const src = new Uint8ClampedArray(width * height * 4);
            for (let i = 0; i < width * height; i++) {
                src[i * 4] = 255;
                src[i * 4 + 1] = 255;
                src[i * 4 + 2] = 255;
                src[i * 4 + 3] = 255;
            }
            const dst = new Uint8ClampedArray(src.length);

            for (const maskPattern of patterns) {
                applyDichopticMaskToImageData(src, dst, width, height, {
                    amblyopicIsRed: true,
                    fellowAlpha: 0.5,
                    maskPattern,
                    phaseSec: 0,
                });

                for (let i = 0; i < width * height; i++) {
                    const r = dst[i * 4];
                    const g = dst[i * 4 + 1];
                    const b = dst[i * 4 + 2];
                    const a = dst[i * 4 + 3];
                    expect(b).toBe(g);
                    expect(r).toBeLessThanOrEqual(255);
                    expect(g).toBeLessThanOrEqual(Math.round(255 * 0.5) + 1);
                    expect(a).toBe(255);
                }
            }
        });

        it('enforces cyan amblyopic at 100% cap and red fellow capped at fellowAlpha', () => {
            const width = 4;
            const height = 4;
            const src = new Uint8ClampedArray(width * height * 4);
            for (let i = 0; i < width * height; i++) {
                src[i * 4] = 200;
                src[i * 4 + 1] = 200;
                src[i * 4 + 2] = 200;
                src[i * 4 + 3] = 255;
            }
            const dst = new Uint8ClampedArray(src.length);

            applyDichopticMaskToImageData(src, dst, width, height, {
                amblyopicIsRed: false,
                fellowAlpha: 0.25,
                maskPattern: 'checkerboard',
                phaseSec: 0.3,
            });

            for (let i = 0; i < width * height; i++) {
                const r = dst[i * 4];
                const g = dst[i * 4 + 1];
                const b = dst[i * 4 + 2];
                expect(b).toBe(g);
                expect(r).toBeLessThanOrEqual(Math.round(200 * 0.25) + 1);
                expect(g).toBeLessThanOrEqual(200);
            }
        });
    });

    describe('createCheckInChallenge', () => {
        it('returns 4 distinct shape pairs with valid correctIndex matching target shapes', () => {
            for (let run = 0; run < 10; run++) {
                const challenge = createCheckInChallenge();
                expect(challenge.options).toHaveLength(4);
                expect(challenge.correctIndex).toBeGreaterThanOrEqual(0);
                expect(challenge.correctIndex).toBeLessThan(4);

                const chosen = challenge.options[challenge.correctIndex];
                expect(chosen.amblyopicShape).toBe(challenge.amblyopicShape);
                expect(chosen.fellowShape).toBe(challenge.fellowShape);

                const keys = new Set(
                    challenge.options.map((o) => `${o.amblyopicShape}:${o.fellowShape}`),
                );
                expect(keys.size).toBe(4);
            }
        });
    });
});
