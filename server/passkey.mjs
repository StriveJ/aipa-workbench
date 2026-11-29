// Passkey (WebAuthn) registration and login. A passkey replaces the long-lived access token as the
// human-facing credential; the token stays only as a one-time bootstrap link for enrolling a device.
import { randomUUID } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const challenges = new Map();
const TTL = 5 * 60_000;

export function rp() {
  return {
    rpID: process.env.WB_RP_ID || 'www.aipa-ai.cloud',
    origin: process.env.WB_ORIGIN || 'https://www.aipa-ai.cloud:8443',
    rpName: 'AIPA 工作台',
  };
}

function remember(flowId, challenge, kind) {
  challenges.set(flowId, { challenge, kind, expires: Date.now() + TTL });
}
function take(flowId, kind) {
  const entry = challenges.get(flowId);
  challenges.delete(flowId);
  if (!entry || entry.kind !== kind || entry.expires < Date.now()) return null;
  return entry.challenge;
}

export async function registrationOptions(store, userName = 'jun') {
  const { rpID, rpName } = rp();
  const existing = store.listPasskeys();
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode('aipa-jun'),
    userName,
    attestationType: 'none',
    excludeCredentials: existing.map(credential => ({ id: credential.id, transports: credential.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
  const flowId = randomUUID();
  remember(flowId, options.challenge, 'register');
  return { flowId, options };
}

export async function verifyRegistration(store, { flowId, response }) {
  const challenge = take(flowId, 'register');
  if (!challenge) throw new Error('challenge expired or unknown');
  const { rpID, origin } = rp();
  const result = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID });
  if (!result.verified || !result.registrationInfo) throw new Error('registration not verified');
  const info = result.registrationInfo;
  const credential = info.credential || {
    id: info.credentialID,
    publicKey: info.credentialPublicKey,
    counter: info.counter,
  };
  const stored = {
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter || 0,
    transports: info.transports || credential.transports || [],
    created_at: new Date().toISOString(),
  };
  store.putPasskey(stored);
  return { id: stored.id };
}

export async function loginOptions(store) {
  const { rpID } = rp();
  const existing = store.listPasskeys();
  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials: existing.map(credential => ({ id: credential.id, transports: credential.transports })),
    userVerification: 'preferred',
  });
  const flowId = randomUUID();
  remember(flowId, options.challenge, 'login');
  return { flowId, options };
}

export async function verifyLogin(store, { flowId, response }) {
  const challenge = take(flowId, 'login');
  if (!challenge) throw new Error('challenge expired or unknown');
  const { rpID, origin } = rp();
  const credential = store.getPasskey(response.id);
  if (!credential) throw new Error('unknown credential');
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    authenticator: {
      credentialID: Buffer.from(credential.id, 'base64url'),
      credentialPublicKey: Buffer.from(credential.publicKey, 'base64url'),
      counter: credential.counter,
    },
  });
  if (!result.verified) throw new Error('login not verified');
  store.putPasskey({ ...credential, counter: result.authenticationInfo.newCounter });
  return { id: credential.id };
}

export function hasPasskeys(store) {
  return store.listPasskeys().length > 0;
}
