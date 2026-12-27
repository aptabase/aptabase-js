![Aptabase](https://aptabase.com/og.png)

# Aptabase SDK for Browser Extensions

A tiny SDK (1 kB) to instrument your Browser/Chrome extensions with Aptabase, an Open Source, Privacy-First and Simple Analytics for Mobile, Desktop and Web Apps.

## Install

Install the SDK using npm or your preferred JavaScript package manager

```bash
npm add @aptabase/browser
```

## Usage

First you need to get your `App Key` from Aptabase, you can find it in the `Instructions` menu on the left side menu.

Initialize the SDK in your `Background Script` using your `App Key`:

```js
import { init } from '@aptabase/browser';

init('<YOUR_APP_KEY>'); // 👈 this is where you enter your App Key
```

The `init` function also supports an optional second parameter, which is an object with the `isDebug`property. Your data is segregated between development and production environments, so it's important to set this value correctly. By default the SDK will check if the extension was installed from an Extension Store, and if it wasn't it'll assume it's in development mode. If you want to override this behavior, you can set the`isDebug` property.

Afterwards you can start tracking events with `trackEvent` from anywhere in your extension:

```js
import { trackEvent } from '@aptabase/browser';

trackEvent('connect_click'); // An event with no properties
trackEvent('play_music', { name: 'Here comes the sun' }); // An event with a custom property
```

A few important notes:

1. The SDK will automatically enhance the event with some useful information, like the OS, the app version, and other things.
2. You're in control of what gets sent to Aptabase. This SDK does not automatically track any events, you need to call `trackEvent` manually.
   - Because of this, it's generally recommended to at least track an event at startup
3. You do not need to await the `trackEvent` function, it'll run in the background.
4. Only strings and numeric values are allowed on custom properties

## Error Reporting

> Error reporting is in beta. Reports appear on the `Errors` page of your Aptabase dashboard.

Use `trackError` from anywhere in your extension to report errors you've caught and handled:

```js
import { trackError } from '@aptabase/browser';

try {
  await doSomething();
} catch (error) {
  trackError(error); // severity: error
}
```

For errors your extension can't recover from, mark the report as fatal with `trackError(error, { fatal: true })`.

A few important notes about error reporting:

1. Each report includes the error type, message, stack trace, severity (`error` or `fatal`), OS and app version. It is sent right away and is not retried if the request fails.
2. Errors are only reported when you call `trackError`; uncaught errors are not captured automatically.
3. Errors count against a separate monthly error quota. When the quota is exhausted, the server rejects new reports until it resets.
4. If you set a custom `apiUrl` that ends with `/event`, reports are sent to the same URL ending with `/error`. For any other `apiUrl`, set `errorApiUrl` too.
