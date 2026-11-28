// 필드 기하/공 물리/타구 판정 (단위: m, s)
// 좌표계: 홈플레이트 원점, +x = 1루 방향(포수 시점 오른쪽), -z = 중견수 방향, +y = 위

export const BASE_DIST = 27.432; // 90ft
export const MOUND_DIST = 18.44; // 60ft 6in
const D = BASE_DIST / Math.SQRT2;
export const BASES = {
  home: { x: 0, z: 0 },
  first: { x: D, z: -D },
  second: { x: 0, z: -2 * D },
  third: { x: -D, z: -D },
};
export const BASE_ORDER = [BASES.home, BASES.first, BASES.second, BASES.third, BASES.home];

export const FENCE_HEIGHT = 3.2;
// 스프레이각 θ(라디안, 0=중앙, +=우측) 에 따른 펜스 거리
export function fenceDistance(theta) {
  const c = Math.cos(2 * Math.min(Math.abs(theta), Math.PI / 4));
  return 98 + (122 - 98) * Math.pow(c, 1.4);
}

export const FOUL_ANGLE = Math.PI / 4;
export const sprayOf = (x, z) => Math.atan2(x, -z);

// 수비 위치
export const FIELDERS = {
  P: { x: 0, z: -MOUND_DIST + 0.6, ko: '투수' },
  C: { x: 0, z: 1.2, ko: '포수' },
  '1B': { x: 15.5, z: -24.5, ko: '1루수' },
  '2B': { x: 8.5, z: -36.5, ko: '2루수' },
  SS: { x: -9.0, z: -36.0, ko: '유격수' },
  '3B': { x: -16.5, z: -23.5, ko: '3루수' },
  LF: { x: -45, z: -72, ko: '좌익수' },
  CF: { x: 0, z: -92, ko: '중견수' },
  RF: { x: 45, z: -72, ko: '우익수' },
};

// 스트라이크존 (홈플레이트 위, 포수 시점)
export const ZONE = { halfWidth: 0.2159 + 0.037, bottom: 0.48, top: 1.07 };
export const isStrike = (x, y) => Math.abs(x) <= ZONE.halfWidth && y >= ZONE.bottom && y <= ZONE.top;

const GRAVITY = 9.81;
const DRAG_K = 0.0040; // 0.5ρCdA/m (양력 효과를 감안해 약간 낮춤)
const LIFT = 0.0009; // 백스핀 양력 근사

// 타구 궤적 적분 (바운드 포함). 반환: 샘플 배열 {t,x,y,z}
export function simulateFlight(v0, launchDeg, sprayRad, { maxT = 12, dt = 1 / 120, y0 = 0.9 } = {}) {
  const la = (launchDeg * Math.PI) / 180;
  let vx = v0 * Math.cos(la) * Math.sin(sprayRad);
  let vz = -v0 * Math.cos(la) * Math.cos(sprayRad);
  let vy = v0 * Math.sin(la);
  let x = 0, y = y0, z = -0.4;
  const pts = [{ t: 0, x, y, z }];
  let firstBounce = null;
  let hitFence = null;
  let bounces = 0;
  let t = 0;
  while (t < maxT) {
    const sp = Math.hypot(vx, vy, vz);
    const airborne = y > 0.0001 || vy > 0;
    if (airborne) {
      vx -= DRAG_K * sp * vx * dt;
      vz -= DRAG_K * sp * vz * dt;
      vy -= (GRAVITY + DRAG_K * sp * vy) * dt;
      if (bounces === 0) vy += LIFT * sp * Math.hypot(vx, vz) * dt;
    } else {
      // 지면 구름 마찰
      const h = Math.hypot(vx, vz);
      const dec = Math.max(0, h - 5.5 * dt) / (h || 1);
      vx *= dec;
      vz *= dec;
    }
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    t += dt;
    if (y < 0) {
      y = 0;
      if (firstBounce == null) firstBounce = { t, x, z };
      if (Math.abs(vy) > 1.5) {
        vy = -vy * 0.42;
        vx *= 0.78;
        vz *= 0.78;
        bounces++;
      } else vy = 0;
    }
    // 펜스 충돌/넘김
    const dist = Math.hypot(x, z);
    const th = sprayOf(x, z);
    if (Math.abs(th) <= FOUL_ANGLE + 0.02 && dist >= fenceDistance(th) && !hitFence) {
      if (y > FENCE_HEIGHT && bounces === 0) {
        hitFence = { t, x, y, z, over: true };
        pts.push({ t, x, y, z });
        // 홈런볼은 관중석까지 조금 더 비행
        for (let k = 0; k < 90 && y > -2; k++) {
          const s2 = Math.hypot(vx, vy, vz);
          vx -= DRAG_K * s2 * vx * dt; vz -= DRAG_K * s2 * vz * dt; vy -= (GRAVITY + DRAG_K * s2 * vy) * dt;
          x += vx * dt; y += vy * dt; z += vz * dt; t += dt;
          pts.push({ t, x, y: Math.max(y, 0), z });
          if (y < FENCE_HEIGHT * 0.3 + (Math.hypot(x, z) - fenceDistance(th)) * 0.35) break;
        }
        break;
      }
      hitFence = { t, x, y, z, over: false };
      // 펜스 맞고 튀어나옴
      const nx = Math.sin(th), nz = -Math.cos(th);
      const dot = vx * nx + vz * nz;
      vx = (vx - 2 * dot * nx) * 0.35;
      vz = (vz - 2 * dot * nz) * 0.35;
      const back = fenceDistance(th) - 0.3;
      x = nx * back;
      z = nz * back;
    }
    pts.push({ t, x, y, z });
    if (!airborne && Math.hypot(vx, vz) < 0.3) break;
  }
  return { pts, firstBounce, hitFence, landing: firstBounce };
}

export function sampleAt(pts, t) {
  if (t <= 0) return pts[0];
  const last = pts[pts.length - 1];
  if (t >= last.t) return last;
  // 일정 간격 샘플
  const dt = pts[1].t - pts[0].t;
  const i = Math.min(pts.length - 2, Math.floor(t / dt));
  const a = pts[i], b = pts[i + 1];
  const f = (t - a.t) / (b.t - a.t || 1);
  return { t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
}

// ---------- 타구 판정 ----------
// 수비수가 공에 도달하는 시간/위치를 계산해 아웃/안타/장타를 결정
const RUN_SPEED = 7.2; // 야수 전력질주 m/s
const REACT = 0.35;
const THROW_SPEED = 33;

// extraError: 추가 포구/송구 실수 확률(0~1), runBoost: 주자 속도 배율 (난이도 보정용)
export function resolveBattedBall(flight, { batterSpeed = 60, defense = {}, runners = [false, false, false], outs = 0, rng = Math.random, bunt = false, extraError = 0, runBoost = 1 }) {
  const { pts, firstBounce, hitFence } = flight;
  const spray = sprayOf(pts[Math.min(pts.length - 1, 30)].x, pts[Math.min(pts.length - 1, 30)].z);
  const landing = firstBounce || pts[pts.length - 1];
  const landSpray = sprayOf(landing.x, landing.z);
  const landDist = Math.hypot(landing.x, landing.z);
  const maxH = Math.max(...pts.map((p) => p.y));
  const fair = Math.abs(landSpray) <= FOUL_ANGLE || (landDist > 30 && Math.abs(sprayOf(pts[pts.length - 1].x, pts[pts.length - 1].z)) <= FOUL_ANGLE);
  const passedBases = landDist > 38;
  const decidedFair = hitFence?.over ? Math.abs(sprayOf(hitFence.x, hitFence.z)) <= FOUL_ANGLE : passedBases ? Math.abs(landSpray) <= FOUL_ANGLE : fair;

  if (hitFence?.over && decidedFair) {
    return { type: 'hr', fielderKey: null, catchPoint: null, label: '홈런', spray };
  }

  // 각 야수의 최초 도달 가능 시점
  const runnerTime = (4.6 - (batterSpeed - 50) * 0.012) / runBoost; // 타자 주자 1루 도달 시간
  let best = null;
  for (const [key, f] of Object.entries(FIELDERS)) {
    // 포수는 높은 뜬공 또는 홈 근처 번트 타구만 처리
    if (key === 'C' && maxH < 8 && !bunt) continue;
    const def = defense[key] ?? 65;
    const outfield = ['LF', 'CF', 'RF'].includes(key);
    const speed = (outfield ? 6.7 : RUN_SPEED) * (0.9 + def / 500);
    const react = outfield ? 0.5 : REACT;
    for (let i = 0; i < pts.length; i += 2) {
      const p = pts[i];
      if (p.y > 2.6) continue; // 잡을 수 있는 높이
      if (p.t < 0.15) continue;
      const d = Math.hypot(p.x - f.x, p.z - f.z);
      const reach = Math.max(0, p.t - react) * speed + (outfield ? 0.8 : 1.1) + (key === 'P' ? -2.5 : 0);
      if (d <= reach) {
        if (!best || p.t < best.t) best = { key, t: p.t, x: p.x, z: p.z, y: p.y, idx: i, def };
        break;
      }
    }
  }

  const airCatch = best && (!firstBounce || best.t < firstBounce.t - 0.01);

  if (!decidedFair) {
    // 파울 지역: 플라이 포구는 파울플라이 아웃, 아니면 파울
    if (airCatch && maxH > 6 && Math.hypot(best.x, best.z) < 85) {
      return { type: 'foulout', fielderKey: best.key, catchPoint: best, label: '파울플라이' };
    }
    return { type: 'foul' };
  }

  if (airCatch) {
    const errChance = 0.005 + (75 - best.def) * 0.0002 + extraError;
    if (rng() < errChance) return { type: 'error', fielderKey: best.key, catchPoint: best };
    const dist = Math.hypot(best.x, best.z);
    const type = maxH < 7 ? 'lineout' : dist < 55 ? 'popout' : 'flyout';
    return { type, fielderKey: best.key, catchPoint: best, deep: dist > 72 };
  }

  if (best && Math.hypot(best.x, best.z) < 45) {
    // 내야 땅볼 처리: 1루 송구 vs 타자 주자
    const throwD = Math.hypot(BASES.first.x - best.x, BASES.first.z - best.z);
    const throwT = best.t + 0.55 + throwD / THROW_SPEED;
    const errChance = 0.012 + (75 - best.def) * 0.0003 + extraError;
    if (rng() < errChance) return { type: 'error', fielderKey: best.key, catchPoint: best };
    if (throwT < runnerTime || best.key === '1B') {
      const dpWindow = best.t < 1.25 && ['SS', '2B', 'P', '3B', '1B'].includes(best.key);
      return {
        type: 'groundout',
        fielderKey: best.key,
        catchPoint: best,
        doublePlay: !bunt && runners[0] && outs < 2 && dpWindow && rng() < 0.7,
        forceLead: runners[0] && outs < 2 && rng() < (bunt ? 0.2 : 0.3),
        bunt,
      };
    }
    return { type: 'single', fielderKey: best.key, catchPoint: best, infieldHit: true };
  }

  // 외야 안타: 공 회수 시점으로 루타 결정
  let retrieve = best;
  if (!retrieve) {
    // 굴러간 공을 가장 가까운 외야수가 회수
    const end = pts[pts.length - 1];
    let bk = 'CF', bt = Infinity;
    for (const k of ['LF', 'CF', 'RF']) {
      const f = FIELDERS[k];
      const d = Math.hypot(end.x - f.x, end.z - f.z);
      const tt = REACT + d / RUN_SPEED;
      if (tt < bt) { bt = tt; bk = k; }
    }
    retrieve = { key: bk, t: Math.max(bt, end.t), x: end.x, z: end.z, y: 0 };
  }
  const relayD = Math.hypot(retrieve.x - BASES.second.x, retrieve.z - BASES.second.z);
  const ballBack = retrieve.t + 0.6 + relayD / 30 + (relayD > 75 ? 0.6 : 0);
  const perBase = (3.75 - (batterSpeed - 50) * 0.01) / runBoost;
  const toSecond = runnerTime + perBase;
  const toThird = toSecond + perBase;
  let type = 'single';
  if (ballBack > toThird + 0.15) type = 'triple';
  else if (ballBack > toSecond + 0.5) type = 'double';
  const extraBase = rng() < (type === 'single' ? (landDist > 70 ? 0.45 : 0.2) : 0.45);
  return { type, fielderKey: retrieve.key, catchPoint: retrieve, extraBase, wallBall: !!hitFence };
}

// ---------- 투구 ----------
// 릴리스 포인트 → 홈플레이트 위 목표 지점, 구종별 변화
export function planPitch({ pitcher, pitchType, target, fatigue = 0, rng = Math.random, typeInfo }) {
  const ctl = (pitcher.control - fatigue * 25) / 100;
  const spread = 0.06 + (1 - ctl) * 0.2;
  const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;
  const final = { x: target.x + gauss() * spread, y: target.y + gauss() * spread };
  const kmh = pitcher.velocity * typeInfo.speed * (1 - fatigue * 0.04) * (0.985 + rng() * 0.03);
  const speed = kmh / 3.6;
  const side = pitcher.throws === 'L' ? -1 : 1;
  const release = { x: -0.55 * side, y: 1.85, z: -MOUND_DIST + 1.7 };
  const dist = -release.z;
  const time = dist / (speed * 0.93);
  return {
    pitchType, kmh: Math.round(kmh), time, release,
    final,
    breakX: typeInfo.breakX * side * (0.7 + pitcher.stuff / 200),
    breakY: typeInfo.breakY * (0.7 + pitcher.stuff / 200),
  };
}

// 투구 진행률 u(0~1) 에서의 공 위치. 변화는 후반에 커지도록 u^2
export function pitchPosition(p, u) {
  const { release: r, final: f } = p;
  const bend = u * u;
  // 직선 경로 + 중력 아치 + 변화
  const lx = r.x + (f.x - p.breakX - r.x) * u + p.breakX * bend;
  const ly = r.y + (f.y - p.breakY - r.y) * u + p.breakY * bend + Math.sin(u * Math.PI) * 0.18 * (p.time / 0.42);
  const lz = r.z + (0 - r.z) * u;
  return { x: lx, y: ly, z: lz };
}
