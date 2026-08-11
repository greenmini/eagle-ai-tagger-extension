// pixel-grid.js — 3×3 像素网格动画（移植自 SwiftPixelGrid 设计语言）
// 用于 loading 状态、装饰、微交互

"use strict";

const PIXEL_PRESETS = {
  // 9 个值对应该格延迟/透明度模式（0-1），顺序 1-9 逐行排列
  ember:    [0, 0.12, 0, 0.24, 0.35, 0.18, 0.42, 0.28, 0.06],
  spiral:   [0, 0.08, 0.16, 0.48, 0.56, 0.24, 0.40, 0.32, 0.05],
  wave:     [0, 0.06, 0.12, 0.18, 0.24, 0.30, 0.36, 0.42, 0.48],
  breathing:[0, 0.25, 0, 0.25, 0.40, 0.25, 0, 0.25, 0],
  frost:    [0.10, 0, 0.18, 0, 0.30, 0, 0.12, 0, 0.22],
  aurora:   [0, 0.14, 0.05, 0.08, 0.22, 0.35, 0.28, 0.04, 0.40]
};

const GRID_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9];

// 把 9 个延迟值映射到视觉顺位（1→9逐行排列）
function presetToTimeline(preset) {
  const delays = PIXEL_PRESETS[preset] || PIXEL_PRESETS.ember;
  return GRID_ORDER.map((pos, i) => ({ pos, delay: delays[i], opacity: 1 - delays[i] }));
}

// CSS @keyframes 注入生成（content-ui styles() 中直接用 CSS 动画）
function buildPixelKeyframes(name, preset) {
  const delays = PIXEL_PRESETS[preset] || PIXEL_PRESETS.ember;
  let frames = "";
  const framesNum = 12;
  for (let f = 0; f < framesNum; f += 1) {
    const progress = f / (framesNum - 1);
    let css = `${Math.round(progress * 100)}% {`;
    const parts = [];
    for (let i = 0; i < 9; i += 1) {
      const t = delays[i];
      const brightness = Math.max(0.1, 1 - Math.abs(Math.sin((progress + 0.5) * Math.PI * 2 - t * 6.28)));
      parts.push(`--px-c${i + 1}:${brightness.toFixed(3)}`);
    }
    css += parts.join(";") + "}";
    frames += css;
  }
  return `@keyframes px-${name}{${frames}}`;
}

// 创建 3×3 像素网格 DOM（9 格 grid + bloom 光晕层）
function createPixelGrid(options = {}) {
  const scale = options.scale || 24;
  const cornerRadius = options.cornerRadius != null ? options.cornerRadius : 3;
  const color = options.color || "#7fa800";
  const preset = options.preset || "ember";

  const wrapper = document.createElement("div");
  wrapper.className = "pixel-grid";
  wrapper.style.cssText = [
    `display:grid;grid-template-columns:repeat(3,${scale}px)`,
    `grid-template-rows:repeat(3,${scale}px)`,
    `gap:${Math.round(scale * 0.12)}px`,
    `width:max-content;height:max-content`
  ].join(";");

  for (let i = 1; i <= 9; i += 1) {
    const cell = document.createElement("span");
    cell.className = "pixel-cell";
    cell.style.cssText = [
      `width:${scale}px;height:${scale}px`,
      `border-radius:${cornerRadius}px`,
      `background:${color}`,
      `animation:px-cell 1.6s infinite alternate`,
      `animation-delay:${(PIXEL_PRESETS[preset] || PIXEL_PRESETS.ember)[i - 1] * 1.4}s`,
      "opacity:0.95"
    ].join(";");
    wrapper.appendChild(cell);
  }
  return wrapper;
}

// Canvas 帧动画版本（用于需要 bloom 光晕和 scale 动态调节的场景）
function startPixelCanvas(hostEl, { preset = "ember", color = "#7fa800", scale = 24, bloom = 2, interval = 50 } = {}) {
  const canvas = document.createElement("canvas");
  const total = scale * 3 + Math.round(scale * 0.12) * 2 + bloom * 4;
  canvas.width = total;
  canvas.height = total;
  canvas.style.display = "block";
  hostEl.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  const timeline = presetToTimeline(preset);
  const gap = Math.round(scale * 0.12);
  let startAt = performance.now();

  function render() {
    const elapsed = (performance.now() - startAt) / 1000;
    ctx.clearRect(0, 0, total, total);

    // bloom 光晕层
    if (bloom > 0) {
      ctx.shadowColor = color;
      ctx.shadowBlur = bloom * 2;
    }

    for (const cell of timeline) {
      const col = (cell.pos - 1) % 3;
      const row = Math.floor((cell.pos - 1) / 3);
      const x = col * (scale + gap) + bloom * 2;
      const y = row * (scale + gap) + bloom * 2;
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin(elapsed * 2.5 - cell.delay * 6.28));
      ctx.globalAlpha = pulse;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, scale, scale, 3);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
  }

  const timer = setInterval(render, interval);
  return {
    stop() { clearInterval(timer); canvas.remove(); },
    update(opts) { Object.assign({ preset, color, scale, bloom, interval }, opts); }
  };
}

// 分解 hex 颜色为中等亮度 9 微色阶（用于色卡的像素网格）
function microPalette(hex, steps = 9) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const result = [];
  for (let i = 0; i < steps; i += 1) {
    const t = (i - steps / 2 + 0.5) * 0.25; // -1 ~ +1 亮度偏移
    const nr = Math.max(0, Math.min(255, Math.round(r + t * 50)));
    const ng = Math.max(0, Math.min(255, Math.round(g + t * 50)));
    const nb = Math.max(0, Math.min(255, Math.round(b + t * 50)));
    result.push(`#${nr.toString(16).padStart(2, "0")}${ng.toString(16).padStart(2, "0")}${nb.toString(16).padStart(2, "0")}`);
  }
  return result;
}

if (typeof module !== "undefined" && module.exports) module.exports = { PIXEL_PRESETS, createPixelGrid, startPixelCanvas, microPalette, buildPixelKeyframes };
