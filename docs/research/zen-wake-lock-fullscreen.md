# Research: can Zen keep the screen awake and go fullscreen in the browser?

Ticket: [#45](https://github.com/AkorNero/factory-sandbox/issues/45) (child of map [#43](https://github.com/AkorNero/factory-sandbox/issues/43)).
Researched 2026-12-07. This note gathers facts and does **not** decide how Zen uses them.

Context: Zen is a way of showing Today, a ring draining around the minutes left in the Now Event. You enter it with a small button in Today's header and leave with the same button or `Esc`. Zen stays on across reloads on this device.

Support versions come from MDN's browser-compat-data (BCD) at commit `d33c9d116b` (2026-12-07), which is the data behind MDN's compatibility tables and caniuse's MDN-sourced entries. Chrome for Android and Firefox for Android mirror their desktop versions in BCD.

---

## 1. Answer at a glance

| | Screen Wake Lock (`navigator.wakeLock.request('screen')`) | Fullscreen (`element.requestFullscreen()`) |
|---|---|---|
| Chrome desktop | Yes, 84+ | Yes, 71+ |
| Firefox desktop | Yes, 126+ | Yes, 64+ |
| Chrome Android | Yes, 84+ | Yes, 71+ |
| Safari macOS | Yes, 16.4+ | Yes, 16.4+ (5.1+ with `webkit` prefix) |
| Safari iPadOS | Yes in a tab from 16.4. In a Home Screen web app only from **18.4** | **Partial**, 16.4+ (12+ prefixed). Overlay button you can't hide, and a swipe down exits |
| Safari iPhone | Yes in a tab from 16.4. In a Home Screen web app only from **18.4** | **No.** Element fullscreen is iPad only |

Sources: [BCD `api/WakeLock.json`](https://github.com/mdn/browser-compat-data/blob/main/api/WakeLock.json), [BCD `api/Element.json` (requestFullscreen)](https://github.com/mdn/browser-compat-data/blob/main/api/Element.json), [MDN: WakeLock.request()](https://developer.mozilla.org/en-US/docs/Web/API/WakeLock/request), [MDN: Element.requestFullscreen()](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen).

**In short:** keeping the screen awake works everywhere Zen needs it on current versions. Fullscreen works on desktop and Android, is awkward on iPad, and **does not exist for a page element on iPhone**. On iPhone, the nearest thing is running the app from the Home Screen, which shows no browser UI.

---

## 2. Screen Wake Lock: limits

- **No user gesture needed.** The spec's `request()` steps have no user-activation check. [W3C Screen Wake Lock, §8.1](https://www.w3.org/TR/screen-wake-lock/) (Working Draft, 24 Nov 2026)
- **No permission prompt in practice.** "No implementation requires an explicit permission grant to acquire a screen wake lock." The browser can still deny it for platform reasons (`NotAllowedError`). [W3C Screen Wake Lock](https://www.w3.org/TR/screen-wake-lock/) MDN's example says failures are "usually system related, such as low battery". [MDN: WakeLock.request()](https://developer.mozilla.org/en-US/docs/Web/API/WakeLock/request)
- **Secure context only.** The interface is `[SecureContext]`, so `navigator.wakeLock` is `undefined` over plain HTTP. `localhost` counts as secure, but a phone opening the dev server on a LAN IP over `http://` does not. [W3C Screen Wake Lock (IDL)](https://www.w3.org/TR/screen-wake-lock/)
- **Must be visible to request.** If the document is hidden, `request()` rejects with `InvalidStateError`. [W3C Screen Wake Lock, §8.1](https://www.w3.org/TR/screen-wake-lock/)
- **Released automatically when the page is hidden.** That happens on a tab switch, a minimised window or a locked phone. When the visibility state becomes `hidden`, the browser releases every screen lock the document holds. [W3C Screen Wake Lock, §11.3](https://www.w3.org/TR/screen-wake-lock/) The lock can also be released "if the device is low on power, or if the user turns on a power save mode". [MDN: WakeLockSentinel](https://developer.mozilla.org/en-US/docs/Web/API/WakeLockSentinel)
- **A released sentinel can't be reused, so request again.** "A released `WakeLockSentinel` cannot be re-used: a new sentinel must be requested". A `release` event fires on the sentinel. [MDN: WakeLockSentinel](https://developer.mozilla.org/en-US/docs/Web/API/WakeLockSentinel)
- **Re-acquire pattern** (MDN): when `visibilitychange` fires and `document.visibilityState === 'visible'`, request a new lock if Zen still wants one. [MDN: Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
  ```js
  document.addEventListener('visibilitychange', async () => {
    if (zenOn && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  });
  ```
- **iOS Home Screen web apps:** from 16.4 to before 18.4, iOS reported Wake Lock as supported but it "does not work in standalone Home Screen Web Apps" (BCD marks it partial). [BCD `api/WakeLock.json`](https://github.com/mdn/browser-compat-data/blob/main/api/WakeLock.json) WebKit fixed this: "The Screen Wake Lock API now works in Home Screen Web Apps on iOS and iPadOS 18.4" (Jen Simmons, 2025-03-31). The bug is RESOLVED FIXED. A suspected regression on iOS 26.1 was retracted because the reporter's browser-detection library was at fault. [WebKit bug 254545](https://bugs.webkit.org/show_bug.cgi?id=254545)
- **Permissions-Policy `screen-wake-lock`** only matters inside iframes or when the app sends that header. Chrome 88+ supports it; Firefox and Safari don't. [BCD `http/headers/Permissions-Policy.json`](https://github.com/mdn/browser-compat-data/blob/main/http/headers/Permissions-Policy.json)
- **Installed PWA is not required** on any platform. It works in a normal tab in all four browsers. iOS before 18.4 was the opposite: it worked **only** in a tab.

## 3. Fullscreen: limits

- **User gesture required (transient activation).** `requestFullscreen()` fails, and its promise rejects with a `TypeError`, unless the window has transient activation. A successful call **consumes** that activation. [WHATWG Fullscreen, requestFullscreen() steps 5–6, 10](https://fullscreen.spec.whatwg.org/) (Last Updated 13 Nov 2026) The HTML spec leaves the length of that window to the browser and says it is "expected be at most a few seconds". [HTML: user activation](https://html.spec.whatwg.org/multipage/interaction.html#user-activation-processing-model) Call it directly in the header button's click handler, before any `await` that could take a while.
- **Esc can't enter fullscreen.** A `keydown` counts as user activation only if "the key is neither the Esc key nor a shortcut key reserved by the user agent". [HTML: activation-triggering input event](https://html.spec.whatwg.org/multipage/interaction.html#user-activation-processing-model) Leaving through `document.exitFullscreen()` needs no activation.
- **It can't come back by itself after a reload.** Zen "stays on across reloads", but a reload brings no user activation, so the restored Zen can't go fullscreen until the user clicks or taps again. The wake lock *can* be re-acquired on load, because it needs no activation.
- **No secure-context requirement** is stated for the Fullscreen API. Its IDL is not `[SecureContext]`. [WHATWG Fullscreen](https://fullscreen.spec.whatwg.org/)
- **When it ends by itself:** the spec ends fullscreen when the document unloads and when the fullscreen element is removed from the DOM. [WHATWG Fullscreen](https://fullscreen.spec.whatwg.org/) The spec says **nothing** about leaving fullscreen when the page becomes hidden, so what happens on a tab switch is up to each browser and wasn't checked here. If Zen is unmounted, React removes the fullscreen element, so fullscreen drops at the same moment. Put the fullscreen request on an element that stays mounted, or on `document.documentElement`, if Zen re-renders.
- **iPhone:** "Only available on iPad, not on iPhone." **iPad:** "Shows an overlay button which can not be disabled. Swiping down exits fullscreen mode". [BCD `api/Element.json`](https://github.com/mdn/browser-compat-data/blob/main/api/Element.json) iOS also doesn't support the `options` argument (`navigationUI`, `keyboardLock`). [BCD](https://github.com/mdn/browser-compat-data/blob/main/api/Element.json)
- **Installed-PWA behaviour:** the Fullscreen API works the same in a tab and in an installed app. Separately, a manifest can launch the whole app fullscreen with `display: "fullscreen"`. Chrome, Chrome Android (39+) and Firefox Android (47+) support it; **Safari and iOS do not** and support only `browser` and `standalone`. Desktop Firefox doesn't support manifest `display` at all. [BCD `manifests/webapp/display.json`](https://github.com/mdn/browser-compat-data/blob/main/manifests/webapp/display.json)

## 4. What `Esc` does in fullscreen

**Default fullscreen** (no keyboard lock, which is what a plain `requestFullscreen()` gives you):

- The browser itself handles `Esc` and exits fullscreen. The page **does not receive** the `keydown`, so it can't `preventDefault()` it.
  - Chrome: for website-initiated fullscreen, Chrome "exits on Esc press (and it doesn't fire either keydown or keyup)". (Simon Pieters, in [Mozilla bug 1916279](https://bugzilla.mozilla.org/show_bug.cgi?id=1916279).)
  - Firefox: "The escape key to exit DOM Fullscreen does not trigger a key event on the page for good reason" (Xidorn Quan, comment 24 in [Mozilla bug 1725884](https://bugzilla.mozilla.org/show_bug.cgi?id=1725884)). An earlier comment in the same thread reported the opposite and was never resolved, so test this in Firefox.
  - The spec describes the general rule: if the user "initiates a close request" (Esc), the browser runs *fully exit fullscreen*, and this takes precedence over close watchers. [WHATWG Fullscreen, User interface](https://fullscreen.spec.whatwg.org/)
- **Consequence for Zen:** one press of `Esc` leaves **fullscreen**, but Zen's `keydown` handler never sees it, so the page stays in Zen, just windowed. To make "Esc leaves Zen" true while fullscreen, listen for `fullscreenchange` and leave Zen when `document.fullscreenElement` becomes `null` (if Zen entered fullscreen itself). Outside fullscreen, for example on iPhone, after a refused request, or after a reload, `Esc` reaches the page as a normal `keydown`.

**With keyboard lock** (an opt-in, so Zen could catch `Esc` itself):

- `requestFullscreen({ keyboardLock: 'browser' })` lets the page receive `Esc` and `preventDefault()` it. The user can still exit with a **long-press of Esc**. [MDN: Fullscreen API guide, Browser keyboard locking](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API/Guide) The spec's default is `"none"`. [WHATWG Fullscreen, Keyboard locking](https://fullscreen.spec.whatwg.org/)
- Support: Firefox 151+, Safari macOS 26.4+, **not Chrome** (tracked at [crbug 505427218](https://crbug.com/505427218)), not iOS. [BCD `api/Element.json`](https://github.com/mdn/browser-compat-data/blob/main/api/Element.json)
- Chrome has the older Keyboard Lock API, `navigator.keyboard.lock(['Escape'])` (Chrome 68+, not Firefox or Safari), which does a similar job while fullscreen. [BCD `api/Keyboard.json`](https://github.com/mdn/browser-compat-data/blob/main/api/Keyboard.json)
- This is more machinery than "Esc leaves Zen" needs. Listening for `fullscreenchange` gets the same result in every browser.

## 5. Does the app already ship as a PWA?

Yes. On `main` (`d3233c1`):

- `apps/web/vite.config.ts` uses `vite-plugin-pwa` (`VitePWA`, `registerType: 'autoUpdate'`, `injectRegister: 'auto'`). It generates a Workbox service worker that precaches `js,css,html,svg,png,ico,wasm,webmanifest` and has a navigation fallback to `/index.html`. `/api`, `/powersync` and `/.well-known` are deliberately excluded.
- Its manifest is `name: 'Day Planner'`, `short_name: 'Planner'`, `start_url: '/'`, `scope: '/'`, **`display: 'standalone'`**, theme and background `#f6f5f2`, with 192, 512 and 512-maskable icons.
- `apps/web/index.html` has `viewport-fit=cover`, `theme-color` and an `apple-touch-icon`.
- The e2e test `apps/web/e2e/anytime.spec.ts` ("serves an installable manifest") asserts `display: 'standalone'`. Both Playwright configs set `serviceWorkers: 'block'`.
- Nothing in `apps/web` uses `wakeLock` or `requestFullscreen` yet.

What this means: `standalone` already hides the browser UI when installed, on every platform that supports it, including iPhone. That is the closest thing to fullscreen an iPhone can get. Switching the manifest to `display: 'fullscreen'` would affect the *whole* app, not only Zen, and Safari or iOS would ignore it.

## 6. Implications for Zen (facts to weigh in a later decision, not decisions)

1. **Wake lock:** request it when Zen turns on, including when it is restored after a reload. Re-acquire it on `visibilitychange` → `visible` while Zen is on, and release it when Zen turns off. Feature-detect `'wakeLock' in navigator`, which fails on HTTP. It is reliable on every target, including iPhone Home Screen web apps on iOS 18.4+.
2. **Fullscreen:** treat it as an extra on top of Zen, never a requirement. Feature-detect `document.fullscreenEnabled`, which is false on iPhone. Request it only from the header-button click, and accept that it can't be restored after a reload.
3. **Esc:** in fullscreen the browser takes Esc, so tie "leave Zen" to `fullscreenchange`, or keep fullscreen out of Zen altogether.
4. **iPad:** fullscreen there comes with an overlay button you can't hide and exits on a swipe down. That clutters a "calm" view. Standalone (Home Screen) is the cleaner option.
