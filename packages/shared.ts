let defaultLocale: string | undefined;
let defaultIsDebug: boolean | undefined;
const hasFetchApi = typeof fetch === 'function';
const isInBrowser = typeof window !== 'undefined';
const isInBrowserExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id;

let _sessionId = newSessionId();
let _lastTouched = new Date();

const _hosts: { [region: string]: string } = {
  US: 'https://us.aptabase.com',
  EU: 'https://eu.aptabase.com',
  DEV: 'https://localhost:3000',
  SH: '',
};

export type AptabaseOptions = {
  // Custom host for self-hosted Aptabase.
  host?: string;
  // Custom path for API endpoint. Useful when using reverse proxy.
  apiUrl?: string;
  // Custom path for the error reporting endpoint. Only needed when `apiUrl` doesn't end with `/event`.
  errorApiUrl?: string;
  // Defines the app version.
  appVersion?: string;
  // Defines whether the app is running on debug mode.
  isDebug?: boolean;
};

export function inMemorySessionId(timeout: number): string {
  let now = new Date();
  const diffInMs = now.getTime() - _lastTouched.getTime();
  const diffInSec = Math.floor(diffInMs / 1000);
  if (diffInSec > timeout) {
    _sessionId = newSessionId();
  }
  _lastTouched = now;

  return _sessionId;
}

export function newSessionId(): string {
  const epochInSeconds = Math.floor(Date.now() / 1000).toString();
  const random = Math.floor(Math.random() * 100000000)
    .toString()
    .padStart(8, '0');

  return epochInSeconds + random;
}

export function validateAppKey(appKey: string): boolean {
  const parts = appKey.split('-');
  if (parts.length !== 3 || _hosts[parts[1]] === undefined) {
    console.warn(`The Aptabase App Key "${appKey}" is invalid. Tracking will be disabled.`);
    return false;
  }
  return true;
}

export function getApiUrl(appKey: string, options?: AptabaseOptions): string | undefined {
  const region = appKey.split('-')[1];
  if (region === 'SH') {
    if (!options?.host) {
      console.warn(`Host parameter must be defined when using Self-Hosted App Key. Tracking will be disabled.`);
      return;
    }

    return `${options.host}/api/v0/event`;
  }

  const host = options?.host ?? _hosts[region];
  return `${host}/api/v0/event`;
}

// Resolves the endpoint for error reports. With a custom `apiUrl` it never falls back to the
// Aptabase host, as that would silently bypass the reverse proxy the app is using for events.
export function getErrorApiUrl(appKey: string, options?: AptabaseOptions): string | undefined {
  if (options?.errorApiUrl) return options.errorApiUrl;

  const eventUrl = options?.apiUrl ?? getApiUrl(appKey, options);
  if (!eventUrl) return;

  if (!/\/event\/?$/.test(eventUrl)) {
    console.warn(`Aptabase: errorApiUrl must be defined to report errors when using a custom apiUrl.`);
    return;
  }

  return eventUrl.replace(/\/event\/?$/, '/error');
}

export async function sendEvent(opts: {
  apiUrl: string;
  appKey?: string;
  sessionId: string;
  locale?: string;
  isDebug?: boolean;
  appVersion?: string;
  sdkVersion: string;
  eventName: string;
  props?: Record<string, string | number | boolean>;
}): Promise<void> {
  if (!hasFetchApi && !isInBrowserExtension) {
    console.warn(`Aptabase: trackEvent requires fetch api. Event "${opts.eventName}" will be discarded.`);
    return;
  }

  if (!opts.appKey) {
    console.warn(`Aptabase: init must be called before trackEvent. Event "${opts.eventName}" will be discarded.`);
    return;
  }

  try {
    const response = await fetch(opts.apiUrl, {
      method: 'POST',
      headers: getHeaders(opts.appKey),
      credentials: 'omit',
      body: JSON.stringify({
        timestamp: new Date().toISOString(),
        sessionId: opts.sessionId,
        eventName: opts.eventName,
        systemProps: {
          locale: opts.locale ?? getBrowserLocale(),
          isDebug: opts.isDebug ?? getIsDebug(),
          appVersion: opts.appVersion ?? '',
          sdkVersion: opts.sdkVersion,
        },
        props: opts.props,
      }),
    });

    if (response.status >= 300) {
      const responseBody = await response.text();
      console.warn(`Failed to send event "${opts.eventName}": ${response.status} ${responseBody}`);
    }
  } catch (e) {
    console.warn(`Failed to send event "${opts.eventName}"`);
    console.warn(e);
  }
}

function getHeaders(appKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'App-Key': appKey,
  };

  if (!isInBrowser && !isInBrowserExtension) {
    headers['User-Agent'] = getUserAgent();
  }

  return headers;
}

export type TrackErrorOptions = {
  // Marks the error as one the app can't recover from.
  fatal?: boolean;
};

// The parts of an error that are read when it's tracked. It only holds plain values,
// so it can be queued or sent between the contexts of a browser extension.
export type CapturedError = {
  errorType: string;
  errorMessage: string;
  stackTrace?: string;
  timestamp: string;
  fatal: boolean;
};

// Max number of errors kept while the SDK is not initialized yet
export const MAX_QUEUED_ERRORS = 25;

// The server rejects reports with fields longer than these
const MAX_ERROR_MESSAGE = 5000;
const MAX_ERROR_TYPE = 100;
const MAX_STACK_TRACE = 10000;
const MAX_APP_VERSION = 50;

// Never throws, no matter what was thrown by the app
export function captureError(error: unknown, options?: TrackErrorOptions): CapturedError {
  const { name, message, stack } = readError(error);
  const fatal = options?.fatal === true;

  return {
    errorType: truncate(name, MAX_ERROR_TYPE),
    errorMessage: truncate(`${fatal ? 'Fatal ' : ''}${name}: ${message}`, MAX_ERROR_MESSAGE),
    stackTrace: stack ? truncate(stack, MAX_STACK_TRACE) : undefined,
    timestamp: new Date().toISOString(),
    fatal,
  };
}

export async function sendError(opts: {
  apiUrl: string;
  appKey: string;
  sessionId: string;
  isDebug?: boolean;
  appVersion?: string;
  sdkVersion: string;
  platform: string;
  error: CapturedError;
}): Promise<void> {
  if (!hasFetchApi && !isInBrowserExtension) {
    console.warn(`Aptabase: trackError requires fetch api. The error report will be discarded.`);
    return;
  }

  const { fatal, ...error } = opts.error;

  try {
    const response = await fetch(opts.apiUrl, {
      method: 'POST',
      headers: getHeaders(opts.appKey),
      credentials: 'omit',
      body: JSON.stringify({
        ...error,
        sessionId: opts.sessionId,
        platform: opts.platform,
        osName: getOsName(),
        appVersion: opts.appVersion ? truncate(opts.appVersion, MAX_APP_VERSION) : undefined,
        sdkVersion: opts.sdkVersion,
        severity: fatal ? 'fatal' : 'error',
        kind: fatal ? 'crash' : 'handled',
        isDebug: opts.isDebug ?? getIsDebug(),
      }),
    });

    if (response.status >= 300) {
      const responseBody = await response.text();
      console.warn(`Aptabase: Failed to send error report: ${response.status} ${responseBody}`);
    }
  } catch (e) {
    console.warn(`Aptabase: Failed to send error report`);
    console.warn(e);
  }
}

function readError(error: unknown): { name: string; message: string; stack?: string } {
  try {
    // Not `instanceof Error`, which is false for errors from other realms, such as iframes
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const { name, message, stack } = error as Error;
      return {
        name: name ? String(name) : 'Error',
        message: String(message),
        stack: typeof stack === 'string' ? stack : undefined,
      };
    }

    return { name: 'Error', message: String(error) };
  } catch {
    return { name: 'Error', message: '[unserializable error]' };
  }
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;

  // Don't cut a surrogate pair in half, the server can't parse the body with an unpaired one
  const lastChar = value.charCodeAt(maxLength - 1);
  const isHighSurrogate = lastChar >= 0xd800 && lastChar <= 0xdbff;
  return value.slice(0, isHighSurrogate ? maxLength - 1 : maxLength);
}

// Same names the server gives to events based on the User-Agent, which it doesn't do for errors
const _osNames: [RegExp, string][] = [
  [/ipad/i, 'iPadOS'],
  [/iphone/i, 'iOS'],
  [/windows/i, 'Windows'],
  [/mac os x|macintosh/i, 'macOS'],
  [/android/i, 'Android'],
  [/\bcros\b/i, 'Chrome OS'],
  [/linux/i, 'Linux'],
];

function getOsName(): string | undefined {
  const userAgent = isInBrowser || isInBrowserExtension ? navigator.userAgent : getUserAgent();
  return _osNames.find(([pattern]) => pattern.test(userAgent))?.[1];
}

function getBrowserLocale(): string | undefined {
  if (defaultLocale) {
    return defaultLocale;
  }

  if (typeof navigator === 'undefined') {
    return undefined;
  }

  if (navigator.languages.length > 0) {
    defaultLocale = navigator.languages[0];
  } else {
    defaultLocale = navigator.language;
  }

  return defaultLocale;
}

function getIsDebug(): boolean {
  if (defaultIsDebug !== undefined) {
    return defaultIsDebug;
  }

  if (process.env['NODE_ENV'] === 'development') {
    defaultIsDebug = true;
    return defaultIsDebug;
  }

  if (typeof location === 'undefined') {
    defaultIsDebug = false;
    return defaultIsDebug;
  }

  defaultIsDebug = location.hostname === 'localhost';

  return defaultIsDebug;
}

function getUserAgent(): string {
  let platform = 'Unknown';
  if (process?.platform) {
    platform = getOperatingSystem(process.platform);
  }
  
  return `Mozilla/5.0 (${platform}) Not-A-Browser`;
}

function getOperatingSystem(platform: string): string {
  switch (platform) {
    case 'darwin':
      return 'Macintosh';
    case 'win32':
      return 'Windows';
    case 'linux':
      return 'Linux';
    case 'android':
      return 'Android';
    default:
      return platform;
  }
}
