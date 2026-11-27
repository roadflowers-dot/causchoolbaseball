// 경기 진행 컨트롤러: 엔진(규칙/물리) ↔ 3D 연출 ↔ HUD/입력 연결
import * as THREE from 'three';
import { GameEngine } from './engine.js';
import { currentBatter, currentPitcher, battingSide, fieldingSide } from './rules.js';
import { FIELDERS, BASES, BASE_ORDER, pitchPosition, sampleAt, ZONE, isStrike, MOUND_DIST } from './physics.js';
import { PlayerModel } from '../engine/player.js';
import { PITCH_TYPES } from '../data/teams.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UMPIRE_UNIFORM = { primary: '#1d2733', secondary: '#111111', pants: '#5a5f66', helmet: '#151515', jersey: '#1d2733', pinstripe: false };
const DIFFICULTY = { easy: 2.1, normal: 1.6, hard: 1.15 }; // 투구 체감 속도 배율(클수록 느림)

const CAM = {
  batting: () => [V(0, 2.9, 5.4), V(0, 0.75, -14), 36],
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
    this.time = 0;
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
      this.input.click?.();
    };
    this.onKey = (e) => {
      if (e.repeat) return;
      if (e.code === 'Space') { e.preventDefault(); this.input.click?.(); }
      if (e.code === 'Enter') this.skip = true;
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 5) this.input.selectType?.(n - 1);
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
    const newPA = s.balls === 0 && s.strikes === 0;
    if (newPA) {
      const changed = E.maybeAutoChangePitcher();
      if (changed) {
        this.replacePitcherModel();
        this.hud.flash(`투수 교체: ${changed.name}`, 'info');
      }
      this.setupBatter();
      this.clearPitchMarks();
      this.hud.update(s, E);
      sc.setCamera(...camArgs(CAM.broadcast(), 2.5));
      await this.wait(1.1);
    }
    this.resetFielders();
    this.models.batter?.play('stance');
    sc.setCamera(...camArgs(CAM.batting(), 3.2));
    sc.zone.visible = true;
    this.hud.update(s, E);

    const userPitch = E.userPitching && !this.auto;
    const userBat = E.userBatting && !this.auto;

    // 1) 투구 선택
    let choice = null;
    if (userPitch) choice = await this.awaitPitchChoice();
    else await this.wait(newPA ? 0.4 : 0.8);
    if (this.stopped) return;
    const pitch = E.planPitch(choice);
    sc.target.visible = false;

    // 2) 와인드업
    const pm = this.models.fielders.P;
    pm.play('pitch');
    this.hud.hint(userBat ? '마우스로 조준 · 스페이스/클릭으로 스윙' : '');
    let swingPress = null;
    if (userBat) {
      sc.aim.visible = true;
      this.input.click = () => {
        if (swingPress != null) return;
        swingPress = { t: this.time, aim: { ...this.input.aim } };
        this.models.batter.play('swing');
      };
    }
    const scale = userBat ? DIFFICULTY[this.settings.difficulty] : 1.25;
    const aimUpd = sc.addUpdater(() => { if (sc.aim.visible) sc.aim.position.set(this.input.aim.x, this.input.aim.y, 0.03); });
    await this.wait(0.95, { skippable: false });

    // 3) 투구 비행
    const flightStart = this.time;
    const flightDur = pitch.time * scale;
    let aiSwing = null;
    if (!userBat) {
      aiSwing = E.aiSwing(pitch);
      if (aiSwing) {
        const startAt = (pitch.time + aiSwing.dt - 0.15) * scale;
        this.wait(Math.max(0, startAt), { skippable: false }).then(() => this.models.batter?.play('swing'));
      }
    }
    sc.ball.visible = true;
    sc.trail.clear();
    this.hud.pitchInfo(null);
    await this.clip(flightDur, (u) => {
      const p = pitchPosition(pitch, u);
      sc.ball.position.set(p.x, p.y, p.z);
      sc.ball.rotation.x -= 0.6;
    }, { skippable: false });
    // 스윙 판정용
    let swing = aiSwing;
    if (userBat) {
      this.input.click = null;
      sc.aim.visible = false;
      if (swingPress) {
        const pressT = (swingPress.t - flightStart) / scale;
        swing = { dt: pressT + 0.15 - pitch.time, aim: swingPress.aim };
      }
    }
    aimUpd();
    this.hud.hint('');

    const judged = E.judge(pitch, swing);
    this.addPitchMark(pitch);
    this.hud.pitchInfo(pitch, PITCH_TYPES[pitch.pitchType]);
    if (userBat && swing) this.hud.timing(swing.dt);

    const before = s.bases.map((b) => b && { ...b });
    const batter = currentBatter(s);
    const result = E.apply(judged);

    if (judged.flight) {
      await this.animateBattedBall(judged, result, before, batter);
    } else {
      // 포수 미트로
      const end = { ...pitch.final };
      const c = this.models.fielders.C;
      c.play('catcher', { catchT: true });
      await this.clip(0.12, (u) => sc.ball.position.set(end.x, end.y - u * 0.05, u * 1.0), { skippable: false });
      if (judged.outcome.type === 'hbp') {
        this.models.batter.play('run');
      }
      await this.wait(0.25);
      sc.ball.visible = false;
      this.hud.flash(callText(judged.outcome.type, result), callKind(judged.outcome.type));
      if (result.paEnded && ['BB', 'HBP'].includes(result.batterResult)) {
        await this.animateRunners(before, result, batter, { walk: true });
      }
      await this.wait(result.paEnded ? 1.4 : 0.9);
    }

    if (result.paEnded) this.hud.flash(result.description, resultKind(result));
    this.hud.update(s, this.engine);
    sc.stadium.scoreboard.update(s);
    if (result.paEnded) await this.wait(1.2);
    sc.ball.visible = false;
    if (s.gameOver) return;
    if (result.inningOver) {
      sc.zone.visible = false;
      const label = `${s.inning}회${s.half === 'top' ? '초' : '말'}`;
      const sub = `${s.teams.away.abbr} ${s.runs.away} : ${s.runs.home} ${s.teams.home.abbr}`;
      this.setupHalfInning();
      await this.banner(result.ghostRunner ? `${label} · 승부치기` : `공수교대 — ${label}`, 2.0, sub);
    } else if (result.paEnded) {
      this.placeRunners();
    }
  }

  replacePitcherModel() {
    const s = this.engine.state;
    const old = this.models.fielders.P;
    if (old) this.playRoot.remove(old.group);
    this.addFielder('P', currentPitcher(s), s.teams[fieldingSide(s)]);
  }

  awaitPitchChoice() {
    const s = this.engine.state;
    const p = currentPitcher(s);
    const sc = this.scene;
    sc.target.visible = true;
    let type = p.repertoire[0];
    const upd = sc.addUpdater(() => sc.target.position.set(this.input.aim.x, this.input.aim.y, 0.03));
    return new Promise((resolve) => {
      const done = (auto) => {
        this.hud.pitchPicker(null);
        this.input.click = null;
        this.input.selectType = null;
        upd();
        resolve(auto === 'auto' ? null : { type, target: { ...this.input.aim } });
      };
      this.hud.pitchPicker(p, type, (t) => { type = t; this.hud.pitchPicker(p, type, null, true); });
      this.input.selectType = (i) => {
        if (p.repertoire[i]) { type = p.repertoire[i]; this.hud.pitchPicker(p, type, null, true); }
      };
      this.input.click = done;
      this.hud.hint('구종 선택(1~5) · 마우스로 코스 지정 · 클릭/스페이스로 투구');
    });
  }

  addPitchMark(pitch) {
    const info = PITCH_TYPES[pitch.pitchType];
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(0.04, 20),
      new THREE.MeshBasicMaterial({ color: info.color, transparent: true, opacity: 0.9, depthTest: false })
    );
    m.renderOrder = 12;
    m.position.set(pitch.final.x, pitch.final.y, 0.04);
    this.scene.pitchMarks.add(m);
  }
  clearPitchMarks() {
    const g = this.scene.pitchMarks;
    while (g.children.length) g.remove(g.children[0]);
  }

  // ---------- 타구 연출 ----------
  async animateBattedBall(judged, result, before, batter) {
    const sc = this.scene;
    const { flight, batted } = judged;
    const pts = flight.pts;
    const total = pts[pts.length - 1].t;
    const type = batted.type;
    sc.zone.visible = false;
    this.clearPitchMarks();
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
      this.hud.flash(type === 'foulout' ? '파울 플라이 아웃' : '파울', 'neutral');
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
    const v = (walk ? 3.5 : hr ? 6.5 : 7.6) * (0.85 + speed / 400);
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

function callText(type, result) {
  if (result.paEnded) return result.description;
  return { ball: '볼', called_strike: '스트라이크!', swinging_strike: '헛스윙!', foul: '파울', hbp: '몸에 맞는 공' }[type] || type;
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
