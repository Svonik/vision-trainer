import {
    type ContrastConfig,
    type ContrastState,
    createContrastConfig,
    createContrastState,
    getAccuracy,
    recordTrial,
} from '../../modules/contrastEngine';
import { type GlassesType, getEyeColors } from '../../modules/glassesColors';
import { CONTRAST_TWEEN_MS } from '../dichoptic/winChannels';
import { EventBus } from '../EventBus';
import { GameVisuals } from '../vfx/GameVisuals';

/** Minimal shape every scene's `settings` carries — see modules/gameState.ts GameSettings. */
export interface DichopticSettings {
    fellowEyeContrast?: number;
    eyeConfig?: string;
    glassesType?: string;
    [key: string]: unknown;
}

export interface DichopticStats {
    accuracy: number;
    totalTrials: number;
    fellowContrastStart: number;
    fellowContrastEnd: number;
}

export interface EyeChannelColors {
    fellowColor: number;
    amblyopicColor: number;
}

type FellowAlphaListener = (alpha: number) => void;

/** Subset of the Phaser display-object API DichopticScene relies on — avoids
 *  a hard dependency on a specific GameObject subclass so plain rectangles,
 *  circles, containers, sprites, and images are all accepted uniformly. */
interface AlphaTarget {
    active?: boolean;
    setAlpha?: (alpha: number) => unknown;
}

/**
 * Shared base class for every dichoptic (red/cyan anaglyph) Phaser mini-game
 * in Vision. Centralizes the four mechanisms every scene previously
 * duplicated by hand:
 *
 *   1. Eye→color assignment from calibration glasses_type (resolveEyeColors).
 *   2. Clinical contrast-state init (see src/modules/contrastEngine.ts).
 *   3. Fellow-eye alpha application — either applied directly to registered
 *      display objects (setFellowEyeTargets) or pushed to scenes that redraw
 *      via Graphics/grid rebuild (onFellowAlphaChange).
 *   4. The recordTrial → getDichopticStats bridge each scene maps onto its
 *      own (historically inconsistent) session-payload field names.
 *
 * Subclasses stay `@ts-nocheck` and keep their existing per-scene field names
 * (platformAlpha, crosshairAlpha, alphaA, knifeAlpha, ...) — this base class
 * owns the mechanism, not scene-specific naming or session-payload shape.
 */
export default abstract class DichopticScene extends Phaser.Scene {
    contrastConfig!: ContrastConfig;
    contrastState!: ContrastState;

    /** Fellow (strong) eye alpha, 0..1 — mirrors contrastState.fellowEyeContrast / 100. */
    fellowAlpha = 1;

    private fellowContrastStart = 30;
    private fellowEyeTargets: AlphaTarget[] = [];
    private amblyopicEyeTargets: AlphaTarget[] = [];
    private fellowAlphaListeners: FellowAlphaListener[] = [];
    private alphaTweens = new Map<AlphaTarget, Phaser.Tweens.Tween>();
    private lastTickEmitAt = 0;
    private lifecycleCleanedUp = false;

    /**
     * Initialize the clinical contrast engine for this session. Call once
     * from startGameplay(), before building any dichoptic visuals, so
     * `fellowAlpha` is correct at first render — several scenes previously
     * left the fellow-eye object at a stale/uninitialized alpha until the
     * first recorded trial (approved behavior delta, see bead Vision-so0).
     */
    initDichoptics(settings: DichopticSettings): void {
        this.contrastConfig = createContrastConfig();
        this.contrastState = createContrastState(
            settings.fellowEyeContrast ?? 30,
        );
        this.fellowContrastStart = this.contrastState.fellowEyeContrast;
        this.fellowAlpha = this.contrastState.fellowEyeContrast / 100;
        this.fellowEyeTargets = [];
        this.amblyopicEyeTargets = [];
        this.fellowAlphaListeners = [];
        this.alphaTweens.clear();
        this.lastTickEmitAt = 0;
    }

    /**
     * Skip Phaser's legacy in-canvas pause overlay when pause was initiated by
     * the React overlay UI (`source === 'react'`).
     */
    protected shouldOpenPhaserPauseMenu(payload?: {
        source?: string;
    }): boolean {
        return payload?.source !== 'react';
    }

    /**
     * Draw a standardized neutral-gray binocular fusion frame around the play
     * field so both eyes share clear peripheral registration anchors.
     */
    protected drawBinocularFusionFrame(field: {
        x: number;
        y: number;
        w: number;
        h: number;
    }): Phaser.GameObjects.Graphics {
        return GameVisuals.styledBorder(
            this,
            field.x,
            field.y,
            field.w,
            field.h,
        );
    }

    /**
     * Apply pure anaglyph channel tinting to a sprite across both WebGL and
     * Canvas renderers. Phaser's built-in `setTint()` is a no-op under
     * CanvasRenderer, which otherwise leaves monochrome sprites neutral gray
     * (visible to both eyes). On CanvasRenderer, lazily generate and cache a
     * channel-tinted CanvasTexture via `tintImageDataChannel`.
     */
    protected applyAnaglyphTint(
        sprite: {
            setTint?: (c: number) => unknown;
            setTexture?: (k: string) => unknown;
            clearTint?: () => unknown;
        } | null,
        textureKey: string,
        color: number,
    ): void {
        if (!sprite) return;
        const webglType =
            typeof Phaser !== 'undefined' && typeof Phaser.WEBGL === 'number'
                ? Phaser.WEBGL
                : 2;
        const rendererType = this.sys?.game?.renderer?.type;
        if (
            rendererType === webglType ||
            typeof this.textures?.createCanvas !== 'function' ||
            typeof this.textures?.get !== 'function'
        ) {
            sprite.setTint?.(color);
            return;
        }

        const tintedKey = buildTintedTextureKey(textureKey, color);
        if (!this.textures.exists(tintedKey)) {
            const baseTex = this.textures.get(textureKey);
            const source = baseTex?.getSourceImage?.() as
                | HTMLImageElement
                | HTMLCanvasElement
                | undefined;
            const w = source?.width ?? 0;
            const h = source?.height ?? 0;
            if (source && w > 0 && h > 0) {
                const canvasTex = this.textures.createCanvas(tintedKey, w, h);
                const ctx = canvasTex?.getContext?.();
                if (canvasTex && ctx) {
                    ctx.clearRect(0, 0, w, h);
                    ctx.drawImage(source, 0, 0, w, h);
                    const imgData = ctx.getImageData(0, 0, w, h);
                    tintImageDataChannel(imgData.data, color);
                    ctx.putImageData(imgData, 0, 0);
                    canvasTex.refresh();
                }
            }
        }

        if (this.textures.exists(tintedKey)) {
            sprite.clearTint?.();
            sprite.setTexture?.(tintedKey);
        } else {
            sprite.setTint?.(color);
        }
    }

    /**
     * Register idempotent cleanup across both 'shutdown' (scene switch) and
     * 'destroy' (Phaser Game teardown — Phaser does NOT emit 'shutdown' when
     * `game.destroy(true)` is called).
     */
    protected registerLifecycleCleanup(cleanupFn: () => void): void {
        this.lifecycleCleanedUp = false;
        const guarded = () => {
            if (this.lifecycleCleanedUp) return;
            this.lifecycleCleanedUp = true;
            this.events?.off('shutdown', guarded);
            this.events?.off('destroy', guarded);
            cleanupFn();
        };
        this.events.once('shutdown', guarded);
        this.events.once('destroy', guarded);
    }

    /**
     * Emit 'timer-tick' to React header clock at ~1 Hz.
     */
    protected emitTimerTick(elapsedMs: number): void {
        const now = Date.now();
        if (now - this.lastTickEmitAt >= 900) {
            this.lastTickEmitAt = now;
            EventBus.emit('timer-tick', elapsedMs);
        }
    }

    /**
     * Register the strong-eye (fellow) display object(s) that must track the
     * adaptive clinical contrast. Applies the current fellowAlpha immediately
     * so newly-created objects start correct. REPLACES the current target
     * list on every call — safe to re-register when a scene recreates its
     * fellow-eye object mid-game (e.g. a respawned marker/target).
     */
    setFellowEyeTargets(...displayObjects: AlphaTarget[]): void {
        this.fellowEyeTargets = displayObjects.filter(
            (obj): obj is AlphaTarget => Boolean(obj),
        );
        for (const obj of this.fellowEyeTargets) {
            obj.setAlpha?.(this.fellowAlpha);
        }
    }

    /**
     * Register a callback for scenes that redraw via Graphics/grid rebuild
     * rather than mutating a display object's alpha directly (e.g. Tetris
     * piece render, Match3 gem redraw, ColorFlood type-color table). Invoked
     * immediately with the current fellowAlpha, and again after every
     * contrast-driven alpha change.
     */
    onFellowAlphaChange(cb: FellowAlphaListener): void {
        this.fellowAlphaListeners.push(cb);
        cb(this.fellowAlpha);
    }

    /**
     * Register the amblyopic (weak) eye display object(s) — forced to alpha
     * 1.0 always, per clinical protocol. Opt-in: scenes with an intentional
     * static non-1.0 amblyopic alpha (e.g. KnifeHit's stuckAlpha) simply
     * don't register here.
     */
    setAmblyopicEyeTargets(...displayObjects: AlphaTarget[]): void {
        this.amblyopicEyeTargets = displayObjects.filter(
            (obj): obj is AlphaTarget => Boolean(obj),
        );
        for (const obj of this.amblyopicEyeTargets) {
            obj.setAlpha?.(1.0);
        }
    }

    /**
     * Record one dichoptic trial (hit/miss) against the clinical contrast
     * engine. When the fellow-eye contrast steps, propagate the new alpha to
     * every registered fellow-eye target (250ms tween, CONTRAST_TWEEN_MS —
     * the same duration scenes already tweened with) and to every redraw
     * listener.
     */
    recordDichopticTrial(hit: boolean): void {
        const previousContrast = this.contrastState.fellowEyeContrast;
        this.contrastState = recordTrial(
            this.contrastState,
            this.contrastConfig,
            hit,
        );
        if (this.contrastState.fellowEyeContrast === previousContrast) return;

        this.fellowAlpha = this.contrastState.fellowEyeContrast / 100;

        for (const obj of this.fellowEyeTargets) {
            if (!obj || obj.active === false) continue;
            if (this.tweens) {
                this.alphaTweens.get(obj)?.stop?.();
                const tween = this.tweens.add({
                    targets: obj,
                    alpha: this.fellowAlpha,
                    duration: CONTRAST_TWEEN_MS,
                    ease: 'Sine.easeInOut',
                });
                if (tween) {
                    this.alphaTweens.set(obj, tween);
                }
            } else {
                obj.setAlpha?.(this.fellowAlpha);
            }
        }

        for (const cb of this.fellowAlphaListeners) cb(this.fellowAlpha);
    }

    /** Maps onto each scene's existing (inconsistent) session-payload field names. */
    getDichopticStats(): DichopticStats {
        return {
            accuracy: getAccuracy(this.contrastState),
            totalTrials: this.contrastState.totalTrials,
            fellowContrastStart: this.fellowContrastStart,
            fellowContrastEnd: this.contrastState.fellowEyeContrast,
        };
    }
}

/**
 * Pure, framework-free anaglyph channel assignment — the fellow (strong) eye
 * is visible through `eyeConfig === 'platform_left'` iff the object is on the
 * left lens. Exported standalone (not just as a DichopticScene method) so
 * scenes that must keep a module-level `resolveChannelColors` export for
 * their existing unit tests (BalloonPop/WhackMole/ShootingGallery) can
 * delegate to this single implementation instead of duplicating it.
 */
export function resolveEyeChannelColors(
    eyeConfig: string | undefined,
    glassesType: GlassesType | string | undefined,
): EyeChannelColors {
    const eyeColors = getEyeColors((glassesType as GlassesType) || 'red-cyan');
    const isFellowLeft = eyeConfig === 'platform_left';
    return {
        fellowColor: isFellowLeft ? eyeColors.leftColor : eyeColors.rightColor,
        amblyopicColor: isFellowLeft
            ? eyeColors.rightColor
            : eyeColors.leftColor,
    };
}

/** Deterministic cache key for CanvasRenderer pre-tinted anaglyph sprite textures. */
export function buildTintedTextureKey(
    textureKey: string,
    color: number,
): string {
    return `${textureKey}__tint_${(color >>> 0).toString(16).padStart(6, '0')}`;
}

/**
 * Multiply each pixel's RGB channels by `(tintR/255, tintG/255, tintB/255)`
 * in-place, preserving alpha so pure `#FF0000` / `#00FFFF` separation works on
 * 2D CanvasRenderer as cleanly as WebGL `setTint`.
 */
export function tintImageDataChannel(
    data: Uint8ClampedArray,
    color: number,
): void {
    const rFactor = ((color >> 16) & 0xff) / 255;
    const gFactor = ((color >> 8) & 0xff) / 255;
    const bFactor = (color & 0xff) / 255;
    for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.round(data[i] * rFactor);
        data[i + 1] = Math.round(data[i + 1] * gFactor);
        data[i + 2] = Math.round(data[i + 2] * bFactor);
    }
}
