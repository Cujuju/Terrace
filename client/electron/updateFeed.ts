import { createPublicKey } from 'node:crypto';

export const UPDATE_REPO = 'Cujuju/Terrace';
export const UPDATE_SIGNATURE_CONTEXT = 'terrace-update-v1';

const PUBLIC_KEY_ENV = 'TERRACE_UPDATE_PUBLIC_KEY';
const PUBLIC_KEY_PEM = /^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----$/;

export function updatePublicKey(): string {
  const pem = process.env[PUBLIC_KEY_ENV]?.trim();
  if (!pem) return '';
  try {
    if (PUBLIC_KEY_PEM.test(pem)) {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType === 'ed25519') return key.export({ type: 'spki', format: 'pem' }).toString();
    }
  } catch {
    // Report the input name without echoing key material.
  }
  throw new Error(`${PUBLIC_KEY_ENV} must be an Ed25519 public key in SPKI PEM format.`);
}
