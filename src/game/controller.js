// 경기 진행 컨트롤러: 엔진(규칙/물리) ↔ 3D 연출 ↔ HUD/입력/사운드 연결
import * as THREE from 'three';
import { GameEngine, USER_OFFENSE } from './engine.js';
import { currentBatter, currentPitcher, battingSide, fieldingSide } from './rules.js';
import { FIELDERS, BASES, BASE_ORDER, pitchPosition, sampleAt, ZONE, isStrike, MOUND_DIST } from './physics.js';
import { PlayerModel } from '../engine/player.js';
import { PITCH_TYPES } from '../data/teams.js';
import { cellCenter } from '../ui/hud.js';
import { audio } from '../engine/audio.js';
import * as talk from './commentary.js';
import { gameRecord } from './record.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UMPIRE_UNIFORM = { primary: '#1d2733', secondary: '#111111', pants: '#5a5f66', helmet: '#151515', jersey: '#1d2733', pinstripe: false };
const DIFFICULTY = { easy: 2.1, normal: 1.6, hard: 1.15 }; // 투구 체감 속도 배율(클수록 느림)
const HIT_TYPES = ['single', 'double', 'triple', 'hr'];
const PRACTICE_LABEL = {
  single: '안타', double: '2루타', triple: '3루타', hr: '홈런', groundout: '땅볼 아웃', flyout: '플라이 아웃',
  lineout: '라인드라이브 아웃', popout: '내야 뜬공', foulout: '파울 플라이 아웃', error: '실책 출루', foul: '파울',
};

const CAM = {
  // 공격: 포수 뒤 낮은 시점 (타자 어깨 너머로 투수를 봄)
  batting: () => [V(0, 1.25, 3.4), V(0, 0.5, -18), 46],
  // 수비: 투수 등 뒤에서 홈플레이트(타자)를 봄
  pitching: (lefty) => [V(lefty ? -0.95 : 0.95, 2.45, -25.5), V(0, 0.95, 0), 14],
  broadcast: () => [V(1.6, 4.2, -30), V(0, 1.0, 0.5), 30],
  overview: () => [V(0, 32, 34), V(0, 0, -40), 55],
};

export class GameController {
  // practice: null(정식 경기) | { mode: 'bat' | 'pitch', mine, opp } (연습 모드)
  constructor({ scene, away, home, userSide, hud, settings = {}, onFinish, practice = null }) {
    this.scene = scene;
    this.hud = hud;
    this.settings = { difficulty: 'normal', ...settings };
    this.engine = new GameEngine({ away, home, userSide });
    this.onFinish = onFinish;
    this.auto = false;
    this.skip = false;
    this.paused = false;
    this.models = { fielders: {}, batter: null, runners: [], umpire: null, extra: [] };
    this.waiters = [];
    this.input = { aim: { x: 0, y: (ZONE.top + ZONE.bottom) / 2 }, drag: null };
    this.touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.playRoot = new THREE.Group();
    scene.scene.add(this.playRoot);
    this.disposeUpdater = scene.addUpdater((dt) => this.tick(dt));
    this.bindInput();
    this.disposeZoneHook = scene.onPostCamera(() => this.layoutZone());
    this.time = 0;
    this.markCount = 0;
    this.timeScale = Number(new URLSearchParams(location.search).get('speed')) || 1; // 디버그용 배속
    this.baseScale = this.timeScale;
    hud.setAudioState(audio.prefs);
    if (practice) {
      this.practice = {
        mode: practice.mode || 'bat',
        mine: practice.mine,
        opp: practice.opp,
        settings: { pitchType: 'random', course: 'random' },
        stats: emptyPracticeStats(),
        last: '',
      };
      hud.setPractice(true);
    }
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
    return m.concat(this.models.runners.map((r) => r.model), this.models.extra);
  }

  // ---------- 입력 ----------
  // 마우스: 포인터 위치가 곧 조준점, 클릭 = 스윙
  // 터치: 화면 어디든 드래그하면 조준 원이 손가락 이동량만큼 움직임(손가락이 공을 가리지 않게), 스윙은 버튼
  bindInput() {
    const el = this.scene.renderer.domElement;
    el.style.touchAction = 'none';
    const clampAim = (x, y) => {
      const hw = ZONE.halfWidth + 0.35;
      return { x: Math.max(-hw, Math.min(hw, x)), y: Math.max(ZONE.bottom - 0.35, Math.min(ZONE.top + 0.35, y)) };
    };
    this.onMove = (e) => {
      if (e.pointerType === 'mouse') {
        const p = this.scene.screenToZone(e.clientX, e.clientY);
        if (p) this.input.aim = clampAim(p.x, p.y);
        return;
      }
      const d = this.input.drag;
      if (!d || d.id !== e.pointerId) return;
      const p = this.scene.screenToZone(e.clientX, e.clientY);
      if (!p) return;
      this.input.aim = clampAim(d.aim.x + (p.x - d.zone.x) * 0.55, d.aim.y + (p.y - d.zone.y) * 0.55); // 손가락 이동의 절반 정도로 정밀하게
    };
    this.onDown = (e) => {
      if (this.replaying) { this.skip = true; return; }
      if (e.pointerType === 'mouse') {
        if (e.button !== 0) return;
        this.onMove(e);
        if (this.input.canvasSwing) this.input.click?.();
        return;
      }
      const zone = this.scene.screenToZone(e.clientX, e.clientY);
      if (zone) this.input.drag = { id: e.pointerId, zone, aim: { ...this.input.aim } };
    };
    this.onUp = (e) => {
      if (this.input.drag?.id === e.pointerId) this.input.drag = null;
      if (this.replaying) this.skip = false;
    };
    this.onKey = (e) => {
      if (e.repeat) return;
      if (e.code === 'Space') { e.preventDefault(); this.input.click?.(); }
      if (e.code === 'Enter') this.skip = true;
      if (e.code === 'KeyB') this.input.bunt?.();
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 9) this.input.selectType?.(n - 1);
      if ((e.key === 'a' || e.key === 'A') && !this.practice) this.toggleAuto();
    };
    this.onKeyUp = (e) => { if (e.code === 'Enter') this.skip = false; };
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
  }

  toggleAuto(v = !this.auto) {
    this.auto = v;
    this.hud.setAuto(v);
    // 투구 선택 대기 중이면 AI 에게 넘김 (타격 중에는 스윙으로 오인하지 않도록 제외)
    if (v && this.input.selectType) this.input.click?.('auto');
  }

  toggleSound() {
    audio.unlock();
    audio.setSound(!audio.prefs.sound);
    this.hud.setAudioState(audio.prefs);
  }
  toggleVoice() {
    audio.setVoice(!audio.prefs.voice);
    this.hud.setAudioState(audio.prefs);
  }

  // 중계: 자막은 항상, 음성은 voice=true 일 때만 (투구마다 읽으면 밀리므로)
  announce(text, { voice = true } = {}) {
    if (!text) return;
    this.hud.caption(text);
    if (voice) audio.say(text);
  }

  // ---------- 모델 배치 ----------
  clearModels() {
    for (const m of this.allModels()) this.playRoot.remove(m.group);
    this.models = { fielders: {}, batter: null, runners: [], umpire: null, extra: [] };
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
      m.group.visible = true;
      m.group.position.set(f.x, pos === 'P' ? 0.25 : 0, pos === 'P' ? -MOUND_DIST + 0.3 : pos === 'C' ? 1.05 : f.z);
      if (pos === 'C') { m.group.rotation.y = Math.PI; m.play('catcher'); }
      else { m.faceTo(0, 0); m.play(pos === 'P' ? 'idle' : 'ready'); }
    }
  }

  makeBatterModel(b, team) {
    const m = new PlayerModel({ uniform: team.uniform, player: b, role: 'batter', teamAbbr: team.abbr });
    placeAtPlate(m, b);
    m.play('stance');
    return m;
  }

  setupBatter() {
    const s = this.engine.state;
    if (this.models.batter) this.playRoot.remove(this.models.batter.group);
    const m = this.makeBatterModel(currentBatter(s), s.teams[battingSide(s)]);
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
    if (this.practice) return this.runPractice();
    const s = this.engine.state;
    this.setupHalfInning();
    this.hud.update(s, this.engine);
    audio.organ('start');
    const title = `${s.teams.away.city} ${s.teams.away.name} 대 ${s.teams.home.city} ${s.teams.home.name}`;
    this.announce(`${title}, 경기 시작합니다!`);
    await this.banner(title.replace(' 대 ', ' vs '), 2.2);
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

  // 타격/투구 시점 컷 전환 + 9분할 존 표시
  setupPitchView(userPitch) {
    const sc = this.scene;
    const s = this.engine.state;
    this.view = userPitch ? 'pitch' : 'bat';
    const cut = (args) => sc.setCamera(args[0], args[1], { fov: args[2], speed: 3.2, snap: true });
    if (this.view === 'pitch') {
      cut(CAM.pitching(currentPitcher(s).throws === 'L'));
      this.setBehindPlateVisible(true);
    } else {
      cut(CAM.batting());
      this.setBehindPlateVisible(false); // 카메라가 포수 위치에 있으므로 포수/심판 숨김
    }
    this.hud.zoneShow(this.view, { batter: currentBatter(s) });
  }

  // 와인드업 → 투구 비행 → (사용자/AI) 스윙 입력. 반환: { pitch, swing }
  async deliverPitch({ choice, userBat }) {
    const E = this.engine;
    const sc = this.scene;
    const hud = this.hud;
    const pitch = E.planPitch(choice);
    let aiSwing = userBat ? null : E.aiSwing(pitch);

    this.models.fielders.P.play('pitch');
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
        { label: '번트', sub: this.touch ? '' : 'B', cls: 'bunt', onClick: doBunt },
        { label: '스윙', sub: this.touch ? '' : 'Space', cls: 'swing', onClick: doSwing },
      ]);
      hud.hint(this.touch ? '화면을 드래그해 조준 원을 공에 맞추고 스윙' : '마우스로 조준 원을 공 위치에 맞추고 타이밍에 스윙');
    } else if (aiSwing?.bunt) {
      this.wait(0.45, { skippable: false }).then(() => this.models.batter?.play('bunt'));
    }
    const scale = userBat ? DIFFICULTY[this.settings.difficulty] : 1.25;
    const aimUpd = sc.addUpdater(() => { if (sc.aim.visible) sc.aim.position.set(this.input.aim.x, this.input.aim.y, 0.03); });
    await this.wait(0.95, { skippable: false });

    const flightStart = this.time;
    const flightDur = pitch.time * scale;
    audio.release();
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
      swing = null;
      if (buntPress) swing = { bunt: true };
      else if (swingPress) {
        const pressT = (swingPress.t - flightStart) / scale;
        swing = { dt: pressT + 0.15 - pitch.time, aim: swingPress.aim };
      }
    }
    aimUpd();
    hud.hint('');
    return { pitch, swing };
  }

  // 판정 직후 효과음
  contactSound(judged, swing) {
    if (judged.flight) {
      const v0 = judged.swing.v0;
      if (judged.swing.bunt) audio.foulTip();
      else if (judged.outcome.type === 'foul' && v0 < 30) audio.foulTip();
      else audio.bat(v0 / 48);
    } else if (judged.outcome.type === 'swinging_strike') {
      audio.whiff();
      audio.mitt();
    } else if (swing === null || !swing) audio.mitt();
    else audio.mitt();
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
        this.announce(`투수 교체, 마운드에 ${changed.name} 선수가 오릅니다.`, { voice: false });
      }
      this.setupBatter();
      this.clearPitchMarks();
      hud.zoneShow(null);
      hud.update(s, E);
      this.announce(talk.paStart(s));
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
    const battingTeam = s.teams[battingSide(s)];
    this.setupPitchView(userPitch);

    // 1) 투구 선택
    let choice = null;
    if (userPitch) choice = await this.awaitPitchChoice();
    else await this.wait(newPA ? 0.5 : 0.8);
    if (this.stopped) return;

    // 2) 투구 + 스윙
    const { pitch, swing } = await this.deliverPitch({ choice, userBat });
    const judged = E.judge(pitch, swing);
    this.contactSound(judged, swing);
    this.addPitchMark(pitch);
    hud.pitchInfo(pitch, PITCH_TYPES[pitch.pitchType]);
    if (userBat && swing && !swing.bunt) hud.timing(swing.dt);

    const before = s.bases.map((b) => b && { ...b });
    const halfLabel = `${s.inning}회${s.half === 'top' ? '초' : '말'}`;
    const result = E.apply(judged);

    if (judged.flight) {
      hud.zoneShow(null);
      this.setBehindPlateVisible(true);
      await this.animateBattedBall(judged, result, before, batter);
    } else {
      // 포수 미트로
      const end = { ...pitch.final };
      this.models.fielders.C.play('catcher', { catchT: true });
      await this.clip(0.12, (u) => sc.ball.position.set(end.x, end.y - u * 0.05, u * 1.0), { skippable: false });
      if (judged.outcome.type === 'hbp') this.models.batter.play('run');
      await this.wait(0.25);
      sc.ball.visible = false;
      hud.flash(callText(judged.outcome, result), callKind(judged.outcome.type));
      if (!result.paEnded) this.announce(talk.pitchCall(judged.outcome, s), { voice: false });
      if (result.paEnded && ['BB', 'HBP'].includes(result.batterResult)) {
        hud.zoneShow(null);
        this.setBehindPlateVisible(true);
        await this.animateRunners(before, result, batter, { walk: true });
      }
      await this.wait(result.paEnded ? 1.4 : 0.9);
    }

    if (result.paEnded) {
      hud.flash(result.description, resultKind(result));
      this.announce(talk.paResult(result, judged, s, before));
      crowdReact(result, judged);
    } else if (judged.outcome.type === 'foul' && judged.flight) {
      this.announce(talk.pitchCall(judged.outcome, s), { voice: false });
    }
    hud.update(s, this.engine);
    sc.stadium.scoreboard.update(s);
    if (result.paEnded) await this.wait(1.2);
    sc.ball.visible = false;

    // 리플레이: 홈런, 3루타, 끝내기
    if (judged.flight && (['HR', '3B'].includes(result.batterResult) || result.walkoff)) {
      await this.replay(pitch, judged, batter, battingTeam);
    }

    if (s.gameOver) { hud.zoneShow(null); return; }
    if (result.inningOver) {
      hud.zoneShow(null);
      const label = `${s.inning}회${s.half === 'top' ? '초' : '말'}`;
      const sub = `${s.teams.away.abbr} ${s.runs.away} : ${s.runs.home} ${s.teams.home.abbr}`;
      this.setupHalfInning();
      audio.organ('inning');
      this.announce(talk.inningChange(s, halfLabel));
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
    let target = this.lastTarget || cellCenter(1, 1);
    hud.zoneShow('pitch', { batter: currentBatter(s), onCell: (t) => (target = t) });
    const sel = this.lastCell || { r: 1, c: 1 };
    hud.zoneSelect(sel.r, sel.c);
    return new Promise((resolve) => {
      const done = (auto) => {
        hud.actionBar(null);
        hud.hint('');
        this.input.click = null;
        this.input.selectType = null;
        this.lastCell = hud.zone?.selected || sel;
        hud.zoneShow('pitch', { batter: currentBatter(s) }); // 선택 해제, 클릭 비활성
        this.lastType = type;
        this.lastTarget = target;
        resolve(auto === 'auto' ? null : { type, target: { ...target } });
      };
      const render = () =>
        hud.actionBar([
          ...p.repertoire.map((k, i) => ({
            label: PITCH_TYPES[k].name, sub: this.touch ? '' : String(i + 1), dot: PITCH_TYPES[k].color, sel: k === type,
            onClick: () => { type = k; render(); },
          })),
          { label: '투구 ▶', sub: this.touch ? '' : 'Space', cls: 'go', onClick: () => done() },
        ]);
      render();
      this.input.selectType = (i) => { if (p.repertoire[i]) { type = p.repertoire[i]; render(); } };
      this.input.click = done;
      hud.hint('구종 선택 → 코스(9분할, 바깥 칸은 유인구) 선택 → 투구');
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

  // ---------- 연습 모드 ----------
  async runPractice() {
    this.setPracticeMode(this.practice.mode);
    this.announce(this.practice.mode === 'bat' ? '타격 연습을 시작합니다.' : '투구 연습을 시작합니다.');
    while (!this.stopped) await this.practicePitch();
  }

  // 모드에 맞게 팀 배치: 타격 연습 = 내 팀 공격(상대 투수는 모든 구종), 투구 연습 = 내 팀 수비
  setPracticeMode(mode) {
    const P = this.practice;
    P.mode = mode;
    P.stats = emptyPracticeStats();
    P.last = '';
    const allPitches = Object.keys(PITCH_TYPES);
    if (mode === 'bat') {
      const opp = { ...P.opp, pitchers: P.opp.pitchers.map((p, i) => (i === 0 ? { ...p, repertoire: allPitches, control: Math.max(p.control, 80) } : p)) };
      this.engine = new GameEngine({ away: P.mine, home: opp, userSide: 'away' });
    } else {
      this.engine = new GameEngine({ away: P.opp, home: P.mine, userSide: 'home' });
    }
    this.setupHalfInning();
    this.setupBatter();
    this.clearPitchMarks();
    this.renderPracticePanel();
  }

  renderPracticePanel() {
    const P = this.practice;
    this.hud.practicePanel(
      { mode: P.mode, settings: P.settings, types: Object.entries(PITCH_TYPES).map(([k, t]) => [k, t.name]), stats: P.stats, last: P.last },
      (change) => {
        if (change.mode && change.mode !== P.mode) {
          this.pendingMode = change.mode;
          this.input.click?.('auto'); // 투구 선택 대기 중이면 해제
        } else Object.assign(P.settings, change);
        this.renderPracticePanel();
      }
    );
  }

  practiceChoice() {
    const P = this.practice;
    const p = currentPitcher(this.engine.state);
    const type = P.settings.pitchType === 'random' ? p.repertoire[Math.floor(Math.random() * p.repertoire.length)] : P.settings.pitchType;
    const hw = ZONE.halfWidth, mid = (ZONE.top + ZONE.bottom) / 2, hh = (ZONE.top - ZONE.bottom) / 2;
    const k = P.settings.course === 'middle' ? 0.1 : P.settings.course === 'strike' ? 0.75 : 1.35;
    return { type, target: { x: (Math.random() * 2 - 1) * hw * k, y: mid + (Math.random() * 2 - 1) * hh * k } };
  }

  async practicePitch() {
    const P = this.practice;
    if (this.pendingMode) {
      const m = this.pendingMode;
      this.pendingMode = null;
      this.setPracticeMode(m);
    }
    const E = this.engine;
    const s = E.state;
    const sc = this.scene;
    const hud = this.hud;
    const userBat = P.mode === 'bat';
    this.resetFielders();
    placeAtPlate(this.models.batter, currentBatter(s));
    this.models.batter.group.visible = true;
    this.models.batter.play('stance');
    if (this.markCount >= 8) this.clearPitchMarks();
    hud.update(s, E);
    this.setupPitchView(!userBat);

    let choice;
    if (userBat) {
      await this.wait(0.7);
      choice = this.practiceChoice();
    } else {
      choice = await this.awaitPitchChoice();
      if (this.pendingMode) return;
    }
    if (this.stopped) return;
    const { pitch, swing } = await this.deliverPitch({ choice, userBat });
    const judged = E.judge(pitch, swing);
    this.contactSound(judged, swing);
    this.addPitchMark(pitch);
    hud.pitchInfo(pitch, PITCH_TYPES[pitch.pitchType]);
    if (userBat && swing && !swing.bunt) hud.timing(swing.dt);

    // 통계 + 결과 문구
    const st = P.stats;
    const type = judged.batted?.type;
    const label = type ? PRACTICE_LABEL[type] || type : { ball: '볼', called_strike: '스트라이크', swinging_strike: '헛스윙', hbp: '몸에 맞는 공' }[judged.outcome.type];
    let detail = '';
    if (judged.flight && !judged.swing.bunt) {
      const ev = Math.round(judged.swing.v0 * 3.6);
      const dist = talk.distanceOf(judged.flight);
      detail = ` · 타구속도 ${ev}km/h · 발사각 ${Math.round(judged.swing.launch)}° · 비거리 ${dist}m`;
      if (type !== 'foul') { st.evSum += ev; st.best = Math.max(st.best, dist); }
    }
    if (userBat) {
      if (swing) st.swings++;
      if (judged.flight && type !== 'foul') st.contacts++;
      if (HIT_TYPES.includes(type)) st.hits++;
      if (type === 'hr') st.hr++;
    } else {
      st.pitches++;
      if (isStrike(pitch.final.x, pitch.final.y) || judged.outcome.type !== 'ball') st.strikes++;
      if (judged.outcome.type === 'swinging_strike') st.whiffs++;
      if (HIT_TYPES.includes(type)) st.hits++;
    }
    P.last = `${PITCH_TYPES[pitch.pitchType].name} ${pitch.kmh}km/h → <span style="color:${HIT_TYPES.includes(type) ? '#8ff0b0' : '#fff'}">${label}</span>${detail}`;
    this.renderPracticePanel();
    hud.flash(label, type === 'hr' ? 'hr' : HIT_TYPES.includes(type) ? 'hit' : 'neutral');
    if (type === 'hr') { audio.cheer(0.8, 3); this.announce(`넘어갑니다! 비거리 ${talk.distanceOf(judged.flight)}미터!`); }

    if (judged.flight) {
      hud.zoneShow(null);
      this.setBehindPlateVisible(true);
      await this.animateBattedBall(judged, null, null, currentBatter(s), { practice: true });
    } else {
      const end = { ...pitch.final };
      this.models.fielders.C.play('catcher', { catchT: true });
      await this.clip(0.12, (u) => sc.ball.position.set(end.x, end.y - u * 0.05, u * 1.0), { skippable: false });
      await this.wait(0.3);
    }
    sc.ball.visible = false;
    await this.wait(0.6);
  }

  // ---------- 타구 연출 ----------
  async animateBattedBall(judged, result, before, batter, { practice = false } = {}) {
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
    if (practice) result = null;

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

    // 타자/주자 움직임 시작 (파울·연습이면 제외)
    let runnersDone = Promise.resolve();
    if (!isFoul && !practice) {
      this.models.batter.play('run');
      runnersDone = this.animateRunners(before, result, batter, { hr: type === 'hr' });
    }

    // 공 + 카메라
    const followCam = type === 'hr' || (!ground && Math.hypot(pts[pts.length - 1].x, pts[pts.length - 1].z) > 40);
    if (type === 'hr' && !practice) this.hud.flash('홈런!!!', 'hr');
    if (!isFoul && (type === 'hr' || flight.hitFence)) audio.cheer(type === 'hr' ? 1 : 0.6, type === 'hr' ? 4 : 2.5);
    const camPos = V(), camLook = V();
    let caughtSound = false;
    await this.clip(endT, (u) => {
      const p = sampleAt(pts, u * endT);
      sc.ball.position.set(p.x, p.y, p.z);
      if (u >= 1 && (caught || ground) && !caughtSound) { caughtSound = true; audio.glove(); }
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
      if (!practice) this.hud.flash(judged.outcome.bunt ? (result?.paEnded ? result.description : '번트 파울') : '파울', 'neutral');
      await this.wait(0.8);
      sc.ball.visible = false;
      this.models.batter.play('stance');
      return;
    }

    // 포구 후 송구
    if (caught && fielder) {
      sc.ball.position.copy(fielder.group.position).add(V(0, 1.5, 0));
      if (!practice) this.hud.flash('잡았다!', 'out');
      await this.wait(0.5);
      await this.throwBall(fielder, BASES.second, 0.9);
    } else if (ground && fielder) {
      sc.ball.position.copy(fielder.group.position).add(V(0, 0.9, 0));
      if (type === 'groundout') {
        fielder.play('throw');
        await this.wait(0.35);
        const br = result?.batterResult;
        const target = br === 'FC' || br === 'GIDP' ? BASES.second : BASES.first;
        await this.throwBall(fielder, target, null);
        audio.glove();
        if (br === 'GIDP') {
          await this.throwBall({ group: { position: V(BASES.second.x, 0, BASES.second.z) }, play() {} }, BASES.first, null);
          audio.glove();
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
      if (!practice) sc.setCamera(V(-12, 6, 10), V(0, 1, -20), { fov: 50, speed: 1.5 });
    }
    await runnersDone;
    sc.ball.visible = false;
  }

  // ---------- 리플레이 ----------
  // 슬로모션으로 측면에서 스윙 → 공을 따라가는 카메라. 탭/Enter 로 건너뛰기
  async replay(pitch, judged, batter, team) {
    const sc = this.scene;
    const hud = this.hud;
    const pts = judged.flight.pts;
    this.replaying = true;
    this.skip = false;
    hud.replayBadge(true);
    hud.zoneShow(null);
    hud.caption(null);
    this.resetFielders();
    this.setBehindPlateVisible(true);
    for (const r of this.models.runners) r.model.group.visible = false;
    if (this.models.batter) this.models.batter.group.visible = false;
    const m = this.makeBatterModel(batter, team);
    this.playRoot.add(m.group);
    this.models.extra.push(m);
    const slow = 0.35;
    this.timeScale = this.baseScale * slow;

    try {
      // 샷 1: 타자 정면 낮은 각도에서 투구 마지막 구간 + 스윙
      const side = batter.bats === 'L' ? -1 : 1;
      sc.setCamera(V(side * 3.6, 1.15, -1.6), V(-side * 0.3, 1.0, -0.6), { fov: 38, snap: true });
      const u0 = 0.55;
      const approach = pitch.time * (1 - u0);
      this.wait(Math.max(0, approach - 0.15)).then(() => m.play('swing'));
      sc.ball.visible = true;
      sc.trail.clear();
      await this.clip(approach, (u) => {
        const p = pitchPosition(pitch, u0 + (1 - u0) * u);
        sc.ball.position.set(p.x, p.y, p.z);
      });
      audio.bat(judged.swing.v0 / 48);
      // 샷 2: 높은 곳에서 타구를 따라감 (조금 덜 느리게)
      this.timeScale = this.baseScale * 0.6;
      const dur = Math.min(pts[pts.length - 1].t, judged.batted.type === 'hr' ? 6 : 4);
      const cam = V(), look = V();
      sc.setCamera(V(side * 6, 3, 6), V(0, 2, -10), { fov: 45, snap: true });
      await this.clip(dur, (u) => {
        const p = sampleAt(pts, u * dur);
        sc.ball.position.set(p.x, p.y, p.z);
        cam.set(p.x * 0.55 + side * 8, Math.max(3, p.y * 0.7 + 4), p.z * 0.55 + 14);
        look.set(p.x, p.y, p.z);
        sc.setCamera(cam, look, { fov: 42, speed: 3 });
      });
      await this.wait(0.6);
    } finally {
      this.timeScale = this.baseScale;
      this.skip = false;
      this.replaying = false;
      sc.ball.visible = false;
      this.playRoot.remove(m.group);
      this.models.extra = this.models.extra.filter((x) => x !== m);
      for (const r of this.models.runners) r.model.group.visible = true;
      hud.replayBadge(false);
    }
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
    const bm = this.models.batter;
    if (bm) {
      const br = result.batterResult;
      const map = { '1B': 1, '2B': 2, '3B': 3, HR: 4, BB: 1, HBP: 1, E: 1, FC: 1 };
      const to = map[br];
      if (to) jobs.push(this.runPath(bm, 0, to, batter.speed, { hr, walk }));
      else if (['GO', 'GIDP', 'SAC'].includes(br)) jobs.push(this.runPath(bm, 0, 1, batter.speed, { out: true }));
      else if (['FO', 'SF'].includes(br)) jobs.push(this.runPath(bm, 0, 1, batter.speed, { out: true, partial: 0.5 }));
    }
    return Promise.all(jobs);
  }

  runPath(model, from, to, speed = 60, { out = false, hr = false, walk = false, partial = 1 } = {}) {
    const way = [];
    way.push(model.group.position.clone());
    for (let b = from + 1; b <= to; b++) way.push(V(BASE_ORDER[b].x, 0, BASE_ORDER[b].z));
    let len = 0;
    const seg = [];
    for (let i = 1; i < way.length; i++) { const l = way[i].distanceTo(way[i - 1]); seg.push(l); len += l; }
    len *= partial;
    const boost = this.engine.userBatting ? USER_OFFENSE.runBoost : 1;
    const v = (walk ? 3.5 : hr ? 6.5 : 7.6) * (0.85 + speed / 400) * boost;
    model.play('run', { speed: walk ? 0.6 : 1 });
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
    const userSide = this.engine.userSide;
    const userWon = userSide && winner === userSide;
    audio.cheer(1, 5);
    audio.organ('charge');
    this.announce(talk.gameEnd(s));
    await this.wait(1.0);
    this.hud.final(s, { userWon, userSide });
    this.onFinish?.(gameRecord(s, userSide, this.engine));
  }

  dispose() {
    this.stopped = true;
    audio.stopVoice();
    this.disposeUpdater();
    this.disposeZoneHook();
    this.hud.zoneShow(null);
    this.hud.actionBar(null);
    this.hud.setPractice(false);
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
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    // 진행 중인 연출 Promise 는 resolve 하지 않고 버린다 (경기 루프가 그대로 멈춤)
    this.waiters = [];
  }
}

// ---------- 도우미 ----------
function placeAtPlate(m, b) {
  const lefty = b.bats === 'L';
  m.group.position.set(lefty ? 0.72 : -0.72, 0, 0.1);
  m.group.rotation.y = lefty ? -Math.PI / 2 : Math.PI / 2;
}

function emptyPracticeStats() {
  return { swings: 0, contacts: 0, hits: 0, hr: 0, evSum: 0, best: 0, pitches: 0, strikes: 0, whiffs: 0 };
}

function crowdReact(result, judged) {
  const br = result.batterResult;
  if (br === 'HR') { audio.organ('charge'); return; } // 함성은 타구 비행 중 이미 시작
  if (result.walkoff) { audio.cheer(1, 5); return; }
  if (['1B', '2B', '3B'].includes(br) || result.scored.length) audio.cheer(br === '1B' && !result.scored.length ? 0.35 : 0.7, 2.5);
  else if (br === 'K') audio.cheer(0.25, 1.5);
  else if (br === 'FO' && judged?.flight && talk.distanceOf(judged.flight) > 90) audio.groan();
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
