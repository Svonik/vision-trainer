import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SuppressionTestStep } from '@/components/calibration/SuppressionTestStep';

describe('SuppressionTestStep', () => {
    it('keeps weakEye="right" at opacity 1 while dimming fellow left eye on slider move', () => {
        const onComplete = vi.fn();
        const { container } = render(
            <SuppressionTestStep
                glassesType="red-cyan"
                weakEye="right"
                trials={1}
                onComplete={onComplete}
            />,
        );

        const leftSquare = container.querySelector('[data-eye="left"]') as HTMLElement;
        const rightSquare = container.querySelector('[data-eye="right"]') as HTMLElement;

        expect(rightSquare.style.opacity).toBe('1');
        expect(leftSquare.style.opacity).toBe('1');

        const slider = screen.getByRole('slider');
        fireEvent.change(slider, { target: { value: '35' } });

        expect(rightSquare.style.opacity).toBe('1');
        expect(leftSquare.style.opacity).toBe('0.35');

        fireEvent.click(screen.getByRole('button'));
        expect(onComplete).toHaveBeenCalledWith(35);
    });

    it('keeps weakEye="left" at opacity 1 while dimming fellow right eye', () => {
        const onComplete = vi.fn();
        const { container } = render(
            <SuppressionTestStep
                glassesType="red-cyan"
                weakEye="left"
                trials={1}
                onComplete={onComplete}
            />,
        );

        const leftSquare = container.querySelector('[data-eye="left"]') as HTMLElement;
        const rightSquare = container.querySelector('[data-eye="right"]') as HTMLElement;

        fireEvent.change(screen.getByRole('slider'), { target: { value: '45' } });

        expect(leftSquare.style.opacity).toBe('1');
        expect(rightSquare.style.opacity).toBe('0.45');
    });
});
