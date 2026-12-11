interface GameIllustrationProps {
    gameId: string;
}

const ILLUSTRATION_IDS = new Set([
    'binocular-catcher',
    'breakout',
    'tetris',
    'invaders',
    'pong',
    'snake',
    'flappy',
    'asteroid',
    'balloonpop',
    'memorytiles',
    'frogger',
    'catchmonsters',
    'whackmole',
    'game2048',
    'knifehit',
    'runner',
    'colorflood',
    'match3',
    'slidingpuzzle',
    'pacman',
    'shootinggallery',
    'mazerunner',
]);

export function GameIllustration({ gameId }: GameIllustrationProps) {
    if (gameId === 'superimpose') {
        return (
            <div className="relative aspect-video bg-black rounded-t-3xl overflow-hidden flex items-center justify-center">
                <svg
                    viewBox="0 0 320 180"
                    className="w-full h-full"
                    aria-hidden="true"
                >
                    <rect
                        x="24"
                        y="18"
                        width="272"
                        height="144"
                        rx="12"
                        fill="none"
                        stroke="#808080"
                        strokeWidth="2"
                        opacity="0.45"
                    />
                    <rect
                        x="126"
                        y="56"
                        width="68"
                        height="68"
                        rx="10"
                        fill="none"
                        stroke="#00FFFF"
                        strokeWidth="3.5"
                    />
                    <line
                        x1="148"
                        y1="62"
                        x2="148"
                        y2="118"
                        stroke="#00FFFF"
                        strokeWidth="2"
                        opacity="0.65"
                    />
                    <line
                        x1="172"
                        y1="62"
                        x2="172"
                        y2="118"
                        stroke="#00FFFF"
                        strokeWidth="2"
                        opacity="0.65"
                    />
                    <circle
                        cx="160"
                        cy="90"
                        r="18"
                        fill="#FF0000"
                        fillOpacity="0.35"
                        stroke="#FF0000"
                        strokeWidth="3.5"
                    />
                    <line
                        x1="132"
                        y1="90"
                        x2="144"
                        y2="84"
                        stroke="#FF0000"
                        strokeWidth="3"
                        strokeLinecap="round"
                    />
                    <line
                        x1="176"
                        y1="84"
                        x2="188"
                        y2="90"
                        stroke="#FF0000"
                        strokeWidth="3"
                        strokeLinecap="round"
                    />
                </svg>
                <div className="pointer-events-none absolute inset-0 shadow-[inset_0_-28px_36px_rgba(11,9,20,0.28)]" />
            </div>
        );
    }

    const illustrationId = ILLUSTRATION_IDS.has(gameId)
        ? gameId
        : 'binocular-catcher';
    const baseUrl = import.meta.env.BASE_URL;
    const src = `${baseUrl}assets/game-illustrations/${illustrationId}.webp`;

    return (
        <div className="relative aspect-video bg-[var(--surface)] rounded-t-3xl overflow-hidden">
            <img
                src={src}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 shadow-[inset_0_-28px_36px_rgba(11,9,20,0.28)]" />
        </div>
    );
}
