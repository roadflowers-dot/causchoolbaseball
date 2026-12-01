// 경기 중 HUD (DOM 오버레이)
import { currentBatter, currentPitcher, battingSide, fieldingSide } from '../game/rules.js';
import { PITCH_TYPES, POS_KO } from '../data/teams.js';
import { TIMING_WINDOW, hotZones } from '../game/batting.js';
import { ZONE } from '../game/physics.js';

// 9분할 셀(행 r, 열 c; 테두리는 -1 또는 3) 중심의 존 좌표
export function cellCenter(r, c) {
  const cw = (2 * ZONE.halfWidth) / 3, ch = (ZONE.top - ZONE.bottom) / 3;
  return { x: -ZONE.halfWidth + (c + 0.5) * cw, y: ZONE.top - (r + 0.5) * ch };
}

export class Hud {
  constructor(root, { onAuto, onBullpen, onExit, onSkip, onSound, onVoice }) {
    this.root = root;
    root.innerHTML = `
      <div class="scorebug">
        <img class="sb-logo" src="/logo.png" alt="" />
        <div class="sb-teams">
          <div class="sb-row" data-side="away"><span class="sb-chip"></span><span class="sb-abbr"></span><span class="sb-runs">0</span></div>
          <div class="sb-row" data-side="home"><span class="sb-chip"></span><span class="sb-abbr"></span><span class="sb-runs">0</span></div>
        </div>
        <div class="sb-inning"><span class="sb-arrow">▲</span><span class="sb-inn">1</span></div>
        <div class="sb-diamond">
          <i data-b="1"></i><i data-b="2"></i><i data-b="3"></i>
        </div>
        <div class="sb-count">
          <div><b>B</b><span class="dots" data-k="balls" data-n="3"></span></div>
          <div><b>S</b><span class="dots" data-k="strikes" data-n="2"></span></div>
          <div><b>O</b><span class="dots" data-k="outs" data-n="2"></span></div>
        </div>
      </div>
      <div class="hud-pitch"></div>
      <div class="hud-flash"></div>
      <div class="hud-banner"><img class="banner-logo" src="/logo.png" alt="" /><div class="t"></div><div class="s"></div></div>
      <div class="hud-matchup">
        <div class="mu mu-batter"></div>
        <div class="mu mu-pitcher"></div>
      </div>
      <div class="hud-hint"></div>
      <div class="zone-grid hidden"><div class="zg-cells"></div><div class="zg-marks"></div></div>
      <div class="action-bar hidden"></div>
      <div class="hud-timing"></div>
      <div class="hud-buttons">
        <button data-a="auto" title="A">자동 진행</button>
        <button data-a="bullpen">투수 교체</button>
        <button data-a="skip" title="Enter">빨리감기 ⏩</button>
        <button data-a="sound" title="효과음">🔊 효과음</button>
        <button data-a="voice" title="중계 음성">🎙 중계</button>
        <button data-a="exit">나가기</button>
      </div>
      <div class="hud-caption hidden"><span class="mic">🎤</span><p></p></div>
      <div class="hud-replay hidden"><b>REPLAY</b><small>탭 또는 Enter 로 건너뛰기</small></div>
      <div class="hud-practice hidden"></div>
      <div class="rotate-hint">📱 가로 모드로 돌리면 더 크게 보입니다</div>
      <div class="hud-bullpen hidden"></div>
      <div class="hud-final hidden"></div>
    `;
    this.$ = (s) => root.querySelector(s);
    root.querySelector('[data-a=auto]').onclick = () => onAuto();
    root.querySelector('[data-a=bullpen]').onclick = () => onBullpen();
    root.querySelector('[data-a=exit]').onclick = () => onExit();
    root.querySelector('[data-a=sound]').onclick = () => onSound?.();
    root.querySelector('[data-a=voice]').onclick = () => onVoice?.();
    const skip = root.querySelector('[data-a=skip]');
    skip.onpointerdown = () => onSkip(true);
    skip.onpointerup = skip.onpointerleave = () => onSkip(false);
  }

  update(s, engine) {
    for (const side of ['away', 'home']) {
      const row = this.$(`.sb-row[data-side=${side}]`);
      const t = s.teams[side];
      row.querySelector('.sb-chip').style.background = t.uniform.primary;
      row.querySelector('.sb-abbr').textContent = t.abbr;
      row.querySelector('.sb-runs').textContent = s.runs[side];
      row.classList.toggle('batting', battingSide(s) === side);
      row.classList.toggle('user', engine.userSide === side);
    }
    this.$('.sb-arrow').textContent = s.half === 'top' ? '▲' : '▼';
    this.$('.sb-inn').textContent = s.inning;
    this.root.querySelectorAll('.sb-diamond i').forEach((el) => el.classList.toggle('on', !!s.bases[+el.dataset.b - 1]));
    this.root.querySelectorAll('.dots').forEach((el) => {
      const n = +el.dataset.n, v = Math.min(n, s[el.dataset.k]);
      el.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < v ? 'on' : ''}"></i>`).join('');
    });
    const b = currentBatter(s), p = currentPitcher(s);
    const st = s.stats[b.id] || { ab: 0, h: 0, hr: 0, rbi: 0 };
    const bt = s.teams[battingSide(s)];
    const ft = s.teams[fieldingSide(s)];
    const order = (s.battingIndex[battingSide(s)] % bt.lineup.length) + 1;
    this.$('.mu-batter').innerHTML = `
      <div class="mu-tag" style="background:${bt.uniform.primary}">${order}번 타자</div>
      <div class="mu-name">${b.name} <small>#${b.number} · ${POS_KO[b.pos] || b.pos} · ${b.bats === 'L' ? '좌타' : '우타'}</small></div>
      <div class="mu-stat">오늘 ${st.ab}타수 ${st.h}안타${st.hr ? ` ${st.hr}홈런` : ''}${st.rbi ? ` ${st.rbi}타점` : ''} · 컨택 ${b.contact} 파워 ${b.power}</div>`;
    this.$('.mu-pitcher').innerHTML = `
      <div class="mu-tag" style="background:${ft.uniform.primary}">투수</div>
      <div class="mu-name">${p.name} <small>#${p.number} · ${p.throws === 'L' ? '좌투' : '우투'}</small></div>
      <div class="mu-stat">투구수 ${s.pitchCount[p.id] || 0} · 구속 ${p.velocity} · 제구 ${p.control}${engine.fatigue(p) > 0.3 ? ' · <span class="warn">지침</span>' : ''}</div>`;
    this.$('[data-a=bullpen]').style.display = engine.userSide === fieldingSide(s) ? '' : 'none';
  }

  flash(text, kind = 'neutral') {
    const el = this.$('.hud-flash');
    el.textContent = text;
    el.className = `hud-flash show k-${kind}`;
    clearTimeout(this._ft);
    this._ft = setTimeout(() => (el.className = 'hud-flash'), 1800);
  }

  banner(text, sub = '') {
    const el = this.$('.hud-banner');
    if (!text) return el.classList.remove('show');
    el.querySelector('.t').textContent = text;
    el.querySelector('.s').textContent = sub;
    el.classList.add('show');
  }

  hint(text) {
    this.$('.hud-hint').textContent = text;
  }

  pitchInfo(pitch, info) {
    const el = this.$('.hud-pitch');
    if (!pitch) return el.classList.remove('show');
    el.innerHTML = `<span class="pc" style="background:${info.color}"></span>${info.name} <b>${pitch.kmh}</b> km/h`;
    el.classList.add('show');
  }

  timing(dt) {
    const el = this.$('.hud-timing');
    const r = dt / TIMING_WINDOW;
    const label = Math.abs(r) < 0.25 ? '완벽한 타이밍!' : Math.abs(r) > 1 ? (r < 0 ? '너무 빠름' : '너무 늦음') : r < 0 ? '조금 빠름' : '조금 늦음';
    el.innerHTML = `<div class="bar"><i style="left:${50 + Math.max(-1.3, Math.min(1.3, r)) * 36}%"></i></div><span>${label}</span>`;
    el.classList.add('show');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => el.classList.remove('show'), 1600);
  }

  // ---------- 스트라이크존 9분할 오버레이 ----------
  // mode: 'bat'(3x3, 실제 투영 위치) | 'pitch'(3x3 + 볼 영역 테두리, 클릭으로 코스 선택) | null
  zoneShow(mode, { batter = null, onCell = null } = {}) {
    const el = this.$('.zone-grid');
    this.zone = mode ? { mode, ring: mode === 'pitch' ? 1 : 0, marks: this.zone?.marks || [], onCell, selected: null } : null;
    if (!mode) { el.classList.add('hidden'); return; }
    const hot = batter ? hotZones(batter) : null;
    const n = 3 + this.zone.ring * 2;
    const cells = [];
    for (let r = -this.zone.ring; r < 3 + this.zone.ring; r++)
      for (let c = -this.zone.ring; c < 3 + this.zone.ring; c++) {
        const inner = r >= 0 && r < 3 && c >= 0 && c < 3;
        const v = inner && hot ? hot[r * 3 + c] : 0;
        const bg = inner
          ? v >= 0 ? `rgba(235,64,52,${0.12 + v * 0.42})` : `rgba(52,120,235,${0.12 - v * 0.42})`
          : 'rgba(255,255,255,0.04)';
        cells.push(`<i class="${inner ? 'in' : 'out'}" data-r="${r}" data-c="${c}" style="background:${bg}"></i>`);
      }
    const cellsEl = el.querySelector('.zg-cells');
    cellsEl.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
    cellsEl.innerHTML = cells.join('');
    el.classList.toggle('pick', mode === 'pitch');
    el.classList.remove('hidden');
    if (onCell) {
      cellsEl.querySelectorAll('i').forEach((cell) => (cell.onpointerdown = (e) => {
        e.stopPropagation();
        const r = +cell.dataset.r, c = +cell.dataset.c;
        this.zoneSelect(r, c);
        onCell(cellCenter(r, c));
      }));
    }
    this.renderMarks();
  }

  zoneSelect(r, c) {
    if (!this.zone) return;
    this.zone.selected = { r, c };
    this.$('.zone-grid').querySelectorAll('.zg-cells i').forEach((i) => i.classList.toggle('sel', +i.dataset.r === r && +i.dataset.c === c));
  }

  // rect: 스트라이크존(3x3 부분)의 화면 픽셀 영역 {cx, cy, w, h}
  zoneLayout(rect) {
    if (!this.zone) return;
    const el = this.$('.zone-grid');
    const k = (3 + this.zone.ring * 2) / 3;
    const W = rect.w * k, H = rect.h * k;
    el.style.transform = `translate(${rect.cx - W / 2}px, ${rect.cy - H / 2}px)`;
    el.style.width = W + 'px';
    el.style.height = H + 'px';
  }

  zoneMark(x, y, color, label) {
    if (!this.zone) this.zone = { marks: [] };
    this.zone.marks.push({ x, y, color, label });
    this.renderMarks();
  }

  zoneClearMarks() {
    if (this.zone) this.zone.marks = [];
    this.renderMarks();
  }

  renderMarks() {
    const box = this.$('.zg-marks');
    const z = this.zone;
    if (!z) { box.innerHTML = ''; return; }
    const span = 3 + z.ring * 2;
    box.innerHTML = z.marks
      .map((m) => {
        const u = ((m.x + ZONE.halfWidth) / (2 * ZONE.halfWidth)) * 3 + z.ring;
        const v = ((ZONE.top - m.y) / (ZONE.top - ZONE.bottom)) * 3 + z.ring;
        if (u < -0.3 || v < -0.3 || u > span + 0.3 || v > span + 0.3) return '';
        return `<b style="left:${(u / span) * 100}%;top:${(v / span) * 100}%;background:${m.color}">${m.label ?? ''}</b>`;
      })
      .join('');
  }

  // ---------- 하단 액션 버튼 ----------
  // items: [{ label, sub, cls, sel, onClick }]
  actionBar(items) {
    const el = this.$('.action-bar');
    if (!items) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.innerHTML = items
      .map((it, i) => `<button data-i="${i}" class="${it.cls || ''} ${it.sel ? 'sel' : ''}">${it.dot ? `<span class="pc" style="background:${it.dot}"></span>` : ''}<span class="lb">${it.label}</span>${it.sub ? `<kbd>${it.sub}</kbd>` : ''}</button>`)
      .join('');
    el.querySelectorAll('button').forEach((b) => (b.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); items[+b.dataset.i].onClick?.(); }));
    el.classList.remove('hidden');
  }

  setAuto(v) {
    this.$('[data-a=auto]').classList.toggle('on', v);
  }

  setAudioState({ sound, voice }) {
    const sb = this.$('[data-a=sound]'), vb = this.$('[data-a=voice]');
    sb.textContent = sound ? '🔊 효과음' : '🔇 효과음';
    vb.textContent = voice ? '🎙 중계' : '🎙 중계 끔';
    sb.classList.toggle('off', !sound);
    vb.classList.toggle('off', !voice);
  }

  // 중계 자막
  caption(text) {
    const el = this.$('.hud-caption');
    if (!text) return el.classList.add('hidden');
    el.querySelector('p').textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this._ct);
    this._ct = setTimeout(() => el.classList.add('hidden'), 4200);
  }

  replayBadge(v) {
    this.$('.hud-replay').classList.toggle('hidden', !v);
  }

  // ---------- 연습 모드 ----------
  setPractice(on) {
    this.root.classList.toggle('practice', on);
  }

  // settings: { mode, pitchType, course }, types: [[key, name]], stats: {...}, last: 결과 문자열 배열
  practicePanel({ mode, settings, types, stats, last }, onChange) {
    const el = this.$('.hud-practice');
    const opt = (k, v, l) => `<option value="${v}" ${settings[k] === v ? 'selected' : ''}>${l}</option>`;
    const statLine = mode === 'bat'
      ? `스윙 ${stats.swings} · 컨택 ${stats.contacts} · 안타 ${stats.hits} · 홈런 ${stats.hr}<br>평균 타구속도 ${stats.contacts ? Math.round(stats.evSum / stats.contacts) : 0}km/h · 최장 비거리 ${stats.best}m`
      : `투구 ${stats.pitches} · 스트라이크 ${stats.strikes} (${stats.pitches ? Math.round((stats.strikes / stats.pitches) * 100) : 0}%) · 헛스윙 ${stats.whiffs} · 피안타 ${stats.hits}`;
    el.innerHTML = `
      <div class="pp-head"><img class="pp-logo" src="/logo.png" alt="" /><b>${mode === 'bat' ? '타격 연습' : '투구 연습'}</b>
        <button data-pm="${mode === 'bat' ? 'pitch' : 'bat'}">${mode === 'bat' ? '투구 연습으로' : '타격 연습으로'}</button></div>
      ${mode === 'bat' ? `<div class="pp-row">
        <select data-k="pitchType">${opt('pitchType', 'random', '구종: 랜덤')}${types.map(([k, n]) => opt('pitchType', k, n)).join('')}</select>
        <select data-k="course">${opt('course', 'random', '코스: 랜덤')}${opt('course', 'strike', '스트라이크만')}${opt('course', 'middle', '한가운데')}</select>
      </div>` : ''}
      <div class="pp-stats">${statLine}</div>
      ${last ? `<div class="pp-last">${last}</div>` : ''}`;
    el.querySelectorAll('select').forEach((sel) => (sel.onchange = () => onChange({ [sel.dataset.k]: sel.value })));
    el.querySelector('[data-pm]').onclick = () => onChange({ mode: el.querySelector('[data-pm]').dataset.pm });
    el.classList.remove('hidden');
  }

  showBullpen(list, onPick) {
    const el = this.$('.hud-bullpen');
    if (!list) return el.classList.add('hidden');
    el.innerHTML = `<h3>불펜</h3>${list.length ? '' : '<p>남은 투수가 없습니다.</p>'}${list
      .map((p) => `<button data-id="${p.id}"><b>${p.name}</b> <small>${p.role} · ${p.throws === 'L' ? '좌' : '우'} · 구속 ${p.velocity} 제구 ${p.control} 구위 ${p.stuff}</small></button>`)
      .join('')}<button class="ghost" data-id="">닫기</button>`;
    el.querySelectorAll('button').forEach((b) => (b.onclick = () => { el.classList.add('hidden'); b.dataset.id && onPick(b.dataset.id); }));
    el.classList.remove('hidden');
  }

  final(s, { userWon, userSide, onHome, onRematch } = {}) {
    const el = this.$('.hud-final');
    const n = Math.max(9, s.lineScore.away.length);
    const head = Array.from({ length: n }, (_, i) => `<th>${i + 1}</th>`).join('');
    const row = (side) =>
      `<tr><td class="tn">${s.teams[side].abbr}</td>${Array.from({ length: n }, (_, i) => {
        const v = s.lineScore[side][i];
        return `<td>${v === undefined ? '' : v === null ? 'X' : v}</td>`;
      }).join('')}<td class="r">${s.runs[side]}</td><td>${s.hits[side]}</td><td>${s.errors[side]}</td></tr>`;
    const title = s.winner === 'tie' ? '무승부' : userSide ? (userWon ? '승리!' : '패배') : `${s.teams[s.winner].name} 승리`;
    el.innerHTML = `
      <div class="card">
        <img class="final-logo" src="/logo.png" alt="" />
        <h2 class="${userWon ? 'win' : ''}">${title}</h2>
        <p>${s.teams.away.city} ${s.teams.away.name} ${s.runs.away} : ${s.runs.home} ${s.teams.home.city} ${s.teams.home.name}</p>
        <table class="linescore"><thead><tr><th></th>${head}<th>R</th><th>H</th><th>E</th></tr></thead>
        <tbody>${row('away')}${row('home')}</tbody></table>
        <div class="actions"><button class="primary" data-a="home">홈으로</button></div>
      </div>`;
    el.classList.remove('hidden');
    this._finalEl = el;
  }

  onFinalHome(fn) {
    this._finalEl?.querySelector('[data-a=home]')?.addEventListener('click', fn);
  }
}
