// 경기 결과 → 저장용 기록 객체
// Firestore 에 저장할 경기 기록 (내 팀 선수별 기록 포함)
export function gameRecord(s, userSide) {
  const base = {
    away: { name: s.teams.away.name, abbr: s.teams.away.abbr, runs: s.runs.away, hits: s.hits.away, errors: s.errors.away },
    home: { name: s.teams.home.name, abbr: s.teams.home.abbr, runs: s.runs.home, hits: s.hits.home, errors: s.errors.home },
    innings: s.inning,
    lineScore: { away: s.lineScore.away, home: s.lineScore.home.map((v) => (v === null ? -1 : v)) },
    winner: s.winner,
    userSide,
  };
  if (!userSide) return base;
  const me = s.teams[userSide];
  const oppSide = userSide === 'home' ? 'away' : 'home';
  const batting = [...me.lineup, ...me.bench]
    .filter((p) => s.stats[p.id])
    .map((p) => ({ id: p.id, name: p.name, pos: p.pos, ...s.stats[p.id] }));
  const pitching = me.pitchers
    .filter((p) => s.pstats[p.id])
    .map((p) => ({ id: p.id, name: p.name, ...s.pstats[p.id], pitches: s.pitchCount[p.id] || 0 }));
  return {
    ...base,
    myTeam: me.name,
    myPreset: me.presetId,
    opponent: s.teams[oppSide].name,
    myRuns: s.runs[userSide],
    oppRuns: s.runs[oppSide],
    result: s.winner === 'tie' ? 'T' : s.winner === userSide ? 'W' : 'L',
    batting,
    pitching,
  };
}

