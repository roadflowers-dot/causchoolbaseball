// 야구 규칙 엔진 (순수 로직, 렌더링과 무관)
// - 볼카운트, 아웃, 주자 진루, 득점, 이닝 교대, 끝내기, 9회말 생략, 연장전(승부치기 주자)
// 원정팀(away)이 초(top) 공격, 홈팀(home)이 말(bottom) 공격.

export const REGULATION_INNINGS = 9;

export function createGameState({ away, home, extraInningRunner = true, maxInnings = null }) {
  return {
    teams: { away, home },
    inning: 1,
    half: 'top',
    outs: 0,
    balls: 0,
    strikes: 0,
    bases: [null, null, null], // 각 칸: { playerId, name } 주자 정보
    lineScore: { away: [0], home: [] },
    runs: { away: 0, home: 0 },
    hits: { away: 0, home: 0 },
    errors: { away: 0, home: 0 },
    battingIndex: { away: 0, home: 0 },
    pitcher: { away: away.pitchers[0], home: home.pitchers[0] },
    pitchCount: {},
    pstats: {}, // pitcherId -> { outs, h, r, bb, k, hr }
    stats: {}, // playerId -> { ab, h, hr, rbi, bb, so }
    gameOver: false,
    winner: null,
    log: [],
    options: { extraInningRunner, maxInnings },
  };
}

export const battingSide = (s) => (s.half === 'top' ? 'away' : 'home');
export const fieldingSide = (s) => (s.half === 'top' ? 'home' : 'away');

export function currentBatter(s) {
  const side = battingSide(s);
  const lineup = s.teams[side].lineup;
  return lineup[s.battingIndex[side] % lineup.length];
}

export function currentPitcher(s) {
  return s.pitcher[fieldingSide(s)];
}

function statOf(s, id) {
  if (!s.stats[id]) s.stats[id] = { ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, so: 0, r: 0 };
  return s.stats[id];
}

const runnerOf = (p) => ({ playerId: p.id, name: p.name });

// ---------- 결과 이벤트 ----------
// applyPitch(state, outcome)
// outcome.type:
//   'ball' | 'called_strike' | 'swinging_strike' | 'foul' | 'hbp' | 'in_play'
// in_play 일 때 outcome.result:
//   { type: 'single'|'double'|'triple'|'hr'|'groundout'|'flyout'|'lineout'|'popout'|'foulout'|'error',
//     doublePlay?: boolean, sacFly?: boolean, deep?: boolean, fielder?: string, extraBase?: boolean }
// 반환: { events: [...], scored: [runner...], description, inningOver, gameOver, basesBefore, basesAfter }

export function applyPitch(s, outcome) {
  if (s.gameOver) throw new Error('game is over');
  const pitcher = currentPitcher(s);
  s.pitchCount[pitcher.id] = (s.pitchCount[pitcher.id] || 0) + 1;
  const outsBefore = s.outs;

  const res = {
    events: [],
    scored: [],
    description: '',
    paEnded: false,
    inningOver: false,
    gameOver: false,
    basesBefore: s.bases.map((b) => b && { ...b }),
    batterResult: null,
  };

  switch (outcome.type) {
    case 'ball':
      s.balls++;
      res.description = `볼 (${s.balls}-${s.strikes})`;
      if (s.balls >= 4) walk(s, res, '볼넷');
      break;
    case 'called_strike':
    case 'swinging_strike':
      s.strikes++;
      res.description = `${outcome.type === 'called_strike' ? '스트라이크 (루킹)' : '헛스윙'} (${s.balls}-${s.strikes})`;
      if (s.strikes >= 3) strikeout(s, res, outcome.type === 'called_strike');
      break;
    case 'foul':
      // 2스트라이크 이후 번트 파울은 삼진, 일반 파울은 카운트 유지
      if (outcome.bunt && s.strikes >= 2) {
        s.strikes = 3;
        strikeout(s, res, false, '스리번트 파울 삼진');
        break;
      }
      if (s.strikes < 2) s.strikes++;
      res.description = `${outcome.bunt ? '번트 파울' : '파울'} (${s.balls}-${s.strikes})`;
      break;
    case 'hbp':
      walk(s, res, '몸에 맞는 공');
      break;
    case 'in_play':
      ballInPlay(s, res, outcome.result);
      break;
    default:
      throw new Error('unknown outcome ' + outcome.type);
  }

  res.basesAfter = s.bases.map((b) => b && { ...b });
  // 투수 기록 (실점은 현재 투수 책임으로 단순화)
  const ps = (s.pstats[pitcher.id] ||= { outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0 });
  ps.outs += Math.min(3, s.outs) - outsBefore;
  ps.r += res.scored.length;
  const br = res.batterResult;
  if (['1B', '2B', '3B', 'HR'].includes(br)) ps.h++;
  if (br === 'HR') ps.hr++;
  if (br === 'BB' || br === 'HBP') ps.bb++;
  if (br === 'K') ps.k++;
  s.log.push({ inning: s.inning, half: s.half, text: res.description });
  checkGameEnd(s, res);
  if (!s.gameOver && s.outs >= 3) endHalfInning(s, res);
  return res;
}

function addRuns(s, res, runners, batter, { rbi = true } = {}) {
  if (!runners.length) return;
  const side = battingSide(s);
  const n = runners.length;
  s.runs[side] += n;
  const ls = s.lineScore[side];
  ls[ls.length - 1] += n;
  for (const r of runners) statOf(s, r.playerId).r++;
  if (rbi && batter) statOf(s, batter.id).rbi += n;
  res.scored.push(...runners);
}

function endPA(s, res) {
  res.paEnded = true;
  s.balls = 0;
  s.strikes = 0;
  const side = battingSide(s);
  s.battingIndex[side] = (s.battingIndex[side] + 1) % s.teams[side].lineup.length;
}

// 볼넷/사구: 밀어내기(포스) 진루만
function walk(s, res, label) {
  const batter = currentBatter(s);
  const st = statOf(s, batter.id);
  if (label === '볼넷') st.bb++;
  const b = s.bases;
  const scored = [];
  if (b[0]) {
    if (b[1]) {
      if (b[2]) scored.push(b[2]);
      b[2] = b[1];
    }
    b[1] = b[0];
  }
  b[0] = runnerOf(batter);
  addRuns(s, res, scored, batter);
  res.description = `${batter.name} ${label}${scored.length ? ' (밀어내기 득점)' : ''}`;
  res.batterResult = label === '볼넷' ? 'BB' : 'HBP';
  endPA(s, res);
}

function strikeout(s, res, looking, label) {
  const batter = currentBatter(s);
  const st = statOf(s, batter.id);
  st.ab++;
  st.so++;
  s.outs++;
  res.description = `${batter.name} ${label || (looking ? '루킹 삼진' : '헛스윙 삼진')}`;
  res.batterResult = 'K';
  endPA(s, res);
}

function ballInPlay(s, res, r) {
  const batter = currentBatter(s);
  const st = statOf(s, batter.id);
  const side = battingSide(s);
  const b = s.bases;
  const name = batter.name;
  const scored = [];

  const isHit = ['single', 'double', 'triple', 'hr'].includes(r.type);
  st.ab++;
  if (isHit) {
    st.h++;
    s.hits[side]++;
  }

  switch (r.type) {
    case 'single': {
      // 3루, 2루 주자 득점. 1루 주자는 2루(장타성이면 3루)
      if (b[2]) scored.push(b[2]);
      if (b[1]) scored.push(b[1]);
      const first = b[0];
      b[2] = null;
      b[1] = null;
      if (first) {
        if (r.extraBase) b[2] = first;
        else b[1] = first;
      }
      b[0] = runnerOf(batter);
      res.description = `${name} 안타!`;
      res.batterResult = '1B';
      break;
    }
    case 'double': {
      if (b[2]) scored.push(b[2]);
      if (b[1]) scored.push(b[1]);
      const first = b[0];
      b[0] = null;
      b[1] = runnerOf(batter);
      b[2] = null;
      if (first) {
        if (r.extraBase) scored.push(first);
        else b[2] = first;
      }
      res.description = `${name} 2루타!`;
      res.batterResult = '2B';
      break;
    }
    case 'triple': {
      for (const x of b) if (x) scored.push(x);
      s.bases = [null, null, runnerOf(batter)];
      res.description = `${name} 3루타!`;
      res.batterResult = '3B';
      break;
    }
    case 'hr': {
      for (const x of b) if (x) scored.push(x);
      scored.push(runnerOf(batter));
      s.bases = [null, null, null];
      st.hr++;
      res.description =
        scored.length === 4 ? `${name} 만루 홈런!!!` : `${name} ${scored.length}점 홈런!`;
      res.batterResult = 'HR';
      break;
    }
    case 'error': {
      // 실책: 타자 1루, 주자 모두 한 베이스 진루 (타점 없음)
      s.errors[fieldingSide(s)]++;
      if (b[2]) scored.push(b[2]);
      b[2] = b[1];
      b[1] = b[0];
      b[0] = runnerOf(batter);
      res.description = `${name} 실책으로 출루 (${r.fielder || '야수'})`;
      res.batterResult = 'E';
      addRuns(s, res, scored, batter, { rbi: false });
      endPA(s, res);
      return;
    }
    case 'groundout': {
      const canDP = b[0] && s.outs < 2;
      if (canDP && r.doublePlay) {
        // 6-4-3 병살: 1루 주자 + 타자 아웃, 나머지 주자 한 베이스 진루(2아웃 전이면 3루 주자 득점)
        s.outs += 2;
        b[0] = null;
        if (s.outs < 3) {
          if (b[2]) scored.push(b[2]);
          b[2] = b[1];
          b[1] = null;
        }
        res.description = `${name} 병살타`;
        res.batterResult = 'GIDP';
      } else if (b[0] && s.outs < 2 && r.forceLead) {
        // 선행주자 포스아웃(야수선택), 타자는 1루
        s.outs++;
        // 1루 주자 2루에서 포스아웃. 앞 주자들은 포스 상태일 때만 진루, 아니면 귀루
        if (b[1]) {
          if (b[2]) scored.push(b[2]);
          b[2] = b[1];
        }
        b[1] = null;
        b[0] = runnerOf(batter);
        res.description = `${name} 야수선택 (선행주자 아웃)`;
        res.batterResult = 'FC';
      } else {
        const hadRunners = b.some(Boolean);
        s.outs++;
        if (s.outs < 3) {
          // 진루타: 주자 한 베이스씩 진루, 3루 주자 득점
          if (b[2]) scored.push(b[2]);
          b[2] = b[1];
          b[1] = b[0];
          b[0] = null;
        }
        if (r.bunt && hadRunners && s.outs < 3) {
          // 희생번트: 타수 제외
          st.ab--;
          res.description = `${name} 희생번트`;
          res.batterResult = 'SAC';
        } else {
          res.description = `${name} ${r.bunt ? '번트 아웃' : '땅볼 아웃'}${r.fielder ? ` (${r.fielder})` : ''}`;
          res.batterResult = 'GO';
        }
      }
      break;
    }
    case 'flyout':
    case 'lineout':
    case 'popout':
    case 'foulout': {
      s.outs++;
      const label = { flyout: '플라이 아웃', lineout: '라인드라이브 아웃', popout: '내야 플라이 아웃', foulout: '파울 플라이 아웃' }[r.type];
      res.description = `${name} ${label}${r.fielder ? ` (${r.fielder})` : ''}`;
      res.batterResult = 'FO';
      if (s.outs < 3 && r.type === 'flyout' && r.deep) {
        // 태그업: 3루 주자 홈인(희생플라이), 2루 주자 3루 진루
        if (b[2]) {
          scored.push(b[2]);
          b[2] = null;
          st.ab--; // 희생플라이는 타수 제외
          res.description = `${name} 희생플라이`;
          res.batterResult = 'SF';
        }
        if (b[1] && !b[2]) {
          b[2] = b[1];
          b[1] = null;
        }
      }
      break;
    }
    default:
      throw new Error('unknown in-play result ' + r.type);
  }

  addRuns(s, res, scored, batter);
  endPA(s, res);
}

function checkGameEnd(s, res) {
  // 9회 이후 말 공격 중 홈팀이 앞서면 즉시 끝내기
  if (s.half === 'bottom' && s.inning >= REGULATION_INNINGS && s.runs.home > s.runs.away) {
    finish(s, res, 'home', true);
  }
}

function finish(s, res, winner, walkoff = false) {
  s.gameOver = true;
  s.winner = winner;
  res.gameOver = true;
  res.walkoff = walkoff;
}

function endHalfInning(s, res) {
  res.inningOver = true;
  s.outs = 0;
  s.balls = 0;
  s.strikes = 0;
  s.bases = [null, null, null];

  if (s.half === 'top') {
    // 9회 이후 초 종료 시 홈팀이 앞서 있으면 말 공격 없이 종료
    if (s.inning >= REGULATION_INNINGS && s.runs.home > s.runs.away) {
      s.lineScore.home.push(null); // 'X'
      finish(s, res, 'home');
      return;
    }
    s.half = 'bottom';
    s.lineScore.home.push(0);
  } else {
    if (s.inning >= REGULATION_INNINGS && s.runs.home !== s.runs.away) {
      finish(s, res, s.runs.home > s.runs.away ? 'home' : 'away');
      return;
    }
    if (s.options.maxInnings && s.inning >= s.options.maxInnings) {
      finish(s, res, 'tie');
      return;
    }
    s.half = 'top';
    s.inning++;
    s.lineScore.away.push(0);
  }

  // 연장전 승부치기: 직전 타순 타자를 2루에
  if (s.inning > REGULATION_INNINGS && s.options.extraInningRunner) {
    const side = battingSide(s);
    const lineup = s.teams[side].lineup;
    const prev = lineup[(s.battingIndex[side] + lineup.length - 1) % lineup.length];
    s.bases[1] = runnerOf(prev);
    res.ghostRunner = true;
  }
}

export function changePitcher(s, side, pitcher) {
  s.pitcher[side] = pitcher;
  s.log.push({ inning: s.inning, half: s.half, text: `투수 교체: ${pitcher.name}` });
}

export function inningLabel(s) {
  return `${s.inning}회${s.half === 'top' ? '초' : '말'}`;
}
