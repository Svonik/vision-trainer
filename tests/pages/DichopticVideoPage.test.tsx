import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/modules/constants';
import { invalidateSessionCache } from '@/modules/sessionCache';
import { saveCalibration } from '@/modules/storage';
import { DichopticVideoPage } from '@/pages/DichopticVideoPage';

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
    const actual = await vi.importActual('react-router');
    return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('framer-motion', async () => {
    const actual = await vi.importActual('framer-motion');
    return {
        ...actual,
        AnimatePresence: ({ children }: { children: React.ReactNode }) =>
            children,
        motion: {
            ...actual.motion,
            div: ({ children, ...props }: Record<string, unknown>) => {
                const {
                    initial: _i,
                    animate: _a,
                    exit: _e,
                    transition: _t,
                    custom: _c,
                    whileTap: _wt,
                    whileHover: _wh,
                    layoutId: _l,
                    ...domProps
                } = props;
                return (
                    <div {...(domProps as React.HTMLAttributes<HTMLDivElement>)}>
                        {children as React.ReactNode}
                    </div>
                );
            },
            button: ({ children, ...props }: Record<string, unknown>) => {
                const {
                    initial: _i,
                    animate: _a,
                    exit: _e,
                    transition: _t,
                    custom: _c,
                    whileTap: _wt,
                    whileHover: _wh,
                    layoutId: _l,
                    ...domProps
                } = props;
                return (
                    <button
                        {...(domProps as React.ButtonHTMLAttributes<HTMLButtonElement>)}
                    >
                        {children as React.ReactNode}
                    </button>
                );
            },
        },
        useReducedMotion: () => false,
    };
});

describe('DichopticVideoPage', () => {
    beforeEach(() => {
        localStorage.clear();
        invalidateSessionCache();
        saveCalibration({
            suppression_passed: true,
            deep_suppression: false,
            last_calibrated: '2026-04-01T10:00:00Z',
            glasses_type: 'red-cyan',
            age_group: '8-12',
            weak_eye: 'left',
            amblyopia_type: 'anisometropic',
        });
        mockNavigate.mockClear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('renders MathGate adult confirmation when recent session reported diplopia', () => {
        localStorage.setItem(
            STORAGE_KEYS.SESSIONS,
            JSON.stringify([
                {
                    game: 'dichoptic-video',
                    timestamp: '2026-04-01T12:00:00Z',
                    duration_s: 300,
                    fellow_contrast_start: 20,
                    fellow_contrast_end: 25,
                    wellness: {
                        preFeeling: 'good',
                        postDiplopia: true,
                    },
                },
            ]),
        );
        invalidateSessionCache();

        render(
            <MemoryRouter>
                <DichopticVideoPage />
            </MemoryRouter>,
        );

        expect(
            screen.getByText('Продолжение требует подтверждения взрослого'),
        ).toBeInTheDocument();
    });

    it('renders WellnessPreCheck with distance hint and reveals local file + demo controls', () => {
        render(
            <MemoryRouter>
                <DichopticVideoPage />
            </MemoryRouter>,
        );

        expect(screen.getByText('Как ты себя чувствуешь?')).toBeInTheDocument();
        expect(screen.getByText(/40–50 см/)).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Чувствую себя хорошо'));

        expect(
            screen.queryByText('Как ты себя чувствуешь?'),
        ).not.toBeInTheDocument();
        expect(
            screen.getByText('Выбрать видео с устройства'),
        ).toBeInTheDocument();
        expect(screen.getByText('Встроенный демо-ролик')).toBeInTheDocument();

        const fileInput = document.querySelector(
            'input[type="file"]',
        ) as HTMLInputElement | null;
        expect(fileInput).not.toBeNull();
        expect(fileInput?.getAttribute('accept')).toBe('video/*');
    });

    it('starts built-in demo playback mode cleanly without canvas errors', () => {
        const fakeImageData = {
            data: new Uint8ClampedArray(640 * 360 * 4),
            width: 640,
            height: 360,
        };
        const fake2dCtx = {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: 'left',
            fillRect: vi.fn(),
            strokeRect: vi.fn(),
            beginPath: vi.fn(),
            arc: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            closePath: vi.fn(),
            fill: vi.fn(),
            drawImage: vi.fn(),
            fillText: vi.fn(),
            getImageData: vi.fn(() => fakeImageData),
            putImageData: vi.fn(),
        };

        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
            ((kind: string) =>
                kind === '2d' ? fake2dCtx : null) as never,
        );

        render(
            <MemoryRouter>
                <DichopticVideoPage />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByLabelText('Чувствую себя хорошо'));
        fireEvent.click(screen.getByText('Встроенный демо-ролик'));

        expect(
            screen.queryByText('Встроенный демо-ролик'),
        ).not.toBeInTheDocument();
        expect(screen.getByText('Проверить глаза')).toBeInTheDocument();
        expect(screen.getByText('Завершить просмотр')).toBeInTheDocument();
    });
});
