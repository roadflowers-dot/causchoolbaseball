import { loginWithEmail, signUpWithEmail, loginAsGuest, authErrorMessage, firebaseEnabled } from '../firebase.js';

export function renderLogin(root) {
  root.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="brand">
          <img class="brand-logo" src="/logo.png" alt="로고" />
          <div>
            <h1>CAU 베이스볼</h1>
            <p>3D 야구 시뮬레이션</p>
          </div>
        </div>
        <form class="login-form">
          <label>이메일<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label>
          <label>비밀번호<input name="password" type="password" autocomplete="current-password" placeholder="6자 이상" minlength="6" required></label>
          <div class="err" role="alert"></div>
          <div class="row">
            <button class="primary" type="submit" data-mode="login">로그인</button>
            <button class="secondary" type="submit" data-mode="signup">회원가입</button>
          </div>
        </form>
        <div class="divider"><span>또는</span></div>
        <button class="guest">방문자로 시작하기</button>
        <p class="fine">${firebaseEnabled ? 'Firebase에 연결됨 · 방문자는 익명 계정으로 저장됩니다.' : '⚠ Firebase 미설정: 로컬(브라우저) 모드로 동작합니다. <code>.env.local</code>을 설정하세요.'}</p>
      </div>
    </div>`;
  const form = root.querySelector('form');
  const err = root.querySelector('.err');
  let mode = 'login';
  form.querySelectorAll('button[type=submit]').forEach((b) => b.addEventListener('click', () => (mode = b.dataset.mode)));
  const busy = (v) => root.querySelectorAll('button').forEach((b) => (b.disabled = v));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const { email, password } = Object.fromEntries(new FormData(form));
    busy(true);
    try {
      if (mode === 'signup') await signUpWithEmail(email, password);
      else await loginWithEmail(email, password);
    } catch (ex) {
      err.textContent = authErrorMessage(ex);
    } finally {
      busy(false);
    }
  });
  root.querySelector('.guest').addEventListener('click', async () => {
    err.textContent = '';
    busy(true);
    try {
      await loginAsGuest();
    } catch (ex) {
      err.textContent = authErrorMessage(ex);
    } finally {
      busy(false);
    }
  });
}
