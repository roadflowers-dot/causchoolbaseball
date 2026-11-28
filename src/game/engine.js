// 투구 1개 단위로 경기 진행을 담당 (렌더링과 독립 → 헤드리스 시뮬레이션 가능)
import { PITCH_TYPES } from '../data/teams.js';
import { applyPitch, createGameState, currentBatter, currentPitcher, battingSide, fieldingSide, changePitcher } from './rules.js';
import { planPitch, isStrike, simulateFlight, resolveBattedBall, ZONE } from './physics.js';
import { swingResult, aiSwing, aiPitchChoice, buntResult } from './batting.js';

// 사용자 팀 공격 보정값
export const USER_OFFENSE = { extraError: 0.1, runBoost: 1.15 };

export class GameEngine {
  constructor({ away, home, userSide = 'home', rng = Math.random, options = {} }) {
    this.state = createGameState({ away, home, ...options });
    this.userSide = userSide; // 'home' | 'away' | null(관전)
    this.rng = rng;
    this.usedPitchers = new Set([away.pitchers[0].id, home.pitchers[0].id]);
  }

  get userBatting() { return this.userSide === battingSide(this.state); }
  get userPitching() { return this.userSide === fieldingSide(this.state); }

  fatigue(p = currentPitcher(this.state)) {
    const n = this.state.pitchCount[p.id] || 0;
    return Math.max(0, Math.min(1, (n - p.stamina * 0.8) / (p.stamina * 0.5)));
  }

  // 반이닝 시작 시 AI 팀의 투수 교체 판단
  maybeAutoChangePitcher() {
    const s = this.state;
    const side = fieldingSide(s);
    if (side === this.userSide) return null;
    const p = currentPitcher(s);
    const n = s.pitchCount[p.id] || 0;
    if (n < p.stamina) return null;
    return this.bringInReliever(side);
  }

  bringInReliever(side, pitcherId = null) {
    const s = this.state;
    const pool = s.teams[side].pitchers.filter((p) => !this.usedPitchers.has(p.id));
    const next = pitcherId ? pool.find((p) => p.id === pitcherId) : pool[0];
    if (!next) return null;
    this.usedPitchers.add(next.id);
    changePitcher(s, side, next);
    return next;
  }

  // 투구 계획 (user 입력 또는 AI)
  planPitch(choice) {
    const s = this.state;
    const pitcher = currentPitcher(s);
    const c = choice || aiPitchChoice({ pitcher, count: { balls: s.balls, strikes: s.strikes }, rng: this.rng });
    return planPitch({ pitcher, pitchType: c.type, target: c.target, fatigue: this.fatigue(pitcher), rng: this.rng, typeInfo: PITCH_TYPES[c.type] });
  }

  aiSwing(pitch) {
    const s = this.state;
    return aiSwing({ pitch, batter: currentBatter(s), count: { balls: s.balls, strikes: s.strikes }, situation: { outs: s.outs, bases: s.bases }, rng: this.rng });
  }

  // 투구 결과 판정 (아직 상태 변경 안 함)
  judge(pitch, swing) {
    const s = this.state;
    const batter = currentBatter(s);
    const pitcher = currentPitcher(s);
    const { x, y } = pitch.final;
    // 몸에 맞는 공: 타자 몸쪽으로 크게 빠진 공
    const side = batter.bats === 'L' ? 1 : -1; // 우타자는 포수 시점 왼쪽(-x)에 선다
    if (!swing && x * side > ZONE.halfWidth + 0.18 && y > 0.4 && y < 1.7) {
      return { outcome: { type: 'hbp' } };
    }
    if (!swing) return { outcome: { type: isStrike(x, y) ? 'called_strike' : 'ball' } };
    const sw = swing.bunt
      ? buntResult({ pitch, batter, rng: this.rng })
      : swingResult({ pitch, swing, batter, pitcher, rng: this.rng });
    if (!sw.contact) return { outcome: { type: 'swinging_strike', bunt: !!swing.bunt }, swing: sw };
    const flight = simulateFlight(sw.v0, sw.launch, sw.spray);
    const defense = {};
    const fteam = s.teams[fieldingSide(s)];
    for (const p of fteam.lineup) defense[p.pos] = p.defense;
    defense.P = pitcher.defense;
    const bb = resolveBattedBall(flight, {
      batterSpeed: batter.speed,
      defense,
      runners: s.bases.map(Boolean),
      outs: s.outs,
      rng: this.rng,
      bunt: !!sw.bunt,
      // 내 팀 공격 보정: 상대 수비 포구 실수 +10%, 주자 속도 +15%
      extraError: this.userBatting ? USER_OFFENSE.extraError : 0,
      runBoost: this.userBatting ? USER_OFFENSE.runBoost : 1,
    });
    if (bb.type === 'foul') return { outcome: { type: 'foul', bunt: !!sw.bunt }, swing: sw, flight, batted: bb };
    return {
      outcome: {
        type: 'in_play',
        result: { ...bb, fielder: bb.fielderKey ? fieldName(bb.fielderKey) : undefined },
      },
      swing: sw,
      flight,
      batted: bb,
    };
  }

  apply(judged) {
    return applyPitch(this.state, judged.outcome);
  }

  // 헤드리스: AI vs AI 로 투구 하나 진행
  autoPitch() {
    const pitch = this.planPitch();
    const swing = this.aiSwing(pitch);
    const j = this.judge(pitch, swing);
    return { pitch, swing, judged: j, result: this.apply(j) };
  }
}

const FIELD_KO = { P: '투수', C: '포수', '1B': '1루수', '2B': '2루수', '3B': '3루수', SS: '유격수', LF: '좌익수', CF: '중견수', RF: '우익수' };
export const fieldName = (k) => FIELD_KO[k] || k;
