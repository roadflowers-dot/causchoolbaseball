// 경기 진행 컨트롤러: 엔진(규칙/물리) ↔ 3D 연출 ↔ HUD/입력 연결
import * as THREE from 'three';
import { GameEngine, USER_OFFENSE } from './engine.js';
import { currentBatter, currentPitcher, battingSide, fieldingSide } from './rules.js';
import { FIELDERS, BASES, BASE_ORDER, pitchPosition, sampleAt, ZONE, isStrike, MOUND_DIST } from './physics.js';
import { PlayerModel } from '../engine/player.js';
import { PITCH_TYPES } from '../data/teams.js';
import { cellCenter } from '../ui/hud.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UMPIRE_UNIFORM = { primary: '#1d2733', secondary: '#111111', pants: '#5a5f66', helmet: '#151515', jersey: '#1d2733', pinstripe: false };
const DIFFICULTY = { easy: 2.1, normal: 1.6, hard: 1.15 }; // 투구 체감 속도 배율(클수록 느림)

const CAM = {
  // 공격: 포수 뒤 낮은 시점 (타자 어깨 너머로 투수를 봄)
  batting: () => [V(0, 1.25, 3.4), V(0, 0.5, -18), 46],
  // 수비: 투수 등 뒤에서 홈플레이트(타자)를 봄
  pitching: (lefty) => [V(lefty ? -0.95 : 0.95, 2.45, -25.5), V(0, 0.95, 0), 14],
  broadcast: () => [V(1.6, 4.2, -30), V(0, 1.0, 0.5), 30],
  overview: () => [V(0, 32, 34), V(0, 0, -40), 55],
};

export class GameController {
  constructor({ scene, away, home, userSide, hud, settings = {}, onFinish }) {
    this.scene = scene;
    this.hud = hud;
    this.settings = { difficulty: 'normal', ...settings };
    this.engine = new GameEngine({ away, home, userSide });
    this.onFinish = onFinish;
    this.auto = false;
    this.skip = false;
    this.paused = false;
    this.models = { fielders: {}, batter: null, runners: [], umpire: null };
    this.waiters = [];
    this.input = { aim: { x: 0, y: (ZONE.top + ZONE.bottom) / 2 }, swingAt: null, pitchType: null };
    this.playRoot = new THREE.Group();
    scene.scene.add(this.playRoot);
    this.disposeUpdater = scene.addUpdater((dt) => this.tick(dt));
    this.bindInput();
    this.disposeZoneHook = scene.onPostCamera(() => this.layoutZone());
    this.time = 0;
    this.markCount = 0;
    this.timeScale = Number(new URLSearchParams(location.search).get('speed')) || 1; // 디버그용 배속
  }

  // ---------- 시간/대기 ----------
  tick(dt) {
    if (this.paused) return;
    dt *= this.timeScale;
    this.time += dt;
    for (const m of this.allModels()) m.update(dt);
    for (const w of [...this.waiters]) {
      w.left -= dt;
      w.fn?.(dt);
      if (w.left <= 0 || (this.skip && w.skippable)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve();
      }
    }
  }
  wait(sec, { skippable = true, fn } = {}) {
    if (this.stopped) return new Promise(() => {});
    return new Promise((resolve) => this.waiters.push({ left: sec, resolve, skippable, fn }));
  }
  // duration 동안 매 프레임 fn(u: 0~1) 호출
  clip(duration, fn, opts = {}) {
    let t = 0;
    fn(0);
    return this.wait(duration, {
      ...opts,
      fn: (dt) => { t += dt; fn(Math.min(1, t / duration)); },
    }).then(() => fn(1));
  }

  allModels() {
    const m = Object.values(this.models.fielders);
    if (this.models.batter) m.push(this.models.batter);
    if (this.models.umpire) m.push(this.models.umpire);
    return m.concat(this.models.runners.map((r) => r.model));
  }

  // ---------- 입력 ----------
  bindInput() {
    const el = this.scene.renderer.domElement;
    this.onMove = (e) => {
      const p = this.scene.screenToZone(e.clientX, e.clientY);
      if (!p) return;
      const hw = ZONE.halfWidth + 0.35;
      this.input.aim = { x: Math.max(-hw, Math.min(hw, p.x)), y: Math.max(ZONE.bottom - 0.35, Math.min(ZONE.top + 0.35, p.y)) };
    };
    this.onDown = (e) => {
      if (e.button !== 0) return;
      this.onMove(e);
      if (this.input.canvasSwing) this.input.click?.();
    };
    this.onKey = (e) => {
      if (e.repeat) return;
      if (e.code === 'Space') { e.preventDefault(); this.input.click?.(); }
      if (e.code === 'Enter') this.skip = true;
      if (e.code === 'KeyB') this.input.bunt?.();
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 9) this.input.selectType?.(n - 1);
      if (e.key === 'a' || e.key === 'A') this.toggleAuto();
    };
    this.onKeyUp = (e) => { if (e.code === 'Enter') this.skip = false; };
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
  }

  toggleAuto(v = !this.auto) {
    this.auto = v;
    this.hud.setAuto(v);
    // 투구 선택 대기 중이면 AI 에게 넘김 (타격 중에는 스윙으로 오인하지 않도록 제외)
    if (v && this.input.selectType) this.input.click?.('auto');
  }

  // ---------- 모델 배치 ----------
  clearModels() {
    for (const m of this.allModels()) this.playRoot.remove(m.group);
    this.models = { fielders: {}, batter: null, runners: [], umpire: null };
  }

  setupHalfInning() {
    const s = this.engine.state;
    this.clearModels();
    const fside = fieldingSide(s);
    const team = s.teams[fside];
    for (const p of team.lineup) {
      if (p.pos === 'DH') continue;
      this.addFielder(p.pos, p, team);
    }
    this.addFielder('P', currentPitcher(s), team);
    const ump = new PlayerModel({ uniform: UMPIRE_UNIFORM, player: { skin: 0.2 }, role: 'catcher' });
    ump.group.position.set(0.0, 0, 1.95);
    ump.faceTo(0, -10);
    ump.play('umpire');
    this.playRoot.add(ump.group);
    this.models.umpire = ump;
    this.placeRunners();
    this.scene.stadium.scoreboard.update(s);
  }

  addFielder(pos, player, team) {
    const role = pos === 'P' ? 'pitcher' : pos === 'C' ? 'catcher' : 'fielder';
    const m = new PlayerModel({ uniform: team.uniform, player, role, teamAbbr: team.abbr });
    const f = FIELDERS[pos];
    m.home = { x: f.x, z: f.z };
    m.group.position.set(f.x, pos === 'P' ? 0.25 : 0, pos === 'P' ? -MOUND_DIST + 0.3 : f.z);
    if (pos === 'C') m.group.position.z = 1.05;
    m.faceTo(0, pos === 'C' ? -10 : 0);
    if (pos === 'C') m.group.rotation.y = Math.PI;
    m.play(role === 'catcher' ? 'catcher' : role === 'pitcher' ? 'idle' : 'ready');
    m.pos = pos;
    this.playRoot.add(m.group);
    this.models.fielders[pos] = m;
    return m;
  }

  resetFielders() {
    for (const [pos, m] of Object.entries(this.models.fielders)) {
      const f = FIELDERS[pos];
      m.group.position.set(f.x, pos === 'P' ? 0.25 : 0, pos === 'P' ? -MOUND_DIST + 0.3 : pos === 'C' ? 1.05 : f.z);
      if (pos === 'C') { m.group.rotation.y = Math.PI; m.play('catcher'); }
      else { m.faceTo(0, 0); m.play(pos === 'P' ? 'idle' : 'ready'); }
    }
  }

  setupBatter() {
    const s = this.engine.state;
    if (this.models.batter) this.playRoot.remove(this.models.batter.group);
    const b = currentBatter(s);
    const team = s.teams[battingSide(s)];
    const m = new PlayerModel({ uniform: team.uniform, player: b, role: 'batter', teamAbbr: team.abbr });
    const lefty = b.bats === 'L';
    m.group.position.set(lefty ? 0.72 : -0.72, 0, 0.1);
    m.group.rotation.y = lefty ? -Math.PI / 2 : Math.PI / 2;
    m.play('stance');
    this.playRoot.add(m.group);
    this.models.batter = m;
  }

  placeRunners() {
    for (const r of this.models.runners) this.playRoot.remove(r.model.group);
    this.models.runners = [];
    const s = this.engine.state;
    const team = s.teams[battingSide(s)];
    s.bases.forEach((r, i) => {
      if (!r) return;
      const player = team.lineup.find((p) => p.id === r.playerId) || { skin: 0.3 };
      const m = new PlayerModel({ uniform: team.uniform, player, role: 'runner', teamAbbr: team.abbr });
      const b = BASE_ORDER[i + 1];
      // 리드
      const nb = BASE_ORDER[i + 2];
      const lead = 2.5 / Math.hypot(nb.x - b.x, nb.z - b.z);
      m.group.position.set(b.x + (nb.x - b.x) * lead, 0, b.z + (nb.z - b.z) * lead);
      m.faceTo(0, -MOUND_DIST);
      m.play('ready');
      this.playRoot.add(m.group);
      this.models.runners.push({ id: r.playerId, base: i + 1, model: m, player });
    });
  }

  // ---------- 메인 루프 ----------
  async run() {
    const s = this.engine.state;
    this.setupHalfInning();
    this.hud.update(s, this.engine);
    await this.banner(`${s.teams.away.city} ${s.teams.away.name} vs ${s.teams.home.city} ${s.teams.home.name}`, 2.2);
    while (!s.gameOver) {
      if (this.stopped) return;
      await this.playPitch();
    }
    await this.finish();
  }

  async banner(text, sec = 1.8, sub = '') {
    this.hud.banner(text, sub);
    this.scene.setCamera(...camArgs(CAM.overview(), 0.6));
    await this.wait(sec);
    this.hud.banner(null);
  }

  async playPitch() {
    const s = this.engine.state;
    const E = this.engine;
    const sc = this.scene;
    const hud = this.hud;
    const newPA = s.balls === 0 && s.strikes === 0;
    if (newPA) {
      const changed = E.maybeAutoChangePitcher();
      if (changed) {
        this.replacePitcherModel();
        hud.flash(`투수 교체: ${changed.name}`, 'info');
      }
      this.setupBatter();
      this.clearPitchMarks();
      hud.zoneShow(null);
      hud.update(s, E);
      sc.setCamera(...camArgs(CAM.broadcast(), 2.5));
      await this.wait(1.1);
    }
    this.resetFielders();
    this.models.batter?.play('stance');
    sc.zone.visible = false;
    hud.update(s, E);

    const userPitch = E.userPitching && !this.auto;
    const userBat = E.userBatting && !this.auto;
    const batter = currentBatter(s);
    const pitcher = currentPitcher(s);

    // 시점: 내가 수비(투구)면 투수 뒤, 그 외에는 포수 뒤 타격 시점
    this.view = userPitch ? 'pitch' : 'bat';
    // 중계 화면처럼 컷 전환 (카메라가 경기장을 가로질러 날아가지 않게)
    const cut = (args) => sc.setCamera(args[0], args[1], { fov: args[2], speed: 3.2, snap: true });
    if (this.view === 'pitch') {
      cut(CAM.pitching(pitcher.throws === 'L'));
      this.setBehindPlateVisible(true);
    } else {
      cut(CAM.batting());
      this.setBehindPlateVisible(false); // 카메라가 포수 위치에 있으므로 포수/심판 숨김
    }
    hud.zoneShow(this.view, { batter });

    // 1) 투구 선택
    let choice = null;
    if (userPitch) choice = await this.awaitPitchChoice();
    else await this.wait(newPA ? 0.5 : 0.8);
    if (this.stopped) return;
    const pitch = E.planPitch(choice);

    // 타자 결정 (AI 는 투구 계획을 보고 스윙/번트 결정)
    let aiSwing = null;
    if (!userBat) aiSwing = E.aiSwing(pitch);

    // 2) 와인드업
    const pm = this.models.fielders.P;
    pm.play('pitch');
    let swingPress = null;
    let buntPress = false;
    if (userBat) {
      sc.aim.visible = true;
      this.input.canvasSwing = true;
      const doSwing = () => {
        if (swingPress != null || buntPress) return;
        swingPress = { t: this.time, aim: { ...this.input.aim } };
        this.models.batter.play('swing');
        hud.actionBar(null);
      };
      const doBunt = () => {
        if (swingPress != null || buntPress) return;
        buntPress = true;
        this.models.batter.play('bunt');
        hud.actionBar(null);
      };
      this.input.click = doSwing;
      this.input.bunt = doBunt;
      hud.actionBar([
        { label: '번트', sub: 'B', cls: 'bunt', onClick: doBunt },
        { label: '스윙', sub: 'Space', cls: 'swing', onClick: doSwing },
      ]);
      hud.hint('마우스로 조준 원을 공 위치에 맞추고 타이밍에 스윙');
    } else if (aiSwing?.bunt) {
      this.wait(0.45, { skippable: false }).then(() => this.models.batter?.play('bunt'));
    }
    const scale = userBat ? DIFFICULTY[this.settings.difficulty] : 1.25;
    const aimUpd = sc.addUpdater(() => { if (sc.aim.visible) sc.aim.position.set(this.input.aim.x, this.input.aim.y, 0.03); });
    await this.wait(0.95, { skippable: false });

    // 3) 투구 비행
    const flightStart = this.time;
    const flightDur = pitch.time * scale;
    if (aiSwing && !aiSwing.bunt) {
      const startAt = (pitch.time + aiSwing.dt - 0.15) * scale;
      this.wait(Math.max(0, startAt), { skippable: false }).then(() => this.models.batter?.play('swing'));
    }
    sc.ball.visible = true;
    sc.trail.clear();
    hud.pitchInfo(null);
    await this.clip(flightDur, (u) => {
      const p = pitchPosition(pitch, u);
      sc.ball.position.set(p.x, p.y, p.z);
      sc.ball.rotation.x -= 0.6;
    }, { skippable: false });

    let swing = aiSwing;
    if (userBat) {
      this.input.click = null;
      this.input.bunt = null;
      this.input.canvasSwing = false;
      hud.actionBar(null);
      sc.aim.visible = false;
      if (buntPress) swing = { bunt: true };
      else if (swingPress) {
        const pressT = (swingPress.t - flightStart) / scale;
        swing = { dt: pressT + 0.15 - pitch.time, aim: swingPress.aim };
      }
    }
    aimUpd();
    hud.hint('');

    const judged = E.judge(pitch, swing);
    this.addPitchMark(pitch);
    hud.pitchInfo(pitch, PITCH_TYPES[pitch.pitchType]);
    if (userBat && swing && !swing.bunt) hud.timing(swing.dt);

    const before = s.bases.map((b) => b && { ...b });
    const result = E.apply(judged);

    if (judged.flight) {
      hud.zoneShow(null);
      this.setBehindPlateVisible(true);
      await this.animateBattedBall(judged, result, before, batter);
    } else {
      // 포수 미트로
      const end = { ...pitch.final };
      const c = this.models.fielders.C;
      c.play('catcher', { catchT: true });
      await this.clip(0.12, (u) => sc.ball.position.set(end.x, end.y - u * 0.05, u * 1.0), { skippable: false });
      if (judged.outcome.type === 'hbp') this.models.batter.play('run');
      await this.wait(0.25);
      sc.ball.visible = false;
      hud.flash(callText(judged.outcome, result), callKind(judged.outcome.type));
      if (result.paEnded && ['BB', 'HBP'].includes(result.batterResult)) {
        hud.zoneShow(null);
        this.setBehindPlateVisible(true);
        await this.animateRunners(before, result, batter, { walk: true });
      }
      await this.wait(result.paEnded ? 1.4 : 0.9);
    }

    if (result.paEnded) hud.flash(result.description, resultKind(result));
    hud.update(s, this.engine);
    sc.stadium.scoreboard.update(s);
    if (result.paEnded) await this.wait(1.2);
    sc.ball.visible = false;
    if (s.gameOver) { hud.zoneShow(null); return; }
    if (result.inningOver) {
      hud.zoneShow(null);
      const label = `${s.inning}회${s.half === 'top' ? '초' : '말'}`;
      const sub = `${s.teams.away.abbr} ${s.runs.away} : ${s.runs.home} ${s.teams.home.abbr}`;
      this.setupHalfInning();
      await this.banner(result.ghostRunner ? `${label} · 승부치기` : `공수교대 — ${label}`, 2.0, sub);
    } else if (result.paEnded) {
      this.placeRunners();
    }
  }

  // 포수 시점 카메라일 때 포수·심판이 화면을 가리지 않도록
  setBehindPlateVisible(v) {
    const c = this.models.fielders.C;
    if (c) c.group.visible = v;
    if (this.models.umpire) this.models.umpire.group.visible = v;
  }

  // 9분할 존을 화면에 맞춤 (매 프레임, 카메라 갱신 직후)
  layoutZone() {
    if (!this.hud.zone?.mode) return;
    const sc = this.scene;
    if (this.view === 'bat') {
      const a = sc.project(-ZONE.halfWidth, ZONE.top, 0);
      const b = sc.project(ZONE.halfWidth, ZONE.bottom, 0);
      this.hud.zoneLayout({ cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
    } else {
      // 투구 선택용: 실제 존 위치에 맞추되 누르기 쉽게 확대
      const c = sc.project(0, (ZONE.top + ZONE.bottom) / 2, 0);
      const h = Math.max(150, Math.min(250, sc.container.clientHeight * 0.3));
      const w = h * ((2 * ZONE.halfWidth) / (ZONE.top - ZONE.bottom));
      this.hud.zoneLayout({ cx: c.x, cy: c.y, w, h });
    }
  }

  replacePitcherModel() {
    const s = this.engine.state;
    const old = this.models.fielders.P;
    if (old) this.playRoot.remove(old.group);
    this.addFielder('P', currentPitcher(s), s.teams[fieldingSide(s)]);
  }

  // 사용자 투구: 구종 버튼 + 9분할(볼 영역 포함) 코스 클릭 + 투구 버튼
  awaitPitchChoice() {
    const s = this.engine.state;
    const p = currentPitcher(s);
    const hud = this.hud;
    let type = this.lastType && p.repertoire.includes(this.lastType) ? this.lastType : p.repertoire[0];
    let target = cellCenter(1, 1);
    hud.zoneShow('pitch', { batter: currentBatter(s), onCell: (t) => (target = t) });
    hud.zoneSelect(1, 1);
    return new Promise((resolve) => {
      const done = (auto) => {
        hud.actionBar(null);
        hud.hint('');
        this.input.click = null;
        this.input.selectType = null;
        hud.zoneShow('pitch', { batter: currentBatter(s) }); // 선택 해제, 클릭 비활성
        this.lastType = type;
        resolve(auto === 'auto' ? null : { type, target: { ...target } });
      };
      const render = () =>
        hud.actionBar([
          ...p.repertoire.map((k, i) => ({
            label: PITCH_TYPES[k].name, sub: String(i + 1), dot: PITCH_TYPES[k].color, sel: k === type,
            onClick: () => { type = k; render(); },
          })),
          { label: '투구 ▶', sub: 'Space', cls: 'go', onClick: () => done() },
        ]);
      render();
      this.input.selectType = (i) => { if (p.repertoire[i]) { type = p.repertoire[i]; render(); } };
      this.input.click = done;
      hud.hint('구종 선택 → 코스(9분할, 바깥 칸은 유인구) 클릭 → 투구');
    });
  }

  addPitchMark(pitch) {
    this.markCount++;
    this.hud.zoneMark(pitch.final.x, pitch.final.y, PITCH_TYPES[pitch.pitchType].color, this.markCount);
  }
  clearPitchMarks() {
    this.markCount = 0;
    this.hud.zoneClearMarks();
  }

  // ---------- 타구 연출 ----------
  async animateBattedBall(judged, result, before, batter) {
    const sc = this.scene;
    const { flight, batted } = judged;
    const pts = flight.pts;
    const total = pts[pts.length - 1].t;
    const type = batted.type;
    sc.zone.visible = false;
    sc.shake = Math.min(1, judged.swing.v0 / 45) * 0.6;

    const isFoul = judged.outcome.type === 'foul';
    const catchP = batted.catchPoint;
    const fielder = batted.fielderKey ? this.models.fielders[batted.fielderKey] : null;
    const caught = ['flyout', 'lineout', 'popout', 'foulout'].includes(type);
    const ground = type === 'groundout' || (type === 'single' && batted.infieldHit) || (type === 'error' && catchP && catchP.y < 0.5);
    const endT = caught || ground ? catchP.t : isFoul ? Math.min(total, 2.8) : type === 'hr' ? total : Math.min(total, (catchP?.t ?? total) + 0.2);

    // 수비 이동
    if (fielder && catchP && !isFoul) {
      const start = fielder.group.position.clone();
      const goal = V(catchP.x, 0, catchP.z);
      const runT = Math.max(0.3, catchP.t - 0.3);
      fielder.play('run', { speed: 1.1 });
      this.clip(runT, (u) => {
        fielder.group.position.lerpVectors(start, goal, Math.min(1, u * 1.05));
        fielder.faceTo(goal.x + 0.0001, goal.z);
        if (u >= 1) fielder.play('catch', { high: caught && catchP.y > 1.2 });
      }).catch(() => {});
    }
    // 내야수 베이스 커버
    if (!isFoul && ground) {
      const fb = this.models.fielders['1B'];
      if (fb && batted.fielderKey !== '1B') this.moveTo(fb, BASES.first.x - 0.4, BASES.first.z + 0.4, 1.0);
      else if (batted.fielderKey === '1B') this.moveTo(this.models.fielders.P, BASES.first.x, BASES.first.z, 1.4);
    }

    // 타자/주자 움직임 시작 (파울이면 제외)
    let runnersDone = Promise.resolve();
    if (!isFoul) {
      this.models.batter.play('run');
      runnersDone = this.animateRunners(before, result, batter, { hr: type === 'hr' });
    }

    // 공 + 카메라
    const followCam = type === 'hr' || (!ground && Math.hypot(pts[pts.length - 1].x, pts[pts.length - 1].z) > 40);
    if (type === 'hr') this.hud.flash('홈런!!!', 'hr');
    const camPos = V(), camLook = V();
    await this.clip(endT, (u) => {
      const p = sampleAt(pts, u * endT);
      sc.ball.position.set(p.x, p.y, p.z);
      if (followCam) {
        const dir = V(p.x, 0, p.z).normalize();
        const back = Math.hypot(p.x, p.z) * 0.45;
        camPos.set(p.x * 0.35 - dir.x * 6, 12 + p.y * 0.4, p.z * 0.35 + 26 - back * 0.25);
        camLook.set(p.x, Math.max(0, p.y * 0.8), p.z);
        sc.setCamera(camPos, camLook, { fov: 48, speed: 4 });
      } else {
        sc.setCamera(V(0, 20, 26), V(p.x * 0.7, 0, p.z * 0.7 - 10), { fov: 50, speed: 2.5 });
      }
    });

    if (isFoul) {
      this.hud.flash(judged.outcome.bunt ? (result.paEnded ? result.description : '번트 파울') : '파울', 'neutral');
      await this.wait(0.8);
      sc.ball.visible = false;
      this.models.batter.play('stance');
      return;
    }

    // 포구 후 송구
    if (caught && fielder) {
      sc.ball.position.copy(fielder.group.position).add(V(0, 1.5, 0));
      this.hud.flash('잡았다!', 'out');
      await this.wait(0.5);
      await this.throwBall(fielder, BASES.second, 0.9);
    } else if (ground && fielder) {
      sc.ball.position.copy(fielder.group.position).add(V(0, 0.9, 0));
      if (type === 'groundout') {
        fielder.play('throw');
        await this.wait(0.35);
        const target = result.batterResult === 'FC' || result.batterResult === 'GIDP' ? BASES.second : BASES.first;
        await this.throwBall(fielder, target, null);
        if (result.batterResult === 'GIDP') {
          await this.throwBall({ group: { position: V(BASES.second.x, 0, BASES.second.z) }, play() {} }, BASES.first, null);
        }
      }
    } else if (fielder && type !== 'hr') {
      // 외야 안타: 회수 후 내야로 송구
      sc.ball.position.copy(fielder.group.position).add(V(0, 1.2, 0));
      fielder.play('throw');
      await this.wait(0.35);
      await this.throwBall(fielder, BASES.second, null);
    }
    if (type === 'hr') {
      sc.ball.visible = false;
      sc.setCamera(V(-12, 6, 10), V(0, 1, -20), { fov: 50, speed: 1.5 });
    }
    await runnersDone;
    sc.ball.visible = false;
  }

  moveTo(model, x, z, dur) {
    const start = model.group.position.clone();
    const goal = V(x, start.y, z);
    model.play('run');
    return this.clip(dur, (u) => {
      model.group.position.lerpVectors(start, goal, u);
      model.faceTo(goal.x + 0.0001, goal.z);
      if (u >= 1) { model.play('ready'); model.faceTo(0, 0); }
    });
  }

  async throwBall(from, to, dur) {
    const sc = this.scene;
    const a = sc.ball.position.clone();
    const b = V(to.x, 1.3, to.z);
    const d = a.distanceTo(b);
    const T = dur ?? Math.max(0.35, d / 30);
    from.play?.('throw');
    await this.clip(T, (u) => {
      sc.ball.position.lerpVectors(a, b, u);
      sc.ball.position.y += Math.sin(u * Math.PI) * d * 0.06;
    });
  }

  // 주자 이동: 이전/이후 루 상태 비교
  animateRunners(before, result, batter, { hr = false, walk = false } = {}) {
    const jobs = [];
    const scoredIds = new Set(result.scored.map((r) => r.playerId));
    const after = result.basesAfter;
    const findAfter = (id) => after.findIndex((b) => b && b.playerId === id);

    // 기존 주자
    for (const r of this.models.runners) {
      let to;
      if (scoredIds.has(r.id)) to = 4;
      else {
        const j = findAfter(r.id);
        to = j >= 0 ? j + 1 : null; // null = 아웃
      }
      const from = r.base;
      if (to === from) continue;
      const out = to == null;
      jobs.push(this.runPath(r.model, from, out ? Math.min(4, from + 1) : to, r.player.speed ?? 60, { out, hr, walk }));
    }
    // 타자 주자
    const bm = this.models.batter;
    if (bm) {
      const br = result.batterResult;
      const map = { '1B': 1, '2B': 2, '3B': 3, HR: 4, BB: 1, HBP: 1, E: 1, FC: 1 };
      const to = map[br];
      if (to) jobs.push(this.runPath(bm, 0, to, batter.speed, { hr, walk }));
      else if (['GO', 'GIDP'].includes(br)) jobs.push(this.runPath(bm, 0, 1, batter.speed, { out: true }));
      else if (['FO', 'SF'].includes(br)) jobs.push(this.runPath(bm, 0, 1, batter.speed, { out: true, partial: 0.5 }));
    }
    return Promise.all(jobs);
  }

  runPath(model, from, to, speed = 60, { out = false, hr = false, walk = false, partial = 1 } = {}) {
    const way = [];
    const startPos = model.group.position.clone();
    way.push(startPos);
    for (let b = from + 1; b <= to; b++) way.push(V(BASE_ORDER[b].x, 0, BASE_ORDER[b].z));
    let len = 0;
    const seg = [];
    for (let i = 1; i < way.length; i++) { const l = way[i].distanceTo(way[i - 1]); seg.push(l); len += l; }
    len *= partial;
    const boost = this.engine.userBatting ? USER_OFFENSE.runBoost : 1;
    const v = (walk ? 3.5 : hr ? 6.5 : 7.6) * (0.85 + speed / 400) * boost;
    model.play(walk ? 'run' : 'run', { speed: walk ? 0.6 : 1 });
    const dur = Math.max(0.3, len / v);
    return this.clip(dur, (u) => {
      let d = u * len;
      let i = 0;
      while (i < seg.length - 1 && d > seg[i]) { d -= seg[i]; i++; }
      const a = way[i], b = way[i + 1] || way[i];
      const f = seg[i] ? Math.min(1, d / seg[i]) : 1;
      model.group.position.lerpVectors(a, b, f);
      model.faceTo(b.x + 0.0001, b.z);
      if (u >= 1) {
        if (out || to === 4) model.group.visible = false;
        else model.play('idle');
      }
    });
  }

  // ---------- 종료 ----------
  async finish() {
    const s = this.engine.state;
    this.scene.zone.visible = false;
    const winner = s.winner;
    const winTeam = winner === 'tie' ? null : s.teams[winner];
    for (const m of Object.values(this.models.fielders)) m.play(winTeam && s.teams[fieldingSide(s)] === winTeam ? 'celebrate' : 'idle');
    this.scene.setCamera(V(0, 9, 16), V(0, 1, -10), { fov: 50, speed: 1.2 });
    const userWon = this.engine.userSide && winner === this.engine.userSide;
    await this.wait(1.0);
    this.hud.final(s, { userWon, userSide: this.engine.userSide });
    this.onFinish?.({
      away: { name: s.teams.away.name, runs: s.runs.away, hits: s.hits.away, errors: s.errors.away },
      home: { name: s.teams.home.name, runs: s.runs.home, hits: s.hits.home, errors: s.errors.home },
      innings: s.inning,
      lineScore: s.lineScore,
      winner,
      userSide: this.engine.userSide,
    });
  }

  dispose() {
    this.stopped = true;
    this.disposeUpdater();
    this.disposeZoneHook();
    this.hud.zoneShow(null);
    this.hud.actionBar(null);
    this.clearModels();
    this.scene.scene.remove(this.playRoot);
    this.scene.zone.visible = false;
    this.scene.aim.visible = false;
    this.scene.target.visible = false;
    this.scene.ball.visible = false;
    this.clearPitchMarks();
    const el = this.scene.renderer.domElement;
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    // 진행 중인 연출 Promise 는 resolve 하지 않고 버린다 (경기 루프가 그대로 멈춤)
    this.waiters = [];
  }
}

function camArgs([pos, target, fov], speed) {
  return [pos, target, { fov, speed }];
}

function callText(outcome, result) {
  if (result.paEnded) return result.description;
  const t = outcome.type;
  if (t === 'swinging_strike' && outcome.bunt) return '번트 헛스윙';
  return { ball: '볼', called_strike: '스트라이크!', swinging_strike: '헛스윙!', foul: '파울', hbp: '몸에 맞는 공' }[t] || t;
}
function callKind(type) {
  return { ball: 'neutral', called_strike: 'strike', swinging_strike: 'strike', foul: 'neutral', hbp: 'neutral' }[type];
}
function resultKind(r) {
  if (r.batterResult === 'HR') return 'hr';
  if (['1B', '2B', '3B', 'BB', 'HBP', 'E'].includes(r.batterResult)) return 'hit';
  return 'out';
}

export { isStrike };
