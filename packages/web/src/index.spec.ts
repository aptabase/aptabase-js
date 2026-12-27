import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();

async function setup(appKey = 'A-SH-123', options: Record<string, unknown> = {}) {
  vi.resetModules();
  const sdk = await import('./index');
  sdk.init(appKey, { host: 'https://example.com', isDebug: false, ...options });
  return sdk;
}

function lastRequest() {
  const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return { url, headers: init.headers, body: JSON.parse(init.body) };
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn')
    .mockReset()
    .mockImplementation(() => undefined);
});

describe('trackError', () => {
  it('should send a handled error', async () => {
    const { trackError } = await setup('A-SH-123', { appVersion: '1.2.3' });
    const error = new TypeError('boom');
    await trackError(error);

    const { url, headers, body } = lastRequest();
    expect(url).toBe('https://example.com/api/v0/error');
    expect(headers['App-Key']).toBe('A-SH-123');
    expect(body).toMatchObject({
      errorType: 'TypeError',
      errorMessage: 'TypeError: boom',
      stackTrace: error.stack,
      platform: 'Web',
      appVersion: '1.2.3',
      severity: 'error',
      kind: 'handled',
      isDebug: false,
    });
    expect(body.sessionId).toMatch(/^\d{18}$/);
    expect(Date.parse(body.timestamp)).toBeLessThanOrEqual(Date.now());
    expect(body).not.toHaveProperty('fatal');
  });

  it('should send a fatal error', async () => {
    const { trackError } = await setup();
    await trackError(new Error('boom'), { fatal: true });

    expect(lastRequest().body).toMatchObject({
      errorType: 'Error',
      errorMessage: 'Fatal Error: boom',
      severity: 'fatal',
      kind: 'crash',
    });
  });

  it('should share the session with events', async () => {
    const { trackError, trackEvent } = await setup();
    await trackEvent('started');
    const { sessionId } = lastRequest().body;
    await trackError(new Error('boom'));

    expect(lastRequest().body.sessionId).toBe(sessionId);
  });

  it.each([
    ['a string', 'boom', 'Error', 'Error: boom'],
    ['undefined', undefined, 'Error', 'Error: undefined'],
    ['null', null, 'Error', 'Error: null'],
    ['an error-like object', { name: 'ApiError', message: 'boom' }, 'ApiError', 'ApiError: boom'],
    ['an unserializable object', Object.create(null), 'Error', 'Error: [unserializable error]'],
  ])('should accept %s', async (_, value, errorType, errorMessage) => {
    const { trackError } = await setup();
    await trackError(value);

    expect(lastRequest().body).toMatchObject({ errorType, errorMessage });
  });

  it('should truncate fields to the server limits without splitting surrogate pairs', async () => {
    const { trackError } = await setup('A-SH-123', { appVersion: 'v'.repeat(60) });
    const error = new Error('😀'.repeat(6000));
    error.name = 'N'.repeat(200);
    error.stack = 's'.repeat(20000);
    await trackError(error);

    const { body } = lastRequest();
    expect(body.errorType).toHaveLength(100);
    expect(body.errorMessage.length).toBeLessThanOrEqual(5000);
    expect(body.errorMessage.endsWith('😀')).toBe(true);
    expect(body.stackTrace).toHaveLength(10000);
    expect(body.appVersion).toHaveLength(50);
  });

  it('should not reject or retry when the request fails', async () => {
    const { trackError } = await setup();

    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await trackError(new Error('boom'));
    fetchMock.mockResolvedValueOnce(new Response('quota', { status: 403 }));
    await trackError(new Error('boom'));

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should not send anything when not initialized', async () => {
    const { trackError } = await setup('invalid');
    await trackError(new Error('boom'));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ apiUrl: 'https://proxy.com/api/v0/event' }, 'https://proxy.com/api/v0/error'],
    [{ apiUrl: 'https://proxy.com/collect', errorApiUrl: 'https://proxy.com/errors' }, 'https://proxy.com/errors'],
  ])('should resolve the endpoint from %o', async (options, expected) => {
    const { trackError } = await setup('A-US-123', options);
    await trackError(new Error('boom'));

    expect(lastRequest().url).toBe(expected);
  });

  it('should not bypass a custom apiUrl', async () => {
    const { trackError } = await setup('A-US-123', { apiUrl: 'https://proxy.com/collect' });
    await trackError(new Error('boom'));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });
});
