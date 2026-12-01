// 야구장 지오메트리: 그라운드, 마운드, 베이스, 펜스, 관중석, 조명탑, 전광판
import * as THREE from 'three';
import { BASES, MOUND_DIST, fenceDistance, FOUL_ANGLE, FENCE_HEIGHT } from '../game/physics.js';
import { onLogoReady, GROUND, createFieldTexture, createDetailTexture, createWallTexture, createScoreboardCanvas, drawScoreboard } from './textures.js';

export function buildStadium(renderer, { quality = 'high' } = {}) {
  const root = new THREE.Group();
  const hi = quality === 'high';

  // ---------- 그라운드 ----------
  const fieldTex = createFieldTexture(renderer, hi ? 4096 : 2048);
  const detail = createDetailTexture();
  const groundMat = new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.92, metalness: 0 });
  groundMat.onBeforeCompile = (sh) => {
    sh.uniforms.detailMap = { value: detail };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float dA = texture2D(detailMap, vMapUv * 260.0).r;
        float dB = texture2D(detailMap, vMapUv * 37.0).r;
        diffuseColor.rgb *= 0.82 + 0.26 * dA * 0.7 + 0.12 * dB;`
      );
  };
  const gw = GROUND.maxX - GROUND.minX, gh = GROUND.maxZ - GROUND.minZ;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(gw, gh), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((GROUND.minX + GROUND.maxX) / 2, 0, (GROUND.minZ + GROUND.maxZ) / 2);
  ground.receiveShadow = true;
  root.add(ground);

  // 외곽 지면
  const outer = new THREE.Mesh(
    new THREE.CircleGeometry(900, 64),
    new THREE.MeshStandardMaterial({ color: 0x3d4a3a, roughness: 1 })
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.05;
  outer.receiveShadow = true;
  root.add(outer);

  const dirtMat = new THREE.MeshStandardMaterial({ color: 0xa8704a, roughness: 0.95 });
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });

  // 마운드 (높이 25cm)
  const mound = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2.75, 0.25, 48, 1), dirtMat);
  mound.position.set(0, 0.125, -MOUND_DIST);
  mound.receiveShadow = true;
  mound.castShadow = false;
  root.add(mound);
  const rubber = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.04, 0.15), white);
  rubber.position.set(0, 0.26, -MOUND_DIST);
  root.add(rubber);

  // 베이스
  const baseGeo = new THREE.BoxGeometry(0.38, 0.08, 0.38);
  for (const k of ['first', 'second', 'third']) {
    const b = new THREE.Mesh(baseGeo, white);
    b.position.set(BASES[k].x, 0.04, BASES[k].z);
    b.rotation.y = Math.PI / 4;
    b.castShadow = true;
    root.add(b);
  }
  // 홈플레이트 (오각형)
  const hp = new THREE.Shape();
  hp.moveTo(-0.2159, 0);
  hp.lineTo(0.2159, 0);
  hp.lineTo(0.2159, 0.2159);
  hp.lineTo(0, 0.4318);
  hp.lineTo(-0.2159, 0.2159);
  hp.closePath();
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(hp, { depth: 0.02, bevelEnabled: false }), white);
  plate.rotation.x = Math.PI / 2;
  plate.position.set(0, 0.021, -0.4318 + 0.4318); // 꼭짓점이 포수 쪽
  plate.rotation.z = Math.PI;
  plate.position.z = 0.4318 - 0.2159;
  root.add(plate);

  // ---------- 외야 펜스 ----------
  const wallTex = createWallTexture();
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.85 });
  const N = 160;
  const wallPos = [], wallUv = [], wallIdx = [];
  for (let i = 0; i <= N; i++) {
    const th = -FOUL_ANGLE + (i / N) * 2 * FOUL_ANGLE;
    const r = fenceDistance(th);
    const x = Math.sin(th) * r, z = -Math.cos(th) * r;
    wallPos.push(x, 0, z, x, FENCE_HEIGHT, z);
    wallUv.push(i / N, 0, i / N, 1);
    if (i < N) {
      const a = i * 2;
      wallIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
  wallGeo.setIndex(wallIdx);
  wallGeo.computeVertexNormals();
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.material.side = THREE.DoubleSide;
  wall.receiveShadow = true;
  wall.castShadow = true;
  root.add(wall);

  // 폴대
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.4, metalness: 0.3, emissive: 0x332200 });
  for (const s of [-1, 1]) {
    const r = fenceDistance(FOUL_ANGLE);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 26, 12), poleMat);
    pole.position.set(s * Math.sin(FOUL_ANGLE) * r, 13, -Math.cos(FOUL_ANGLE) * r);
    pole.castShadow = true;
    root.add(pole);
  }

  // ---------- 관중석 (계단식) ----------
  const edge = standEdge();
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a5d9e, roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.95, side: THREE.DoubleSide });
  const lower = stepRibbon(edge, { rows: 26, depth: 0.9, rise: 0.48, base: FENCE_HEIGHT });
  const lowerMesh = new THREE.Mesh(lower.geo, seatMat);
  lowerMesh.receiveShadow = true;
  lowerMesh.castShadow = true;
  root.add(lowerMesh);

  // 관중석 앞 벽 (내야 파울지역)
  const front = frontWall(edge, FENCE_HEIGHT);
  const frontMesh = new THREE.Mesh(front, new THREE.MeshStandardMaterial({ color: 0x1d3b2a, roughness: 0.85, side: THREE.DoubleSide }));
  frontMesh.receiveShadow = true;
  root.add(frontMesh);

  // 상단 데크 (내야 뒤)
  const upperEdge = edge.filter((p) => p.zone === 'infield').map((p) => ({ ...p, x: p.x + p.nx * 30, z: p.z + p.nz * 30 }));
  const upper = stepRibbon(upperEdge, { rows: 18, depth: 1.0, rise: 0.62, base: 16 });
  const upperMesh = new THREE.Mesh(upper.geo, seatMat);
  upperMesh.castShadow = true;
  upperMesh.receiveShadow = true;
  root.add(upperMesh);
  // 상단 데크 받침 벽 + 지붕
  const facade = frontWall(upperEdge, 16, 0);
  root.add(new THREE.Mesh(facade, concrete));
  const roofEdge = upperEdge.map((p) => ({ ...p, x: p.x + p.nx * 6, z: p.z + p.nz * 6 }));
  const roof = roofRibbon(roofEdge, 16 + 18 * 0.62 + 6, 16);
  const roofMesh = new THREE.Mesh(roof, new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.5, metalness: 0.4, side: THREE.DoubleSide }));
  roofMesh.castShadow = true;
  root.add(roofMesh);
  // 외벽
  const backEdge = edge.map((p) => ({ ...p, x: p.x + p.nx * (26 * 0.9), z: p.z + p.nz * (26 * 0.9) }));
  root.add(new THREE.Mesh(frontWall(backEdge, FENCE_HEIGHT + 26 * 0.48 + 1.5, 0), concrete));

  // 관중 (인스턴싱)
  const crowd = buildCrowd([...lower.rowsInfo, ...upper.rowsInfo], hi ? 1 : 0.45);
  root.add(crowd);

  // 백스톱 그물
  const net = new THREE.Mesh(
    new THREE.CylinderGeometry(19, 19, 9, 48, 1, true, Math.PI - 0.75, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x222222, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false })
  );
  net.rotation.y = 0;
  net.position.set(0, FENCE_HEIGHT + 4.5, 0);
  root.add(net);

  // 더그아웃 (내야 파울지역 관중석 벽에 붙임)
  {
    const roofM = new THREE.MeshStandardMaterial({ color: 0x1d3b2a, roughness: 0.7 });
    const darkM = new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 1 });
    const benchM = new THREE.MeshStandardMaterial({ color: 0x5c4630, roughness: 0.8 });
    const rPole = fenceDistance(FOUL_ANGLE);
    for (const s of [-1, 1]) {
      const along = 30, off = 3 + (1 - along / rPole) * 17 - 0.05;
      const dir = { x: s * Math.SQRT1_2, z: -Math.SQRT1_2 }, out = { x: s * Math.SQRT1_2, z: Math.SQRT1_2 };
      const g = new THREE.Group();
      const back = new THREE.Mesh(new THREE.BoxGeometry(15, 2.5, 0.1), darkM);
      back.position.set(0, 1.25, 0.05);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(15.6, 0.25, 1.6), roofM);
      roof.position.set(0, 2.6, 0.8);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(13, 0.45, 0.5), benchM);
      bench.position.set(0, 0.22, 0.4);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(15, 0.08, 0.08), roofM);
      rail.position.set(0, 1.0, 1.55);
      g.add(back, roof, bench, rail);
      for (const e of [-1, 1]) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.6, 1.6), roofM);
        side.position.set(e * 7.65, 1.3, 0.8);
        g.add(side);
      }
      g.position.set(dir.x * along + out.x * off, 0, dir.z * along + out.z * off);
      g.rotation.y = Math.atan2(-out.x, -out.z);
      g.traverse((o) => o.isMesh && (o.castShadow = o.receiveShadow = true));
      root.add(g);
    }
  }

  // 배터스아이 (중앙 펜스 뒤 검은 벽)
  const eye = new THREE.Mesh(new THREE.BoxGeometry(30, 10, 1), new THREE.MeshStandardMaterial({ color: 0x10241a, roughness: 1 }));
  eye.position.set(0, 5, -fenceDistance(0) - 4);
  root.add(eye);

  // ---------- 전광판 ----------
  const sbCanvas = createScoreboardCanvas();
  const scoreboardState = { last: null };
  drawScoreboard(sbCanvas, null);
  // 로고 이미지가 로드되면 전광판 다시 그리기
  onLogoReady(() => { drawScoreboard(sbCanvas, scoreboardState.last || null); sbTex.needsUpdate = true; });
  const sbTex = new THREE.CanvasTexture(sbCanvas);
  sbTex.colorSpace = THREE.SRGBColorSpace;
  sbTex.anisotropy = 8;
  const board = new THREE.Group();
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(48, 15),
    new THREE.MeshStandardMaterial({ map: sbTex, emissiveMap: sbTex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.4 })
  );
  const frame = new THREE.Mesh(new THREE.BoxGeometry(50, 17, 1.2), new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.6, metalness: 0.5 }));
  frame.position.z = -0.65;
  const legs = new THREE.Mesh(new THREE.BoxGeometry(3, 26, 3), concrete);
  legs.position.y = -20;
  board.add(frame, screen, legs);
  board.position.set(0, 38, -fenceDistance(0) - 34);
  board.traverse((o) => o.isMesh && (o.castShadow = true));
  root.add(board);

  // ---------- 조명탑 ----------
  const lightPanels = [];
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.5, metalness: 0.7 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dd, emissiveIntensity: 0.0, roughness: 0.2 });
  for (const th of [-1.2, -0.62, 0.62, 1.2, -2.0, 2.0]) {
    const r = Math.abs(th) > 1.5 ? 70 : 150;
    const x = Math.sin(th) * r, z = -Math.cos(th) * r - (Math.abs(th) > 1.5 ? 0 : 0);
    const tower = new THREE.Group();
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 50, 10), towerMat);
    mast.position.y = 25;
    const head = new THREE.Mesh(new THREE.BoxGeometry(12, 7, 1), towerMat);
    head.position.y = 52;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(11, 6), lampMat);
    panel.position.set(0, 52, 0.55);
    tower.add(mast, head, panel);
    tower.position.set(x, 0, z);
    tower.lookAt(0, 0, -40);
    tower.traverse((o) => o.isMesh && (o.castShadow = true));
    root.add(tower);
    lightPanels.push(panel);
  }

  return {
    root,
    scoreboard: {
      canvas: sbCanvas,
      texture: sbTex,
      update(s) { scoreboardState.last = s; drawScoreboard(sbCanvas, s); sbTex.needsUpdate = true; },
    },
    lampMat,
    lightPanels,
  };
}

// 관중석 안쪽 가장자리 폴리라인 (좌측 폴 → 백스톱 → 우측 폴 → 외야 펜스 → 좌측)
function standEdge() {
  const pts = [];
  const C = { x: 0, z: -40 };
  const push = (x, z, zone) => {
    let nx = x - C.x, nz = z - C.z;
    const L = Math.hypot(nx, nz);
    pts.push({ x, z, nx: nx / L, nz: nz / L, zone });
  };
  const rPole = fenceDistance(FOUL_ANGLE);
  const s45 = Math.SIN45 || Math.SQRT1_2;
  // 좌측: 폴 근처(파울지역 폭 3m) → 홈 근처(폭 20m)
  const sideLine = (sign, from, to, steps) => {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const along = from + (to - from) * t;
      const off = 3 + (1 - along / rPole) * 17;
      // 파울라인 방향 + 바깥 법선
      const dx = sign * s45, dz = -s45;
      const ox = sign * s45, oz = s45;
      push(dx * along + ox * off, dz * along + oz * off, along < 55 ? 'infield' : 'line');
    }
  };
  sideLine(-1, rPole, 15, 24);
  // 백스톱 원호
  {
    const end = 15 * s45 + (3 + (1 - 15 / rPole) * 17) * s45; // 측면 끝점 x
    const endZ = -15 * s45 + (3 + (1 - 15 / rPole) * 17) * s45;
    for (let i = 1; i < 20; i++) {
      const a = -Math.PI / 2 + (i / 20) * Math.PI; // 0 → 홈 뒤(+z)
      push(Math.sin(a) * end, endZ + Math.cos(a) * 16, 'infield');
    }
  }
  sideLine(1, 15, rPole, 24);
  // 외야 (펜스 뒤 1m)
  for (let i = 1; i < 60; i++) {
    const th = FOUL_ANGLE - (i / 60) * 2 * FOUL_ANGLE;
    const r = fenceDistance(th) + 0.6;
    if (Math.abs(th) < 0.14) {
      push(Math.sin(th) * (r + 6), -Math.cos(th) * (r + 6), 'eye');
      continue;
    }
    push(Math.sin(th) * r, -Math.cos(th) * r, 'outfield');
  }
  pts.push({ ...pts[0] });
  return pts;
}

function stepRibbon(edge, { rows, depth, rise, base }) {
  const pos = [], idx = [];
  const prof = [];
  for (let r = 0; r < rows; r++) {
    const d = r * depth, h = base + r * rise;
    prof.push([d, h], [d, h + rise], [d + depth * 0.02, h + rise]);
  }
  const P = prof.length;
  const rowsInfo = [];
  edge.forEach((e, i) => {
    for (const [d, h] of prof) pos.push(e.x + e.nx * d, h, e.z + e.nz * d);
    if (i < edge.length - 1) {
      const a = i * P, b = (i + 1) * P;
      for (let k = 0; k < P - 1; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
    }
  });
  for (let r = 0; r < rows; r++) rowsInfo.push({ edge, d: r * depth + depth * 0.55, h: base + (r + 1) * rise });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, rowsInfo };
}

function frontWall(edge, height, y0 = 0) {
  const pos = [], idx = [];
  edge.forEach((e, i) => {
    pos.push(e.x, y0, e.z, e.x, height, e.z);
    if (i < edge.length - 1) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function roofRibbon(edge, h, depth) {
  const pos = [], idx = [];
  edge.forEach((e, i) => {
    pos.push(e.x - e.nx * depth, h - 1, e.z - e.nz * depth, e.x + e.nx * 8, h + 2, e.z + e.nz * 8);
    if (i < edge.length - 1) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildCrowd(rowsInfo, density) {
  // 관중 한 명 = 상체 + 머리를 합친 단순 지오메트리
  const body = new THREE.CapsuleGeometry(0.2, 0.35, 2, 6);
  body.translate(0, 0.38, 0);
  const head = new THREE.SphereGeometry(0.12, 6, 5);
  head.translate(0, 0.86, 0);
  const geo = mergeGeos([body, head]);
  const spots = [];
  for (const row of rowsInfo) {
    const e = row.edge;
    for (let i = 0; i < e.length - 1; i++) {
      const a = e[i], b = e[i + 1];
      const ax = a.x + a.nx * row.d, az = a.z + a.nz * row.d;
      const bx = b.x + b.nx * row.d, bz = b.z + b.nz * row.d;
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.floor(L / 0.62);
      for (let k = 0; k < n; k++) {
        if (Math.random() > 0.72 * density) continue;
        const t = (k + 0.5) / n;
        spots.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, y: row.h, nx: a.nx, nz: a.nz });
      }
    }
  }
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const col = new THREE.Color();
  const palette = [0xffffff, 0xe23b3b, 0x1f4fa8, 0xf2c230, 0x222222, 0x3aa35b, 0xf08a24, 0x9b59b6, 0xdddddd, 0x1b3f8b];
  spots.forEach((s, i) => {
    p.set(s.x, s.y, s.z);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-s.nx, -s.nz) + (Math.random() - 0.5) * 0.6);
    const k = 0.85 + Math.random() * 0.3;
    sc.set(k, k * (0.9 + Math.random() * 0.25), k);
    m.compose(p, q, sc);
    mesh.setMatrixAt(i, m);
    col.setHex(palette[Math.floor(Math.random() * palette.length)]).multiplyScalar(0.6 + Math.random() * 0.4);
    mesh.setColorAt(i, col);
  });
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.spots = spots;
  return mesh;
}

export function mergeGeos(geos) {
  const pos = [], nor = [], idx = [];
  let off = 0;
  for (const g of geos) {
    const gi = g.index ? g : g.toNonIndexed();
    const p = gi.attributes.position.array, n = gi.attributes.normal.array;
    pos.push(...p);
    nor.push(...n);
    if (gi.index) for (const v of gi.index.array) idx.push(v + off);
    else for (let i = 0; i < p.length / 3; i++) idx.push(i + off);
    off += p.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}
