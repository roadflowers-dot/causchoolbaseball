// 중계 멘트 생성 (자막 + 음성)
import { battingSide, fieldingSide, currentBatter, currentPitcher } from './rules.js';
import { sprayOf } from './physics.js';
import { POS_KO } from '../data/teams.js';

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 타구 방향 (스프레이 각도 → 좌측/좌중간/중앙/우중간/우측)
export function direction(flight) {
  const p = flight.landing || flight.pts[flight.pts.length - 1];
  const th = sprayOf(p.x, p.z);
  if (th < -0.5) return '좌측';
  if (th < -0.17) return '좌중간';
  if (th <= 0.17) return '가운데';
  if (th <= 0.5) return '우중간';
  return '우측';
}

export function distanceOf(flight) {
  const p = flight.hitFence?.over ? flight.pts[flight.pts.length - 1] : flight.landing || flight.pts[flight.pts.length - 1];
  return Math.round(Math.hypot(p.x, p.z));
}

// 타석 시작
export function paStart(s) {
  const side = battingSide(s);
  const team = s.teams[side];
  const b = currentBatter(s);
  const order = (s.battingIndex[side] % team.lineup.length) + 1;
  const st = s.stats[b.id];
  const today = st && st.ab + st.bb > 0 ? ` 오늘 ${st.ab}타수 ${st.h}안타${st.hr ? `, 홈런 ${st.hr}개` : ''}입니다.` : '';
  const leadoff = s.outs === 0 && isFirstOfHalf(s);
  if (leadoff) return `${s.inning}회${s.half === 'top' ? '초' : '말'} ${team.name}의 공격, 선두 타자는 ${order}번 ${b.name} 선수입니다.${today}`;
  const runners = s.bases.filter(Boolean).length;
  const sit = runners === 3 ? '만루 찬스! ' : s.bases[1] || s.bases[2] ? '득점권 찬스, ' : '';
  return `${sit}${order}번 타자 ${POS_KO[b.pos] || ''} ${b.name}.${today}`;
}

function isFirstOfHalf(s) {
  const last = s.log[s.log.length - 1];
  return !last || last.half !== s.half || last.inning !== s.inning;
}

// 투구 결과 (타석이 끝나지 않은 경우)
export function pitchCall(outcome, s) {
  switch (outcome.type) {
    case 'ball': return pick([`볼, ${s.balls}볼 ${s.strikes}스트라이크.`, '빠졌습니다, 볼.', '볼입니다.']);
    case 'called_strike': return pick(['스트라이크! 꽉 찼습니다.', '그대로 들어온 스트라이크.', '루킹 스트라이크.']);
    case 'swinging_strike': return outcome.bunt ? '번트 대지 못합니다.' : pick(['헛스윙!', '방망이가 허공을 가릅니다.', '헛스윙, 공이 좋았습니다.']);
    case 'foul': return outcome.bunt ? '번트 파울.' : pick(['파울.', '뒤로 빠지는 파울.', '커트해 냅니다, 파울.']);
    default: return '';
  }
}

// 타석 결과
export function paResult(result, judged, s, before) {
  const name = result.description.split(' ')[0];
  const br = result.batterResult;
  const fl = judged?.flight;
  const dir = fl ? direction(fl) : '';
  const runs = result.scored.length;
  const scoreLine = runs ? ` ${runs}점 득점! 스코어 ${s.teams.away.name} ${s.runs.away}, ${s.teams.home.name} ${s.runs.home}.` : '';
  const fielder = judged?.batted?.fielderKey ? POS_KO[judged.batted.fielderKey] || '' : '';
  switch (br) {
    case 'HR': {
      const d = fl ? distanceOf(fl) : 0;
      const kind = runs === 4 ? '만루 홈런' : runs > 1 ? `${runs}점 홈런` : '솔로 홈런';
      return `${dir} 담장, 넘어갑니다! ${name}의 ${kind}! 비거리 ${d}미터.${scoreLine}`;
    }
    case '3B': return `${dir}을 가르는 타구! 3루까지! ${name} 3루타!${scoreLine}`;
    case '2B': return `${dir} 깊숙한 타구, ${name} 2루타!${scoreLine}`;
    case '1B': return judged?.batted?.infieldHit ? `${name}, 빠른 발로 내야안타!${scoreLine}` : `${dir} 안타, ${name}.${scoreLine}`;
    case 'BB': return `볼넷, ${name} 걸어서 나갑니다.${scoreLine}`;
    case 'HBP': return `몸에 맞는 공, ${name} 1루로 나갑니다.${scoreLine}`;
    case 'E': return `아, 수비 실책! ${name} 살아나갑니다.${scoreLine}`;
    case 'K': return pick([`삼진! ${currentPitcherName(s)} 투수가 잡아냅니다.`, `${name} 삼진으로 물러납니다.`, '삼진 아웃!']);
    case 'GIDP': return `${fielder} 땅볼, 병살타! 한 번에 두 개의 아웃.`;
    case 'SAC': return `희생번트 성공, 주자 진루합니다.${scoreLine}`;
    case 'SF': return `${dir} 희생플라이, 3루 주자 들어옵니다!${scoreLine}`;
    case 'FC': return `야수선택, 선행 주자를 잡아냅니다.`;
    case 'GO': return `${fielder} 앞 땅볼, 아웃.${scoreLine}`;
    case 'FO': {
      const deep = fl && distanceOf(fl) > 90;
      return deep ? `${dir} 큰 타구! 잡혔습니다, ${fielder}가 담장 앞에서 잡아냅니다.` : `${fielder} 플라이 아웃.`;
    }
    default: return result.description;
  }
}

function currentPitcherName(s) {
  // 결과 적용 후에도 같은 이닝이면 투수는 동일
  return currentPitcher(s).name;
}

export function inningChange(s, prevLabel) {
  const fs = fieldingSide(s);
  return `${prevLabel} 종료. 스코어 ${s.teams.away.name} ${s.runs.away} 대 ${s.teams.home.name} ${s.runs.home}. 이제 ${s.inning}회${s.half === 'top' ? '초' : '말'}, ${s.teams[fs].name}의 수비입니다.`;
}

export function gameEnd(s) {
  if (s.winner === 'tie') return `경기 종료, ${s.runs.away} 대 ${s.runs.home} 무승부입니다.`;
  const w = s.teams[s.winner];
  return `경기 종료! ${w.city} ${w.name}가 ${Math.max(s.runs.away, s.runs.home)} 대 ${Math.min(s.runs.away, s.runs.home)}로 승리합니다.`;
}
