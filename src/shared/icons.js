// Original clean-room 16x16 SVG icon sprite using currentColor for automatic light/dark theming.

export const ICON_SPRITE_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">
  <symbol id="i-plus" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
    <path d="M8 3.2v9.6M3.2 8h9.6"/>
  </symbol>
  <symbol id="i-search" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
    <circle cx="7" cy="7" r="4.2"/>
    <path d="M10.2 10.2 13.5 13.5"/>
  </symbol>
  <symbol id="i-folder" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">
    <path d="M2 4.5a1 1 0 0 1 1-1h3l1.4 1.6H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>
  </symbol>
  <symbol id="i-folder-open" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">
    <path d="M2 12V4.5a1 1 0 0 1 1-1h2.8l1.4 1.5H12a1 1 0 0 1 1 1v1"/>
    <path d="M2 12.2 3.8 7.5h10.4L12.4 12.2a1 1 0 0 1-.9.8H2.9a1 1 0 0 1-.9-.8z"/>
  </symbol>
  <symbol id="i-group" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">
    <rect x="2.2" y="2.5" width="5" height="5" rx="1"/>
    <rect x="8.8" y="2.5" width="5" height="5" rx="1"/>
    <rect x="2.2" y="8.8" width="5" height="4.7" rx="1"/>
    <rect x="8.8" y="8.8" width="5" height="4.7" rx="1"/>
  </symbol>
  <symbol id="i-pin" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5.5 2.5h5M6.2 2.5l-.5 4.3-2 2h8.6l-2-2-.5-4.3M8 8.8V13.8"/>
  </symbol>
  <symbol id="i-chevron-right" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6.2 3.8 10.4 8l-4.2 4.2"/>
  </symbol>
  <symbol id="i-chevron-down" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3.8 6.2 8 10.4l4.2-4.2"/>
  </symbol>
  <symbol id="i-close" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
    <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8"/>
  </symbol>
  <symbol id="i-volume" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 6.2h2.6L8.8 3.5v9l-3.2-2.7H3z"/>
    <path d="M11 5.6a3.4 3.4 0 0 1 0 4.8M12.7 3.9a5.8 5.8 0 0 1 0 8.2"/>
  </symbol>
  <symbol id="i-volume-mute" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 6.2h2.6L8.8 3.5v9l-3.2-2.7H3z"/>
    <path d="M11 6 14 10M14 6l-3 4"/>
  </symbol>
  <symbol id="i-unload" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12.2 9.9A4.8 4.8 0 0 1 6.1 3.8a5 5 0 1 0 6.1 6.1z"/>
  </symbol>
  <symbol id="i-backup" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 2.5h8l2 2V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z"/>
    <path d="M5 2.5v3.5h5V2.5M4.8 14V9.5h6.4V14"/>
  </symbol>
  <symbol id="i-import" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 2.5v7.8M5 7.4 8 10.4l3-3M2.5 11.2v1.8a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.8"/>
  </symbol>
  <symbol id="i-move" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2.5 4.5a1 1 0 0 1 1-1h2.5l1.3 1.4h5.2a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/>
    <path d="M6.2 9h4M8.6 7.2 10.4 9l-1.8 1.8"/>
  </symbol>
  <symbol id="i-edit" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10.8 2.8 13.2 5.2 5.6 12.8l-3 .6.6-3z"/>
  </symbol>
  <symbol id="i-trash" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 4.5h10M6.2 2.8h3.6M4.5 4.5l.6 8.3a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.3"/>
  </symbol>
  <symbol id="i-undo" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.2 6.8 2 4.6l2.2-2.2"/>
    <path d="M2.2 4.6h6.4a4.2 4.2 0 1 1 0 8.4H5.5"/>
  </symbol>
  <symbol id="i-globe" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35">
    <circle cx="8" cy="8" r="5.6"/>
    <path d="M2.6 8h10.8M8 2.4c1.6 1.6 2.3 3.5 2.3 5.6s-.7 4-2.3 5.6C6.4 12 5.7 10.1 5.7 8s.7-4 2.3-5.6z"/>
  </symbol>
  <symbol id="i-sparkles" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 2.2 9.2 6.2 13.2 7.4 9.2 8.6 8 12.6 6.8 8.6 2.8 7.4 6.8 6.2z"/>
  </symbol>
  <symbol id="i-reload" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M13 8a5 5 0 1 1-1.5-3.6L13 5.8"/>
    <path d="M13 2.8v3h-3"/>
  </symbol>
  <symbol id="i-detach" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M7 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9"/>
    <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5"/>
  </symbol>
  <symbol id="i-expand" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.5 6.5 8 3l3.5 3.5M4.5 9.5 8 13l3.5-3.5"/>
  </symbol>
  <symbol id="i-collapse" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.5 3.5 8 7l3.5-3.5M4.5 12.5 8 9l3.5 3.5"/>
  </symbol>
  <symbol id="i-settings" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="8" cy="8" r="2.2"/>
    <path d="M8 2.1v1.5M8 12.4v1.5M2.1 8h1.5M12.4 8h1.5M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1"/>
  </symbol>
  <symbol id="i-archive" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <rect x="2" y="2.8" width="12" height="2.8" rx="0.8"/>
    <path d="M3.2 5.6V12a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V5.6M6.5 8.6h3"/>
  </symbol>
  <symbol id="i-export" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 10.2V2.6M5.2 5.3 8 2.6l2.8 2.7M2.5 11.2v1.8a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.8"/>
  </symbol>
</svg>
`;
