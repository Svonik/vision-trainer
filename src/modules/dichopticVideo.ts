import { COLORS, clampFellowEyeContrast } from './constants';
import { type GlassesType, getEyeColors } from './glassesColors';

export type MaskPattern = 'foveal' | 'checkerboard' | 'stripes';
export type CheckInShape = 'circle' | 'square' | 'triangle' | 'star';

export interface VideoChannelMapping {
    readonly amblyopicIsRed: boolean;
    readonly amblyopicHex: string;
    readonly fellowHex: string;
    readonly amblyopicAlpha: 1;
    readonly fellowAlpha: number;
}

export interface CheckInOption {
    readonly amblyopicShape: CheckInShape;
    readonly fellowShape: CheckInShape;
}

export interface CheckInChallenge {
    readonly amblyopicShape: CheckInShape;
    readonly fellowShape: CheckInShape;
    readonly options: readonly CheckInOption[];
    readonly correctIndex: number;
}

const CHECKIN_SHAPES: readonly CheckInShape[] = [
    'circle',
    'square',
    'triangle',
    'star',
];

export function resolveVideoChannelMapping(
    glassesType: GlassesType,
    weakEye: 'left' | 'right',
    fellowContrast: number,
): VideoChannelMapping {
    const eyeColors = getEyeColors(glassesType);
    const amblyopicColor =
        weakEye === 'left' ? eyeColors.leftColor : eyeColors.rightColor;
    const amblyopicIsRed = amblyopicColor === COLORS.RED;
    const clamped = clampFellowEyeContrast(fellowContrast);

    return {
        amblyopicIsRed,
        amblyopicHex: amblyopicIsRed ? COLORS.RED_HEX : COLORS.CYAN_HEX,
        fellowHex: amblyopicIsRed ? COLORS.CYAN_HEX : COLORS.RED_HEX,
        amblyopicAlpha: 1,
        fellowAlpha: clamped / 100,
    };
}

export function computeMaskWeights(
    u: number,
    v: number,
    maskPattern: MaskPattern,
    phaseSec: number,
): { ambMask: number; felMask: number } {
    switch (maskPattern) {
        case 'foveal': {
            const dx = u - 0.5;
            const dy = v - 0.5;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist <= 0.28) {
                return { ambMask: 1.0, felMask: 0.22 };
            }
            return { ambMask: 0.72, felMask: 1.0 };
        }
        case 'checkerboard': {
            const tile =
                Math.floor(u * 6) +
                Math.floor(v * 4) +
                Math.floor(phaseSec * 0.25);
            const ambPrimary = ((tile % 2) + 2) % 2 === 0;
            return ambPrimary
                ? { ambMask: 1.0, felMask: 0.2 }
                : { ambMask: 0.2, felMask: 1.0 };
        }
        case 'stripes': {
            const wave = Math.sin((u + v) * Math.PI * 6 + phaseSec * 0.8);
            return wave >= 0
                ? { ambMask: 1.0, felMask: 0.15 }
                : { ambMask: 0.15, felMask: 1.0 };
        }
    }
}

export function applyDichopticMaskToImageData(
    src: Uint8ClampedArray,
    dst: Uint8ClampedArray,
    width: number,
    height: number,
    opts: {
        amblyopicIsRed: boolean;
        fellowAlpha: number;
        maskPattern: MaskPattern;
        phaseSec: number;
    },
): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);

    for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / safeH;
        for (let x = 0; x < width; x++) {
            const u = (x + 0.5) / safeW;
            const idx = (y * width + x) * 4;
            const lum =
                0.299 * src[idx] + 0.587 * src[idx + 1] + 0.114 * src[idx + 2];

            const { ambMask, felMask } = computeMaskWeights(
                u,
                v,
                opts.maskPattern,
                opts.phaseSec,
            );
            const ambVal = Math.min(
                255,
                Math.max(0, Math.round(lum * ambMask)),
            );
            const felVal = Math.min(
                255,
                Math.max(0, Math.round(lum * felMask * opts.fellowAlpha)),
            );

            if (opts.amblyopicIsRed) {
                dst[idx] = ambVal;
                dst[idx + 1] = felVal;
                dst[idx + 2] = felVal;
            } else {
                dst[idx] = felVal;
                dst[idx + 1] = ambVal;
                dst[idx + 2] = ambVal;
            }
            dst[idx + 3] = 255;
        }
    }
}

export interface WebGLDichopticRenderer {
    render(
        source: HTMLVideoElement | HTMLCanvasElement,
        opts: {
            amblyopicIsRed: boolean;
            fellowAlpha: number;
            maskPattern: MaskPattern;
            phaseSec: number;
        },
    ): void;
    dispose(): void;
}

const VERTEX_SHADER = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_fellowAlpha;
uniform float u_amblyopicIsRed;
uniform int u_mode;
uniform float u_phase;
varying vec2 v_uv;

void main() {
    vec4 px = texture2D(u_tex, v_uv);
    float lum = dot(px.rgb, vec3(0.299, 0.587, 0.114));
    float ambMask = 1.0;
    float felMask = 1.0;

    if (u_mode == 0) {
        vec2 d = v_uv - vec2(0.5, 0.5);
        if (length(d) <= 0.28) {
            ambMask = 1.0;
            felMask = 0.22;
        } else {
            ambMask = 0.72;
            felMask = 1.0;
        }
    } else if (u_mode == 1) {
        float tile = floor(v_uv.x * 6.0) + floor(v_uv.y * 4.0) + floor(u_phase * 0.25);
        if (mod(tile, 2.0) < 1.0) {
            ambMask = 1.0;
            felMask = 0.20;
        } else {
            ambMask = 0.20;
            felMask = 1.0;
        }
    } else {
        float w = sin((v_uv.x + v_uv.y) * 3.14159265 * 6.0 + u_phase * 0.8);
        if (w >= 0.0) {
            ambMask = 1.0;
            felMask = 0.15;
        } else {
            ambMask = 0.15;
            felMask = 1.0;
        }
    }

    float ambVal = clamp(lum * ambMask, 0.0, 1.0);
    float felVal = clamp(lum * felMask * u_fellowAlpha, 0.0, 1.0);
    if (u_amblyopicIsRed > 0.5) {
        gl_FragColor = vec4(ambVal, felVal, felVal, 1.0);
    } else {
        gl_FragColor = vec4(felVal, ambVal, ambVal, 1.0);
    }
}
`;

export function createWebGLDichopticRenderer(
    canvas: HTMLCanvasElement,
): WebGLDichopticRenderer | null {
    let gl: WebGLRenderingContext | null = null;
    try {
        gl = canvas.getContext('webgl', {
            antialias: false,
            alpha: false,
            preserveDrawingBuffer: false,
        });
    } catch {
        return null;
    }
    if (!gl) return null;

    const compile = (type: number, source: string) => {
        const shader = gl?.createShader(type);
        if (!shader || !gl) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    };

    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vs || !fs || !program) return null;

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return null;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(program, 'a_pos');
    const uFellowAlpha = gl.getUniformLocation(program, 'u_fellowAlpha');
    const uAmblyopicIsRed = gl.getUniformLocation(program, 'u_amblyopicIsRed');
    const uMode = gl.getUniformLocation(program, 'u_mode');
    const uPhase = gl.getUniformLocation(program, 'u_phase');

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const ctx = gl;

    return {
        render(source, opts) {
            ctx.viewport(0, 0, canvas.width, canvas.height);
            // biome-ignore lint/correctness/useHookAtTopLevel: WebGLRenderingContext.useProgram is not a React hook
            ctx.useProgram(program);
            ctx.bindBuffer(ctx.ARRAY_BUFFER, buffer);
            ctx.enableVertexAttribArray(aPos);
            ctx.vertexAttribPointer(aPos, 2, ctx.FLOAT, false, 0, 0);

            ctx.bindTexture(ctx.TEXTURE_2D, texture);
            ctx.texImage2D(
                ctx.TEXTURE_2D,
                0,
                ctx.RGBA,
                ctx.RGBA,
                ctx.UNSIGNED_BYTE,
                source,
            );

            const modeInt =
                opts.maskPattern === 'foveal'
                    ? 0
                    : opts.maskPattern === 'checkerboard'
                      ? 1
                      : 2;
            ctx.uniform1f(uFellowAlpha, opts.fellowAlpha);
            ctx.uniform1f(uAmblyopicIsRed, opts.amblyopicIsRed ? 1.0 : 0.0);
            ctx.uniform1i(uMode, modeInt);
            ctx.uniform1f(uPhase, opts.phaseSec);
            ctx.drawArrays(ctx.TRIANGLES, 0, 6);
        },
        dispose() {
            if (texture) ctx.deleteTexture(texture);
            if (buffer) ctx.deleteBuffer(buffer);
            ctx.deleteProgram(program);
            ctx.deleteShader(vs);
            ctx.deleteShader(fs);
        },
    };
}

export function createCheckInChallenge(): CheckInChallenge {
    const pickRandom = () =>
        CHECKIN_SHAPES[Math.floor(Math.random() * CHECKIN_SHAPES.length)];
    const otherShape = (exclude: CheckInShape): CheckInShape => {
        const pool = CHECKIN_SHAPES.filter((s) => s !== exclude);
        return pool[Math.floor(Math.random() * pool.length)];
    };

    const amblyopicShape = pickRandom();
    const fellowShape = pickRandom();
    const target: CheckInOption = { amblyopicShape, fellowShape };

    // Each distractor shares one channel and alters the other so both eyes
    // must perceive their stimulus simultaneously to pick the correct pair.
    const candidates: CheckInOption[] = [
        target,
        { amblyopicShape: otherShape(amblyopicShape), fellowShape },
        { amblyopicShape, fellowShape: otherShape(fellowShape) },
        {
            amblyopicShape: otherShape(amblyopicShape),
            fellowShape: otherShape(fellowShape),
        },
    ];

    // Ensure 4 distinct options even if random draw overlaps on candidate[3]
    const seen = new Set<string>([
        `${candidates[0].amblyopicShape}:${candidates[0].fellowShape}`,
        `${candidates[1].amblyopicShape}:${candidates[1].fellowShape}`,
        `${candidates[2].amblyopicShape}:${candidates[2].fellowShape}`,
    ]);
    for (const a of CHECKIN_SHAPES) {
        for (const f of CHECKIN_SHAPES) {
            const key = `${a}:${f}`;
            if (!seen.has(key)) {
                candidates[3] = { amblyopicShape: a, fellowShape: f };
                seen.add(key);
                break;
            }
        }
        if (seen.size >= 4) break;
    }

    const shuffled = [...candidates];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const correctIndex = shuffled.findIndex(
        (opt) =>
            opt.amblyopicShape === amblyopicShape &&
            opt.fellowShape === fellowShape,
    );

    return {
        amblyopicShape,
        fellowShape,
        options: shuffled,
        correctIndex,
    };
}
