'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import {
  MAX_QUEUED_ERRORS,
  captureError,
  getApiUrl,
  getErrorApiUrl,
  inMemorySessionId,
  sendError,
  sendEvent,
  validateAppKey,
  type AptabaseOptions,
  type CapturedError,
  type TrackErrorOptions,
} from '../../shared';

// Session expires after 1 hour of inactivity
const SESSION_TIMEOUT = 1 * 60 * 60;
const sdkVersion = `aptabase-react@${process.env.PKG_VERSION}`;

let _appKey = '';
let _apiUrl: string | undefined;
let _options: AptabaseOptions | undefined;
let _eventsBeforeInit: { [key: string]: Record<string, string | number | boolean> | undefined } = {};
let _errorsBeforeInit: CapturedError[] = [];

type ContextProps = {
  appKey?: string;
  options?: AptabaseOptions;
  isInitialized: boolean;
};

function init(appKey: string, options?: AptabaseOptions) {
  if (!validateAppKey(appKey)) return;

  _apiUrl = options?.apiUrl ?? getApiUrl(appKey, options);
  _appKey = appKey;
  _options = options;

  Object.keys(_eventsBeforeInit).forEach((eventName) => {
    trackEvent(eventName, _eventsBeforeInit[eventName]);
  });
  _eventsBeforeInit = {};

  _errorsBeforeInit.forEach(sendCapturedError);
  _errorsBeforeInit = [];
}

async function trackEvent(eventName: string, props?: Record<string, string | number | boolean>): Promise<void> {
  if (!_apiUrl) return;

  const sessionId = inMemorySessionId(SESSION_TIMEOUT);

  await sendEvent({
    apiUrl: _apiUrl,
    sessionId,
    appKey: _appKey,
    isDebug: _options?.isDebug,
    appVersion: _options?.appVersion,
    sdkVersion,
    eventName,
    props,
  });
}

function trackEventBeforeInit(eventName: string, props?: Record<string, string | number | boolean>): Promise<void> {
  _eventsBeforeInit[eventName] = props;
  return Promise.resolve();
}

async function trackError(error: unknown, options?: TrackErrorOptions): Promise<void> {
  const captured = captureError(error, options);

  // Errors thrown while the app is loading can be tracked before the provider's effect runs
  if (!_appKey) {
    if (_errorsBeforeInit.length < MAX_QUEUED_ERRORS) _errorsBeforeInit.push(captured);
    return;
  }

  await sendCapturedError(captured);
}

async function sendCapturedError(error: CapturedError): Promise<void> {
  const apiUrl = getErrorApiUrl(_appKey, _options);
  if (!apiUrl) return;

  await sendError({
    apiUrl,
    sessionId: inMemorySessionId(SESSION_TIMEOUT),
    appKey: _appKey,
    isDebug: _options?.isDebug,
    appVersion: _options?.appVersion,
    sdkVersion,
    platform: 'React',
    error,
  });
}

const AptabaseContext = createContext<ContextProps>({ isInitialized: false });

type Props = {
  appKey: string;
  options?: AptabaseOptions;
  children: React.ReactNode;
};

export { type AptabaseOptions, type TrackErrorOptions };

export type AptabaseClient = {
  trackEvent: typeof trackEvent;
  trackError: typeof trackError;
};

export function AptabaseProvider({ appKey, options, children }: Props) {
  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    init(appKey, options);
    setIsInitialized(true);
  }, [appKey, options]);

  return <AptabaseContext.Provider value={{ appKey, options, isInitialized }}>{children}</AptabaseContext.Provider>;
}

function warnMissingProvider(): Promise<void> {
  console.warn(
    `Aptabase: useAptabase must be used within AptabaseProvider. Did you forget to wrap your app in <AptabaseProvider>?`,
  );
  return Promise.resolve();
}

export function useAptabase(): AptabaseClient {
  const ctx = useContext(AptabaseContext);

  if (!ctx.appKey) {
    return {
      trackEvent: warnMissingProvider,
      trackError: warnMissingProvider,
    };
  }

  if (!ctx.isInitialized) {
    return {
      trackEvent: trackEventBeforeInit,
      trackError,
    };
  }

  return {
    trackEvent,
    trackError,
  };
}
