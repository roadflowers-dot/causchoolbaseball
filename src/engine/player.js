// 절차적 선수 모델 + 관절 애니메이션
import * as THREE from 'three';
import { createJerseyTexture, createPinstripeTexture } from './textures.js';

const SKIN = [0xf1c9a5, 0xe0ac83, 0xc68a5c, 0x9a6440, 0x6e4529];
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...opts }));
  return matCache.get(key);
}

export class PlayerModel {
  constructor({ uniform, player, role = 'fielder', teamAbbr = '' }) {
    this.group = new THREE.Group();
    this.role = role;
    this.player = player;
    this.joints = {};
    this.decals = [];
    this.t = Math.random() * 10;
    this.anim = { name: 'idle', t: 0 };
    this.build(uniform, player, teamAbbr);
  }

  build(u, p, abbr) {
    const J = this.joints;
    const skinC = SKIN[Math.floor((p?.skin ?? 0.3) * SKIN.length) % SKIN.length];
    const skin = mat(skinC, { roughness: 0.6 });
    const jerseyMat = u.pinstripe
      ? new THREE.MeshStandardMaterial({ map: createPinstripeTexture(u.jersey, u.primary), roughness: 0.8 })
      : mat(u.jersey, { roughness: 0.8 });
    const trim = mat(u.primary, { roughness: 0.7 });
    const pants = u.pinstripe
      ? new THREE.MeshStandardMaterial({ map: createPinstripeTexture(u.pants, u.primary), roughness: 0.85 })
      : mat(u.pants, { roughness: 0.85 });
    const sock = mat(u.primary);
    const shoe = mat(0x111111, { roughness: 0.4 });
    const belt = mat(u.secondary === '#f3f3f3' ? '#222222' : u.secondary);
    const capMat = mat(u.helmet, { roughness: this.role === 'batter' ? 0.25 : 0.7, metalness: this.role === 'batter' ? 0.2 : 0 });

    const node = (name, parent, x = 0, y = 0, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      J[name] = g;
      return g;
    };
    const capsule = (parent, r, len, m, y = -len / 2 - r) => {
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 12), m);
      mesh.position.y = y;
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    const hips = node('hips', this.group, 0, 0.97, 0);
    // 골반/바지
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), pants);
    pelvis.scale.set(1.15, 0.8, 0.85);
    pelvis.castShadow = true;
    hips.add(pelvis);
    const beltM = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.05, 20), belt);
    beltM.scale.set(1.12, 1, 0.82);
    beltM.position.y = 0.1;
    hips.add(beltM);

    const torso = node('torso', hips, 0, 0.08, 0);
    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.26, 4, 16), jerseyMat);
    chest.scale.set(1.3, 1, 0.82);
    chest.position.y = 0.26;
    chest.castShadow = true;
    torso.add(chest);
    // 가슴 로고/등번호 (반투명 원통 조각)
    if (abbr) {
      const front = new THREE.Mesh(
        new THREE.CylinderGeometry(0.182, 0.182, 0.24, 24, 1, true, -1.1, 2.2),
        new THREE.MeshStandardMaterial({ map: createJerseyTexture({ text: abbr, number: p?.number ?? 0, color: u.primary, outline: u.secondary }), transparent: true, roughness: 0.8, depthWrite: false })
      );
      front.scale.set(1.3, 1, 0.84);
      this.decals.push(front);
      front.position.y = 0.3;
      torso.add(front);
      const back = new THREE.Mesh(
        new THREE.CylinderGeometry(0.182, 0.182, 0.26, 24, 1, true, Math.PI - 1.0, 2.0),
        new THREE.MeshStandardMaterial({ map: createJerseyTexture({ number: p?.number ?? 0, color: u.primary, outline: u.secondary, back: true }), transparent: true, roughness: 0.8, depthWrite: false })
      );
      back.scale.set(1.3, 1, 0.84);
      this.decals.push(back);
      back.position.y = 0.28;
      torso.add(back);
    }

    const neck = node('neck', torso, 0, 0.5, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), skin);
    head.scale.set(0.92, 1.08, 0.98);
    head.position.y = 0.1;
    head.castShadow = true;
    neck.add(head);
    // 모자 또는 헬멧
    if (this.role === 'batter' || this.role === 'runner') {
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.122, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), capMat);
      helmet.position.y = 0.12;
      helmet.castShadow = true;
      neck.add(helmet);
      const flap = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), capMat);
      flap.position.set(-0.1, 0.07, 0.0);
      flap.scale.set(0.5, 1, 1);
      neck.add(flap);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.012, 20, 1, false, -0.9, 1.8), capMat);
      brim.position.set(0, 0.13, 0.055);
      neck.add(brim);
    } else if (this.role === 'catcher') {
      const mask = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10, -1.3, 2.6, 0.4, 2.0), mat(0x1a1a1a, { wireframe: false, roughness: 0.4, metalness: 0.6 }));
      mask.position.y = 0.1;
      neck.add(mask);
      const capB = new THREE.Mesh(new THREE.SphereGeometry(0.113, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), capMat);
      capB.position.y = 0.13;
      neck.add(capB);
    } else {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.113, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), capMat);
      cap.position.y = 0.13;
      cap.castShadow = true;
      neck.add(cap);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 20, 1, false, -0.85, 1.7), capMat);
      brim.position.set(0, 0.135, 0.08);
      brim.scale.set(1, 1, 1.25);
      neck.add(brim);
    }

    // 팔
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      const sh = node('shoulder' + side, torso, s * 0.235, 0.42, 0);
      capsule(sh, 0.062, 0.17, jerseyMat); // 상완(소매)
      const sleeveTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.03, 12), trim);
      sleeveTrim.position.y = -0.2;
      sh.add(sleeveTrim);
      const el = node('elbow' + side, sh, 0, -0.29, 0);
      capsule(el, 0.05, 0.17, skin);
      const hand = node('hand' + side, el, 0, -0.28, 0);
      const hm = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), skin);
      hm.scale.set(0.9, 1.1, 0.7);
      hand.add(hm);
    }
    // 글러브 (왼손) — 타자/주자 제외
    if (this.role !== 'batter' && this.role !== 'runner') {
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), mat(this.role === 'catcher' ? 0x2a1a10 : 0x6b3e1d, { roughness: 0.55 }));
      glove.scale.set(1, 1.25, 0.55);
      glove.position.set(0, -0.04, 0.03);
      glove.castShadow = true;
      J.handL.add(glove);
    }
    // 배트: 몸통 기준 피벗에 붙이고, 양손은 IK 로 손잡이를 잡는다
    if (this.role === 'batter') {
      const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.013, 0.84, 16), mat(0xc8a06a, { roughness: 0.35 }));
      bat.position.y = 0.42;
      bat.castShadow = true;
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), mat(0x1a1a1a));
      const batG = new THREE.Group();
      batG.add(bat, knob);
      J.torso.add(batG);
      J.bat = batG;
    }

    // 다리
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      const hip = node('hip' + side, hips, s * 0.1, -0.02, 0);
      const thigh = capsule(hip, 0.085, 0.3, pants);
      thigh.scale.set(1, 1, 1.05);
      const knee = node('knee' + side, hip, 0, -0.45, 0);
      capsule(knee, 0.065, 0.12, pants, -0.1);
      capsule(knee, 0.06, 0.22, sock, -0.27);
      const foot = node('foot' + side, knee, 0, -0.44, 0);
      const shoeM = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.26), shoe);
      shoeM.position.set(0, -0.0, 0.06);
      shoeM.castShadow = true;
      foot.add(shoeM);
    }

    this.group.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    this.setMirror(p?.bats === 'L' && this.role === 'batter' || p?.throws === 'L' && this.role === 'pitcher');
  }

  // 모델 기본형은 좌우 반전 상태로 만들어져 있어, 우투/우타는 x축 반전(-1)으로 해부학적 오른손을 맞춘다
  setMirror(lefty) {
    this.group.scale.x = lefty ? 1 : -1;
    // 글자는 반전되지 않도록 보정
    for (const d of this.decals) d.scale.x = 1.3 * this.group.scale.x;
  }

  faceTo(x, z) {
    const dx = x - this.group.position.x, dz = z - this.group.position.z;
    if (Math.hypot(dx, dz) > 0.01) this.group.rotation.y = Math.atan2(dx, dz);
  }

  play(name, opts = {}) {
    this.anim = { name, t: 0, ...opts };
  }

  // 관절 회전값 리셋
  rest() {
    for (const k in this.joints) if (k !== 'bat') this.joints[k].rotation.set(0, 0, 0);
    this.joints.hips.position.y = 0.97;
    this.joints.shoulderL.rotation.z = -0.12;
    this.joints.shoulderR.rotation.z = 0.12;
  }

  // 배트 손잡이 위치/방향(몸통 좌표) → 배트 피벗 + 양팔 IK
  gripPose(key, wobble = 0, topHand = 0.12) {
    const J = this.joints;
    if (!J.bat) return;
    const g = _v1.set(key.g[0], key.g[1] + wobble, key.g[2]);
    const dir = _v2.set(key.d[0], key.d[1], key.d[2]).normalize();
    J.bat.position.copy(g);
    J.bat.quaternion.setFromUnitVectors(UP, dir);
    // 아래 손(왼손)=손잡이 끝, 위 손(오른손)=그 위
    solveArm(J.shoulderL, J.elbowL, g.clone().addScaledVector(dir, 0.03), _pole.set(-0.6, -1, -0.3));
    solveArm(J.shoulderR, J.elbowR, g.clone().addScaledVector(dir, topHand), _pole.set(0.8, -1, -0.2));
  }

  update(dt) {
    this.t += dt;
    const a = this.anim;
    a.t += dt;
    const J = this.joints;
    this.rest();
    const breathe = Math.sin(this.t * 2.2) * 0.02;
    switch (a.name) {
      case 'idle':
        J.torso.rotation.x = breathe;
        J.shoulderL.rotation.x = 0.05 + breathe;
        J.shoulderR.rotation.x = 0.05 - breathe;
        break;
      case 'ready': {
        // 수비 준비 자세
        const c = 0.6 + Math.sin(this.t * 3) * 0.03;
        J.hips.position.y = 0.97 - 0.18 * c;
        J.hipL.rotation.x = J.hipR.rotation.x = -0.75 * c;
        J.hipL.rotation.z = -0.18; J.hipR.rotation.z = 0.18;
        J.kneeL.rotation.x = J.kneeR.rotation.x = 1.2 * c;
        J.footL.rotation.x = J.footR.rotation.x = -0.45 * c;
        J.torso.rotation.x = 0.55 * c;
        J.neck.rotation.x = -0.45 * c;
        J.shoulderL.rotation.x = J.shoulderR.rotation.x = -0.6;
        J.elbowL.rotation.x = J.elbowR.rotation.x = -0.6;
        break;
      }
      case 'umpire':
        J.hips.position.y = 0.72;
        J.hipL.rotation.x = J.hipR.rotation.x = -1.0;
        J.hipL.rotation.z = -0.35; J.hipR.rotation.z = 0.35;
        J.kneeL.rotation.x = J.kneeR.rotation.x = 1.5;
        J.footL.rotation.x = J.footR.rotation.x = -0.5;
        J.torso.rotation.x = 0.35;
        J.neck.rotation.x = -0.3;
        J.shoulderL.rotation.x = J.shoulderR.rotation.x = -0.5;
        J.elbowL.rotation.x = J.elbowR.rotation.x = -1.2;
        break;
      case 'catcher':
        J.hips.position.y = 0.52;
        J.hipL.rotation.x = J.hipR.rotation.x = -1.65;
        J.hipL.rotation.z = -0.45; J.hipR.rotation.z = 0.45;
        J.kneeL.rotation.x = J.kneeR.rotation.x = 2.35;
        J.footL.rotation.x = J.footR.rotation.x = -0.6;
        J.torso.rotation.x = 0.25;
        J.neck.rotation.x = -0.2;
        J.shoulderL.rotation.x = -1.3 - (a.catchT ? Math.min(1, a.t * 6) * 0.3 : 0);
        J.elbowL.rotation.x = -0.4;
        J.shoulderR.rotation.x = -0.3;
        J.elbowR.rotation.x = -1.2;
        break;
      case 'run': {
        const sp = a.speed ?? 1;
        const ph = this.t * 11 * sp;
        const s = Math.sin(ph), c = Math.cos(ph);
        J.hips.position.y = 0.95 + Math.abs(c) * 0.06;
        J.hipL.rotation.x = s * 0.9;
        J.hipR.rotation.x = -s * 0.9;
        J.kneeL.rotation.x = Math.max(0, -s) * 1.4 + 0.25;
        J.kneeR.rotation.x = Math.max(0, s) * 1.4 + 0.25;
        J.torso.rotation.x = 0.28;
        J.shoulderL.rotation.x = -s * 1.0;
        J.shoulderR.rotation.x = s * 1.0;
        J.elbowL.rotation.x = J.elbowR.rotation.x = -1.4;
        break;
      }
      case 'stance': {
        // 타격 준비: 옆으로 서서 배트를 뒤쪽 어깨 위로
        const w = Math.sin(this.t * 2.5) * 0.03;
        J.hips.position.y = 0.88;
        J.hipL.rotation.x = -0.25; J.hipR.rotation.x = -0.25;
        J.hipL.rotation.z = -0.25; J.hipR.rotation.z = 0.25;
        J.kneeL.rotation.x = J.kneeR.rotation.x = 0.45;
        J.footL.rotation.x = J.footR.rotation.x = -0.2;
        J.torso.rotation.x = 0.22;
        J.torso.rotation.y = 0.25;
        J.neck.rotation.y = -1.1;
        this.gripPose(BAT_KEYS[0], w);
        break;
      }
      case 'bunt': {
        // 번트 자세: 투수 쪽으로 몸을 돌리고 배트를 몸 앞에 수평으로 (0.2초 동안 전환)
        const e = ease(Math.min(1, a.t / 0.2));
        J.hips.position.y = lerp(0.88, 0.78, e);
        J.hipL.rotation.x = J.hipR.rotation.x = lerp(-0.25, -0.6, e);
        J.hipL.rotation.z = -0.25; J.hipR.rotation.z = 0.25;
        J.kneeL.rotation.x = J.kneeR.rotation.x = lerp(0.45, 0.95, e);
        J.footL.rotation.x = J.footR.rotation.x = -0.35;
        J.torso.rotation.x = lerp(0.22, 0.35, e);
        J.torso.rotation.y = lerp(0.25, -1.15, e);
        J.neck.rotation.y = lerp(-1.1, 0, e);
        J.neck.rotation.x = -0.3;
        this.gripPose(lerpKey(BAT_KEYS[0], BUNT_KEY, e), 0, lerp(0.12, 0.38, e));
        break;
      }
      case 'swing': {
        // 0~0.3s 스윙: 하체 → 몸통 회전 → 배트 순
        const u = Math.min(1, a.t / 0.3);
        const e = ease(u);
        J.hips.position.y = 0.88;
        J.hipL.rotation.x = lerp(-0.25, -0.6, e); J.hipR.rotation.x = lerp(-0.25, 0.1, e);
        J.hipL.rotation.z = -0.25; J.hipR.rotation.z = 0.25;
        J.kneeL.rotation.x = lerp(0.45, 0.15, e); J.kneeR.rotation.x = lerp(0.45, 0.7, e);
        J.footR.rotation.x = lerp(-0.2, 0.5, e);
        J.torso.rotation.x = 0.22;
        J.torso.rotation.y = lerp(0.25, -1.5, ease(Math.min(1, u * 1.3)));
        J.neck.rotation.y = lerp(-1.1, 0.3, e);
        // 키프레임 보간
        const k = u * (BAT_KEYS.length - 1);
        const i = Math.min(BAT_KEYS.length - 2, Math.floor(k));
        this.gripPose(lerpKey(BAT_KEYS[i], BAT_KEYS[i + 1], ease(k - i)), 0);
        break;
      }
      case 'pitch': {
        // 0~1.2s 와인드업 → 릴리스(약 0.95s) → 팔로스루
        const t = a.t;
        const lift = ease(Math.min(1, t / 0.55)) * (t < 0.8 ? 1 : Math.max(0, 1 - (t - 0.8) / 0.15));
        const stride = ease(Math.max(0, Math.min(1, (t - 0.6) / 0.3)));
        const arm = Math.max(0, Math.min(1, (t - 0.55) / 0.45));
        J.hips.position.y = 0.97 - stride * 0.15;
        J.hipL.rotation.x = -lift * 1.4 - stride * 0.7;
        J.kneeL.rotation.x = lift * 1.6 + stride * 0.3;
        J.hipR.rotation.x = stride * 0.5;
        J.kneeR.rotation.x = stride * 0.5;
        J.torso.rotation.y = lerp(1.2 * Math.min(1, t / 0.5), -0.3, ease(arm));
        J.torso.rotation.x = lerp(0, 0.75, ease(arm));
        J.shoulderR.rotation.x = arm < 0.5 ? lerp(0, 1.2, arm * 2) : lerp(1.2, -3.2, (arm - 0.5) * 2) * 1 ;
        J.shoulderR.rotation.z = 0.5;
        J.elbowR.rotation.x = arm < 0.7 ? -1.6 : lerp(-1.6, -0.2, (arm - 0.7) / 0.3);
        J.shoulderL.rotation.x = -1.1 + arm * 1.2;
        J.elbowL.rotation.x = -1.2;
        break;
      }
      case 'throw': {
        const u = Math.min(1, a.t / 0.45);
        J.torso.rotation.y = lerp(0.9, -0.5, ease(u));
        J.torso.rotation.x = 0.2 + u * 0.3;
        J.shoulderR.rotation.x = lerp(1.0, -2.6, ease(u));
        J.shoulderR.rotation.z = 0.6;
        J.elbowR.rotation.x = -1.2 + u;
        J.shoulderL.rotation.x = -1.0;
        J.hipL.rotation.x = -0.5; J.kneeL.rotation.x = 0.4;
        break;
      }
      case 'catch': {
        J.shoulderL.rotation.x = a.high ? -2.8 : -1.2;
        J.shoulderL.rotation.z = -0.2;
        J.elbowL.rotation.x = -0.3;
        J.torso.rotation.x = a.high ? -0.05 : 0.5;
        if (!a.high) {
          J.hips.position.y = 0.8;
          J.hipL.rotation.x = J.hipR.rotation.x = -0.8;
          J.kneeL.rotation.x = J.kneeR.rotation.x = 1.1;
        }
        break;
      }
      case 'celebrate': {
        const j = Math.abs(Math.sin(this.t * 7));
        J.hips.position.y = 0.97 + j * 0.15;
        J.shoulderL.rotation.x = J.shoulderR.rotation.x = -2.9;
        J.shoulderL.rotation.z = -0.4; J.shoulderR.rotation.z = 0.4;
        break;
      }
    }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        if (o.material.map) o.material.map.dispose();
        if (!matCache.has(o.material.color?.getHexString?.())) {
          // 캐시된 공용 재질은 유지
        }
      }
    });
  }
}

// ---------- IK 도우미 ----------
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _pole = new THREE.Vector3();
const _q = new THREE.Quaternion();
const UPPER = 0.29, LOWER = 0.28;

// 몸통 좌표의 목표점 target 에 손이 닿도록 어깨/팔꿈치 회전 계산 (2-본 해석적 IK)
function solveArm(shoulder, elbow, target, pole) {
  const S = shoulder.position;
  const v = target.clone().sub(S);
  const d = Math.min(Math.max(v.length(), 0.08), UPPER + LOWER - 0.002);
  const n = v.normalize();
  const cosA = (UPPER * UPPER + d * d - LOWER * LOWER) / (2 * UPPER * d);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const p = pole.clone().addScaledVector(n, -pole.dot(n)).normalize();
  const E = S.clone().addScaledVector(n, UPPER * cosA).addScaledVector(p, UPPER * sinA);
  const T = S.clone().addScaledVector(n, d);
  shoulder.quaternion.setFromUnitVectors(DOWN, E.clone().sub(S).normalize());
  const w = T.sub(E).normalize().applyQuaternion(_q.copy(shoulder.quaternion).invert());
  elbow.quaternion.setFromUnitVectors(DOWN, w);
}

// 배트 키프레임 (몸통 좌표: g=손잡이 위치, d=배트 방향). +x = 뒤쪽 어깨(우타자의 오른쪽)
const BAT_KEYS = [
  { g: [0.16, 0.5, 0.12], d: [0.25, 0.8, -0.55] }, // 준비
  { g: [0.12, 0.42, 0.2], d: [0.75, 0.45, -0.5] }, // 로딩: 배트가 뒤로 눕는다
  { g: [0.02, 0.24, 0.38], d: [0.75, -0.05, 0.65] }, // 컨택: 몸 앞에서 수평
  { g: [-0.12, 0.3, 0.36], d: [-0.35, 0.05, 0.95] }, // 팔로스루 1
  { g: [-0.2, 0.5, 0.12], d: [-0.6, 0.35, -0.7] }, // 팔로스루 2: 반대 어깨 뒤로 감김
];
// 번트: 손잡이는 몸 앞 가슴 높이, 배트는 홈플레이트 쪽으로 수평
const BUNT_KEY = { g: [-0.08, 0.36, 0.36], d: [1, 0.12, 0.2] };
function lerpKey(a, b, t) {
  return { g: a.g.map((v, i) => lerp(v, b.g[i], t)), d: a.d.map((v, i) => lerp(v, b.d[i], t)) };
}
