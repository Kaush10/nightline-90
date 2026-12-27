import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import { SIGN_ART, type SignArt } from '../world/signs';

const FONT = 'Overpass, "Highway Gothic", Arial, sans-serif';
const GREEN = '#00573a';

/** Cells of the atlas in units of a guide sign's height. Guides are 2 x 1, boards 2 x 0.714, blades 0.3 x 1.5. */
interface Cell { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

const SIZES: Record<SignArt['kind'], readonly [number, number]> = {
  guide: [2, 1], warning: [2, 1], board: [2, 2 / 2.8], plate: [1.6, 0.8], diamond: [0.8, 0.8], square: [0.8, 0.8], trap: [0.8, 0.8], blade: [0.3, 1.5],
};

function arrange(): { cells: readonly Cell[]; width: number; height: number } {
  const cells: Cell[] = [];
  const width = 8;
  let x = 0, y = 0, row = 0;
  for (const art of SIGN_ART) {
    const [w, h] = SIZES[art.kind];
    if (x + w > width || (row && Math.abs(h - row) > 0.01)) {
      x = 0;
      y += row;
      row = 0;
    }
    cells.push({ x, y, w, h });
    x += w;
    row = h;
  }
  return { cells, width, height: y + row };
}

const round = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
};

function text(c: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, max: number, weight = 700, align: CanvasTextAlign = 'center'): void {
  c.font = `${weight} ${size}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  // The interface's cut of Overpass rides a tenth of an em lower on its line than the lettering the signs were laid out in.
  c.fillText(value, x, y - size * .1, max);
}

function shield(c: CanvasRenderingContext2D, x: number, y: number, size: number, route: string): void {
  const path = (k: number) => {
    const w = size * k, h = size * k;
    c.beginPath();
    c.moveTo(x, y - h * 0.47);
    c.quadraticCurveTo(x + w * 0.2, y - h * 0.36, x + w * 0.4, y - h * 0.46);
    c.quadraticCurveTo(x + w * 0.62, y - h * 0.05, x + w * 0.4, y + h * 0.24);
    c.quadraticCurveTo(x + w * 0.22, y + h * 0.42, x, y + h * 0.52);
    c.quadraticCurveTo(x - w * 0.22, y + h * 0.42, x - w * 0.4, y + h * 0.24);
    c.quadraticCurveTo(x - w * 0.62, y - h * 0.05, x - w * 0.4, y - h * 0.46);
    c.quadraticCurveTo(x - w * 0.2, y - h * 0.36, x, y - h * 0.47);
    c.closePath();
  };
  c.fillStyle = '#f4f6f5';
  path(1);
  c.fill();
  c.save();
  path(0.92);
  c.clip();
  c.fillStyle = '#123f86';
  c.fillRect(x - size, y - size, size * 2, size * 2);
  c.fillStyle = '#b3202b';
  c.fillRect(x - size, y - size * 0.5, size * 2, size * 0.27);
  c.fillStyle = '#f4f6f5';
  c.fillRect(x - size, y - size * 0.235, size * 2, size * 0.025);
  text(c, 'INTERSTATE', x, y - size * 0.33, size * 0.105, size * 0.66);
  text(c, route, x, y + size * 0.075, size * (route.length > 2 ? 0.40 : 0.50), size * 0.82);
  c.restore();
}

function arrow(c: CanvasRenderingContext2D, x: number, y: number, size: number, angle: number): void {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.beginPath();
  for (const [px, py] of [[-0.13, -0.5], [0.13, -0.5], [0.13, 0.02], [0.40, -0.12], [0.40, 0.14], [0, 0.5], [-0.40, 0.14], [-0.40, -0.12], [-0.13, 0.02]] as const) c.lineTo(px * size, py * size);
  c.closePath();
  c.fill();
  c.restore();
}

/** A guide sign laid out like the real ones: exit tab, route shields, destination, distance or arrow. */
function guide(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'guide' }>, w: number, h: number): void {
  c.fillStyle = art.split === 'left' ? '#ffc034' : art.split ? '#008657' : GREEN;
  c.fillRect(0, 0, w, h);
  c.strokeStyle = '#eef3ef';
  c.lineWidth = h * 0.018;
  round(c, h * 0.03, h * 0.03, w - h * 0.06, h * 0.94, h * 0.07);
  c.stroke();
  if (art.split) {
    const left = art.split === 'left';
    c.fillStyle = left ? '#17150f' : '#ffffff';
    arrow(c, w * (left ? .14 : .86), h * .49, h * .43, (left ? 1 : -1) * Math.PI * .75);
    const x = w * (left ? .606 : .394);
    text(c, art.lines[0]!, x, h * .405, h * .32, w * .69, 800);
    text(c, art.note!, x, h * .724, h * .145, w * .66, 800);
    return;
  }
  let top = h * 0.09, bottom = h * 0.93;
  c.fillStyle = '#eef3ef';
  if (art.only) {
    c.fillStyle = '#f3c613';
    c.fillRect(h * 0.055, h * 0.745, w - h * 0.11, h * 0.2);
    c.fillStyle = '#101010';
    text(c, 'EXIT', w * 0.29, h * 0.85, h * 0.15, w * 0.3);
    text(c, 'ONLY', w * 0.71, h * 0.85, h * 0.15, w * 0.3);
    arrow(c, w * 0.5, h * 0.845, h * 0.17, -Math.PI * 0.75);
    c.fillStyle = '#eef3ef';
    bottom = h * 0.74;
  }
  if (art.exit) {
    text(c, art.exit, w * 0.94, top + h * 0.085, h * 0.12, w * 0.4, 700, 'right');
    top += h * 0.13;
  }
  if (art.shields) {
    const size = h * 0.38, gap = h * 0.98, n = art.shields.length, y = top + size * 0.52;
    art.shields.forEach(({ route, dir }, i) => {
      const x = w / 2 + (i - (n - 1) / 2) * gap - h * 0.2;
      shield(c, x, y, size, route);
      c.fillStyle = '#eef3ef';
      text(c, dir, x + size * 0.62, y, h * 0.14, h * 0.5, 700, 'left');
    });
    top += size * 1.05;
  }
  if (art.note) {
    text(c, art.note, w / 2, bottom - h * 0.085, h * 0.115, w * 0.8);
    bottom -= h * 0.17;
  } else if (art.arrow === 'down') {
    arrow(c, w / 2, bottom - h * 0.10, h * 0.19, 0);
    bottom -= h * 0.22;
  }
  const side = art.arrow === 'right' && !art.only ? h * 0.36 : 0;
  if (side) arrow(c, w - h * 0.27, (top + bottom) / 2, h * 0.32, -Math.PI * 0.75);
  const line = (bottom - top) / art.lines.length, size = Math.min(line * 0.80, h * 0.27);
  art.lines.forEach((value, i) => text(c, value, (w - side) / 2, top + line * (i + 0.52), size, w * 0.88 - side, 600));
}

const BOARD_INK = {
  magenta: ['#1a0214', '#ff5fb0', '#ffd0e6'], cyan: ['#02141a', '#5fe6ff', '#d9fbff'], warm: ['#1a0d04', '#ffd9a0', '#ff9a4d'],
} as const;

function board(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'board' }>, w: number, h: number): void {
  const [ground, first, second] = BOARD_INK[art.palette];
  const wash = c.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, ground);
  wash.addColorStop(1, '#050507');
  c.fillStyle = wash;
  c.fillRect(0, 0, w, h);
  c.strokeStyle = first;
  c.lineWidth = h * 0.012;
  if (art.palette === 'magenta') {
    /* A bowl with steam. */
    c.beginPath();
    c.arc(w * 0.17, h * 0.52, h * 0.24, 0, Math.PI);
    c.closePath();
    c.fillStyle = second;
    c.fill();
    for (let i = -1; i <= 1; i++) {
      c.beginPath();
      c.moveTo(w * 0.17 + i * h * 0.12, h * 0.44);
      c.bezierCurveTo(w * 0.17 + i * h * 0.12 + h * 0.09, h * 0.36, w * 0.17 + i * h * 0.12 - h * 0.09, h * 0.28, w * 0.17 + i * h * 0.12, h * 0.18);
      c.stroke();
    }
  } else if (art.palette === 'cyan') {
    for (let i = 0; i < 22; i++) {
      const tall = h * (0.08 + 0.26 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));
      c.fillStyle = i % 3 ? first : second;
      c.fillRect(w * 0.05 + i * w * 0.011, h * 0.5 - tall, w * 0.006, tall * 2);
    }
  } else if (art.palette === 'warm') {
    c.fillStyle = second;
    c.beginPath();
    c.moveTo(w * 0.06, h * 0.62);
    c.lineTo(w * 0.28, h * 0.62);
    c.lineTo(w * 0.17, h * 0.26);
    c.fill();
  }
  const x = w * 0.64, max = w * 0.64;
  c.fillStyle = first;
  text(c, art.lines[0]!, x, h * 0.36, h * 0.27, max, 900);
  c.fillStyle = second;
  text(c, art.lines[1]!, x, h * 0.69, h * 0.19, max, 700);
}

function warning(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'warning' }>, w: number, h: number): void {
  c.fillStyle = '#f0b400';
  c.fillRect(0, 0, w, h);
  c.strokeStyle = c.fillStyle = '#141414';
  c.lineWidth = h * 0.03;
  round(c, h * 0.04, h * 0.04, w - h * 0.08, h * 0.92, h * 0.06);
  c.stroke();
  text(c, art.lines[0]!, w / 2, h * 0.33, h * 0.26, w * 0.86, 800);
  text(c, art.lines[1]!, w / 2, h * 0.68, h * 0.22, w * 0.88, 800);
}

function blade(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'blade' }>, w: number, h: number): void {
  const [ground, first, second] = BOARD_INK[art.palette];
  c.fillStyle = ground;
  c.fillRect(0, 0, w, h);
  c.lineWidth = w * 0.045;
  c.strokeStyle = second;
  round(c, w * 0.09, w * 0.09, w * 0.82, h - w * 0.18, w * 0.16);
  c.stroke();
  const step = (h - w * 0.5) / art.word.length;
  c.fillStyle = first;
  [...art.word].forEach((letter, i) => text(c, letter, w / 2, w * 0.25 + step * (i + 0.54), Math.min(step * 1.05, w * 0.82), w * 0.62, 900));
}

function diamond(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'diamond' }>, w: number): void {
  c.fillStyle = '#f0b400';
  c.fillRect(0, 0, w, w);
  c.strokeStyle = '#141414';
  c.lineWidth = w * 0.022;
  round(c, w * 0.045, w * 0.045, w * 0.91, w * 0.91, w * 0.05);
  c.stroke();
  /* The panel hangs from a corner, so the symbol is drawn turned an eighth. */
  c.translate(w / 2, w / 2);
  c.rotate(Math.PI / 4);
  c.lineWidth = w * 0.085;
  c.lineCap = 'butt';
  c.fillStyle = '#141414';
  c.beginPath();
  if (art.symbol === 'curve') {
    c.moveTo(-w * 0.1, w * 0.34);
    c.bezierCurveTo(-w * 0.1, 0, w * 0.14, w * 0.02, w * 0.14, -w * 0.2);
    c.stroke();
    arrow(c, w * 0.14, -w * 0.24, w * 0.24, Math.PI);
  } else if (art.symbol === 'merge') {
    c.moveTo(-w * 0.05, w * 0.34);
    c.lineTo(-w * 0.05, -w * 0.14);
    c.moveTo(w * 0.17, w * 0.34);
    c.quadraticCurveTo(w * 0.17, w * 0.1, -w * 0.05, w * 0.0);
    c.stroke();
    arrow(c, -w * 0.05, -w * 0.24, w * 0.24, Math.PI);
  } else {
    c.lineWidth = w * 0.035;
    for (const side of [-1, 1]) {
      c.moveTo(side * w * 0.1, w * 0.32);
      c.bezierCurveTo(side * w * 0.22, w * 0.22, side * w * 0.0, w * 0.16, side * w * 0.12, w * 0.05);
    }
    c.stroke();
    round(c, -w * 0.16, -w * 0.18, w * 0.32, w * 0.16, w * 0.04);
    c.fill();
    round(c, -w * 0.10, -w * 0.27, w * 0.20, w * 0.12, w * 0.04);
    c.fill();
  }
}

function plate(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'plate' }>, w: number, h: number): void {
  const wash = c.createLinearGradient(0, 0, 0, h);
  wash.addColorStop(0, '#9fc3dd');
  wash.addColorStop(0.42, '#eef2f2');
  wash.addColorStop(1, '#dfe6e6');
  c.fillStyle = wash;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#b3202b';
  text(c, 'Illinois', w / 2, h * 0.17, h * 0.2, w * 0.6, 800);
  c.fillStyle = '#16305c';
  text(c, art.text, w / 2, h * 0.58, h * 0.56, w * 0.88, 800);
}

function square(c: CanvasRenderingContext2D, art: Extract<SignArt, { kind: 'square' }>, w: number): void {
  const [ground, ink] = { white: ['#e9ebe8', '#111111'], blue: ['#0e3f8a', '#f2f5f7'], green: [GREEN, '#eef3ef'] }[art.tone] as [string, string];
  c.fillStyle = ground;
  c.fillRect(0, 0, w, w);
  c.strokeStyle = c.fillStyle = ink;
  c.lineWidth = w * 0.02;
  round(c, w * 0.04, w * 0.04, w * 0.92, w * 0.92, w * 0.06);
  c.stroke();
  const big = art.lines.reduce((best, line, i) => (/^\d+$/.test(line) ? i : best), 0);
  const sizes = art.lines.map((_, i) => (i === big ? 0.42 : 0.17)), total = sizes.reduce((a, b) => a + b, 0);
  let y = w * 0.5 - (total * w) / 2;
  art.lines.forEach((line, i) => {
    text(c, line, w / 2, y + (sizes[i]! * w) / 2, sizes[i]! * w * 0.96, w * 0.84);
    y += sizes[i]! * w;
  });
}

/** The face of a speed trap: the tollway's blue, a camera, and what it is there for. */
function trap(c: CanvasRenderingContext2D, w: number): void {
  const h = w / 2;
  c.scale(1, 2);
  c.fillStyle = '#0e3f8a';
  c.fillRect(0, 0, w, h);
  c.strokeStyle = c.fillStyle = '#f2f7ff';
  c.lineWidth = h * .025;
  round(c, h * .04, h * .04, w - h * .08, h * .92, h * .08);
  c.stroke();
  round(c, w * .075, h * .33, w * .2, h * .38, h * .05);
  c.fill();
  c.fillRect(w * .125, h * .25, w * .1, h * .1);
  c.fillStyle = '#0e3f8a';
  c.beginPath();
  c.arc(w * .175, h * .52, h * .13, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#f2f7ff';
  text(c, 'ILLINOIS TOLLWAY', w * .625, h * .24, h * .13, w * .6);
  c.fillStyle = '#ffd24a';
  text(c, 'SPEED', w * .625, h * .47, h * .28, w * .6, 800);
  text(c, 'TRAP', w * .625, h * .75, h * .28, w * .6, 800);
}

/** Paint every sign once at boot into a single texture. Waits for the fonts so nothing drawn on a canvas falls back. */
export async function signAtlas(unit: number, anisotropy: number): Promise<{ texture: CanvasTexture; rects: Float32Array }> {
  await document.fonts.load('700 40px Overpass');
  const { cells, width, height } = arrange();
  const canvas = document.createElement('canvas');
  canvas.width = width * unit;
  canvas.height = Math.ceil(height * unit);
  const c = canvas.getContext('2d')!;
  SIGN_ART.forEach((art: SignArt, i) => {
    const cell = cells[i]!, w = cell.w * unit, h = cell.h * unit;
    c.save();
    c.translate(cell.x * unit, cell.y * unit);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    if (art.kind === 'guide') guide(c, art, w, h);
    else if (art.kind === 'board') board(c, art, w, h);
    else if (art.kind === 'warning') warning(c, art, w, h);
    else if (art.kind === 'blade') blade(c, art, w, h);
    else if (art.kind === 'plate') plate(c, art, w, h);
    else if (art.kind === 'diamond') diamond(c, art, w);
    else if (art.kind === 'trap') trap(c, w);
    else square(c, art, w);
    c.restore();
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  const tall = canvas.height / unit;
  const rects = new Float32Array(cells.flatMap(({ x, y, w, h }) => [x / width, 1 - (y + h) / tall, w / width, h / tall]));
  texture.onUpdate = () => { canvas.width = canvas.height = 0; };
  return { texture, rects };
}
