# Tab Decay

Tab Decay is a zero-dependency Chrome extension that lets inactive tabs gather a little visual patina before composting them into a searchable archive.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Select **Load unpacked** and choose this repository folder.
5. Pin **Tab Decay** to the toolbar to open its popup.

No build step or package installation is required.

## Standalone HTML app

For a version that does not require installing a browser extension, download and open [Tab-Decay-Standalone.html](./Tab-Decay-Standalone.html) in a browser. Add links manually; the standalone app saves them in that browser's local storage and moves links to its Compost Bin after seven quiet days.

The standalone app cannot inspect, track, or close browser tabs. Use the Chrome extension for automatic tab tracking and composting.

## How it works

- Switching to a tab resets its inactivity timer and clears its visual aging.
- After 24 hours, a tab gets a subtle sepia tint.
- After 3 days, the tint deepens and a soft vignette and drifting dust appear.
- At 7 days, inactive, unpinned tabs are closed and saved in the Compost Bin with their title, URL, favicon, and archive time. The periodic cleanup runs every 15 minutes.
- The popup lists open tabs by freshness, shows their progress toward compost, and lets you water all tabs, pause decay, search the Compost Bin, restore tabs, discard entries, or export a Markdown list.
- Active tabs are protected from composting. Pinned tabs are protected and continue to age visually.

Tab activity and compost entries are stored locally with `chrome.storage.local`; the extension does not send browsing data anywhere. The `tabs` permission is used to show open tabs and archive or restore them, and content effects are limited to regular HTTP and HTTPS pages. Chrome system pages and the Chrome Web Store do not allow content scripts.

## Project files

- `manifest.json`: Manifest V3 configuration and permissions.
- `background.js`: tab activity tracking, scheduled composting, and popup operations.
- `content.js` / `decay.css`: per-tab visual aging effects.
- `popup.html` / `popup.css` / `popup.js`: open-tab list and Compost Bin interface.
