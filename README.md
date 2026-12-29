# TreeTab Voyager

[![Mozilla Add-ons](https://img.shields.io/amo/v/treetab-voyager?label=Firefox%20Add-on&logo=firefox)](https://addons.mozilla.org/en-US/firefox/addon/treetab-voyager/)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-blue.svg)](LICENSE)

A clean-room, ultra-light Firefox sidebar for hierarchical tabs — built with **zero runtime dependencies**, **zero polling timers**, and **true O(viewport) virtual scrolling**.

## Install
- **[Install from Mozilla Add-ons (Firefox 142+)](https://addons.mozilla.org/en-US/firefox/addon/treetab-voyager/)**

| Tree sidebar with emoji folders & dimmed unloaded tabs | Compact context menu with 12-colour tint bar |
| :---: | :---: |
| <img src="assets/preview.png" alt="TreeTab Voyager sidebar showing emoji folders, right-aligned child counts, nested tab indentation, and dimmed unloaded tabs" height="520" /> | <img src="assets/context-menu.png" alt="TreeTab Voyager context menu with single-row 12-swatch colour bar, in-place folder creation, Alt+M move picker, and tab actions" height="520" /> |

## Highlights
- **True Virtual Scroll (`O(viewport)`)**: renders only visible rows with `dataset.sig` DOM diffing, pure CSS-mask icons (zero inline `<svg><use>` clones per row), and a single shared hover close button.
- **Tiny Memory Footprint**: automatic 16×16 canvas favicon downscaling with hash-keyed caching and deduplicated `faviconTable` IPC transfers (measured ~`14–15 MB` total across 4 open sidebars with ~`0.30–0.40 MB` DOM per window).
- **Single Source of Truth**: background owns the tree model; sidebars are thin reactive views synced over extension ports.
- **Real Folders & Groups**: named folders with emoji icons and tints (no dummy placeholder tabs), in-place folder creation, wrap-selected-in-folder, plus optional named groups with a hideable vertical group rail and `tabHide`.
- **Cross-Window Drag-and-Drop**: drag tabs, multi-selections, or entire folder subtrees directly between open Firefox sidebar windows.
- **Firefox Multi-Account Containers**: colour-coded container stripes on tab rows and container inheritance for child tabs.
- **Native Context Menu (`Shift+Right-Click`)**: keeps Voyager's compact context menu on regular right-click, and opens Firefox's native tab menu (with other extensions) on `Shift+Right-Click`.
- **Smart Move-to-Folder Picker (`Alt+M`)**: move tab(s) into any folder in any open window with instant search and **zero-AI offline suggestions** (domain/path affinity + keyword overlap + recent targets).
- **Cross-Window Audio Control**: automatic audio bar showing playing and muted tabs across all open windows with 1-click jump/expand/scroll and mute/unmute, speaker badge on collapsed folders, and optional monochrome `♫` window title / taskbar indicator.
- **Crash-Safe Hibernation & Session Manager**: archive folders/groups into `storage.local` before closing tabs, restore as discarded tabs with fresh IDs, manage manual snapshots & rotating disk backups (`Downloads/Voyager_Backups/`), and import Voyager JSON or legacy `.tt_session` backups (merge onto open tabs or open in new windows).
- **Live Options & Multilingual UI**: instant font sizes (tabs & folders), row height with auto clipping guard, indent depth, light/dark/auto theme, unloaded tab dimming, double-click anywhere to open a new tab, and runtime i18n (`en`, `ru`, `uk`, `sv`).
- **Zero Data Collection**: no telemetry, no cloud sync, no host permissions, 100% offline.

## Development
```bash
npm test       # run pure unit tests (node --test)
npm run check  # syntax check all JS files
```

To test local changes in Firefox 142+, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick `manifest.json`.
