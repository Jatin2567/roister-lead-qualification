import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { pool } from './db.js';
import { getDefaultProviderConfig, ProviderError, type ProviderConfig } from './provider.js';

export const personalProviders = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.1-flash-lite' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
} as const;

export type PersonalProvider = keyof typeof personalProviders;

function encryptionKey(): Buffer {
  const key = Buffer.from(process.env.PROVIDER_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) {
    throw new ProviderError('key_storage_unavailable', 'Personal key storage is unavailable. Configure a 32-byte base64 PROVIDER_ENCRYPTION_KEY on the server.', false);
  }
  return key;
}

function encryptKey(value: string, owner: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(owner));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}

function decryptKey(value: string, owner: string): string {
  const [version, iv, tag, encrypted] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Invalid credential format');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
}

export async function getWorkspaceProvider(owner: string | null): Promise<ProviderConfig> {
  if (!owner) return getDefaultProviderConfig();
  const { rows } = await pool.query(
    'SELECT provider, model, encrypted_key FROM provider_credentials WHERE owner_hash=$1',
    [owner],
  );
  if (!rows[0]) return getDefaultProviderConfig();
  try {
    const provider = personalProviders[rows[0].provider as PersonalProvider];
    if (!provider) throw new Error('Unknown provider');
    return {
      apiKey: decryptKey(rows[0].encrypted_key, owner),
      baseUrl: provider.baseUrl,
      model: rows[0].model,
      scope: owner,
    };
  } catch {
    throw new ProviderError('personal_key_unavailable', 'The saved personal key could not be opened. Re-enter it in Settings. Saved campaign batches are retained.', false);
  }
}

export async function getPersonalProviderSettings(owner: string) {
  const { rows } = await pool.query(
    'SELECT provider, model FROM provider_credentials WHERE owner_hash=$1',
    [owner],
  );
  return {
    configured: Boolean(rows[0]),
    provider: rows[0]?.provider || 'groq',
    model: rows[0]?.model || personalProviders.groq.model,
  };
}

export async function savePersonalProvider(owner: string, provider: string, model: string, apiKey: string) {
  if (!Object.hasOwn(personalProviders, provider)) {
    throw Object.assign(new Error('Choose Groq, Gemini, or OpenAI.'), { status: 400 });
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,127}$/.test(model)) {
    throw Object.assign(new Error('Enter a valid model ID with up to 128 characters.'), { status: 400 });
  }
  if (!/^[a-zA-Z0-9_.-]{10,512}$/.test(apiKey)) {
    throw Object.assign(new Error('Enter a valid API key without whitespace.'), { status: 400 });
  }
  const encrypted = encryptKey(apiKey, owner);
  await pool.query(
    'INSERT INTO provider_credentials(owner_hash,provider,model,encrypted_key) VALUES($1,$2,$3,$4) ON CONFLICT(owner_hash) DO UPDATE SET provider=EXCLUDED.provider,model=EXCLUDED.model,encrypted_key=EXCLUDED.encrypted_key,updated_at=now()',
    [owner, provider, model, encrypted],
  );
}

export async function removePersonalProvider(owner: string) {
  await pool.query('DELETE FROM provider_credentials WHERE owner_hash=$1', [owner]);
}
