const $ = id => document.getElementById(id);

function fromBase64url(value) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}
function toBase64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function bootstrap() {
  const params = new URLSearchParams(location.search);
  const token = params.get('k');
  if (!token) return;
  // Exchange the one-time token for a session cookie, then hide it from the address bar.
  await fetch('/auth?k=' + encodeURIComponent(token) + '&next=' + encodeURIComponent('/setup'), { redirect: 'follow' });
  history.replaceState({}, '', '/setup');
}

async function register() {
  $('err').textContent = '';
  $('go').disabled = true;
  try {
    const started = await fetch('/passkey/register/options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const data = await started.json().catch(() => ({}));
    if (!started.ok) {
      throw new Error(data.error === 'unauthorized' ? '没有登录会话：请用注册链接重新进入（长按链接复制到 Safari）' : (data.error || '无法开始注册'));
    }
    const { flowId, options } = data;
    const publicKey = {
      ...options,
      challenge: fromBase64url(options.challenge),
      user: { ...options.user, id: fromBase64url(options.user.id) },
      excludeCredentials: (options.excludeCredentials || []).map(credential => ({ ...credential, id: fromBase64url(credential.id) })),
    };
    const credential = await navigator.credentials.create({ publicKey });
    const verified = await fetch('/passkey/register/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        flowId,
        response: {
          id: credential.id,
          rawId: toBase64url(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: toBase64url(credential.response.clientDataJSON),
            attestationObject: toBase64url(credential.response.attestationObject),
            transports: credential.response.getTransports ? credential.response.getTransports() : [],
          },
          clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
        },
      }),
    });
    const result = await verified.json();
    if (!verified.ok) throw new Error(result.error || '注册失败');
    location.replace('/');
  } catch (error) {
    const message = error.name === 'InvalidStateError'
      ? '这台设备已经注册过 Passkey，直接去 /login 登录即可。'
      : error.name === 'NotAllowedError'
        ? '当前浏览器不允许 Passkey（企业微信内置浏览器通常不支持）。请点右上角「…」→「在浏览器打开」，用 Safari 或 Chrome 再试。'
        : error.message;
    $('err').textContent = message;
    $('go').disabled = false;
  }
}

$('go').addEventListener('click', register);

const codeButton = $('code-go');
if (codeButton) {
  codeButton.addEventListener('click', async () => {
    $('err').textContent = '';
    codeButton.disabled = true;
    try {
      const response = await fetch('/auth/setup-code', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: $('code').value.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '验证码不正确');
      location.reload();
    } catch (error) {
      $('err').textContent = error.message;
      codeButton.disabled = false;
    }
  });
}

bootstrap().catch(() => {});
