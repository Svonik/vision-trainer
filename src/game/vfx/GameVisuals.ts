// src/game/vfx/GameVisuals.ts
// Reusable visual components for polished game rendering

export const GameVisuals = {
    /**
     * Draw a circle with a non-overlapping exterior halo stroke so dimming a
     * fellow-eye Container never double-composites stacked core fills.
     */
    glowCircle: (
        scene: Phaser.Scene,
        x: number,
        y: number,
        radius: number,
        color: number,
        alpha: number = 1,
    ): Phaser.GameObjects.Container => {
        const container = scene.add.container(x, y);
        const g = scene.add.graphics();
        // Exterior-only halo (does not overlap core radius)
        g.lineStyle(Math.max(2, radius * 0.25), color, alpha * 0.14);
        g.strokeCircle(0, 0, radius * 1.15);
        // Single-pass core body
        g.fillStyle(color, alpha);
        g.fillCircle(0, 0, radius);
        container.add(g);
        return container;
    },

    /**
     * Draw a rounded rectangle with a non-overlapping exterior halo stroke so
     * clinical fellow-eye alpha remains uniform without double-compositing.
     */
    glowRect: (
        scene: Phaser.Scene,
        x: number,
        y: number,
        w: number,
        h: number,
        color: number,
        alpha: number = 1,
        radius: number = 4,
    ): Phaser.GameObjects.Container => {
        const container = scene.add.container(x, y);
        const g = scene.add.graphics();
        // Exterior-only halo
        g.lineStyle(3, color, alpha * 0.12);
        g.strokeRoundedRect(
            -w / 2 - 2.5,
            -h / 2 - 2.5,
            w + 5,
            h + 5,
            radius + 2,
        );
        // Single-pass body
        g.fillStyle(color, alpha);
        g.fillRoundedRect(-w / 2, -h / 2, w, h, radius);
        container.add(g);
        return container;
    },

    /**
     * Subtle background grid (neutral GRAY — visible to both eyes as fusion landmark)
     */
    drawBgGrid: (
        scene: Phaser.Scene,
        fx: number,
        fy: number,
        fw: number,
        fh: number,
        cellSize: number = 40,
    ) => {
        const g = scene.add.graphics();
        g.lineStyle(0.75, 0x808080, 0.08);
        for (let x = fx; x <= fx + fw; x += cellSize) {
            g.moveTo(x, fy);
            g.lineTo(x, fy + fh);
        }
        for (let y = fy; y <= fy + fh; y += cellSize) {
            g.moveTo(fx, y);
            g.lineTo(fx + fw, y);
        }
        g.strokePath();
        return g;
    },

    /**
     * Binocular neutral-gray border with crisp corner brackets and mid-edge
     * registration ticks to anchor peripheral fusion across both eyes.
     */
    styledBorder: (
        scene: Phaser.Scene,
        fx: number,
        fy: number,
        fw: number,
        fh: number,
    ) => {
        const g = scene.add.graphics();
        // Main border
        g.lineStyle(1.5, 0x808080, 0.28);
        g.strokeRect(fx, fy, fw, fh);
        // Corner L-brackets
        const cornerLen = 20;
        g.lineStyle(2.5, 0x808080, 0.5);
        // Top-left
        g.moveTo(fx, fy + cornerLen);
        g.lineTo(fx, fy);
        g.lineTo(fx + cornerLen, fy);
        // Top-right
        g.moveTo(fx + fw - cornerLen, fy);
        g.lineTo(fx + fw, fy);
        g.lineTo(fx + fw, fy + cornerLen);
        // Bottom-left
        g.moveTo(fx, fy + fh - cornerLen);
        g.lineTo(fx, fy + fh);
        g.lineTo(fx + cornerLen, fy + fh);
        // Bottom-right
        g.moveTo(fx + fw - cornerLen, fy + fh);
        g.lineTo(fx + fw, fy + fh);
        g.lineTo(fx + fw, fy + fh - cornerLen);
        g.strokePath();

        // Mid-edge binocular registration tick marks
        const tickLen = 10;
        const midX = fx + fw / 2;
        const midY = fy + fh / 2;
        g.lineStyle(2, 0x808080, 0.38);
        g.moveTo(midX, fy);
        g.lineTo(midX, fy + tickLen);
        g.moveTo(midX, fy + fh);
        g.lineTo(midX, fy + fh - tickLen);
        g.moveTo(fx, midY);
        g.lineTo(fx + tickLen, midY);
        g.moveTo(fx + fw, midY);
        g.lineTo(fx + fw - tickLen, midY);
        g.strokePath();

        // Corner dots drawn directly onto graphics (no unmanaged child objects)
        g.fillStyle(0x808080, 0.5);
        g.fillCircle(fx, fy, 2.5);
        g.fillCircle(fx + fw, fy, 2.5);
        g.fillCircle(fx, fy + fh, 2.5);
        g.fillCircle(fx + fw, fy + fh, 2.5);
        return g;
    },

    /**
     * Styled fixation cross with subtle glow
     */
    styledCross: (scene: Phaser.Scene, x: number, y: number, size: number) => {
        const container = scene.add.container(x, y);
        // Glow
        container.add(scene.add.circle(0, 0, size * 0.8, 0xffffff, 0.03));
        // Cross
        container.add(scene.add.rectangle(0, 0, size, 1.5, 0xffffff, 0.7));
        container.add(scene.add.rectangle(0, 0, 1.5, size, 0xffffff, 0.7));
        // Center dot
        container.add(scene.add.circle(0, 0, 1.5, 0xffffff, 0.9));
        return container;
    },

    /**
     * Pulse animation — attach to any game object
     */
    pulse: (
        scene: Phaser.Scene,
        target: Phaser.GameObjects.GameObject,
        min: number = 0.95,
        max: number = 1.05,
        duration: number = 800,
    ) => {
        return scene.tweens.add({
            targets: target,
            scaleX: { from: min, to: max },
            scaleY: { from: min, to: max },
            duration,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut',
        });
    },

    /**
     * Slow rotation animation
     */
    rotate: (
        scene: Phaser.Scene,
        target: Phaser.GameObjects.GameObject,
        speed: number = 0.5,
    ) => {
        return scene.tweens.add({
            targets: target,
            angle: 360,
            duration: (360 / speed) * (1000 / 60),
            repeat: -1,
        });
    },

    /**
     * Styled score display with monospace font
     */
    scoreText: (
        scene: Phaser.Scene,
        x: number,
        y: number,
        text: string,
        align: number = 0,
    ): Phaser.GameObjects.Text => {
        return scene.add
            .text(x, y, text, {
                fontSize: '15px',
                color: '#808080',
                fontFamily: '"JetBrains Mono", "Courier New", monospace',
            })
            .setOrigin(align, 0);
    },

    /**
     * Standard HUD: level (left), timer (center), score (right)
     * All games use the same layout — no overlapping, no custom positioning.
     */
    createHUD: (
        scene: Phaser.Scene,
        field: { x: number; y: number; w: number; h: number },
        maxLives?: number,
    ) => {
        const fontSize = `${Math.max(12, Math.round(field.w * 0.022))}px`;
        const font = {
            fontSize,
            color: '#808080',
            fontFamily: '"JetBrains Mono", "Courier New", monospace',
        };
        const y = field.y + 8;

        const levelText = scene.add
            .text(field.x + 8, y, 'Ур.1', font)
            .setOrigin(0, 0);

        // Optional lives icons — placed right after level text
        const livesIcons: Phaser.GameObjects.Arc[] = [];
        if (maxLives && maxLives > 0) {
            const livesStartX = field.x + 58;
            const livesY = y + 6;
            for (let i = 0; i < maxLives; i++) {
                const icon = scene.add.circle(
                    livesStartX + i * 16,
                    livesY,
                    5,
                    0x808080,
                );
                livesIcons.push(icon);
            }
        }

        const timerText = scene.add
            .text(field.x + field.w / 2, y, '00:00', font)
            .setOrigin(0.5, 0);
        const scoreText = scene.add
            .text(field.x + field.w - 8, y, '', font)
            .setOrigin(1, 0);

        return { levelText, timerText, scoreText, livesIcons };
    },

    /**
     * Update all three HUD elements in one call.
     */
    updateHUD: (
        hud: {
            levelText: Phaser.GameObjects.Text;
            timerText: Phaser.GameObjects.Text;
            scoreText: Phaser.GameObjects.Text;
            livesIcons?: Phaser.GameObjects.Arc[];
        },
        level: number,
        elapsedMs: number,
        scoreStr: string,
        lives?: number,
    ) => {
        hud.levelText.setText(`Ур.${level}`);
        const mins = String(Math.floor(elapsedMs / 60000)).padStart(2, '0');
        const secs = String(Math.floor((elapsedMs % 60000) / 1000)).padStart(
            2,
            '0',
        );
        hud.timerText.setText(`${mins}:${secs}`);
        hud.scoreText.setText(scoreStr);

        // Update lives icons if present
        if (hud.livesIcons && lives !== undefined) {
            for (let i = 0; i < hud.livesIcons.length; i++) {
                hud.livesIcons[i].setFillStyle(i < lives ? 0x808080 : 0x333333);
            }
        }
    },
};
