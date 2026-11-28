import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameState, applyPitch, currentBatter } from '../src/game/rules.js';
import { buildTeam, resolveTeam } from '../src/data/teams.js';
import { GameEngine } from '../src/game/engine.js';

const teams = () => ({ away: resolveTeam(buildTeam('hawks')), home: resolveTeam(buildTeam('foxes')) });
const P = (type, result) => (result ? { type: 'in_play', result } : { type });

test('4볼 볼넷, 3스트라이크 삼진', () => {
  const s = createGameState(teams());
  for (let i = 0; i < 4; i++) applyPitch(s, P('ball'));
  assert.equal(s.bases[0]?.playerId, s.teams.away.lineup[0].id);
  assert.equal(s.balls, 0);
  for (let i = 0; i < 3; i++) applyPitch(s, P('called_strike'));
  assert.equal(s.outs, 1);
});

test('2스트라이크 이후 파울은 카운트 유지', () => {
  const s = createGameState(teams());
  applyPitch(s, P('foul')); applyPitch(s, P('foul')); applyPitch(s, P('foul'));
  assert.equal(s.strikes, 2);
  assert.equal(s.outs, 0);
});

test('만루 밀어내기 볼넷은 1점', () => {
  const s = createGameState(teams());
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) applyPitch(s, P('ball'));
  assert.equal(s.runs.away, 1);
  assert.ok(s.bases.every(Boolean));
});

test('만루 홈런 4점, 주자 비움', () => {
  const s = createGameState(teams());
  for (let k = 0; k < 3; k++) applyPitch(s, P('hbp'));
  applyPitch(s, P('in_play', { type: 'hr' }));
  assert.equal(s.runs.away, 4);
  assert.deepEqual(s.bases, [null, null, null]);
});

test('병살타 2아웃, 3아웃이면 공수교대', () => {
  const s = createGameState(teams());
  applyPitch(s, P('hbp'));
  applyPitch(s, P('in_play', { type: 'groundout', doublePlay: true }));
  assert.equal(s.outs, 2);
  applyPitch(s, P('in_play', { type: 'flyout' }));
  assert.equal(s.half, 'bottom');
  assert.equal(s.outs, 0);
});

test('희생플라이: 3루 주자 득점, 타수 미포함', () => {
  const s = createGameState(teams());
  applyPitch(s, P('in_play', { type: 'triple' }));
  const b = currentBatter(s);
  applyPitch(s, P('in_play', { type: 'flyout', deep: true }));
  assert.equal(s.runs.away, 1);
  assert.equal(s.stats[b.id].ab, 0);
  assert.equal(s.stats[b.id].rbi, 1);
});

test('2아웃 땅볼 이닝 종료 시 득점 없음', () => {
  const s = createGameState(teams());
  applyPitch(s, P('in_play', { type: 'triple' }));
  applyPitch(s, P('in_play', { type: 'popout' }));
  applyPitch(s, P('in_play', { type: 'popout' }));
  applyPitch(s, P('in_play', { type: 'groundout' }));
  assert.equal(s.runs.away, 0);
  assert.equal(s.half, 'bottom');
});

const threeOuts = (s) => { for (let i = 0; i < 3; i++) applyPitch(s, P('in_play', { type: 'popout' })); };

test('9회초 종료 시 홈팀 리드면 9회말 생략', () => {
  const s = createGameState(teams());
  threeOuts(s);
  applyPitch(s, P('in_play', { type: 'hr' }));
  threeOuts(s);
  for (let i = 2; i <= 8; i++) { threeOuts(s); threeOuts(s); }
  threeOuts(s); // 9회초
  assert.equal(s.gameOver, true);
  assert.equal(s.winner, 'home');
  assert.equal(s.lineScore.home[8], null);
});

test('9회말 끝내기, 연장 승부치기 주자', () => {
  const s = createGameState(teams());
  for (let i = 1; i <= 9; i++) { threeOuts(s); threeOuts(s); }
  assert.equal(s.inning, 10);
  assert.ok(s.bases[1], '10회초 2루 주자');
  threeOuts(s);
  assert.ok(s.bases[1], '10회말 2루 주자');
  applyPitch(s, P('in_play', { type: 'single' }));
  assert.equal(s.gameOver, true);
  assert.equal(s.winner, 'home');
});

test('AI 시뮬레이션 200경기: 정상 종료 + 현실적 득점', () => {
  let runs = 0, ks = 0, pa = 0, bb = 0, hr = 0, hits = 0, pitches = 0;
  for (let g = 0; g < 200; g++) {
    const e = new GameEngine({ ...teams(), userSide: null });
    let n = 0;
    while (!e.state.gameOver && n++ < 2000) {
      e.maybeAutoChangePitcher();
      const r = e.autoPitch();
      pitches++;
      if (r.result.paEnded) {
        pa++;
        if (r.result.batterResult === 'K') ks++;
        if (r.result.batterResult === 'BB') bb++;
        if (r.result.batterResult === 'HR') hr++;
        if (['1B', '2B', '3B', 'HR'].includes(r.result.batterResult)) hits++;
      }
    }
    assert.ok(e.state.gameOver);
    runs += e.state.runs.away + e.state.runs.home;
  }
  const stat = { runsPerTeam: runs / 400, K: ks / pa, BB: bb / pa, HR: hr / pa, H: hits / pa, pitchPerPA: pitches / pa };
  console.log(stat);
  assert.ok(stat.runsPerTeam > 1.5 && stat.runsPerTeam < 9, 'runs ' + stat.runsPerTeam);
});

test('2스트라이크 이후 번트 파울은 삼진', () => {
  const s = createGameState(teams());
  applyPitch(s, { type: 'foul', bunt: true });
  applyPitch(s, { type: 'foul', bunt: true });
  assert.equal(s.strikes, 2);
  const r = applyPitch(s, { type: 'foul', bunt: true });
  assert.equal(s.outs, 1);
  assert.equal(r.batterResult, 'K');
});

test('희생번트: 주자 진루, 타자 아웃, 타수 제외', () => {
  const s = createGameState(teams());
  applyPitch(s, P('hbp'));
  const b = currentBatter(s);
  const r = applyPitch(s, P('in_play', { type: 'groundout', bunt: true }));
  assert.equal(r.batterResult, 'SAC');
  assert.equal(s.outs, 1);
  assert.ok(s.bases[1] && !s.bases[0]);
  assert.equal(s.stats[b.id].ab, 0);
});

test('투수 기록: 아웃/삼진/실점 집계', () => {
  const s = createGameState(teams());
  const p = s.pitcher.home;
  for (let i = 0; i < 3; i++) applyPitch(s, P('called_strike'));
  applyPitch(s, P('in_play', { type: 'hr' }));
  applyPitch(s, P('in_play', { type: 'groundout', doublePlay: false }));
  const ps = s.pstats[p.id];
  assert.equal(ps.k, 1);
  assert.equal(ps.outs, 2);
  assert.equal(ps.r, 1);
  assert.equal(ps.hr, 1);
});

test('경기 기록: 내 팀 타자/투수 기록 포함, 아웃카운트 = 이닝', async () => {
  const { gameRecord } = await import('../src/game/record.js');
  const e = new GameEngine({ ...teams(), userSide: 'home' });
  while (!e.state.gameOver) { e.maybeAutoChangePitcher(); e.autoPitch(); }
  const r = gameRecord(e.state, 'home');
  assert.ok(['W', 'L', 'T'].includes(r.result));
  assert.equal(r.myRuns, e.state.runs.home);
  const outs = r.pitching.reduce((a, p) => a + p.outs, 0);
  // 홈팀 투수 아웃 수 = 원정팀 공격 이닝 x 3 (끝내기 없음)
  assert.equal(outs, e.state.lineScore.away.length * 3);
  const ab = r.batting.reduce((a, b) => a + b.h, 0);
  assert.equal(ab, e.state.hits.home);
  JSON.stringify(r); // 직렬화 가능
});
