// 타격 접촉 모델 + AI 의사결정
import { ZONE, isStrike } from './physics.js';
import { PITCH_TYPES } from '../data/teams.js';

export const TIMING_WINDOW = 0.13; // ±초, 이 안에서만 컨택 가능

// swing: { dt: 스윙시점 - 이상적시점(초, 음수=빠름), aim: {x,y} 배트 조준 위치 }
// 반환: { contact:false } | { contact:true, foul?:bool, v0, launch, spray }
export function swingResult({ pitch, swing, batter, pitcher, rng = Math.random }) {
  const ball = pitch.final;
  const dx = ball.x - swing.aim.x;
  const dy = ball.y - swing.aim.y;
  const pciR = 0.11 + batter.contact / 900; // 조준 원 반경
  const dist = Math.hypot(dx, dy);
  const stuff = (pitcher.stuff - 50) / 300;
  const timeErr = Math.abs(swing.dt) / TIMING_WINDOW;

  if (timeErr > 1 || dist > pciR * 1.25) return { contact: false };
  // 컨택 확률: 정확할수록 ↑, 구위가 좋을수록 ↓
  const quality = (1 - timeErr * 0.7) * (1 - Math.min(1, dist / (pciR * 1.25)) * 0.75);
  const pContact = Math.min(0.98, 0.52 + quality * 0.6 - stuff);
  if (rng() > pContact) return { contact: false };

  // 배트 중심에서의 상하 차이 → 발사각 (공이 위쪽에 맞으면 땅볼)
  const side = batter.bats === 'L' ? -1 : 1;
  let launch = 11 + (-dy / pciR) * 34 + (rng() - 0.5) * 30;
  // 타이밍 빠름 → 당겨침, 늦음 → 밀어침 (우타자 당김 = 좌측 = 음수 스프레이)
  let spray = side * (swing.dt / TIMING_WINDOW) * 0.9 + (rng() - 0.5) * 0.35;
  const sweet = Math.max(0, 1 - Math.hypot(dy / pciR, timeErr * 0.9));
  let v0 = 22 + (batter.power / 100) * 16 + sweet * 13.5 + (rng() - 0.5) * 5;
  if (sweet < 0.25) v0 *= 0.8; // 빗맞음
  // 빗맞은 타구는 파울이 되기 쉬움
  if (timeErr > 0.75 && rng() < 0.6) spray = Math.sign(spray || 1) * (0.85 + rng() * 0.7);
  if (Math.abs(dy) > pciR * 0.85 && rng() < 0.5) { launch = dy > 0 ? -25 : 70; v0 *= 0.7; }
  launch = Math.max(-30, Math.min(80, launch));
  // 파울: 타이밍/조준이 어긋날수록 확률 ↑ (실제 컨택의 약 40~50%)
  const pFoul = 0.24 + timeErr * 0.35 + Math.min(1, dist / pciR) * 0.2;
  if (rng() < pFoul) {
    const backward = rng() < 0.35;
    return {
      contact: true, foul: true,
      v0: v0 * (0.5 + rng() * 0.4),
      launch: backward ? 35 + rng() * 40 : launch,
      spray: backward ? (rng() < 0.5 ? -1 : 1) * (2.0 + rng() * 0.9) : Math.sign(spray || (rng() - 0.5)) * (0.9 + rng() * 0.5),
    };
  }
  spray = Math.max(-0.76, Math.min(0.76, spray));
  return { contact: true, v0, launch, spray };
}

// ---------- AI 타자 ----------
export function aiSwing({ pitch, batter, count, rng = Math.random }) {
  const strike = isStrike(pitch.final.x, pitch.final.y);
  const eye = batter.eye / 100;
  let pSwing;
  if (strike) {
    pSwing = 0.52 + eye * 0.15 + (count.strikes === 2 ? 0.2 : 0) - (count.balls === 3 && count.strikes === 0 ? 0.4 : 0);
  } else {
    const far = Math.max(Math.abs(pitch.final.x) - ZONE.halfWidth, ZONE.bottom - pitch.final.y, pitch.final.y - ZONE.top, 0);
    pSwing = Math.max(0.02, 0.4 - eye * 0.3 - far * 2.0 + (count.strikes === 2 ? 0.12 : 0));
  }
  if (rng() > pSwing) return null;
  const skill = (batter.contact / 100) * 0.7 + 0.3;
  const dt = ((rng() + rng() - 1) * TIMING_WINDOW * 1.25) / (0.6 + skill);
  const aimErr = (0.16 / (0.6 + skill)) * 0.9;
  return {
    dt,
    aim: { x: pitch.final.x + (rng() - 0.5) * 2 * aimErr, y: pitch.final.y + (rng() - 0.5) * 2 * aimErr },
  };
}

// ---------- AI 투수 ----------
export function aiPitchChoice({ pitcher, count, rng = Math.random }) {
  const reps = pitcher.repertoire;
  let type = reps[0];
  const r = rng();
  if (count.balls >= 3 && count.strikes < 2) type = r < 0.75 ? 'FF' : reps[1];
  else if (count.strikes === 2) type = r < 0.3 ? 'FF' : reps[1 + Math.floor(rng() * (reps.length - 1))];
  else type = r < 0.5 ? 'FF' : reps[1 + Math.floor(rng() * (reps.length - 1))];
  if (!reps.includes(type)) type = reps[0];
  // 목표 위치: 볼넷 위기면 가운데, 유리하면 유인구
  const hw = ZONE.halfWidth, mid = (ZONE.bottom + ZONE.top) / 2, hh = (ZONE.top - ZONE.bottom) / 2;
  let ax = 1.2 + rng() * 0.35, ay = 1.15 + rng() * 0.3;
  if (count.balls === 3) { ax = 1.05; ay = 1.0; }
  if (count.strikes === 2 && count.balls < 2) { ax = 1.6; ay = 1.5; }
  const info = PITCH_TYPES[type];
  const target = {
    x: (rng() * 2 - 1) * hw * ax,
    y: mid + (rng() * 2 - 1) * hh * ay + (info.breakY < -0.2 ? -0.06 : 0),
  };
  return { type, target };
}
