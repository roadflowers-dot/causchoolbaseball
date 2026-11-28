// 기본 팀/선수 데이터 (모든 이름은 가상)

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
const GIVEN = ['민준', '서준', '도윤', '예준', '시우', '하준', '주원', '지호', '지후', '준우', '현우', '도현', '건우', '우진', '선우', '서진', '민재', '현준', '연우', '유준', '정우', '승우', '승현', '시윤', '준혁', '은우', '지환', '승민', '지우', '유찬', '태윤', '재원', '한결', '동하', '태민'];

export const POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
export const POS_KO = { P: '투수', C: '포수', '1B': '1루수', '2B': '2루수', '3B': '3루수', SS: '유격수', LF: '좌익수', CF: '중견수', RF: '우익수', DH: '지명타자' };

// speed: 포심 대비 구속 비율, breakX: 우투 기준 수평 변화(+는 우타자 몸쪽 방향), breakY: 수직 변화(-는 떨어짐)
export const PITCH_TYPES = {
  FF: { name: '포심', speed: 1.0, breakX: 0.02, breakY: 0.05, color: '#ff5a5a' },
  SI: { name: '투심', speed: 0.96, breakX: 0.16, breakY: -0.12, color: '#c58bff' },
  CT: { name: '커터', speed: 0.95, breakX: -0.09, breakY: -0.02, color: '#ff9f43' },
  SL: { name: '슬라이더', speed: 0.9, breakX: -0.22, breakY: -0.08, color: '#ffd24a' },
  SW: { name: '스위퍼', speed: 0.87, breakX: -0.36, breakY: -0.04, color: '#f8e16c' },
  CB: { name: '커브', speed: 0.8, breakX: -0.1, breakY: -0.34, color: '#5ab0ff' },
  CH: { name: '체인지업', speed: 0.86, breakX: 0.12, breakY: -0.18, color: '#6fe08b' },
  FS: { name: '포크볼', speed: 0.87, breakX: 0.03, breakY: -0.36, color: '#2ee6c8' },
};

export const TEAM_PRESETS = [
  {
    id: 'hawks', city: '서울', name: '블루호크스', abbr: 'SBH',
    uniform: { primary: '#1b3f8b', secondary: '#f2c14e', pants: '#f4f4f0', helmet: '#13295c', jersey: '#f4f4f0', pinstripe: false },
  },
  {
    id: 'foxes', city: '부산', name: '레드폭스', abbr: 'BRF',
    uniform: { primary: '#b3202a', secondary: '#1d1d1d', pants: '#ececec', helmet: '#b3202a', jersey: '#f7f2ea', pinstripe: true },
  },
  {
    id: 'panthers', city: '인천', name: '블랙팬서스', abbr: 'IBP',
    uniform: { primary: '#141414', secondary: '#d6a531', pants: '#2a2a2a', helmet: '#141414', jersey: '#2b2b2b', pinstripe: false },
  },
  {
    id: 'storm', city: '대전', name: '그린스톰', abbr: 'DGS',
    uniform: { primary: '#1d6b45', secondary: '#f3f3f3', pants: '#f0f0ea', helmet: '#164e33', jersey: '#e9f2ec', pinstripe: false },
  },
  {
    id: 'comets', city: '광주', name: '오렌지코메츠', abbr: 'GOC',
    uniform: { primary: '#e06a1b', secondary: '#202a44', pants: '#f2f0ec', helmet: '#202a44', jersey: '#fff8f0', pinstripe: true },
  },
];

const r100 = (rng, lo, hi) => Math.round(lo + rng() * (hi - lo));

export function generateRoster(teamId) {
  let seed = 0;
  for (const ch of teamId) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rng = mulberry32(seed);
  const used = new Set();
  const name = () => {
    let n;
    do n = SURNAMES[Math.floor(rng() * SURNAMES.length)] + GIVEN[Math.floor(rng() * GIVEN.length)];
    while (used.has(n));
    used.add(n);
    return n;
  };
  const numbers = new Set();
  const num = () => {
    let n;
    do n = 1 + Math.floor(rng() * 98);
    while (numbers.has(n));
    numbers.add(n);
    return n;
  };

  const hitter = (pos, i) => ({
    id: `${teamId}-h${i}`,
    name: name(),
    number: num(),
    pos,
    bats: rng() < 0.3 ? 'L' : 'R',
    contact: r100(rng, 45, 90),
    power: r100(rng, 35, 92),
    eye: r100(rng, 40, 88),
    speed: r100(rng, 35, 92),
    defense: r100(rng, 45, 90),
    skin: rng(),
  });

  const hitters = [...POSITIONS, '1B', 'SS', 'CF', 'C'].map((p, i) => hitter(p, i));
  const keys = Object.keys(PITCH_TYPES);
  const pitchers = Array.from({ length: 6 }, (_, i) => {
    // 포심 + 변화구 3~5개 (숫자키 1~6 으로 선택)
    const reps = ['FF', ...keys.slice(1).sort(() => rng() - 0.5).slice(0, 3 + Math.floor(rng() * 3))];
    return {
      id: `${teamId}-p${i}`,
      name: name(),
      number: num(),
      pos: 'P',
      role: i === 0 ? 'SP' : i === 5 ? 'CL' : 'RP',
      throws: rng() < 0.28 ? 'L' : 'R',
      velocity: r100(rng, 140, 156), // km/h
      control: r100(rng, 45, 90),
      stuff: r100(rng, 45, 92),
      stamina: i === 0 ? r100(rng, 85, 110) : r100(rng, 25, 40), // 투구수 한계
      repertoire: reps,
      contact: 20, power: 15, eye: 20, speed: 40, defense: 60,
      skin: rng(),
    };
  });

  // 기본 라인업: 앞 9명(포지션 순서) → 타순은 능력치로 대략 배치
  const starters = hitters.slice(0, 9);
  const order = [...starters].sort((a, b) => b.contact + b.speed * 0.5 - (a.contact + a.speed * 0.5));
  const lineup = [order[0], order[2], ...[...order.slice(1)].filter((p) => p !== order[2]).sort((a, b) => b.power - a.power)];
  return {
    lineup: lineup.map((p) => p.id),
    bench: hitters.slice(9).map((p) => p.id),
    pitchers: pitchers.map((p) => p.id),
    players: Object.fromEntries([...hitters, ...pitchers].map((p) => [p.id, p])),
  };
}

export function buildTeam(presetId, overrides = {}) {
  const preset = TEAM_PRESETS.find((t) => t.id === presetId) || TEAM_PRESETS[0];
  const roster = generateRoster(preset.id);
  return {
    presetId: preset.id,
    city: preset.city,
    name: preset.name,
    abbr: preset.abbr,
    uniform: { ...preset.uniform },
    ...roster,
    ...overrides,
  };
}

// 게임 엔진용: id 배열을 실제 선수 객체로 풀어낸 팀
export function resolveTeam(team) {
  const P = team.players;
  return {
    ...team,
    lineup: team.lineup.map((id) => P[id]).filter(Boolean),
    bench: team.bench.map((id) => P[id]).filter(Boolean),
    pitchers: team.pitchers.map((id) => P[id]).filter(Boolean),
  };
}
