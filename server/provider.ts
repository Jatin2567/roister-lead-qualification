import { createHash } from 'node:crypto';

export type ProviderHealth = {
  ok: boolean;
  code: string;
  message: string;
  checkedAt: string | null;
};

export class ProviderError extends Error {
  code: string;
  retryable: boolean;
  status = 503;
  retryAfterSeconds?: number;

  constructor(code: string, message: string, retryable: boolean, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type ProviderConfig = { apiKey: string; baseUrl: string; model: string; scope: string };

export function getDefaultProviderConfig(): ProviderConfig {
  return {
    apiKey: process.env.LLM_API_KEY?.trim() || '',
    baseUrl: (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
    model: process.env.LLM_MODEL || 'gemini-3.1-flash-lite',
    scope: 'shared',
  };
}

function configKey(config: ProviderConfig): string {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

const healthCache = new Map<string, ProviderHealth>();
const pendingChecks = new Map<string, Promise<ProviderHealth>>();

export function providerFailure(status: number, retryAfter?: string | null): ProviderError {
  const delay = retryAfter && /^\d+(\.\d+)?$/.test(retryAfter)
    ? Math.ceil(Number(retryAfter))
    : retryAfter ? Math.max(0, Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000)) : undefined;
  const retryAfterSeconds = Number.isFinite(delay) ? delay : undefined;
  if (status === 401 || status === 403) {
    return new ProviderError('access_denied', 'The AI provider rejected access. Check the deployed API key, project permissions, and model access.', false);
  }
  if (status === 404) {
    return new ProviderError('model_not_found', 'The configured AI model or endpoint is unavailable. Check LLM_MODEL and LLM_BASE_URL in the deployment settings.', false);
  }
  if (status === 429 || status === 402) {
    return new ProviderError('quota_exceeded', 'The AI provider quota, rate limit, or billing limit was reached. Check provider limits and retry after capacity is available. Saved batches are retained.', status === 429, retryAfterSeconds);
  }
  if (status === 408 || status >= 500) {
    return new ProviderError('provider_unavailable', 'The AI provider is temporarily unavailable (HTTP ' + status + '). Retry prompt generation or resume processing later. Saved batches are retained.', true, retryAfterSeconds);
  }
  return new ProviderError('request_rejected', 'The AI provider rejected the request (HTTP ' + status + '). Check model parameters and endpoint compatibility.', false);
}

export function recordProviderResult(error?: ProviderError, config = getDefaultProviderConfig()) {
  healthCache.set(configKey(config), {
    ok: !error,
    code: error?.code || 'available',
    message: error?.message || 'A model request completed successfully.',
    checkedAt: new Date().toISOString(),
  });
  if (healthCache.size > 200) healthCache.delete(healthCache.keys().next().value!);
}

export function getCachedProviderHealth(config = getDefaultProviderConfig()): ProviderHealth {
  return healthCache.get(configKey(config)) ?? {
    ok: false,
    code: 'unchecked',
    message: 'Provider availability has not been checked yet. Run the provider check in Settings.',
    checkedAt: null,
  };
}

export async function getProviderHealth(config = getDefaultProviderConfig()): Promise<ProviderHealth> {
  const key = configKey(config);
  const cachedHealth = healthCache.get(key);
  const existingCheck = pendingChecks.get(key);
  const lifetime = cachedHealth?.ok ? 60_000 : 15_000;
  if (cachedHealth && Date.now() - Date.parse(cachedHealth.checkedAt!) < lifetime) return cachedHealth;
  if (existingCheck) return existingCheck;

  const pendingCheck = (async () => {
    try {
      if (!config.apiKey) {
        throw new ProviderError('missing_key', 'AI scoring is unavailable because LLM_API_KEY is missing from the deployment settings.', false);
      }
      const base = config.baseUrl;
      const model = config.model;
      const response = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json', 'User-Agent': 'roister-lead-qualification/1.0' },
        body: JSON.stringify({
          model,
          max_tokens: 256,
          ...(model.startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
          messages: [{ role: 'user', content: 'Reply with OK.' }],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw providerFailure(response.status, response.headers.get('retry-after'));
      const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
      if (!body.choices?.[0]?.message?.content?.trim()) {
        throw new ProviderError('invalid_response', 'The provider returned no usable health response. Retry the check.', true);
      }
      recordProviderResult(undefined, config);
    } catch (cause) {
      const error = cause instanceof ProviderError ? cause : new ProviderError(
        'connection_failed',
        'The AI provider could not be reached within eight seconds. Check provider availability and retry.',
        true,
      );
      recordProviderResult(error, config);
    }
    return healthCache.get(key)!;
  })();
  pendingChecks.set(key, pendingCheck);
  try {
    return await pendingCheck;
  } finally {
    pendingChecks.delete(key);
  }
}
