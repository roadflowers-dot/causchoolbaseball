// 효과음/관중/중계 음성 (외부 음원 없이 WebAudio 로 합성 + 브라우저 음성 합성)
const PREF_KEY = 'cau-baseball:audio';

function loadPrefs() {
  try { return { sound: true, voice: true, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return { sound: true, voice: true }; }
}

export class GameAudio {
  constructor() {
    this.prefs = loadPrefs();
    this.ctx = null;
    this.crowdGain = null;
    this.voice = null;
    // 브라우저 정책상 첫 사용자 입력 이후에만 소리를 낼 수 있음
    const unlock = () => { this.unlock(); };
    window.addEventListener('pointerdown', unlock, { once: true, capture: true });
    window.addEventListener('keydown', unlock, { once: true, capture: true });
    if ('speechSynthesis' in window) {
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        this.voice = vs.find((v) => v.lang === 'ko-KR') || vs.find((v) => v.lang?.startsWith('ko')) || null;
      };
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  savePrefs() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(this.prefs)); } catch {}
  }

  setSound(on) {
    this.prefs.sound = on;
    this.savePrefs();
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  setVoice(on) {
    this.prefs.voice = on;
    this.savePrefs();
    if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.prefs.sound ? 0.9 : 0;
    // 살짝 압축해서 큰 소리가 튀지 않게
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);
    this.noise = this.makeNoise(2);
    this.startCrowd();
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  makeNoise(sec) {
    const n = Math.floor(this.ctx.sampleRate * sec);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < n; i++) {
      // 약간 분홍빛(저역 강조) 노이즈
      const w = Math.random() * 2 - 1;
      b = 0.97 * b + 0.03 * w;
      d[i] = w * 0.6 + b * 3;
    }
    return buf;
  }

  noiseSrc(loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  // 짧은 노이즈 버스트: 필터 + 엔벨로프
  burst({ type = 'bandpass', freq = 1000, q = 1, gain = 0.5, attack = 0.002, decay = 0.08, when = 0, sweepTo = null }) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + when;
    const src = this.noiseSrc();
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + attack + decay + 0.05);
  }

  tone({ freq = 440, type = 'sine', gain = 0.3, attack = 0.005, decay = 0.2, when = 0, slideTo = null }) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + attack + decay);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  // ---------- 효과음 ----------
  // 배트 타구음: power 0~1 (강할수록 날카롭고 큼)
  bat(power = 0.7) {
    const p = Math.max(0.2, Math.min(1, power));
    this.burst({ type: 'highpass', freq: 1800, q: 0.7, gain: 0.9 * p, decay: 0.05 + p * 0.03 });
    this.burst({ type: 'bandpass', freq: 2600, q: 8, gain: 0.5 * p, decay: 0.12 });
    this.tone({ freq: 220 + p * 80, type: 'triangle', gain: 0.35 * p, decay: 0.09, slideTo: 140 });
  }
  // 빗맞은 타구 / 파울팁
  foulTip() {
    this.burst({ type: 'bandpass', freq: 1400, q: 3, gain: 0.35, decay: 0.05 });
    this.tone({ freq: 160, type: 'triangle', gain: 0.15, decay: 0.05 });
  }
  // 포수 미트 포구음
  mitt() {
    this.burst({ type: 'lowpass', freq: 700, q: 1, gain: 0.8, decay: 0.07 });
    this.tone({ freq: 95, gain: 0.45, decay: 0.08, slideTo: 60 });
  }
  // 헛스윙 바람 소리
  whiff() {
    this.burst({ type: 'bandpass', freq: 400, q: 1.5, gain: 0.25, attack: 0.04, decay: 0.16, sweepTo: 1800 });
  }
  // 글러브 포구 (야수)
  glove() {
    this.burst({ type: 'lowpass', freq: 1200, gain: 0.45, decay: 0.05 });
  }
  // 투구 순간 짧은 바람
  release() {
    this.burst({ type: 'bandpass', freq: 900, q: 2, gain: 0.08, attack: 0.02, decay: 0.12, sweepTo: 300 });
  }

  // ---------- 관중 ----------
  startCrowd() {
    const src = this.noiseSrc(true);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 650;
    bp.Q.value = 0.6;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200;
    this.crowdGain = this.ctx.createGain();
    this.crowdGain.gain.value = 0.05;
    // 웅성거림: 느린 LFO 로 볼륨 흔들기
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.23;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain).connect(this.crowdGain.gain);
    src.connect(bp).connect(lp).connect(this.crowdGain).connect(this.master);
    src.start();
    lfo.start();
    this.crowdBase = 0.05;
  }

  // 관중 함성: intensity 0~1, 지속 시간(초)
  cheer(intensity = 0.6, dur = 2.5) {
    if (!this.ready || !this.crowdGain) return;
    const t = this.ctx.currentTime;
    const g = this.crowdGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(this.crowdBase + 0.5 * intensity, t + 0.25);
    g.linearRampToValueAtTime(this.crowdBase + 0.35 * intensity, t + dur * 0.6);
    g.linearRampToValueAtTime(this.crowdBase, t + dur);
    // 박수 소리
    for (let i = 0; i < Math.floor(18 * intensity); i++) {
      this.burst({ type: 'highpass', freq: 2500 + Math.random() * 2000, gain: 0.05 + Math.random() * 0.05, decay: 0.03, when: Math.random() * dur * 0.8 });
    }
  }

  // 아쉬움("오~") — 큰 타구가 잡혔을 때
  groan() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const src = this.noiseSrc();
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 3;
    f.frequency.setValueAtTime(520, t);
    f.frequency.linearRampToValueAtTime(330, t + 1.2);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + 1.4);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 1.5);
  }

  // 야구장 오르간 (홈런/이닝 교대/경기 시작)
  organ(kind = 'charge') {
    const seqs = {
      charge: [[392, 0.16], [523, 0.16], [659, 0.16], [784, 0.3], [659, 0.14], [784, 0.5]],
      inning: [[523, 0.14], [659, 0.14], [784, 0.14], [1047, 0.35]],
      start: [[392, 0.2], [440, 0.2], [494, 0.2], [523, 0.2], [587, 0.2], [659, 0.45]],
    };
    let w = 0;
    for (const [f, d] of seqs[kind] || seqs.charge) {
      this.tone({ freq: f, type: 'square', gain: 0.06, attack: 0.01, decay: d, when: w });
      this.tone({ freq: f * 2, type: 'sine', gain: 0.05, attack: 0.01, decay: d, when: w });
      w += d * 0.85;
    }
  }

  // ---------- 중계 음성 ----------
  say(text, { rate = 1.12, interrupt = false } = {}) {
    if (!this.prefs.voice || !('speechSynthesis' in window) || !text) return;
    try {
      if (interrupt) speechSynthesis.cancel();
      // 대기열이 쌓이면 최신 멘트만
      if (speechSynthesis.pending) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR';
      if (this.voice) u.voice = this.voice;
      u.rate = rate;
      u.pitch = 1.05;
      speechSynthesis.speak(u);
    } catch {}
  }

  stopVoice() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
}

export const audio = new GameAudio();
