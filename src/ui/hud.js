// 경기 중 HUD (DOM 오버레이)
import { currentBatter, currentPitcher, battingSide, fieldingSide } from '../game/rules.js';
import { PITCH_TYPES, POS_KO } from '../data/teams.js';
import { TIMING_WINDOW } from '../game/batting.js';

export class Hud {
  constructor(root, { onAuto, onBullpen, onExit, onSkip }) {
    this.root = root;
    root.innerHTML = `
      <div class="scorebug">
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
      <div class="hud-banner"><div class="t"></div><div class="s"></div></div>
      <div class="hud-matchup">
        <div class="mu mu-batter"></div>
        <div class="mu mu-pitcher"></div>
      </div>
      <div class="hud-hint"></div>
      <div class="hud-picker"></div>
      <div class="hud-timing"></div>
      <div class="hud-buttons">
        <button data-a="auto" title="A">자동 진행</button>
        <button data-a="bullpen">투수 교체</button>
        <button data-a="skip" title="Enter">빨리감기 ⏩</button>
        <button data-a="exit">나가기</button>
      </div>
      <div class="hud-bullpen hidden"></div>
      <div class="hud-final hidden"></div>
    `;
    this.$ = (s) => root.querySelector(s);
    root.querySelector('[data-a=auto]').onclick = () => onAuto();
    root.querySelector('[data-a=bullpen]').onclick = () => onBullpen();
    root.querySelector('[data-a=exit]').onclick = () => onExit();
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

  pitchPicker(p, selected, onPick, refresh = false) {
    const el = this.$('.hud-picker');
    if (!p) { el.classList.remove('show'); el.innerHTML = ''; return; }
    if (!refresh) this._onPick = onPick;
    el.innerHTML = p.repertoire
      .map((k, i) => {
        const t = PITCH_TYPES[k];
        return `<button data-k="${k}" class="${k === selected ? 'sel' : ''}"><kbd>${i + 1}</kbd><span class="pc" style="background:${t.color}"></span>${t.name}</button>`;
      })
      .join('');
    el.querySelectorAll('button').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); this._onPick?.(b.dataset.k); }));
    el.classList.add('show');
  }

  setAuto(v) {
    this.$('[data-a=auto]').classList.toggle('on', v);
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
