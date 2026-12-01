// 절차적 텍스처 (외부 에셋 없이 고해상도로 생성)
import * as THREE from 'three';
import { BASES, MOUND_DIST, fenceDistance, FOUL_ANGLE } from '../game/physics.js';

// 지면 텍스처가 덮는 월드 영역
export const GROUND = { minX: -150, maxX: 150, minZ: -265, maxZ: 35 };

export function createFieldTexture(renderer, size = 4096) {
  const W = GROUND.maxX - GROUND.minX;
  const H = GROUND.maxZ - GROUND.minZ;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const px = size / W; // 픽셀/미터
  const toPx = (x, z) => [(x - GROUND.minX) * px, (z - GROUND.minZ) * (size / H)];

  // 1) 잔디: 대각 체크무늬 예초 패턴 + 노이즈
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const c45 = Math.SQRT1_2;
  for (let j = 0; j < size; j++) {
    const z = GROUND.minZ + (j / size) * H;
    for (let i = 0; i < size; i++) {
      const x = GROUND.minX + (i / size) * W;
      const a = Math.floor((x * c45 - z * c45) / 6.5);
      const b = Math.floor((x * c45 + z * c45) / 6.5);
      const stripe = (a + b) & 1;
      const n = (Math.random() - 0.5) * 16 + Math.sin(x * 0.37 + z * 0.11) * 3 + Math.sin(x * 0.05 - z * 0.07) * 4;
      const k = (j * size + i) * 4;
      const base = stripe ? [44, 100, 34] : [58, 118, 42];
      d[k] = base[0] + n * 0.6;
      d[k + 1] = base[1] + n;
      d[k + 2] = base[2] + n * 0.5;
      d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const dirt = (alpha = 1) => {
    const g = ctx.createPattern(dirtTile, 'repeat');
    ctx.fillStyle = g;
    ctx.globalAlpha = alpha;
  };
  const circle = (x, z, r) => {
    const [cx, cy] = toPx(x, z);
    ctx.beginPath();
    ctx.arc(cx, cy, r * px, 0, Math.PI * 2);
    ctx.fill();
  };
  const poly = (pts) => {
    ctx.beginPath();
    pts.forEach(([x, z], i) => {
      const [u, v] = toPx(x, z);
      i ? ctx.lineTo(u, v) : ctx.moveTo(u, v);
    });
    ctx.closePath();
    ctx.fill();
  };

  const dirtTile = noiseCanvas(256, [150, 96, 58], 24);
  // 2) 워닝트랙 (펜스 앞 4.5m)
  dirt();
  {
    const outer = [], inner = [];
    for (let k = 0; k <= 120; k++) {
      const th = -FOUL_ANGLE - 0.25 + (k / 120) * (FOUL_ANGLE * 2 + 0.5);
      const r = fenceDistance(Math.min(Math.abs(th), FOUL_ANGLE) * Math.sign(th)) + 1;
      outer.push([Math.sin(th) * (r + 2), -Math.cos(th) * (r + 2)]);
      inner.push([Math.sin(th) * (r - 4.5), -Math.cos(th) * (r - 4.5)]);
    }
    poly([...outer, ...inner.reverse()]);
  }

  // 3) 내야 흙: 마운드 중심 반경 29m 원호 (페어 지역 쐐기로 클리핑)
  ctx.save();
  ctx.beginPath();
  {
    const pts = [[0, 3], [-120, -117], [120, -117]];
    pts.forEach(([x, z], i) => { const [u, v] = toPx(x, z); i ? ctx.lineTo(u, v) : ctx.moveTo(u, v); });
    ctx.closePath();
  }
  ctx.clip();
  dirt();
  circle(0, -MOUND_DIST, 29);
  ctx.restore();

  // 4) 내야 잔디 (다이아몬드 안쪽)
  ctx.fillStyle = ctx.createPattern(stripeCanvas(), 'repeat');
  ctx.globalAlpha = 1;
  {
    const D = BASES.first.x;
    const cz = -D;
    const s = 0.8;
    poly([
      [0, cz + (0 - cz) * s - 0.0],
      [D * s, cz],
      [0, cz - D * s],
      [-D * s, cz],
    ]);
  }

  // 5) 베이스라인 흙 / 홈 서클 / 마운드 / 베이스 주변
  dirt();
  const baseline = (a, b, w) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    const L = Math.hypot(dx, dz);
    const nx = (-dz / L) * w, nz = (dx / L) * w;
    poly([[a.x + nx, a.z + nz], [b.x + nx, b.z + nz], [b.x - nx, b.z - nz], [a.x - nx, a.z - nz]]);
  };
  baseline(BASES.home, BASES.first, 0.95);
  baseline(BASES.home, BASES.third, 0.95);
  circle(0, 0, 4.0);
  circle(0, -MOUND_DIST, 2.75);
  circle(BASES.first.x, BASES.first.z, 2.6);
  circle(BASES.third.x, BASES.third.z, 2.6);
  circle(BASES.second.x, BASES.second.z, 2.6);
  // 넥스트 배터 서클
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = '#3d6a2e';
  circle(-14, 4, 1.1);
  circle(14, 4, 1.1);

  // 6) 흰색 라인 (파울 라인, 타석, 포수석)
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = '#f7f7f2';
  ctx.lineWidth = 0.1 * px;
  ctx.lineCap = 'square';
  const line = (pts) => {
    ctx.beginPath();
    pts.forEach(([x, z], i) => { const [u, v] = toPx(x, z); i ? ctx.lineTo(u, v) : ctx.moveTo(u, v); });
    ctx.stroke();
  };
  const fl = fenceDistance(FOUL_ANGLE);
  line([[0, 0], [Math.sin(FOUL_ANGLE) * fl, -Math.cos(FOUL_ANGLE) * fl]]);
  line([[0, 0], [-Math.sin(FOUL_ANGLE) * fl, -Math.cos(FOUL_ANGLE) * fl]]);
  // 타석 (1.22m x 1.83m), 홈플레이트 양옆 0.15m 간격
  for (const s of [-1, 1]) {
    const x0 = s * (0.2159 + 0.15), x1 = s * (0.2159 + 0.15 + 1.22);
    line([[x0, -0.6], [x1, -0.6], [x1, 1.23], [x0, 1.23], [x0, -0.6]]);
  }
  // 포수석
  line([[-0.55, 1.23], [-0.55, 3.0], [0.55, 3.0], [0.55, 1.23]]);
  // 코치 박스
  for (const s of [-1, 1]) line([[s * 23, -12], [s * 23, -18], [s * 25, -18]]);
  // 런닝 레인 (1루 쪽)
  line([[BASES.first.x * 0.5 + 0.9, BASES.first.z * 0.5 - 0.9], [BASES.first.x - 0.1 + 0.9, BASES.first.z + 0.1 - 0.9]]);

  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

function noiseCanvas(n, [r, g, b], amp) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  const im = x.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const v = (Math.random() - 0.5) * amp;
    const pebble = Math.random() < 0.01 ? -30 : 0;
    im.data[i * 4] = r + v + pebble;
    im.data[i * 4 + 1] = g + v * 0.8 + pebble;
    im.data[i * 4 + 2] = b + v * 0.6 + pebble;
    im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  return c;
}

function stripeCanvas() {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  const im = x.createImageData(n, n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 4;
      const v = (Math.random() - 0.5) * 16;
      const s = ((i >> 5) & 1) ^ ((j >> 5) & 1);
      im.data[k] = (s ? 46 : 58) + v * 0.6;
      im.data[k + 1] = (s ? 102 : 118) + v;
      im.data[k + 2] = (s ? 36 : 42) + v * 0.5;
      im.data[k + 3] = 255;
    }
  x.putImageData(im, 0, 0);
  return c;
}

// 잔디/흙 근접 디테일용 타일 노이즈 (그레이스케일)
export function createDetailTexture() {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  const im = x.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const v = 128 + (Math.random() - 0.5) * 120;
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v;
    im.data[i * 4 + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function createBallTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#f6f3ea';
  x.fillRect(0, 0, 512, 256);
  x.strokeStyle = '#c4282c';
  x.lineWidth = 5;
  for (const off of [0, 256]) {
    x.beginPath();
    for (let i = 0; i <= 256; i++) {
      const y = 128 + Math.sin((i / 256) * Math.PI * 2) * 70 * (off ? -1 : 1);
      i ? x.lineTo(off + i, y) : x.moveTo(off + i, y);
    }
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createWallTexture() {
  const c = document.createElement('canvas');
  c.width = 4096; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#18402b';
  x.fillRect(0, 0, 4096, 128);
  // 패딩 이음새
  x.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < 4096; i += 64) x.fillRect(i, 0, 2, 128);
  x.fillStyle = '#f2c230';
  x.fillRect(0, 0, 4096, 7);
  // 거리 표시
  x.fillStyle = '#f4f4f4';
  x.font = 'bold 54px "Arial Black", sans-serif';
  x.textAlign = 'center';
  const marks = [[0.02, '98m'], [0.25, '114m'], [0.5, '122m'], [0.75, '114m'], [0.98, '98m']];
  for (const [u, s] of marks) x.fillText(s, u * 4096, 88);
  // 광고 패널(가상 브랜드)
  const ads = ['CAU BASEBALL', 'HOME RUN ZONE', 'PLAY BALL', 'FIELD OF DREAMS', 'GO TEAM'];
  x.font = 'bold 40px sans-serif';
  for (let i = 0; i < 8; i++) {
    const u = 0.08 + i * 0.12;
    if (Math.abs(u - 0.5) < 0.06) continue;
    x.fillStyle = 'rgba(255,255,255,0.12)';
    x.fillRect(u * 4096 - 180, 30, 360, 70);
    x.fillStyle = '#e8e8e8';
    x.fillText(ads[i % ads.length], u * 4096, 80);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 유니폼 등번호/가슴 로고
export function createJerseyTexture({ text, number, color, outline, back = false }) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 512, 256);
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  if (back) {
    x.font = 'bold 170px "Arial Black", Impact, sans-serif';
    x.lineWidth = 16;
    x.strokeStyle = outline;
    x.strokeText(String(number), 256, 140);
    x.fillStyle = color;
    x.fillText(String(number), 256, 140);
  } else {
    x.font = 'italic bold 92px "Georgia", serif';
    x.lineWidth = 12;
    x.strokeStyle = outline;
    x.strokeText(text, 256, 95);
    x.fillStyle = color;
    x.fillText(text, 256, 95);
    x.font = 'bold 70px "Arial Black", sans-serif';
    x.lineWidth = 8;
    x.strokeText(String(number), 330, 190);
    x.fillText(String(number), 330, 190);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createPinstripeTexture(base, stripe) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = base;
  x.fillRect(0, 0, 256, 256);
  x.fillStyle = stripe;
  for (let i = 0; i < 256; i += 21) x.fillRect(i, 0, 3, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  return t;
}

export function createScoreboardCanvas() {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 640;
  return c;
}

// 전광판용 로고 (비동기 로드, 로드되면 다시 그림)
let logoImg = null;
const logoWaiters = [];
export function onLogoReady(fn) {
  if (logoImg?.complete && logoImg.naturalWidth) return fn();
  logoWaiters.push(fn);
  if (!logoImg && typeof Image !== 'undefined') {
    logoImg = new Image();
    logoImg.onload = () => logoWaiters.splice(0).forEach((f) => f());
    logoImg.src = '/logo.png';
  }
}
const logoReady = () => logoImg?.complete && logoImg.naturalWidth > 0;

export function drawScoreboard(canvas, s) {
  const x = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0d1620');
  g.addColorStop(1, '#05080c');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  x.strokeStyle = '#2b3a4a';
  x.lineWidth = 8;
  x.strokeRect(6, 6, W - 12, H - 12);
  if (!s) {
    x.fillStyle = '#f2c230';
    x.font = 'bold 150px "Arial Black", sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    if (logoReady()) {
      x.drawImage(logoImg, 90, 70, 500, 500);
      x.fillText('PLAY BALL!', W / 2 + 280, H / 2);
    } else x.fillText('PLAY BALL!', W / 2, H / 2);
    return;
  }
  if (logoReady()) x.drawImage(logoImg, 40, 20, 120, 120);
  const innings = Math.max(9, s.lineScore.away.length);
  const left = 360, colW = (W - left - 380) / innings;
  x.font = 'bold 64px "Arial", sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = '#8fa3b8';
  for (let i = 0; i < innings; i++) x.fillText(String(i + 1), left + colW * (i + 0.5), 90);
  ['R', 'H', 'E'].forEach((l, i) => x.fillText(l, W - 330 + i * 120, 90));
  const rows = [['away', 250], ['home', 430]];
  for (const [side, y] of rows) {
    x.textAlign = 'left';
    x.fillStyle = '#ffffff';
    x.font = 'bold 84px "Arial Black", sans-serif';
    x.fillText(s.teams[side].abbr, 50, y);
    x.textAlign = 'center';
    x.font = 'bold 76px "Arial", sans-serif';
    for (let i = 0; i < innings; i++) {
      const v = s.lineScore[side][i];
      const isCur = s.inning === i + 1 && ((side === 'away' && s.half === 'top') || (side === 'home' && s.half === 'bottom'));
      x.fillStyle = isCur ? '#f2c230' : '#e8eef4';
      x.fillText(v === undefined ? '' : v === null ? 'X' : String(v), left + colW * (i + 0.5), y);
    }
    x.fillStyle = '#f2c230';
    x.fillText(String(s.runs[side]), W - 330, y);
    x.fillStyle = '#e8eef4';
    x.fillText(String(s.hits[side]), W - 210, y);
    x.fillText(String(s.errors[side]), W - 90, y);
  }
  x.fillStyle = '#8fa3b8';
  x.font = 'bold 54px Arial';
  x.textAlign = 'left';
  x.fillText(`B ${'●'.repeat(s.balls)}${'○'.repeat(3 - s.balls)}   S ${'●'.repeat(s.strikes)}${'○'.repeat(2 - s.strikes)}   O ${'●'.repeat(s.outs)}${'○'.repeat(2 - Math.min(2, s.outs))}`, 50, 570);
}
