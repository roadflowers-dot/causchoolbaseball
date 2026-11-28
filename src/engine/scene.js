// 렌더러/카메라/조명/후처리 + 경기 연출용 오브젝트(공, 궤적, 존)
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { buildStadium } from './stadium.js';
import { createBallTexture } from './textures.js';
import { ZONE } from '../game/physics.js';

export const TIME_OF_DAY = {
  day: { elevation: 40, azimuth: 35, exposure: 0.5, sun: 3.4, hemi: 0.4, lamps: 0, turbidity: 2.5, rayleigh: 1.8 },
  sunset: { elevation: 8, azimuth: 300, exposure: 0.42, sun: 2.2, hemi: 0.45, lamps: 1.0, turbidity: 8, rayleigh: 2.6 },
  night: { elevation: -6, azimuth: 250, exposure: 0.55, sun: 0.0, hemi: 0.18, lamps: 3.0, turbidity: 10, rayleigh: 0.4 },
};

export class BaseballScene {
  constructor(container, { quality = 'high' } = {}) {
    this.container = container;
    this.quality = quality;
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1.25));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.55;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xbfd4e6, 320, 1100);
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.05, 3000);
    this.camera.position.set(0, 2.2, 5.5);
    this.camTarget = new THREE.Vector3(0, 1, -18);
    this.camGoal = { pos: this.camera.position.clone(), target: this.camTarget.clone(), fov: 50, speed: 3 };

    // 하늘 + IBL
    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    scene.add(this.sky);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    // 조명
    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x47603a, 0.55);
    scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
    sun.castShadow = true;
    const sm = quality === 'high' ? 4096 : 2048;
    sun.shadow.mapSize.set(sm, sm);
    const sc = sun.shadow.camera;
    sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75; sc.near = 10; sc.far = 400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    scene.add(sun, sun.target);
    sun.target.position.set(0, 0, -45);
    this.sun = sun;

    // 야구장
    this.stadium = buildStadium(renderer, { quality });
    scene.add(this.stadium.root);

    // 야간 조명용 스포트라이트(그림자 없음, 저비용)
    this.stadiumLights = [];
    for (const p of [[-80, 50, 10], [80, 50, 10], [-110, 50, -110], [110, 50, -110]]) {
      const l = new THREE.SpotLight(0xfff4e0, 0, 400, 0.7, 0.6, 1.2);
      l.position.set(...p);
      l.target.position.set(0, 0, -50);
      scene.add(l, l.target);
      this.stadiumLights.push(l);
    }

    // 공
    const ballMat = new THREE.MeshStandardMaterial({ map: createBallTexture(), roughness: 0.45 });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.037 * 1.35, 24, 16), ballMat);
    this.ball.castShadow = true;
    this.ball.visible = false;
    scene.add(this.ball);
    this.ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.12, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false })
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.visible = false;
    scene.add(this.ballShadow);
    this.trail = new BallTrail(scene);

    // 스트라이크 존 / 조준 원 / 투구 목표
    this.zone = makeZone();
    scene.add(this.zone);
    this.aim = makeRing(0.13, 0xffffff);
    this.aim.position.set(0, (ZONE.top + ZONE.bottom) / 2, 0.02);
    this.aim.visible = false;
    scene.add(this.aim);
    this.target = makeRing(0.06, 0xffd24a, true);
    this.target.visible = false;
    scene.add(this.target);
    this.pitchMarks = new THREE.Group();
    scene.add(this.pitchMarks);

    // 후처리
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality === 'high' ? 4 : 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    if (quality !== 'high') this.composer.addPass(new SMAAPass());

    this.setTimeOfDay('day');

    this.raycaster = new THREE.Raycaster();
    this.zonePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.timer = new THREE.Timer();
    this.timer.connect?.(document);
    this.updaters = new Set();
    this.postCamera = new Set(); // 카메라 확정 후 호출 (DOM 오버레이 위치 맞추기)
    this.shake = 0;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
    this.running = true;
    renderer.setAnimationLoop(() => this.frame());
  }

  setTimeOfDay(key) {
    const t = TIME_OF_DAY[key] || TIME_OF_DAY.day;
    this.tod = key;
    const u = this.sky.material.uniforms;
    u.turbidity.value = t.turbidity;
    u.rayleigh.value = t.rayleigh;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.85;
    if (u.cloudCoverage) u.cloudCoverage.value = key === 'night' ? 0.2 : 0.35;
    const phi = THREE.MathUtils.degToRad(90 - t.elevation);
    const theta = THREE.MathUtils.degToRad(t.azimuth);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(sunDir);
    this.sun.position.copy(sunDir).multiplyScalar(200).add(new THREE.Vector3(0, 0, -45));
    this.sun.intensity = Math.max(0, t.sun);
    this.sun.castShadow = t.sun > 0.05;
    this.hemi.intensity = t.hemi;
    this.renderer.toneMappingExposure = t.exposure;
    this.stadium.lampMat.emissiveIntensity = t.lamps * 2;
    for (const l of this.stadiumLights) l.intensity = t.lamps * 9000;
    this.scene.fog.color.set(key === 'night' ? 0x0b1220 : key === 'sunset' ? 0xd9a27a : 0xbfd4e6);
    // 낮에는 하늘이 번지지 않도록 블룸 끔, 야간/노을엔 조명 글로우
    this.bloom.enabled = key !== 'day';
    this.bloom.strength = key === 'night' ? 0.6 : 0.25;

    // 하늘로부터 환경광 생성
    const envScene = new THREE.Scene();
    const sky2 = this.sky.clone();
    sky2.material = this.sky.material;
    envScene.add(sky2);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0, 0.1, 5000);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = key === 'night' ? 0.2 : 0.45;
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  // 카메라 목표 설정 (부드럽게 보간)
  setCamera(pos, target, { fov = 50, speed = 3, snap = false } = {}) {
    this.camGoal.pos.copy(pos);
    this.camGoal.target.copy(target);
    this.camGoal.fov = fov;
    this.camGoal.speed = speed;
    if (snap) {
      this.camera.position.copy(pos);
      this.camTarget.copy(target);
      this.baseFov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  // 화면 좌표(클라이언트) → 홈플레이트 평면(z=0) 상의 점
  screenToZone(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.zonePlane, p) ? { x: p.x, y: p.y } : null;
  }

  // 월드 좌표 → 컨테이너 기준 화면 픽셀
  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.container.clientWidth, y: (-v.y * 0.5 + 0.5) * this.container.clientHeight, behind: v.z > 1 };
  }

  onPostCamera(fn) {
    this.postCamera.add(fn);
    return () => this.postCamera.delete(fn);
  }

  addUpdater(fn) {
    this.updaters.add(fn);
    return () => this.updaters.delete(fn);
  }

  frame() {
    if (!this.running) return;
    this.timer.update();
    const dt = Math.min(0.05, this.timer.getDelta());
    for (const fn of [...this.updaters]) fn(dt);
    // 카메라 보간
    const g = this.camGoal;
    const k = 1 - Math.exp(-g.speed * dt);
    this.camera.position.lerp(g.pos, k);
    this.camTarget.lerp(g.target, k);
    this.baseFov = (this.baseFov ?? this.camera.fov) + (g.fov - (this.baseFov ?? this.camera.fov)) * k;
    // 세로 화면(폰)에서는 좌우가 잘리지 않도록 화각을 넓힘
    const aspect = this.camera.aspect;
    this.camera.fov = Math.min(100, this.baseFov * (aspect < 1.4 ? Math.pow(1.4 / aspect, 0.7) : 1));
    this.camera.updateProjectionMatrix();
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2);
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.15;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.15;
    }
    this.camera.lookAt(this.camTarget);
    this.camera.updateMatrixWorld();
    for (const fn of this.postCamera) fn();
    // 공 그림자
    if (this.ball.visible) {
      this.ballShadow.visible = true;
      this.ballShadow.position.set(this.ball.position.x, 0.015, this.ball.position.z);
      const h = this.ball.position.y;
      this.ballShadow.scale.setScalar(1 + h * 0.05);
      this.ballShadow.material.opacity = Math.max(0.05, 0.4 - h * 0.012);
    } else this.ballShadow.visible = false;
    this.trail.update(this.ball.visible ? this.ball.position : null);
    this.sky.material.uniforms.time && (this.sky.material.uniforms.time.value += dt);
    this.composer.render(dt);
  }

  dispose() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function makeZone() {
  const g = new THREE.Group();
  const w = ZONE.halfWidth * 2, h = ZONE.top - ZONE.bottom;
  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, depthWrite: false })
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })
  );
  // 9분할 격자
  const pts = [];
  for (const f of [1 / 3, 2 / 3]) {
    pts.push(-w / 2 + w * f, -h / 2, 0, -w / 2 + w * f, h / 2, 0);
    pts.push(-w / 2, -h / 2 + h * f, 0, w / 2, -h / 2 + h * f, 0);
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18 }));
  g.add(fill, edges, grid);
  g.position.set(0, (ZONE.top + ZONE.bottom) / 2, 0.0);
  g.renderOrder = 10;
  g.traverse((o) => { if (o.material) { o.material.depthTest = false; o.renderOrder = 10; } });
  g.visible = false;
  return g;
}

function makeRing(r, color, filled = false) {
  const m = new THREE.Mesh(
    filled ? new THREE.CircleGeometry(r, 32) : new THREE.RingGeometry(r * 0.86, r, 48),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: filled ? 0.85 : 0.9, depthTest: false, depthWrite: false })
  );
  m.renderOrder = 11;
  return m;
}

class BallTrail {
  constructor(scene, n = 28) {
    this.n = n;
    this.points = [];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('alpha', new THREE.Float32BufferAttribute(new Float32Array(n), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color(0xfff2c0) } },
      vertexShader: `attribute float alpha; varying float vA;
        void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = clamp(240.0 * alpha / -mv.z, 1.0, 40.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 color; varying float vA;
        void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard;
        gl_FragColor = vec4(color, vA * (1.0 - d*2.0) * 0.55); }`,
    });
    this.mesh = new THREE.Points(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  clear() { this.points.length = 0; }
  update(p) {
    if (p) this.points.unshift(p.clone());
    else if (this.points.length) this.points.pop();
    if (this.points.length > this.n) this.points.length = this.n;
    const pos = this.mesh.geometry.attributes.position;
    const al = this.mesh.geometry.attributes.alpha;
    for (let i = 0; i < this.n; i++) {
      const q = this.points[i];
      if (q) { pos.setXYZ(i, q.x, q.y, q.z); al.setX(i, 1 - i / this.n); }
      else al.setX(i, 0);
    }
    pos.needsUpdate = al.needsUpdate = true;
  }
}
