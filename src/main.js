import './styles.css';
import { BaseballScene } from './engine/scene.js';
import { watchAuth, loadProfile, saveGameResult } from './firebase.js';
import { renderLogin } from './ui/login.js';
import { HomeScreen, defaultProfile, teamFromProfile, opponentTeam } from './ui/home.js';
import { Hud } from './ui/hud.js';
import { GameController } from './game/controller.js';
import { resolveTeam } from './data/teams.js';
import * as THREE from 'three';

const canvasRoot = document.getElementById('scene');
const ui = document.getElementById('ui');
const quality = new URLSearchParams(location.search).get('q') === 'low' ? 'low' : 'high';

let scene;
try {
  scene = new BaseballScene(canvasRoot, { quality });
} catch (e) {
  ui.innerHTML = `<div class="fatal">WebGL을 초기화할 수 없습니다. 최신 브라우저에서 하드웨어 가속을 켜 주세요.<br><small>${e.message}</small></div>`;
  throw e;
}
window.__scene = scene; // 디버그용

let screen = null;
let user = null;
let profile = null;

function clearScreen() {
  screen?.dispose?.();
  screen = null;
  ui.innerHTML = '';
  ui.className = '';
}

function showLogin() {
  clearScreen();
  ui.className = 'screen-login';
  let a = 0;
  const stop = scene.addUpdater((dt) => {
    a += dt * 0.05;
    scene.setCamera(new THREE.Vector3(Math.sin(a) * 70, 38, 30 + Math.cos(a) * 30), new THREE.Vector3(0, 0, -50), { fov: 50, speed: 1 });
  });
  screen = { dispose: stop };
  renderLogin(ui);
}

async function showHome() {
  clearScreen();
  ui.className = 'screen-home';
  if (!profile) {
    try {
      profile = (await loadProfile(user.uid)) || defaultProfile();
    } catch (e) {
      console.warn('프로필 로드 실패', e);
      profile = defaultProfile();
    }
    profile = { ...defaultProfile(), ...profile };
  }
  scene.setTimeOfDay(profile.timeOfDay || 'day');
  screen = new HomeScreen(ui, {
    scene,
    user,
    profile,
    onStart: (pf) => {
      profile = pf;
      startGame(pf);
    },
    onPractice: (pf, mode) => {
      profile = pf;
      startGame(pf, { practice: mode });
    },
  });
}

function startGame(pf, { practice = null } = {}) {
  clearScreen();
  ui.className = 'screen-game';
  const mine = teamFromProfile(pf.team);
  const opp = opponentTeam(pf.opponentId, mine.uniform.jersey);
  const userSide = pf.side === 'spectate' ? null : pf.side;
  const homeT = pf.side === 'away' ? opp : mine;
  const awayT = pf.side === 'away' ? mine : opp;
  // 원정팀 상의는 회색 계열로 구분
  if (awayT.uniform.jersey.toLowerCase() === homeT.uniform.jersey.toLowerCase()) awayT.uniform = { ...awayT.uniform, jersey: '#a9adb2', pants: '#a9adb2' };

  let controller;
  const hud = new Hud(ui, {
    onAuto: () => controller.toggleAuto(),
    onSkip: (v) => (controller.skip = v),
    onExit: () => { if (practice || confirm('경기를 종료하고 홈으로 돌아갈까요?')) showHome(); },
    onSound: () => controller.toggleSound(),
    onVoice: () => controller.toggleVoice(),
    onBullpen: () => {
      const s = controller.engine.state;
      const side = controller.engine.userSide;
      const list = s.teams[side].pitchers.filter((p) => !controller.engine.usedPitchers.has(p.id));
      hud.showBullpen(list, (id) => {
        controller.engine.bringInReliever(side, id);
        controller.replacePitcherModel();
        hud.update(s, controller.engine);
        hud.flash('투수 교체', 'info');
      });
    },
  });
  controller = new GameController({
    scene,
    away: resolveTeam(awayT),
    home: resolveTeam(homeT),
    userSide,
    hud,
    settings: { difficulty: pf.difficulty },
    practice: practice ? { mode: practice, mine: resolveTeam(mine), opp: resolveTeam(opp) } : null,
    onFinish: async (result) => {
      hud.onFinalHome(() => showHome());
      try {
        await saveGameResult(user.uid, result);
      } catch (e) {
        console.warn('경기 기록 저장 실패', e);
      }
    },
  });
  window.__game = controller;
  screen = { dispose: () => controller.dispose() };
  controller.run().catch((e) => console.error(e));
}

watchAuth((u) => {
  const changed = (u?.uid || null) !== (user?.uid || null);
  user = u;
  if (!changed && screen) return;
  profile = null;
  if (u) showHome();
  else showLogin();
});
