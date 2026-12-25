// Single source of truth for all TreeTab Voyager tunables and defaults.

export const CONFIG = Object.freeze({
    ROW_HEIGHT: 22,               // compact 21px card + 1px gap, integer px for sharp borders
    VIRTUAL_OVERSCAN: 4,          // extra rows rendered above & below viewport
    INDENT_PX: 10,                // horizontal indent per nesting depth
    BOTTOM_EMPTY_SPACE_PX: 96,    // scrollable empty area below last tab for double-click new tab
    MAX_VISUAL_DEPTH: 12,         // cap visual indent so titles remain readable
    PERSIST_DEBOUNCE_MS: 300,     // event-driven session persistence debounce
    BACKUP_ALARM_NAME: 'voyager_autosave',
    BACKUP_DIR: 'Voyager_Backups',
    FAVICON_MAX_DATA_URL_LEN: 4096,
    MAX_SUGGESTIONS: 5,
    MAX_MRU_FOLDERS: 20,
    SESSION_FORMAT: 'voyager-session',
    SESSION_VERSION: 1,
    HIBERNATE_FORMAT: 'voyager-hibernated',
    STORAGE_KEYS: Object.freeze({
        PREFS: 'voyager_prefs',
        AUTOSAVES: 'voyager_autosaves',
        AUTOSAVE_SLOT: 'voyager_autosave_slot',
        MANUAL_SESSIONS: 'voyager_manual_sessions',
        HIBERNATED: 'voyager_hibernated',
        MRU_FOLDERS: 'voyager_mru_folders'
    }),
    SESSION_KEYS: Object.freeze({
        WINDOW: 'voyager_win',
        TAB: 'voyager_tab',
        FAVICON: 'voyager_favicon'
    })
});

export const SUPPORTED_LANGUAGES = Object.freeze(['en', 'ru', 'uk', 'sv']);

export const DEFAULT_PREFS = Object.freeze({
    language: 'auto',             // 'auto' | 'en' | 'ru' | 'uk' | 'sv'
    theme: 'auto',                // 'auto' | 'light' | 'dark'
    tabFontSize: 12,              // integer px (10..20)
    folderFontSize: 12,           // integer px (10..22)
    rowHeight: 22,                // integer px (18..36)
    indentPx: 10,                 // integer px per nesting depth (6..24)
    showGroupRail: true,          // show/hide vertical group rail
    dimUnloadedTabs: true,        // fade discarded/unloaded tabs visually
    showAudioInWindowTitle: true, // prepend crisp ♫ to Firefox window title / taskbar
    hideInactiveGroupTabs: false,
    autoNestChildren: true,
    appendChildAt: 'bottom',      // 'top' | 'bottom'
    maxTreeDepth: -1,             // -1 = unlimited
    promoteChildrenOnClose: true,
    autosaveIntervalMin: 15,      // 0 = disabled
    autosaveMaxCopies: 5,
    showChildCounts: true
});

function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizePrefs(patch = {}, base = DEFAULT_PREFS) {
    const src = { ...DEFAULT_PREFS, ...base, ...(patch && typeof patch === 'object' ? patch : {}) };
    const language = src.language === 'auto' || SUPPORTED_LANGUAGES.includes(src.language)
        ? src.language
        : DEFAULT_PREFS.language;
    const theme = src.theme === 'light' || src.theme === 'dark' || src.theme === 'auto'
        ? src.theme
        : DEFAULT_PREFS.theme;
    const appendChildAt = src.appendChildAt === 'top' || src.appendChildAt === 'bottom'
        ? src.appendChildAt
        : DEFAULT_PREFS.appendChildAt;

    return {
        language,
        theme,
        tabFontSize: clampInt(src.tabFontSize, 10, 20, DEFAULT_PREFS.tabFontSize),
        folderFontSize: clampInt(src.folderFontSize, 10, 22, DEFAULT_PREFS.folderFontSize),
        rowHeight: clampInt(src.rowHeight, 18, 36, DEFAULT_PREFS.rowHeight),
        indentPx: clampInt(src.indentPx, 6, 24, DEFAULT_PREFS.indentPx),
        showGroupRail: Boolean(src.showGroupRail),
        dimUnloadedTabs: Boolean(src.dimUnloadedTabs),
        showAudioInWindowTitle: Boolean(src.showAudioInWindowTitle),
        hideInactiveGroupTabs: Boolean(src.hideInactiveGroupTabs),
        autoNestChildren: Boolean(src.autoNestChildren),
        appendChildAt,
        maxTreeDepth: clampInt(src.maxTreeDepth, -1, 12, DEFAULT_PREFS.maxTreeDepth),
        promoteChildrenOnClose: Boolean(src.promoteChildrenOnClose),
        autosaveIntervalMin: clampInt(src.autosaveIntervalMin, 0, 1440, DEFAULT_PREFS.autosaveIntervalMin),
        autosaveMaxCopies: clampInt(src.autosaveMaxCopies, 1, 20, DEFAULT_PREFS.autosaveMaxCopies),
        showChildCounts: Boolean(src.showChildCounts)
    };
}

export function getEffectiveRowHeight(prefs = DEFAULT_PREFS) {
    const p = sanitizePrefs(prefs);
    return Math.max(p.rowHeight, Math.max(p.tabFontSize, p.folderFontSize) + 8);
}

export function getWindowAudioPreface(tabsMeta = [], enabled = true) {
    if (!enabled) return '';
    for (const m of tabsMeta) {
        if (!m || m.discarded || !m.audible) continue;
        if (!m.muted) return '♫ ';
    }
    return '';
}

export const BLOCKED_FAVICON_SCHEMES = /^(chrome|resource|about|javascript|file):/i;

export function isLoadableFaviconUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return !BLOCKED_FAVICON_SCHEMES.test(url);
}

export function isCompactFaviconUrl(url) {
    if (!isLoadableFaviconUrl(url)) return false;
    if (url.startsWith('data:') && url.length > CONFIG.FAVICON_MAX_DATA_URL_LEN) return false;
    return true;
}

export const TINT_PALETTE = Object.freeze([
    '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
    '#14b8a6', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899'
]);

export const FOLDER_EMOJIS = Object.freeze([
    '📁','📂','🗂️','📦','🔖','📝','📚','💼',
    '💻','🛠️','⚙️','🌐','🔒','🔑','🐛','🚀',
    '🔬','🧪','🎓','🧠','📊','📈','💡','⭐',
    '🎬','🎵','🎮','🎨','📷','📰','💬','📧',
    '🌍','✈️','🏠','🛒','💰','📅','🔥','✅',
    '❤️','💙','💚','💛','💜','🧡','⚡','🎯'
]);

export const DEFAULT_GROUP_ID = 'g_default';
export const PIN_LIST_ID = 'pin_list';

export function generateId(prefix = '') {
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    let out = prefix;
    for (let i = 0; i < 12; i++) {
        out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
}
