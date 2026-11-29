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

function decodeOptions(options) {
  return {
    ...options,
    challenge: fromBase64url(options.challenge),
    allowCredentials: (options.allowCredentials || []).map(credential => ({ ...credential, id: fromBase64url(credential.id) })),
  };
}

function encodeCredential(credential) {
  return {
    id: credential.id,
    rawId: toBase64url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: toBase64url(credential.response.clientDataJSON),
      authenticatorData: toBase64url(credential.response.authenticatorData),
      signature: toBase64url(credential.response.signature),
      userHandle: credential.response.userHandle ? toBase64url(credential.response.userHandle) : null,
    },
    clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
  };
}

async function login() {
  $('err').textContent = '';
  $('go').disabled = true;
  try {
    const started = await fetch('/passkey/login/options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const { flowId, options } = await started.json();
    const assertion = await navigator.credentials.get({ publicKey: decodeOptions(options) });
    const verified = await fetch('/passkey/login/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ flowId, response: encodeCredential(assertion) }),
    });
    const result = await verified.json();
    if (!verified.ok) throw new Error(result.error || '登录失败');
    const next = new URLSearchParams(location.search).get('next') || '/';
    location.replace(next);
  } catch (error) {
    const message = error.name === 'NotAllowedError'
      ? '当前浏览器不允许 Passkey（企业微信内置浏览器通常不支持）。请点右上角「…」→「在浏览器打开」，用 Safari 或 Chrome 再试。'
      : error.message;
    $('err').textContent = message;
    $('go').disabled = false;
  }
}

$('go').addEventListener('click', login);
