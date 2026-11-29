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

async function register() {
  $('err').textContent = '';
  $('go').disabled = true;
  try {
    const started = await fetch('/passkey/register/options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const { flowId, options } = await started.json();
    if (!started.ok) throw new Error(options.error || '无法开始注册');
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
    $('err').textContent = error.message;
    $('go').disabled = false;
  }
}

$('go').addEventListener('click', register);
