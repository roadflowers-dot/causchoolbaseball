// 홈 화면: 팀 · 유니폼 · 라인업 · 투수진 · 경기 설정
import * as THREE from 'three';
import { TEAM_PRESETS, POSITIONS, POS_KO, PITCH_TYPES, generateRoster } from '../data/teams.js';
import { PlayerModel } from '../engine/player.js';
import { saveProfile, logout, firebaseEnabled, loadGames } from '../firebase.js';

export function defaultProfile() {
  const preset = TEAM_PRESETS[0];
  const roster = generateRoster(preset.id);
  return {
    team: { presetId: preset.id, uniform: { ...preset.uniform }, lineup: roster.lineup, bench: roster.bench, pitchers: roster.pitchers, positions: {} },
    opponentId: TEAM_PRESETS[1].id,
    side: 'home',
    difficulty: 'normal',
    timeOfDay: 'day',
  };
}

// 저장된 프로필을 실제 팀 객체로 (선수 데이터는 presetId 로 재생성)
export function teamFromProfile(t) {
  const preset = TEAM_PRESETS.find((p) => p.id === t.presetId) || TEAM_PRESETS[0];
  const roster = generateRoster(preset.id);
  const players = structuredClone(roster.players);
  for (const [id, pos] of Object.entries(t.positions || {})) if (players[id]) players[id].pos = pos;
  const valid = (ids, fallback) => (ids?.length && ids.every((id) => players[id]) ? ids : fallback);
  return {
    presetId: preset.id, city: preset.city, name: preset.name, abbr: preset.abbr,
    uniform: { ...preset.uniform, ...t.uniform },
    lineup: valid(t.lineup, roster.lineup),
    bench: valid(t.bench, roster.bench),
    pitchers: valid(t.pitchers, roster.pitchers),
    players,
  };
}

export function opponentTeam(id, avoidColor) {
  const preset = TEAM_PRESETS.find((p) => p.id === id) || TEAM_PRESETS[1];
  const roster = generateRoster(preset.id);
  // 원정 유니폼은 회색 계열로
  const uniform = { ...preset.uniform };
  if (avoidColor && uniform.jersey.toLowerCase() === avoidColor.toLowerCase()) uniform.jersey = '#a9adb2';
  return { presetId: preset.id, city: preset.city, name: preset.name, abbr: preset.abbr, uniform, ...roster };
}

export class HomeScreen {
  constructor(root, { scene, user, profile, onStart, onPractice }) {
    this.root = root;
    this.scene = scene;
    this.user = user;
    this.profile = profile || defaultProfile();
    this.onStart = onStart;
    this.onPractice = onPractice;
    this.games = null; // 기록 탭에서 불러옴
    this.tab = 'team';
    this.selected = null;
    this.previewRoot = new THREE.Group();
    scene.scene.add(this.previewRoot);
    this.angle = 0;
    this.stopOrbit = scene.addUpdater((dt) => this.orbit(dt));
    this.render();
    this.rebuildPreview();
  }

  get team() { return teamFromProfile(this.profile.team); }

  orbit(dt) {
    this.angle += dt * 0.18;
    for (const m of this.previewModels || []) m.update(dt);
    const r = 5.2;
    const c = new THREE.Vector3(0.6, 1.05, -2.5);
    this.scene.setCamera(
      new THREE.Vector3(c.x + Math.sin(this.angle) * r, 1.6 + Math.sin(this.angle * 0.5) * 0.2, c.z + Math.cos(this.angle) * r),
      c,
      { fov: 38, speed: 2 }
    );
  }

  rebuildPreview() {
    while (this.previewRoot.children.length) this.previewRoot.remove(this.previewRoot.children[0]);
    const t = this.team;
    const P = t.players;
    const hitter = P[t.lineup[0]], pitcher = P[t.pitchers[0]];
    const a = new PlayerModel({ uniform: t.uniform, player: { ...hitter, bats: 'R' }, role: 'batter', teamAbbr: t.abbr });
    a.group.position.set(-0.3, 0, -2.4);
    a.group.rotation.y = 0.5;
    a.play('stance');
    const b = new PlayerModel({ uniform: t.uniform, player: pitcher, role: 'fielder', teamAbbr: t.abbr });
    b.group.position.set(1.4, 0, -2.8);
    b.group.rotation.y = -0.3;
    b.play('idle');
    this.previewRoot.add(a.group, b.group);
    this.previewModels = [a, b];
  }

  // 저장 상태 문구는 화면을 다시 그려도 유지되도록 필드에 보관
  setSaveState(text) {
    this.saveText = text;
    const el = this.root.querySelector('.save-state');
    if (el) el.textContent = text;
  }

  save() {
    clearTimeout(this._st);
    this.setSaveState('저장 중…');
    this._st = setTimeout(async () => {
      try {
        await saveProfile(this.user.uid, this.profile);
        this.setSaveState(firebaseEnabled ? '클라우드에 저장됨' : '브라우저에 저장됨');
      } catch (e) {
        this.setSaveState('저장 실패: ' + (e.code || e.message));
      }
    }, 500);
  }

  change(fn, { preview = false } = {}) {
    fn(this.profile);
    this.save();
    this.render();
    if (preview) {
      clearTimeout(this._pt);
      this._pt = setTimeout(() => this.rebuildPreview(), 120);
    }
  }

  validate() {
    const t = this.team;
    const pos = t.lineup.map((id) => t.players[id].pos);
    const missing = POSITIONS.filter((p) => !pos.includes(p));
    return missing.length ? `라인업에 포지션이 비었습니다: ${missing.map((p) => POS_KO[p]).join(', ')}` : null;
  }

  render() {
    const t = this.team;
    const pf = this.profile;
    const tabs = [['team', '팀'], ['uniform', '유니폼'], ['lineup', '라인업'], ['pitchers', '투수진'], ['match', '경기 설정'], ['records', '기록']];
    const err = this.validate();
    this.root.innerHTML = `
      <div class="home">
        <header class="topbar">
          <div class="brand small"><img class="brand-logo" src="/logo.png" alt="로고" /><b>CAU 베이스볼</b></div>
          <div class="user">${this.user.isGuest ? '방문자' : this.user.email} <span class="save-state">${this.saveText || ''}</span>
            <button class="ghost" data-a="logout">로그아웃</button></div>
        </header>
        <aside class="panel">
          <div class="team-head" style="--c1:${t.uniform.primary};--c2:${t.uniform.secondary}">
            <div class="emblem">${t.abbr}</div>
            <div><div class="city">${t.city}</div><div class="tname">${t.name}</div></div>
          </div>
          <nav class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
          <section class="tab-body">${this.renderTab(t, pf)}</section>
        </aside>
        <footer class="startbar">
          <div class="vs">${pf.side === 'home' ? `<b>${opponentTeam(pf.opponentId).name}</b> @ <b>${t.name}</b>` : `<b>${t.name}</b> @ <b>${opponentTeam(pf.opponentId).name}</b>`}</div>
          ${err ? `<div class="warn">${err}</div>` : ''}
          <button class="secondary" data-practice="bat" ${err ? 'disabled' : ''}>타격 연습</button>
          <button class="secondary" data-practice="pitch" ${err ? 'disabled' : ''}>투구 연습</button>
          <button class="primary big" data-a="start" ${err ? 'disabled' : ''}>경기 시작 ▶</button>
        </footer>
      </div>`;
    this.bind();
  }

  renderTab(t, pf) {
    const P = t.players;
    switch (this.tab) {
      case 'team':
        return `<div class="grid-cards">${TEAM_PRESETS.map(
          (p) => `<button class="team-card ${p.id === t.presetId ? 'sel' : ''}" data-preset="${p.id}" style="--c1:${p.uniform.primary};--c2:${p.uniform.secondary}">
            <div class="emblem">${p.abbr}</div><div class="city">${p.city}</div><div class="tname">${p.name}</div></button>`
        ).join('')}</div><p class="note">팀을 바꾸면 해당 팀의 선수단으로 교체됩니다.</p>`;
      case 'uniform': {
        const u = t.uniform;
        const field = (k, l) => `<label class="color"><span>${l}</span><input type="color" data-u="${k}" value="${u[k]}"></label>`;
        return `
          <div class="uni-presets">
            <button data-uset="home">홈 (화이트)</button>
            <button data-uset="away">원정 (그레이)</button>
            <button data-uset="alt">얼터네이트</button>
          </div>
          <div class="colors">
            ${field('jersey', '상의')}${field('primary', '메인 컬러')}${field('secondary', '보조 컬러')}${field('pants', '하의')}${field('helmet', '모자/헬멧')}
          </div>
          <label class="check"><input type="checkbox" data-u="pinstripe" ${u.pinstripe ? 'checked' : ''}> 핀스트라이프</label>
          <p class="note">오른쪽 3D 미리보기에 바로 반영됩니다.</p>`;
      }
      case 'lineup': {
        const rows = t.lineup.map((id, i) => {
          const p = P[id];
          return `<div class="prow ${this.selected === id ? 'sel' : ''}" data-id="${id}">
            <span class="ord">${i + 1}</span>
            <select data-pos="${id}">${POSITIONS.map((x) => `<option value="${x}" ${x === p.pos ? 'selected' : ''}>${x}</option>`).join('')}</select>
            <span class="nm">${p.name}<small>#${p.number} ${p.bats === 'L' ? '좌' : '우'}</small></span>
            <span class="rt">${stat(p.contact)}${stat(p.power)}${stat(p.speed)}${stat(p.defense)}</span>
            <span class="mv"><button data-up="${i}">▲</button><button data-down="${i}">▼</button></span>
          </div>`;
        });
        const bench = t.bench.map((id) => {
          const p = P[id];
          return `<div class="prow bench" data-bench="${id}">
            <span class="ord">-</span><span class="pos">${p.pos}</span>
            <span class="nm">${p.name}<small>#${p.number} ${p.bats === 'L' ? '좌' : '우'}</small></span>
            <span class="rt">${stat(p.contact)}${stat(p.power)}${stat(p.speed)}${stat(p.defense)}</span>
          </div>`;
        });
        return `<div class="legend"><span>타순</span><span>포지션</span><span>선수</span><span class="rt-h">컨택·파워·주루·수비</span></div>
          ${rows.join('')}
          <h4>벤치 ${this.selected ? '<small>— 교체할 선수를 클릭하세요</small>' : '<small>— 라인업 선수를 먼저 선택하세요</small>'}</h4>
          ${bench.join('')}`;
      }
      case 'pitchers':
        return t.pitchers
          .map((id, i) => {
            const p = P[id];
            return `<div class="prow pit ${i === 0 ? 'starter' : ''}">
              <span class="ord">${i === 0 ? '선발' : p.role}</span>
              <span class="nm">${p.name}<small>#${p.number} ${p.throws === 'L' ? '좌투' : '우투'} · ${p.velocity}km/h</small></span>
              <span class="reps">${p.repertoire.map((k) => `<i style="background:${PITCH_TYPES[k].color}">${PITCH_TYPES[k].name}</i>`).join('')}</span>
              <span class="rt">${stat(p.control)}${stat(p.stuff)}</span>
              ${i === 0 ? '' : `<button data-sp="${id}">선발 지정</button>`}
            </div>`;
          })
          .join('') + `<p class="note">제구 · 구위. 선발을 제외한 투수는 불펜에서 대기합니다.</p>`;
      case 'records':
        return this.renderRecords();
      case 'match':
        return `
          <label class="field">상대 팀
            <select data-m="opponentId">${TEAM_PRESETS.filter((p) => p.id !== t.presetId).map((p) => `<option value="${p.id}" ${p.id === pf.opponentId ? 'selected' : ''}>${p.city} ${p.name}</option>`).join('')}</select></label>
          <label class="field">홈/원정
            <select data-m="side"><option value="home" ${pf.side === 'home' ? 'selected' : ''}>홈 (말 공격)</option><option value="away" ${pf.side === 'away' ? 'selected' : ''}>원정 (초 공격)</option><option value="spectate" ${pf.side === 'spectate' ? 'selected' : ''}>관전 (AI vs AI)</option></select></label>
          <label class="field">난이도 (체감 구속)
            <select data-m="difficulty">${[['easy', '쉬움'], ['normal', '보통'], ['hard', '어려움']].map(([k, l]) => `<option value="${k}" ${pf.difficulty === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field">시간대
            <select data-m="timeOfDay">${[['day', '낮 경기'], ['sunset', '노을'], ['night', '야간 경기']].map(([k, l]) => `<option value="${k}" ${pf.timeOfDay === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="note rules"><b>적용 규칙</b> 9이닝 · 볼넷/사구/삼진 · 2스트라이크 후 파울 · 포스/태그업/희생플라이 · 병살 · 야수선택 · 실책 · 9회말 생략/끝내기 · 연장 승부치기(2루 주자)</div>
          <div class="note"><b>조작</b> 타격: 마우스 조준 + 스페이스/클릭 · 투구: 1~5 구종, 마우스 코스, 클릭 · A 자동진행 · Enter 빨리감기</div>`;
    }
    return '';
  }

  bind() {
    const r = this.root;
    r.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { this.tab = b.dataset.tab; this.selected = null; this.render(); }));
    r.querySelector('[data-a=logout]').onclick = () => logout();
    r.querySelector('[data-a=start]').onclick = () => this.onStart(this.profile);
    r.querySelectorAll('[data-practice]').forEach((b) => (b.onclick = () => this.onPractice?.(this.profile, b.dataset.practice)));
    r.querySelector('[data-a=reload-records]')?.addEventListener('click', () => { this.games = null; this.render(); });
    if (this.tab === 'records' && this.games === null) this.fetchGames();

    r.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => this.change((pf) => {
      const id = b.dataset.preset;
      const preset = TEAM_PRESETS.find((p) => p.id === id);
      const roster = generateRoster(id);
      pf.team = { presetId: id, uniform: { ...preset.uniform }, lineup: roster.lineup, bench: roster.bench, pitchers: roster.pitchers, positions: {} };
      if (pf.opponentId === id) pf.opponentId = TEAM_PRESETS.find((p) => p.id !== id).id;
    }, { preview: true })));

    r.querySelectorAll('input[data-u]').forEach((inp) => (inp.oninput = () => {
      const k = inp.dataset.u;
      this.profile.team.uniform = { ...this.team.uniform, [k]: inp.type === 'checkbox' ? inp.checked : inp.value };
      this.save();
      clearTimeout(this._pt);
      this._pt = setTimeout(() => { this.rebuildPreview(); this.renderHead(); }, 80);
    }));
    r.querySelectorAll('[data-uset]').forEach((b) => (b.onclick = () => this.change((pf) => {
      const base = TEAM_PRESETS.find((p) => p.id === pf.team.presetId).uniform;
      const u = { ...base };
      if (b.dataset.uset === 'home') { u.jersey = '#f4f4f0'; u.pants = '#f4f4f0'; }
      if (b.dataset.uset === 'away') { u.jersey = '#a9adb2'; u.pants = '#a9adb2'; u.pinstripe = false; }
      if (b.dataset.uset === 'alt') { u.jersey = base.primary; u.primary = base.secondary; u.secondary = base.jersey; u.pinstripe = false; }
      pf.team.uniform = u;
    }, { preview: true })));

    // 라인업 편집
    r.querySelectorAll('.prow[data-id]').forEach((row) => (row.onclick = (e) => {
      if (e.target.closest('button,select')) return;
      this.selected = this.selected === row.dataset.id ? null : row.dataset.id;
      this.render();
    }));
    r.querySelectorAll('[data-bench]').forEach((row) => (row.onclick = () => {
      if (!this.selected) return;
      const out = this.selected, inn = row.dataset.bench;
      this.change((pf) => {
        const t = this.team;
        const outPos = t.players[out].pos;
        pf.team.lineup = t.lineup.map((id) => (id === out ? inn : id));
        pf.team.bench = t.bench.map((id) => (id === inn ? out : id));
        pf.team.positions = { ...(pf.team.positions || {}), [inn]: outPos };
      }, { preview: true });
      this.selected = null;
      this.render();
    }));
    r.querySelectorAll('select[data-pos]').forEach((sel) => (sel.onchange = () => this.change((pf) => {
      const t = this.team;
      const id = sel.dataset.pos, np = sel.value;
      const pos = { ...(pf.team.positions || {}) };
      // 같은 포지션 선수가 있으면 서로 맞바꿈
      const other = t.lineup.find((x) => x !== id && t.players[x].pos === np);
      if (other) pos[other] = t.players[id].pos;
      pos[id] = np;
      pf.team.positions = pos;
    })));
    const move = (i, d) => this.change((pf) => {
      const l = [...this.team.lineup];
      const j = i + d;
      if (j < 0 || j >= l.length) return;
      [l[i], l[j]] = [l[j], l[i]];
      pf.team.lineup = l;
    });
    r.querySelectorAll('[data-up]').forEach((b) => (b.onclick = () => move(+b.dataset.up, -1)));
    r.querySelectorAll('[data-down]').forEach((b) => (b.onclick = () => move(+b.dataset.down, 1)));
    r.querySelectorAll('[data-sp]').forEach((b) => (b.onclick = () => this.change((pf) => {
      const l = this.team.pitchers.filter((id) => id !== b.dataset.sp);
      pf.team.pitchers = [b.dataset.sp, ...l];
    }, { preview: true })));
    r.querySelectorAll('select[data-m]').forEach((sel) => (sel.onchange = () => this.change((pf) => {
      pf[sel.dataset.m] = sel.value;
      if (sel.dataset.m === 'timeOfDay') this.scene.setTimeOfDay(sel.value);
    })));
  }

  async fetchGames() {
    this.games = 'loading';
    try {
      this.games = await loadGames(this.user.uid, 100);
    } catch (e) {
      this.games = { error: e.code || e.message };
    }
    if (this.tab === 'records') this.render();
  }

  renderRecords() {
    const g = this.games;
    if (g === null || g === 'loading') return '<p class="note">기록을 불러오는 중…</p>';
    if (g.error) return `<p class="warn">기록을 불러오지 못했습니다: ${esc(g.error)}</p><button data-a="reload-records">다시 시도</button>`;
    const mine = g.filter((x) => x.result); // 관전 경기·예전 형식 제외
    if (!mine.length) return '<p class="note">아직 기록이 없습니다. 경기를 마치면 여기에 전적과 선수 기록이 쌓입니다.</p>';
    const w = mine.filter((x) => x.result === 'W').length;
    const l = mine.filter((x) => x.result === 'L').length;
    const t = mine.length - w - l;
    const pct = w + l ? (w / (w + l)).toFixed(3).replace(/^0/, '') : '-';
    const rs = mine.reduce((a, x) => a + x.myRuns, 0), ra = mine.reduce((a, x) => a + x.oppRuns, 0);
    let streak = '';
    if (mine.length) {
      const first = mine[0].result;
      let n = 0;
      for (const x of mine) { if (x.result !== first) break; n++; }
      streak = `${n}${first === 'W' ? '연승' : first === 'L' ? '연패' : '무'}`;
    }

    // 선수별 누적 (현재 팀 기준)
    const bat = {}, pit = {};
    for (const x of mine) {
      for (const b of x.batting || []) {
        const a = (bat[b.id] ||= { name: b.name, pos: b.pos, g: 0, ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, so: 0, r: 0 });
        a.g++; for (const k of ['ab', 'h', 'hr', 'rbi', 'bb', 'so', 'r']) a[k] += b[k] || 0;
      }
      for (const p of x.pitching || []) {
        const a = (pit[p.id] ||= { name: p.name, g: 0, outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0 });
        a.g++; for (const k of ['outs', 'h', 'r', 'bb', 'k', 'hr']) a[k] += p[k] || 0;
      }
    }
    const avg = (h, ab) => (ab ? (h / ab).toFixed(3).replace(/^0/, '') : '-');
    const ip = (o) => `${Math.floor(o / 3)}${o % 3 ? '.' + (o % 3) : ''}`;
    const era = (r, o) => (o ? ((r * 27) / o).toFixed(2) : '-');
    const batRows = Object.values(bat).sort((a, b) => b.ab - a.ab).slice(0, 12)
      .map((a) => `<tr><td class="nm">${esc(a.name)}</td><td>${a.g}</td><td>${a.ab}</td><td>${a.h}</td><td><b>${avg(a.h, a.ab)}</b></td><td>${a.hr}</td><td>${a.rbi}</td><td>${a.bb}</td><td>${a.so}</td></tr>`).join('');
    const pitRows = Object.values(pit).sort((a, b) => b.outs - a.outs)
      .map((a) => `<tr><td class="nm">${esc(a.name)}</td><td>${a.g}</td><td>${ip(a.outs)}</td><td><b>${era(a.r, a.outs)}</b></td><td>${a.k}</td><td>${a.bb}</td><td>${a.h}</td><td>${a.hr}</td></tr>`).join('');
    const recent = mine.slice(0, 10).map((x) => {
      const d = x.playedAt ? new Date(x.playedAt) : null;
      const date = d ? `${d.getMonth() + 1}/${d.getDate()}` : '';
      return `<div class="rec-game r-${x.result}"><span class="res">${{ W: '승', L: '패', T: '무' }[x.result]}</span>
        <span class="vs">${x.userSide === 'home' ? 'vs' : '@'} ${esc(x.opponent || '')}</span>
        <span class="sc">${x.myRuns} : ${x.oppRuns}</span><span class="dt">${date}${x.innings > 9 ? ` · ${x.innings}회` : ''}</span></div>`;
    }).join('');
    return `
      <div class="rec-summary">
        <div><b>${w}승 ${l}패${t ? ` ${t}무` : ''}</b><small>승률 ${pct}</small></div>
        <div><b>${streak}</b><small>최근 흐름</small></div>
        <div><b>${(rs / mine.length).toFixed(1)} / ${(ra / mine.length).toFixed(1)}</b><small>경기당 득점/실점</small></div>
      </div>
      <h4>최근 경기</h4>${recent}
      <h4>타자 기록 <small>— 최근 ${mine.length}경기 누적</small></h4>
      <div class="rec-table"><table><thead><tr><th>선수</th><th>G</th><th>타수</th><th>안타</th><th>타율</th><th>홈런</th><th>타점</th><th>볼넷</th><th>삼진</th></tr></thead><tbody>${batRows || '<tr><td colspan="9">-</td></tr>'}</tbody></table></div>
      <h4>투수 기록</h4>
      <div class="rec-table"><table><thead><tr><th>선수</th><th>G</th><th>이닝</th><th>ERA</th><th>탈삼진</th><th>볼넷</th><th>피안타</th><th>피홈런</th></tr></thead><tbody>${pitRows || '<tr><td colspan="8">-</td></tr>'}</tbody></table></div>
      <p class="note">ERA 는 투수가 마운드에 있을 때 내준 모든 실점 기준입니다. <button class="ghost" data-a="reload-records">새로고침</button></p>`;
  }

  renderHead() {
    const t = this.team;
    const h = this.root.querySelector('.team-head');
    h?.style.setProperty('--c1', t.uniform.primary);
    h?.style.setProperty('--c2', t.uniform.secondary);
  }

  dispose() {
    this.stopOrbit();
    this.scene.scene.remove(this.previewRoot);
    this.root.innerHTML = '';
  }
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stat = (v) => `<b class="st ${v >= 80 ? 'hi' : v < 55 ? 'lo' : ''}">${v}</b>`;
