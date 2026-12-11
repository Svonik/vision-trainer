import type { StartEventName } from '../config/gameScenes';
import type { SessionResult } from '../modules/gameState';
import { EventBus } from './EventBus';

export type GameSettings = {
    contrastLeft: number;
    contrastRight: number;
    fellowEyeContrast?: number;
    sessionElapsedMs?: number;
    speed: string;
    eyeConfig: string;
    glassesType: string;
};

export type GameResult = SessionResult;

type CoreGameEvents = {
    'game-complete': { result: GameResult; settings: GameSettings };
    'game-exit': undefined;
    'safety-timer-warning': { type: string; canExtend?: boolean };
    'safety-extend': undefined;
    'safety-finish': undefined;
    'timer-tick': number;
    'current-scene-ready': Phaser.Scene;
    'toggle-pause': { source: string };
};

type GameEvents = CoreGameEvents & Record<StartEventName, GameSettings>;

class TypedEventBus {
    private bus = EventBus; // Share the same emitter Phaser scenes use

    emit<K extends keyof GameEvents>(
        event: K,
        ...[data]: GameEvents[K] extends void ? [] : [GameEvents[K]]
    ): void {
        this.bus.emit(event, data);
    }

    on<K extends keyof GameEvents>(
        event: K,
        fn: GameEvents[K] extends void
            ? () => void
            : (data: GameEvents[K]) => void,
    ): void {
        this.bus.on(event, fn);
    }

    off<K extends keyof GameEvents>(
        event: K,
        fn: GameEvents[K] extends void
            ? () => void
            : (data: GameEvents[K]) => void,
    ): void {
        this.bus.off(event, fn);
    }

    removeListener<K extends keyof GameEvents>(
        event: K,
        fn: GameEvents[K] extends void
            ? () => void
            : (data: GameEvents[K]) => void,
    ): void {
        this.bus.off(event, fn);
    }

    removeAllListeners(): void {
        this.bus.removeAllListeners();
    }
}

export const typedEventBus = new TypedEventBus();
