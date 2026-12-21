/**
 * @file LoomLogo.jsx
 * @description Signature cursive Loom logo painted with Loom's pink-violet-to-blue brand gradient.
 */

import React, { useEffect, useRef } from "react";

const SIZES = {
  xs: { height: 16 },
  sm: { height: 24 },
  md: { height: 34 },
  lg: { height: 52 },
  xl: { height: 80 },
  hero: { height: 112 },
};

// Signature Loom gradient: pink-violet -> violet -> blue
const GRADIENT_START = { r: 192, g: 132, b: 252 }; // #c084fc
const GRADIENT_MID = { r: 139, g: 92, b: 246 }; // #8b5cf6
const GRADIENT_END = { r: 59, g: 130, b: 246 }; // #3b82f6

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function sampleGradient(t) {
  if (t < 0.5) {
    const k = t * 2;
    return [
      lerp(GRADIENT_START.r, GRADIENT_MID.r, k),
      lerp(GRADIENT_START.g, GRADIENT_MID.g, k),
      lerp(GRADIENT_START.b, GRADIENT_MID.b, k),
    ];
  }
  const k = (t - 0.5) * 2;
  return [
    lerp(GRADIENT_MID.r, GRADIENT_END.r, k),
    lerp(GRADIENT_MID.g, GRADIENT_END.g, k),
    lerp(GRADIENT_MID.b, GRADIENT_END.b, k),
  ];
}

export function LoomLogo({ size = "md", className = "" }) {
  const canvasRef = useRef(null);
  const { height } = SIZES[size] || SIZES.md;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = "/logo-loom.png";

    img.onload = () => {
      const dpr = window.devicePixelRatio || 1;
      const scale = height / img.height;
      const logicalWidth = Math.round(img.width * scale);
      const logicalHeight = height;

      canvas.width = logicalWidth * dpr;
      canvas.height = logicalHeight * dpr;
      canvas.style.width = `${logicalWidth}px`;
      canvas.style.height = `${logicalHeight}px`;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(dpr, dpr);
      ctx.drawImage(img, 0, 0, logicalWidth, logicalHeight);

      const w = canvas.width;
      const h = canvas.height;
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const brightness = (r + g + b) / 3;

        const px = (i / 4) % w;
        const [gr, gg, gb] = sampleGradient(px / w);
        data[i] = gr;
        data[i + 1] = gg;
        data[i + 2] = gb;

        let alpha = 0;
        if (brightness < 220) {
          alpha = Math.min(255, Math.round((1 - brightness / 220) * 255 * 1.6));
        }
        data[i + 3] = alpha;
      }

      ctx.putImageData(imageData, 0, 0);
    };
  }, [height]);

  return (
    <span
      className={`inline-flex items-center select-none ${className}`}
      aria-label="loom"
    >
      <canvas
        ref={canvasRef}
        style={{ height: `${height}px`, width: "auto" }}
        className="pointer-events-none"
      />
    </span>
  );
}

export default LoomLogo;
