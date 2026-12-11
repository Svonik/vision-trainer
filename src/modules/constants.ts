export const COLORS = {
    RED: 0xff0000,
    CYAN: 0x00ffff,
    BLACK: 0x000000,
    GRAY: 0x808080,
    WHITE: 0xffffff,
    RED_HEX: '#FF0000',
    CYAN_HEX: '#00FFFF',
    GRAY_HEX: '#808080',
    WHITE_HEX: '#FFFFFF',
} as const;

export const GAME = {
    WIDTH: 800,
    HEIGHT: 600,
    FIELD_WIDTH_RATIO: 0.8,
    FIELD_HEIGHT_RATIO: 0.9,
    PLATFORM_WIDTH_RATIO: 0.15,
    PLATFORM_HEIGHT_RATIO: 0.03,
    OBJECT_DIAMETER_RATIO: 0.05,
    FIXATION_CROSS_RATIO: 0.02,
    FIXATION_CROSS_MIN_PX: 20,
    TARGET_CATCHES: 20,
    MAX_OBJECTS: 3,
    MIN_OBJECT_SPACING_RATIO: 0.15,
    SPAWN_X_MIN_RATIO: 0.1,
    SPAWN_X_MAX_RATIO: 0.9,
} as const;

export const SPEED_KEYS = ['slow', 'normal', 'fast', 'pro'] as const;

export type SpeedKey = (typeof SPEED_KEYS)[number];

export const SPEEDS: Record<
    SpeedKey,
    { fallSpeed: number; spawnInterval: number; label: string }
> = {
    slow: { fallSpeed: 120, spawnInterval: 3000, label: 'Медленно' },
    normal: { fallSpeed: 240, spawnInterval: 2000, label: 'Нормально' },
    fast: { fallSpeed: 360, spawnInterval: 1500, label: 'Быстро' },
    pro: { fallSpeed: 480, spawnInterval: 1000, label: 'Профи' },
} as const;

export const PLATFORM_KEYBOARD_SPEED = 400 as const;

// Relative (velocity-integrated) pointer control — see src/game/relativeControl.ts.
// Fraction of hand speed transferred to the object (<1 so it trails the hand,
// keeping absolute pointer position decoupled from object position).
export const PLATFORM_POINTER_SENSITIVITY = 0.7 as const;
// Velocity low-pass per 60fps frame (0..1). Moderate = child-friendly, not slippery.
export const PLATFORM_CONTROL_SMOOTHING = 0.6 as const;

export const CONTRAST = {
    MIN: 0,
    MAX: 100,
    STEP: 5,
    DEFAULT: 100,
} as const;

/**
 * Evidence-based dichoptic contrast-adaptation parameters — clinical protocol.
 * Full source list: SCIENCE.md (repo root).
 */
export const CLINICAL_CONTRAST = {
    /** Fellow (strong) eye starting contrast 20-30% — Knox et al. 2012; Hess et al. 2010 */
    FELLOW_INITIAL: 30,
    /** Fellow eye contrast lower bound — Li et al. 2011 */
    FELLOW_FLOOR: 15,
    /**
     * Fellow eye contrast upper bound; amblyopic eye is always 100% — Hess et al. 2010.
     * Capped at 50% (not 100%) per Jost et al. 2020: growing fellow-eye contrast to 100%
     * showed no acuity benefit (P=0.73) and erases the interocular contrast difference
     * within ~18 days. A 50% ceiling preserves adaptive challenge while guaranteeing a
     * therapeutic contrast gap always remains. Tunable clinical parameter — adjust with
     * clinical guidance, not a fixed physiological constant.
     */
    FELLOW_CEILING: 50,
    /** Rolling window of trials used to compute accuracy — Li et al. 2011 */
    ROLLING_WINDOW_SIZE: 20,
    /** Step contrast up when accuracy > 75% — Knox et al. 2012 */
    STEP_UP_THRESHOLD: 0.75,
    /** Step contrast down when accuracy < 50% — Knox et al. 2012 */
    STEP_DOWN_THRESHOLD: 0.5,
    /** Contrast step size; literature reports +5-10%, adapted here to 5% — Knox et al. 2012 */
    STEP_SIZE: 5,
} as const;

/**
 * Clamp a fellow-eye contrast percentage into the clinical [floor, ceiling]
 * range. Non-finite / non-numeric input falls back to FELLOW_INITIAL so corrupt
 * localStorage or bad form values cannot produce NaN alphas in Phaser.
 * null/undefined also fall back (Number(null)===0 would otherwise hit the floor).
 */
export function clampFellowEyeContrast(value: unknown): number {
    if (value === null || value === undefined) {
        return CLINICAL_CONTRAST.FELLOW_INITIAL;
    }
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return CLINICAL_CONTRAST.FELLOW_INITIAL;
    return Math.min(
        Math.max(n, CLINICAL_CONTRAST.FELLOW_FLOOR),
        CLINICAL_CONTRAST.FELLOW_CEILING,
    );
}

export const CALIBRATION = {
    SLIDER_MIN: 0,
    SLIDER_MAX: 100,
    SLIDER_STEP: 1,
    SLIDER_DEFAULT: 100,
    MAX_ATTEMPTS: 3,
} as const;

export const SAFETY = {
    BREAK_TIME_MS: 15 * 60 * 1000,
    WARNING_BEFORE_MS: 1 * 60 * 1000,
    EXTENSION_MS: 5 * 60 * 1000,
    MAX_EXTENSIONS: 1,
} as const;

export const STORAGE_KEYS = {
    VERSION: 'vt_version',
    DISCLAIMER: 'vt_disclaimer_accepted',
    CALIBRATION: 'vt_calibration',
    SESSIONS: 'vt_sessions',
    DEFAULT_SETTINGS: 'vt_default_settings',
    SUPPRESSION_HISTORY: 'vt_suppression_history',
    ACTIVE_COURSE: 'vt_active_course',
} as const;

export const CURRENT_VERSION = '1.0' as const;
