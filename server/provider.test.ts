import test from 'node:test';
import assert from 'node:assert/strict';

test('provider errors distinguish access, model, quota, and temporary failures', async () => {
  const { providerFailure } = await import('./provider.ts');
  assert.equal(providerFailure(401).code, 'access_denied');
  assert.equal(providerFailure(403).retryable, false);
  assert.equal(providerFailure(404).code, 'model_not_found');
  assert.equal(providerFailure(429).code, 'quota_exceeded');
  assert.equal(providerFailure(402).retryable, false);
  assert.equal(providerFailure(503).code, 'provider_unavailable');
  assert.equal(providerFailure(503).retryable, true);
  assert.equal(providerFailure(429, '120').retryAfterSeconds, 120);
});

test('a present key cannot make a failing provider healthy', async () => {
  const provider = await import(new URL('./provider.ts?unavailable', import.meta.url).href);
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.LLM_API_KEY;
  let requests = 0;
  process.env.LLM_API_KEY = 'private-test-key';
  globalThis.fetch = async () => {
    requests++;
    return new Response('private-test-key must never appear in diagnostics', { status: 503 });
  };
  try {
    assert.equal(provider.getCachedProviderHealth().code, 'unchecked');
    const result = await provider.getProviderHealth();
    assert.equal(result.ok, false);
    assert.equal(result.code, 'provider_unavailable');
    assert.equal(JSON.stringify(result).includes('private-test-key'), false);
    await provider.getProviderHealth();
    assert.equal(requests, 1, 'Failed probes must be cached to prevent a retry storm');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = originalKey;
  }
});

test('concurrent health checks share a verified model request', async () => {
  const provider = await import(new URL('./provider.ts?healthy', import.meta.url).href);
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.LLM_API_KEY;
  let requests = 0;
  process.env.LLM_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    requests++;
    await new Promise(resolve => setTimeout(resolve, 10));
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  };
  try {
    const results = await Promise.all([provider.getProviderHealth(), provider.getProviderHealth()]);
    assert.ok(results.every(result => result.ok));
    assert.equal(requests, 1);
    assert.equal(provider.getCachedProviderHealth().code, 'available');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = originalKey;
  }
});

test('missing credentials fail without calling a provider', async () => {
  const provider = await import(new URL('./provider.ts?missing', import.meta.url).href);
  const originalKey = process.env.LLM_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.LLM_API_KEY;
  let requested = false;
  globalThis.fetch = async () => {
    requested = true;
    throw new Error('Unexpected request');
  };
  try {
    assert.equal((await provider.getProviderHealth()).code, 'missing_key');
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = originalKey;
  }
});


test('provider health results are isolated by credential and workspace', async () => {
  const provider = await import(new URL('./provider.ts?isolation', import.meta.url).href);
  const first = { apiKey: 'first-test-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', scope: 'first-workspace' };
  const second = { ...first, apiKey: 'second-test-key', scope: 'second-workspace' };
  provider.recordProviderResult(provider.providerFailure(429), first);
  provider.recordProviderResult(undefined, second);
  assert.equal(provider.getCachedProviderHealth(first).code, 'quota_exceeded');
  assert.equal(provider.getCachedProviderHealth(second).ok, true);
  assert.equal(provider.getCachedProviderHealth({ ...first, apiKey: 'replacement-key' }).code, 'unchecked');
});
