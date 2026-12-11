import { describe, expect, it } from 'vitest';
import { SynthSounds } from '../../../src/game/audio/SynthSounds';

describe('SynthSounds', () => {
    it('exposes every sound method used across Phaser scenes and handles missing AudioContext safely', () => {
        const requiredMethods = [
            'hit',
            'miss',
            'score',
            'launch',
            'gameOver',
            'victory',
            'tick',
            'move',
            'resume',
        ] as const;

        for (const name of requiredMethods) {
            expect(typeof SynthSounds[name]).toBe('function');
            expect(() => SynthSounds[name]()).not.toThrow();
        }
    });
});
