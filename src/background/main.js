// TreeTab Voyager — Background Service (Single Source of Truth)
// Zero polling timers: event-driven debounced persistence + browser.alarms backups.

import { CONFIG, DEFAULT_PREFS, PIN_LIST_ID, generateId, isLoadableFaviconUrl, isCompactFaviconUrl, sanitizePrefs, getWindowAudioPreface } from '../shared/config.js';
import {
    createWindowState, addTab, removeTab, addFolder, updateFolder, removeFolder,
    addGroup, updateGroup, removeGroup, toggleExpand, expandCollapseSubtree, expandCollapseAll,
    expandAncestors, setTabColor, moveNodes, collectSubtree, getNodeGroupId, normalizeContainerIndexes,
    getSortedChildren, buildSessionSnapshot, parseSessionImport, mergeSessionIntoOpenWindows,
    buildHibernatedBranch, planHibernatedRestore, buildFaviconTable, countGroupTabs
} from '../shared/tree-model.js';
import { listAllFolders, suggestFoldersForTab } from '../shared/folder-suggest.js';

const state = {
    ready: false,
    prefs: { ...DEFAULT_PREFS },
    windows: {},              // windowId -> WindowState
    tabMeta: {},              // tabId -> { id, windowId, title, url, favIconUrl, pinned, active, discarded, audible, muted, cookieStoreId, status }
    containers: {},           // cookieStoreId -> { name, colorCode, icon }
    mruFolders: [],           // ["windowId:folderId", ...]
    savedWinSigs: {},         // windowId -> JSON signature
    savedTabSigs: {},         // tabId -> compact signature
    savedFavicons: {},        // tabId -> cached favicon string
    persistTimer: 0,
    broadcastTimers: new Map(),
    ports: new Map(),         // windowId -> Set<Port>
    movingInternally: new Set(),
    importingWindows: new Set(),
    detachedCache: new Map(), // tabId -> { ttid, color, expanded }
    recentlyMutedIds: new Set(),
    dismissedAudioIds: new Set(),
    windowTitlePrefaces: {}   // windowId -> last applied titlePreface string
};

// Bounded favicon downscale cache keyed by short hash (never keeps giant raw data: strings as keys)
const FAVICON_CACHE_MAX = 300;
const faviconDownscaleCache = new Map();  // hashKey -> compact PNG data URL or ''
const inFlightFavicons = new Map();       // hashKey -> Set<tabId>
let faviconCanvas = null;
let faviconCtx = null;

function faviconCacheKey(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const len = str.length;
    for (let i = 0; i < len; i++) {
        const c = str.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${len}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function downscaleFaviconDataUrl(rawUrl) {
    return new Promise((resolve) => {
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
            resolve('');
            return;
        }
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(val);
        };
        const timer = setTimeout(() => finish(''), 4000);
        const img = new Image();
        img.onload = () => {
            try {
                if (!faviconCanvas) {
                    faviconCanvas = document.createElement('canvas');
                    faviconCanvas.width = 16;
                    faviconCanvas.height = 16;
                    faviconCtx = faviconCanvas.getContext('2d');
                }
                if (!faviconCtx) { finish(''); return; }
                faviconCtx.clearRect(0, 0, 16, 16);
                faviconCtx.drawImage(img, 0, 0, 16, 16);
                const png = faviconCanvas.toDataURL('image/png');
                finish(isCompactFaviconUrl(png) ? png : '');
            } catch {
                finish('');
            }
        };
        img.onerror = () => finish('');
        img.src = rawUrl;
    });
}

function cacheDownscaledFavicon(key, compactUrl) {
    if (faviconDownscaleCache.size >= FAVICON_CACHE_MAX) {
        const oldest = faviconDownscaleCache.keys().next().value;
        if (oldest !== undefined) faviconDownscaleCache.delete(oldest);
    }
    faviconDownscaleCache.set(key, compactUrl);
}

function ingestFavicon(tabId, rawUrl, persist = true) {
    if (!isLoadableFaviconUrl(rawUrl)) return '';
    if (isCompactFaviconUrl(rawUrl)) {
        if (persist && state.savedFavicons[tabId] !== rawUrl) {
            state.savedFavicons[tabId] = rawUrl;
            browser.sessions.setTabValue(tabId, CONFIG.SESSION_KEYS.FAVICON, rawUrl).catch(() => {});
        }
        return rawUrl;
    }

    // Oversized data: URL — shrink asynchronously to 16x16 PNG once per hash key
    const key = faviconCacheKey(rawUrl);
    if (faviconDownscaleCache.has(key)) {
        const compact = faviconDownscaleCache.get(key);
        if (compact && persist && state.savedFavicons[tabId] !== compact) {
            state.savedFavicons[tabId] = compact;
            browser.sessions.setTabValue(tabId, CONFIG.SESSION_KEYS.FAVICON, compact).catch(() => {});
        }
        return compact;
    }

    let waiters = inFlightFavicons.get(key);
    if (!waiters) {
        waiters = new Set();
        inFlightFavicons.set(key, waiters);
        waiters.add(tabId);
        downscaleFaviconDataUrl(rawUrl).then((compact) => {
            cacheDownscaledFavicon(key, compact);
            const targets = inFlightFavicons.get(key);
            inFlightFavicons.delete(key);
            if (!targets) return;
            const touchedWins = new Set();
            for (const tid of targets) {
                const meta = state.tabMeta[tid];
                if (!meta) continue;
                meta.favIconUrl = compact;
                if (compact) {
                    state.savedFavicons[tid] = compact;
                    browser.sessions.setTabValue(tid, CONFIG.SESSION_KEYS.FAVICON, compact).catch(() => {});
                } else {
                    delete state.savedFavicons[tid];
                    browser.sessions.removeTabValue(tid, CONFIG.SESSION_KEYS.FAVICON).catch(() => {});
                }
                touchedWins.add(meta.windowId);
            }
            for (const wid of touchedWins) scheduleBroadcast(wid);
        });
    } else {
        waiters.add(tabId);
    }
    return '';
}

function serializeTabMeta(tab) {
    let fav = '';
    if (isCompactFaviconUrl(tab.favIconUrl)) {
        fav = tab.favIconUrl;
    } else if (isLoadableFaviconUrl(tab.favIconUrl)) {
        fav = ingestFavicon(tab.id, tab.favIconUrl, true);
    }
    if (!fav && state.savedFavicons[tab.id]) fav = state.savedFavicons[tab.id];
    return {
        id: tab.id,
        windowId: tab.windowId,
        title: tab.title || '',
        url: tab.url || '',
        favIconUrl: fav,
        pinned: Boolean(tab.pinned),
        active: Boolean(tab.active),
        discarded: Boolean(tab.discarded),
        audible: Boolean(tab.audible),
        muted: Boolean(tab.mutedInfo && tab.mutedInfo.muted),
        cookieStoreId: tab.cookieStoreId || '',
        status: tab.status || 'complete'
    };
}

function getWindowTabsMeta(windowId) {
    const out = {};
    for (const m of Object.values(state.tabMeta)) {
        if (m.windowId === windowId) out[m.id] = m;
    }
    return out;
}

function syncWindowAudioTitles() {
    for (const widStr of Object.keys(state.windows)) {
        const wid = Number(widStr);
        const tabs = Object.values(state.tabMeta).filter((m) => m.windowId === wid);
        const next = getWindowAudioPreface(tabs, state.prefs.showAudioInWindowTitle);
        if ((state.windowTitlePrefaces[wid] || '') !== next) {
            state.windowTitlePrefaces[wid] = next;
            browser.windows.update(wid, { titlePreface: next }).catch(() => {});
        }
    }
}

function buildAudibleTabsList() {
    const winIds = Object.keys(state.windows).map(Number).sort((a, b) => a - b);
    const winIndexMap = new Map();
    winIds.forEach((wid, idx) => winIndexMap.set(wid, idx + 1));

    const out = [];
    for (const m of Object.values(state.tabMeta)) {
        if (!m || m.discarded || state.dismissedAudioIds.has(m.id)) continue;
        const winIndex = winIndexMap.get(m.windowId);
        if (!winIndex) continue;
        const show = Boolean(m.audible) || (Boolean(m.muted) && state.recentlyMutedIds.has(m.id));
        if (!show) continue;
        out.push({
            id: m.id,
            windowId: m.windowId,
            windowIndex: winIndex,
            title: m.title || m.url || 'Audio tab',
            muted: Boolean(m.muted),
            audible: Boolean(m.audible)
        });
    }
    out.sort((a, b) => Number(a.muted) - Number(b.muted) || a.windowIndex - b.windowIndex || a.id - b.id);
    return out;
}

function buildSnapshotPayload(windowId) {
    const win = state.windows[windowId];
    if (!win) return null;
    const allGroups = Object.values(win.groups).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const { faviconTable, tabMeta } = buildFaviconTable(getWindowTabsMeta(windowId));
    return {
        windowId,
        activeGroupId: win.activeGroupId,
        groups: allGroups,
        groupCounts: countGroupTabs(win),
        audibleTabs: buildAudibleTabsList(),
        state: win,
        faviconTable,
        tabMeta,
        containers: state.containers,
        prefs: state.prefs
    };
}

function scheduleBroadcast(windowId) {
    if (windowId === undefined) {
        for (const wid of state.ports.keys()) scheduleBroadcast(wid);
        return;
    }
    const set = state.ports.get(windowId);
    if (!set || set.size === 0) return;
    if (state.broadcastTimers.has(windowId)) return;
    const timer = setTimeout(() => {
        state.broadcastTimers.delete(windowId);
        const payload = buildSnapshotPayload(windowId);
        if (!payload) return;
        const activePorts = state.ports.get(windowId);
        if (!activePorts) return;
        for (const port of activePorts) {
            try { port.postMessage({ type: 'snapshot', payload }); } catch { /* port closed */ }
        }
    }, 30);
    state.broadcastTimers.set(windowId, timer);
}

function schedulePersist() {
    if (!state.ready) return;
    if (state.persistTimer) return;
    state.persistTimer = setTimeout(() => {
        state.persistTimer = 0;
        flushPersist();
    }, CONFIG.PERSIST_DEBOUNCE_MS);
}

function flushPersist() {
    for (const [winIdStr, win] of Object.entries(state.windows)) {
        const winId = Number(winIdStr);
        const groupsCopy = {};
        for (const [gid, g] of Object.entries(win.groups)) {
            groupsCopy[gid] = {
                ...g,
                activeTabId: win.tabs[g.activeTabId]?.ttid || g.activeTabId,
                prevActiveTabId: win.tabs[g.prevActiveTabId]?.ttid || g.prevActiveTabId
            };
        }
        const winData = {
            ttid: win.ttid,
            activeGroupId: win.activeGroupId,
            groups: groupsCopy,
            folders: win.folders
        };
        const sig = JSON.stringify(winData);
        if (state.savedWinSigs[winId] !== sig) {
            browser.sessions.setWindowValue(winId, CONFIG.SESSION_KEYS.WINDOW, winData)
                .then(() => { state.savedWinSigs[winId] = sig; })
                .catch(() => {});
        }
    }

    for (const [tabIdStr, t] of Object.entries(state.windows).flatMap(([, w]) => Object.entries(w.tabs))) {
        const tabId = Number(tabIdStr);
        const parentRef = t.parentId && t.parentId !== PIN_LIST_ID && getTabById(t.parentId)?.ttid
            ? getTabById(t.parentId).ttid
            : t.parentId;
        const sig = `${t.ttid}|${parentRef}|${t.index}|${t.expanded ? 1 : 0}|${t.color}`;
        if (state.savedTabSigs[tabId] !== sig) {
            const payload = { ttid: t.ttid, parent: parentRef, index: t.index, expanded: Boolean(t.expanded), color: t.color };
            browser.sessions.setTabValue(tabId, CONFIG.SESSION_KEYS.TAB, payload)
                .then(() => { state.savedTabSigs[tabId] = sig; })
                .catch(() => {});
        }
    }

    // Prune closed entries from signature caches
    for (const id of Object.keys(state.savedTabSigs)) {
        if (!state.tabMeta[id]) delete state.savedTabSigs[id];
    }
    for (const id of Object.keys(state.savedFavicons)) {
        if (!state.tabMeta[id]) delete state.savedFavicons[id];
    }
    for (const wid of Object.keys(state.savedWinSigs)) {
        if (!state.windows[wid]) delete state.savedWinSigs[wid];
    }
}

function getTabById(tabId) {
    for (const win of Object.values(state.windows)) {
        if (win.tabs[tabId]) return win.tabs[tabId];
    }
    return null;
}

async function loadContainers() {
    if (!browser.contextualIdentities) return;
    try {
        const list = await browser.contextualIdentities.query({});
        const map = {};
        for (const c of list) {
            map[c.cookieStoreId] = { name: c.name, colorCode: c.colorCode, icon: c.icon };
        }
        state.containers = map;
    } catch {
        state.containers = {};
    }
}

async function applyTabHide(windowId) {
    if (!state.prefs.hideInactiveGroupTabs || !browser.tabs.hide) return;
    const win = state.windows[windowId];
    if (!win) return;
    const toHide = [];
    const toShow = [];
    for (const t of Object.values(win.tabs)) {
        if (t.parentId === PIN_LIST_ID) continue;
        const gid = getNodeGroupId(win, 'tab', t.tabId);
        if (gid === win.activeGroupId || state.tabMeta[t.tabId]?.active) toShow.push(t.tabId);
        else toHide.push(t.tabId);
    }
    try {
        if (toShow.length > 0) await browser.tabs.show(toShow);
        if (toHide.length > 0) await browser.tabs.hide(toHide);
    } catch { /* ignore if active/shared tab cannot be hidden */ }
}

function scheduleBackupAlarm() {
    browser.alarms.clear(CONFIG.BACKUP_ALARM_NAME).catch(() => {});
    if (state.prefs.autosaveIntervalMin > 0 && state.prefs.autosaveMaxCopies > 0) {
        browser.alarms.create(CONFIG.BACKUP_ALARM_NAME, {
            delayInMinutes: state.prefs.autosaveIntervalMin,
            periodInMinutes: state.prefs.autosaveIntervalMin
        });
    }
}

async function runSessionBackup() {
    if (!state.ready) return null;
    const browserWindows = await browser.windows.getAll({ windowTypes: ['normal'], populate: true });
    const snapshot = buildSessionSnapshot(state.windows, browserWindows);
    if (snapshot.windows.length === 0) return null;
    const stamp = new Date().toLocaleString().replace(/\//g, '.').replace(/:/g, '꞉');

    // Save to storage ring buffer
    const st = await browser.storage.local.get([CONFIG.STORAGE_KEYS.AUTOSAVES, CONFIG.STORAGE_KEYS.AUTOSAVE_SLOT]);
    const list = Array.isArray(st[CONFIG.STORAGE_KEYS.AUTOSAVES]) ? st[CONFIG.STORAGE_KEYS.AUTOSAVES] : [];
    const max = Math.max(1, state.prefs.autosaveMaxCopies || 5);
    list.unshift({ name: stamp, snapshot });
    if (list.length > max) list.length = max;

    const prevSlot = typeof st[CONFIG.STORAGE_KEYS.AUTOSAVE_SLOT] === 'number' ? st[CONFIG.STORAGE_KEYS.AUTOSAVE_SLOT] : -1;
    const slot = (prevSlot + 1) % max;
    await browser.storage.local.set({
        [CONFIG.STORAGE_KEYS.AUTOSAVES]: list,
        [CONFIG.STORAGE_KEYS.AUTOSAVE_SLOT]: slot
    });

    // Save rotating file to Downloads/Voyager_Backups/
    try {
        const blob = new Blob([JSON.stringify(snapshot)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        try {
            await browser.downloads.download({
                url,
                filename: `${CONFIG.BACKUP_DIR}/voyager_autosave_${slot + 1}.json`,
                conflictAction: 'overwrite',
                saveAs: false
            });
        } finally {
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
    } catch { /* downloads optional if blocked */ }
    return { name: stamp, windows: snapshot.windows.length };
}

function recordMruFolder(key) {
    const idx = state.mruFolders.indexOf(key);
    if (idx !== -1) state.mruFolders.splice(idx, 1);
    state.mruFolders.unshift(key);
    if (state.mruFolders.length > CONFIG.MAX_MRU_FOLDERS) state.mruFolders.length = CONFIG.MAX_MRU_FOLDERS;
    browser.storage.local.set({ [CONFIG.STORAGE_KEYS.MRU_FOLDERS]: state.mruFolders }).catch(() => {});
}

async function mergeSessionData(rawJson) {
    const parsed = parseSessionImport(rawJson);
    const browserWindows = await browser.windows.getAll({ windowTypes: ['normal'], populate: true });
    for (const bw of browserWindows) {
        if (!state.windows[bw.id]) state.windows[bw.id] = createWindowState(bw.id);
        for (const bt of (bw.tabs || [])) {
            if (!state.tabMeta[bt.id]) state.tabMeta[bt.id] = serializeTabMeta(bt);
        }
    }
    const res = mergeSessionIntoOpenWindows(state.windows, browserWindows, parsed);
    for (const [tabIdStr, fav] of Object.entries(res.faviconsToApply)) {
        const tabId = Number(tabIdStr);
        const compact = ingestFavicon(tabId, fav, true);
        if (state.tabMeta[tabId] && compact) state.tabMeta[tabId].favIconUrl = compact;
    }
    schedulePersist();
    for (const wid of res.matchedWindowIds) scheduleBroadcast(wid);
    return {
        matchedWindows: res.matchedWindows,
        matchedTabs: res.matchedTabs,
        foldersRestored: res.foldersRestored
    };
}

async function importSessionData(rawJson) {
    const parsed = parseSessionImport(rawJson);
    const createdWindows = [];

    for (const sw of parsed.windows) {
        if (!Array.isArray(sw.tabs) || sw.tabs.length === 0) continue;
        const first = sw.tabs[0];
        const firstIsAbout = /^about:/i.test(first.url || '');
        const winOpts = firstIsAbout ? {} : { url: first.url };
        const newWin = await browser.windows.create(winOpts);
        state.importingWindows.add(newWin.id);
        try {

        const winState = createWindowState(newWin.id, {
            ttid: sw.ttid,
            activeGroupId: sw.activeGroupId,
            groups: structuredClone(sw.groups),
            folders: structuredClone(sw.folders)
        });
        state.windows[newWin.id] = winState;

        const oldToNewTabId = new Map();
        const createdTabIds = [];

        if (newWin.tabs && newWin.tabs[0]) {
            const firstBt = newWin.tabs[0];
            oldToNewTabId.set(String(first.id), firstBt.id);
            state.tabMeta[firstBt.id] = serializeTabMeta(firstBt);
            createdTabIds.push({ old: first, bt: firstBt });
            if (first.pinned) await browser.tabs.update(firstBt.id, { pinned: true }).catch(() => {});
        }

        for (let i = 1; i < sw.tabs.length; i++) {
            const st = sw.tabs[i];
            const isPrivileged = /^(about|chrome|resource|file|javascript):/i.test(st.url || '');
            const createOpts = isPrivileged
                ? { windowId: newWin.id, active: false }
                : { windowId: newWin.id, active: false, url: st.url, discarded: true, title: st.title || undefined };
            if (st.pinned) createOpts.pinned = true;
            if (st.cookieStoreId && state.containers[st.cookieStoreId]) createOpts.cookieStoreId = st.cookieStoreId;
            try {
                const bt = await browser.tabs.create(createOpts);
                oldToNewTabId.set(String(st.id), bt.id);
                state.tabMeta[bt.id] = serializeTabMeta(bt);
                createdTabIds.push({ old: st, bt });
                const fav = sw.favicons && st.favIdx > 0 ? sw.favicons[st.favIdx] : '';
                const compact = ingestFavicon(bt.id, fav, true);
                if (compact && state.tabMeta[bt.id]) state.tabMeta[bt.id].favIconUrl = compact;
            } catch {
                // Skip invalid URLs gracefully
            }
        }

        // Resolve any folder parent references that pointed to a saved tab ID (String or Number)
        for (const f of Object.values(winState.folders)) {
            const fKey = String(f.parentId);
            if (oldToNewTabId.has(fKey)) f.parentId = oldToNewTabId.get(fKey);
        }

        // Now place tabs with resolved parent IDs and preserved indexes/colors
        const ordered = createdTabIds.slice().sort((a, b) => (a.old.index ?? 0) - (b.old.index ?? 0));
        for (const { old, bt } of ordered) {
            const pKey = String(old.parentId);
            const mappedParent = oldToNewTabId.has(pKey) ? oldToNewTabId.get(pKey) : old.parentId;
            addTab(winState, bt, {
                savedData: {
                    ttid: old.ttid,
                    parent: mappedParent,
                    index: old.index ?? 0,
                    expanded: old.expanded !== false,
                    color: old.color || ''
                }
            });
        }

        // Clean up any spurious auto-created tabs before normalizing
        for (const fid of Object.keys(winState.folders)) normalizeContainerIndexes(winState, fid);
        for (const gid of Object.keys(winState.groups)) normalizeContainerIndexes(winState, gid);
        scheduleBroadcast(newWin.id);
        createdWindows.push(newWin.id);
        } finally {
            setTimeout(() => state.importingWindows.delete(newWin.id), 300);
        }
    }

    schedulePersist();
    return { windowsCreated: createdWindows.length };
}

function attachBrowserListeners() {
    if (browser.contextualIdentities) {
        const refresh = () => loadContainers().then(() => scheduleBroadcast());
        browser.contextualIdentities.onCreated?.addListener(refresh);
        browser.contextualIdentities.onUpdated?.addListener(refresh);
        browser.contextualIdentities.onRemoved?.addListener(refresh);
    }

    browser.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === CONFIG.BACKUP_ALARM_NAME) runSessionBackup();
    });

    browser.browserAction.onClicked.addListener(() => {
        browser.sidebarAction.open();
    });

    browser.runtime.onConnect.addListener((port) => {
        if (!port.name.startsWith('sidebar:')) return;
        const windowId = Number(port.name.slice('sidebar:'.length));
        if (!state.ports.has(windowId)) state.ports.set(windowId, new Set());
        state.ports.get(windowId).add(port);
        port.onDisconnect.addListener(() => {
            const set = state.ports.get(windowId);
            if (set) {
                set.delete(port);
                if (set.size === 0) state.ports.delete(windowId);
            }
        });
        const payload = buildSnapshotPayload(windowId);
        if (payload) port.postMessage({ type: 'snapshot', payload });
    });

    browser.windows.onCreated.addListener(async (w) => {
        if (w.type !== 'normal' || state.windows[w.id]) return;
        const winData = await browser.sessions.getWindowValue(w.id, CONFIG.SESSION_KEYS.WINDOW).catch(() => undefined);
        state.windows[w.id] = createWindowState(w.id, winData || {});
        schedulePersist();
        scheduleBroadcast(w.id);
    });

    browser.windows.onRemoved.addListener((windowId) => {
        delete state.windows[windowId];
        delete state.savedWinSigs[windowId];
        delete state.windowTitlePrefaces[windowId];
        state.ports.delete(windowId);
        for (const [id, m] of Object.entries(state.tabMeta)) {
            if (m.windowId === windowId) delete state.tabMeta[id];
        }
        schedulePersist();
    });

    browser.tabs.onCreated.addListener(async (tab) => {
        if (state.movingInternally.has(tab.id) || state.importingWindows.has(tab.windowId)) return;
        if (!state.windows[tab.windowId]) {
            state.windows[tab.windowId] = createWindowState(tab.windowId);
        }
        const win = state.windows[tab.windowId];
        const saved = await browser.sessions.getTabValue(tab.id, CONFIG.SESSION_KEYS.TAB).catch(() => undefined);
        // Tab may have been created by importSessionData while awaiting getTabValue
        if (win.tabs[tab.id]) return;
        const fresh = await browser.tabs.get(tab.id).catch(() => tab);
        if (win.tabs[fresh.id] || state.movingInternally.has(fresh.id) || state.importingWindows.has(fresh.windowId)) return;
        state.tabMeta[fresh.id] = serializeTabMeta(fresh);
        addTab(win, fresh, {
            savedData: saved,
            autoNest: state.prefs.autoNestChildren,
            appendChildAt: state.prefs.appendChildAt,
            maxTreeDepth: state.prefs.maxTreeDepth
        });
        schedulePersist();
        scheduleBroadcast(fresh.windowId);
    });

    browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
        if (state.movingInternally.has(tabId)) return;
        const wasAudible = Boolean(state.tabMeta[tabId]?.audible);
        const wasMutedTracked = state.recentlyMutedIds.has(tabId);
        state.recentlyMutedIds.delete(tabId);
        state.dismissedAudioIds.delete(tabId);
        const win = state.windows[removeInfo.windowId];
        if (win && win.tabs[tabId]) {
            removeTab(win, tabId, { promoteChildren: state.prefs.promoteChildrenOnClose });
        }
        delete state.tabMeta[tabId];
        delete state.savedTabSigs[tabId];
        delete state.savedFavicons[tabId];
        if (wasAudible || wasMutedTracked) syncWindowAudioTitles();
        schedulePersist();
        scheduleBroadcast(wasAudible || wasMutedTracked ? undefined : removeInfo.windowId);
    });

    browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        const prev = state.tabMeta[tabId];
        const meta = serializeTabMeta(tab);
        if (changeInfo.favIconUrl === '') {
            delete state.savedFavicons[tabId];
            meta.favIconUrl = '';
            browser.sessions.removeTabValue(tabId, CONFIG.SESSION_KEYS.FAVICON).catch(() => {});
        } else if (isLoadableFaviconUrl(changeInfo.favIconUrl) && changeInfo.favIconUrl !== state.savedFavicons[tabId]) {
            const compact = ingestFavicon(tabId, changeInfo.favIconUrl, true);
            meta.favIconUrl = compact;
        }
        state.tabMeta[tabId] = meta;

        if (meta.audible && !meta.muted) {
            state.dismissedAudioIds.delete(tabId);
            state.recentlyMutedIds.delete(tabId);
        } else if (!prev?.muted && meta.muted && (prev?.audible || meta.audible)) {
            state.recentlyMutedIds.add(tabId);
            state.dismissedAudioIds.delete(tabId);
        }
        if (meta.discarded) {
            state.recentlyMutedIds.delete(tabId);
            state.dismissedAudioIds.delete(tabId);
        }

        const audioChanged = Boolean(prev?.audible) !== Boolean(meta.audible)
            || Boolean(prev?.muted) !== Boolean(meta.muted)
            || (Boolean(prev?.audible) && Boolean(meta.discarded))
            || (state.recentlyMutedIds.has(tabId) && Boolean(meta.discarded));

        const win = state.windows[tab.windowId];
        if (win && win.tabs[tabId] && changeInfo.pinned !== undefined) {
            const target = changeInfo.pinned ? PIN_LIST_ID : win.activeGroupId;
            moveNodes(state.windows, tab.windowId, tab.windowId, [{ kind: 'tab', id: tabId }], target, changeInfo.pinned ? undefined : 0);
            schedulePersist();
        }
        if (audioChanged) syncWindowAudioTitles();
        scheduleBroadcast(audioChanged ? undefined : tab.windowId);
    });

    browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
        for (const m of Object.values(state.tabMeta)) {
            if (m.windowId === windowId) m.active = (m.id === tabId);
        }
        const win = state.windows[windowId];
        if (win && win.tabs[tabId]) {
            const gid = getNodeGroupId(win, 'tab', tabId);
            if (gid !== PIN_LIST_ID && win.groups[gid]) {
                win.groups[gid].prevActiveTabId = win.groups[gid].activeTabId;
                win.groups[gid].activeTabId = tabId;
                if (gid !== win.activeGroupId) {
                    win.activeGroupId = gid;
                    applyTabHide(windowId);
                }
            }
        }
        schedulePersist();
        scheduleBroadcast(windowId);
    });

    browser.tabs.onDetached.addListener((tabId, { oldWindowId }) => {
        if (state.movingInternally.has(tabId)) return;
        const win = state.windows[oldWindowId];
        if (win && win.tabs[tabId]) {
            const rec = win.tabs[tabId];
            state.detachedCache.set(tabId, { ttid: rec.ttid, color: rec.color, expanded: rec.expanded });
            removeTab(win, tabId, { promoteChildren: true });
            schedulePersist();
            scheduleBroadcast(oldWindowId);
        }
    });

    browser.tabs.onAttached.addListener(async (tabId, { newWindowId }) => {
        if (state.movingInternally.has(tabId)) return;
        if (!state.windows[newWindowId]) state.windows[newWindowId] = createWindowState(newWindowId);
        const tab = await browser.tabs.get(tabId).catch(() => null);
        if (!tab) return;
        state.tabMeta[tabId] = serializeTabMeta(tab);
        const cached = state.detachedCache.get(tabId);
        state.detachedCache.delete(tabId);
        addTab(state.windows[newWindowId], tab, {
            savedData: cached ? { ...cached, parent: state.windows[newWindowId].activeGroupId, index: 0 } : undefined
        });
        schedulePersist();
        scheduleBroadcast(newWindowId);
    });

    browser.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
        const tab = await browser.tabs.get(addedTabId).catch(() => null);
        if (!tab) return;
        const win = state.windows[tab.windowId];
        if (win && win.tabs[removedTabId]) {
            const rec = win.tabs[removedTabId];
            rec.tabId = addedTabId;
            win.tabs[addedTabId] = rec;
            win.ttIdToTabId[rec.ttid] = addedTabId;
            delete win.tabs[removedTabId];
            for (const t of Object.values(win.tabs)) {
                if (t.parentId === removedTabId) t.parentId = addedTabId;
            }
            for (const f of Object.values(win.folders)) {
                if (f.parentId === removedTabId) f.parentId = addedTabId;
            }
        }
        delete state.tabMeta[removedTabId];
        delete state.savedTabSigs[removedTabId];
        state.tabMeta[addedTabId] = serializeTabMeta(tab);
        schedulePersist();
        scheduleBroadcast(tab.windowId);
    });

    browser.commands.onCommand.addListener(async (command) => {
        const [active] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!active) return;
        if (command === 'quick_move_folder') {
            const ports = state.ports.get(active.windowId);
            if (ports) {
                for (const port of ports) {
                    try { port.postMessage({ type: 'open_quick_move', tabId: active.id }); } catch {}
                }
            }
        } else if (command === 'close_tree') {
            const win = state.windows[active.windowId];
            if (!win) return;
            const { tabs } = collectSubtree(win, 'tab', active.id);
            if (tabs.length > 0) browser.tabs.remove(tabs).catch(() => {});
        }
    });

    browser.runtime.onMessage.addListener(handleMessage);
}

async function handleMessage(msg) {
    if (!msg || !msg.cmd) return undefined;
    if (!state.ready && msg.cmd !== 'is_ready') return { ok: false, error: 'Starting up' };

    const win = state.windows[msg.windowId];

    switch (msg.cmd) {
        case 'is_ready':
            return state.ready;

        case 'get_snapshot':
            return buildSnapshotPayload(msg.windowId);

        case 'activate_tab':
            await browser.tabs.update(Number(msg.tabId), { active: true });
            return { ok: true };

        case 'focus_tab': {
            const meta = state.tabMeta[Number(msg.tabId)];
            if (!meta) return { ok: false };
            const targetWin = state.windows[meta.windowId];
            if (targetWin && targetWin.tabs[meta.id]) {
                const gid = expandAncestors(targetWin, 'tab', meta.id);
                if (gid && gid !== PIN_LIST_ID && targetWin.groups[gid] && targetWin.activeGroupId !== gid) {
                    targetWin.activeGroupId = gid;
                    await applyTabHide(meta.windowId);
                }
            }
            await browser.windows.update(meta.windowId, { focused: true }).catch(() => {});
            await browser.tabs.update(meta.id, { active: true }).catch(() => {});
            schedulePersist();
            scheduleBroadcast(meta.windowId);
            const ports = state.ports.get(meta.windowId);
            if (ports) {
                for (const port of ports) {
                    try { port.postMessage({ type: 'scroll_to_tab', tabId: meta.id }); } catch {}
                }
            }
            return { ok: true };
        }

        case 'close_tabs': {
            const ids = Array.from(new Set((msg.tabIds || []).map(Number).filter((n) => !Number.isNaN(n))));
            if (ids.length > 0) await browser.tabs.remove(ids).catch(() => {});
            return { ok: true };
        }

        case 'close_subtree': {
            if (!win) return { ok: false };
            const sub = collectSubtree(win, msg.kind, msg.id);
            for (const fid of sub.folders) removeFolder(win, fid);
            if (sub.tabs.length > 0) await browser.tabs.remove(sub.tabs).catch(() => {});
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'discard_tabs': {
            const ids = Array.from(new Set((msg.tabIds || []).map(Number))).filter((id) => !state.tabMeta[id]?.active);
            if (ids.length > 0) await browser.tabs.discard(ids).catch(() => {});
            return { ok: true };
        }

        case 'toggle_mute': {
            const tid = Number(msg.tabId);
            const meta = state.tabMeta[tid];
            if (meta) {
                const nextMuted = !meta.muted;
                if (nextMuted) {
                    if (meta.audible) state.recentlyMutedIds.add(tid);
                    state.dismissedAudioIds.delete(tid);
                } else {
                    state.recentlyMutedIds.delete(tid);
                    state.dismissedAudioIds.delete(tid);
                }
                await browser.tabs.update(tid, { muted: nextMuted }).catch(() => {});
            }
            return { ok: true };
        }

        case 'dismiss_audio_pill': {
            const tid = Number(msg.tabId);
            state.dismissedAudioIds.add(tid);
            state.recentlyMutedIds.delete(tid);
            syncWindowAudioTitles();
            scheduleBroadcast();
            return { ok: true };
        }

        case 'duplicate_tab':
            await browser.tabs.duplicate(Number(msg.tabId)).catch(() => {});
            return { ok: true };

        case 'new_tab': {
            const opts = { windowId: msg.windowId, active: msg.active !== false };
            if (msg.pinned) opts.pinned = true;
            if (msg.openerTabId) {
                opts.openerTabId = Number(msg.openerTabId);
                const parentMeta = state.tabMeta[msg.openerTabId];
                if (parentMeta?.cookieStoreId && state.containers[parentMeta.cookieStoreId]) {
                    opts.cookieStoreId = parentMeta.cookieStoreId;
                }
            }
            const bt = await browser.tabs.create(opts);
            if (win && msg.parentId && !msg.pinned) {
                if (win.folders[msg.parentId] && !win.folders[msg.parentId].expanded) {
                    win.folders[msg.parentId].expanded = true;
                }
                if (win.tabs[msg.parentId] && !win.tabs[msg.parentId].expanded) {
                    win.tabs[msg.parentId].expanded = true;
                }
                const targetIdx = typeof msg.insertIndex === 'number' ? msg.insertIndex : 0;
                if (!win.tabs[bt.id]) {
                    state.tabMeta[bt.id] = serializeTabMeta(bt);
                    addTab(win, bt, {
                        savedData: { parent: msg.parentId, index: targetIdx, expanded: true, color: '' }
                    });
                } else {
                    moveNodes(state.windows, msg.windowId, msg.windowId, [{ kind: 'tab', id: bt.id }], msg.parentId, targetIdx);
                }
                schedulePersist();
                scheduleBroadcast(msg.windowId);
            }
            return { ok: true, tabId: bt.id };
        }

        case 'reload_tabs': {
            const ids = Array.from(new Set((msg.tabIds || []).map(Number).filter((n) => !Number.isNaN(n))));
            for (const id of ids) await browser.tabs.reload(id).catch(() => {});
            return { ok: true };
        }

        case 'pin_tabs': {
            const ids = Array.from(new Set((msg.tabIds || []).map(Number).filter((n) => !Number.isNaN(n))));
            const pinned = Boolean(msg.pinned);
            for (const id of ids) await browser.tabs.update(id, { pinned }).catch(() => {});
            return { ok: true };
        }

        case 'close_other_tabs': {
            if (!win) return { ok: false };
            const keep = new Set((msg.keepTabIds || []).map(Number));
            const toClose = Object.values(win.tabs)
                .filter((t) => t.parentId !== PIN_LIST_ID && getNodeGroupId(win, 'tab', t.tabId) === win.activeGroupId && !keep.has(t.tabId))
                .map((t) => t.tabId);
            if (toClose.length > 0) await browser.tabs.remove(toClose).catch(() => {});
            return { ok: true, closed: toClose.length };
        }

        case 'expand_collapse_subtree': {
            if (!win) return { ok: false };
            expandCollapseSubtree(win, msg.kind, msg.id, msg.expanded);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'expand_collapse_all': {
            if (!win) return { ok: false };
            expandCollapseAll(win, msg.groupId || win.activeGroupId, msg.expanded);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'mute_subtree': {
            if (!win) return { ok: false };
            const sub = collectSubtree(win, msg.kind, msg.id);
            const tabs = Array.from(new Set(sub.tabs));
            if (tabs.length === 0) return { ok: true };
            const targetMuted = typeof msg.muted === 'boolean'
                ? msg.muted
                : tabs.some((id) => !state.tabMeta[id]?.muted);
            for (const id of tabs) await browser.tabs.update(id, { muted: targetMuted }).catch(() => {});
            return { ok: true, muted: targetMuted, count: tabs.length };
        }

        case 'unload_subtree': {
            if (!win) return { ok: false };
            const sub = collectSubtree(win, msg.kind, msg.id);
            const ids = Array.from(new Set(sub.tabs)).filter((id) => !state.tabMeta[id]?.active);
            if (ids.length > 0) await browser.tabs.discard(ids).catch(() => {});
            return { ok: true, count: ids.length };
        }

        case 'wrap_in_folder': {
            if (!win) return { ok: false };
            const f = addFolder(win, { parentId: msg.parentId, index: msg.index, name: msg.name, icon: msg.icon, color: msg.color });
            if (Array.isArray(msg.items) && msg.items.length > 0) {
                moveNodes(state.windows, msg.windowId, msg.windowId, msg.items, f.id, 0);
            }
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true, folder: f };
        }

        case 'detach_nodes': {
            if (!win || !Array.isArray(msg.items) || msg.items.length === 0) return { ok: false };
            const allTabIds = [];
            const seenTabs = new Set();
            for (const it of msg.items) {
                const sub = collectSubtree(win, it.kind, it.kind === 'tab' ? Number(it.id) : it.id);
                for (const tid of sub.tabs) {
                    if (!seenTabs.has(tid)) { seenTabs.add(tid); allTabIds.push(tid); }
                }
            }
            if (allTabIds.length === 0) return { ok: false };

            allTabIds.forEach((id) => state.movingInternally.add(id));
            let newWinId = 0;
            try {
                const [firstTabId, ...restTabIds] = allTabIds;
                const newWin = await browser.windows.create({ tabId: firstTabId });
                newWinId = newWin.id;
                state.importingWindows.add(newWinId);
                if (!state.windows[newWinId]) state.windows[newWinId] = createWindowState(newWinId);
                moveNodes(state.windows, msg.windowId, newWinId, msg.items, state.windows[newWinId].activeGroupId, 0);
                if (restTabIds.length > 0) {
                    await browser.tabs.move(restTabIds, { windowId: newWinId, index: -1 });
                }
                for (const id of allTabIds) {
                    if (state.tabMeta[id]) state.tabMeta[id].windowId = newWinId;
                }
            } finally {
                setTimeout(() => {
                    allTabIds.forEach((id) => state.movingInternally.delete(id));
                    if (newWinId) state.importingWindows.delete(newWinId);
                }, 250);
            }
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            if (newWinId) scheduleBroadcast(newWinId);
            return { ok: true, newWindowId: newWinId, count: allTabIds.length };
        }

        case 'toggle_expand': {
            if (!win) return { ok: false };
            toggleExpand(win, msg.kind, msg.id);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'set_tab_color': {
            if (!win) return { ok: false };
            setTabColor(win, msg.tabId, msg.color || '');
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'create_folder': {
            if (!win) return { ok: false };
            const f = addFolder(win, { parentId: msg.parentId, name: msg.name, icon: msg.icon, color: msg.color, index: msg.index });
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true, folder: f };
        }

        case 'update_folder': {
            if (!win) return { ok: false };
            updateFolder(win, msg.folderId, msg.patch);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'delete_folder': {
            if (!win) return { ok: false };
            removeFolder(win, msg.folderId);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'create_group': {
            if (!win) return { ok: false };
            const g = addGroup(win, { name: msg.name, color: msg.color });
            win.activeGroupId = g.id;
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true, group: g };
        }

        case 'update_group': {
            if (!win) return { ok: false };
            updateGroup(win, msg.groupId, msg.patch);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'delete_group': {
            if (!win) return { ok: false };
            removeGroup(win, msg.groupId);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'set_active_group': {
            if (!win || !win.groups[msg.groupId]) return { ok: false };
            win.activeGroupId = msg.groupId;
            const g = win.groups[msg.groupId];
            if (g.activeTabId && win.tabs[g.activeTabId]) {
                browser.tabs.update(Number(g.activeTabId), { active: true }).catch(() => {});
            }
            applyTabHide(msg.windowId);
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true };
        }

        case 'move_nodes': {
            const srcWinId = msg.sourceWindowId ?? msg.windowId;
            const dstWinId = msg.targetWindowId ?? srcWinId;
            const { movedTabIds } = moveNodes(state.windows, srcWinId, dstWinId, msg.items, msg.targetParentId, msg.insertIndex);
            if (srcWinId !== dstWinId && movedTabIds.length > 0) {
                movedTabIds.forEach((id) => state.movingInternally.add(id));
                try {
                    await browser.tabs.move(movedTabIds, { windowId: dstWinId, index: -1 });
                    for (const id of movedTabIds) {
                        if (state.tabMeta[id]) state.tabMeta[id].windowId = dstWinId;
                    }
                } finally {
                    setTimeout(() => movedTabIds.forEach((id) => state.movingInternally.delete(id)), 200);
                }
            }
            if (msg.recordMru && state.windows[dstWinId]?.folders[msg.targetParentId]) {
                recordMruFolder(`${dstWinId}:${msg.targetParentId}`);
            }
            applyTabHide(dstWinId);
            if (dstWinId !== srcWinId) syncWindowAudioTitles();
            schedulePersist();
            scheduleBroadcast(srcWinId);
            if (dstWinId !== srcWinId) scheduleBroadcast(dstWinId);
            return { ok: true, movedTabIds };
        }

        case 'suggest_folders': {
            const targetTab = state.tabMeta[msg.tabId];
            const winIds = Object.keys(state.windows).map(Number).sort((a, b) => a - b);
            const windowsData = winIds.map((wid, idx) => ({
                windowId: wid,
                windowIndex: idx + 1,
                state: state.windows[wid],
                tabMetaById: getWindowTabsMeta(wid)
            }));
            const suggested = suggestFoldersForTab(targetTab, windowsData, state.mruFolders, CONFIG.MAX_SUGGESTIONS);
            const all = listAllFolders(windowsData).map((f) => ({
                key: f.key,
                windowId: f.windowId,
                windowIndex: f.windowIndex,
                groupId: f.groupId,
                groupName: f.groupName,
                folderId: f.folderId,
                folderName: f.folderName,
                folderIcon: f.folderIcon,
                folderColor: f.folderColor,
                tabCount: f.tabs.length
            }));
            return { ok: true, suggested, all };
        }

        case 'undo_close_tab': {
            const recent = await browser.sessions.getRecentlyClosed({ maxResults: 1 });
            if (recent.length > 0 && recent[0].tab) {
                await browser.sessions.restore(recent[0].tab.sessionId).catch(() => {});
            }
            return { ok: true };
        }

        case 'get_prefs':
            return { ok: true, prefs: state.prefs };

        case 'update_prefs': {
            const prevHide = state.prefs.hideInactiveGroupTabs;
            state.prefs = sanitizePrefs(msg.patch || {}, state.prefs);
            await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.PREFS]: state.prefs });
            scheduleBackupAlarm();
            syncWindowAudioTitles();
            if (prevHide !== state.prefs.hideInactiveGroupTabs) {
                for (const widStr of Object.keys(state.windows)) {
                    const wid = Number(widStr);
                    if (state.prefs.hideInactiveGroupTabs) {
                        await applyTabHide(wid);
                    } else if (browser.tabs.show) {
                        const allIds = Object.values(state.windows[wid].tabs).map((t) => t.tabId);
                        if (allIds.length > 0) await browser.tabs.show(allIds).catch(() => {});
                    }
                }
            }
            scheduleBroadcast();
            return { ok: true, prefs: state.prefs };
        }

        case 'reset_prefs': {
            const prevHide = state.prefs.hideInactiveGroupTabs;
            state.prefs = { ...DEFAULT_PREFS };
            await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.PREFS]: state.prefs });
            scheduleBackupAlarm();
            syncWindowAudioTitles();
            if (prevHide && !state.prefs.hideInactiveGroupTabs && browser.tabs.show) {
                for (const winState of Object.values(state.windows)) {
                    const allIds = Object.values(winState.tabs).map((t) => t.tabId);
                    if (allIds.length > 0) await browser.tabs.show(allIds).catch(() => {});
                }
            }
            scheduleBroadcast();
            return { ok: true, prefs: state.prefs };
        }

        case 'backup_now':
            return { ok: true, ...(await runSessionBackup() || {}) };

        case 'get_manager_data': {
            const st = await browser.storage.local.get([
                CONFIG.STORAGE_KEYS.HIBERNATED,
                CONFIG.STORAGE_KEYS.MANUAL_SESSIONS,
                CONFIG.STORAGE_KEYS.AUTOSAVES
            ]);
            const hibRaw = Array.isArray(st[CONFIG.STORAGE_KEYS.HIBERNATED]) ? st[CONFIG.STORAGE_KEYS.HIBERNATED] : [];
            const manRaw = Array.isArray(st[CONFIG.STORAGE_KEYS.MANUAL_SESSIONS]) ? st[CONFIG.STORAGE_KEYS.MANUAL_SESSIONS] : [];
            const autoRaw = Array.isArray(st[CONFIG.STORAGE_KEYS.AUTOSAVES]) ? st[CONFIG.STORAGE_KEYS.AUTOSAVES] : [];
            const snapStats = (snap) => {
                const wins = Array.isArray(snap?.windows) ? snap.windows : [];
                let tabCount = 0;
                let folderCount = 0;
                for (const w of wins) {
                    tabCount += Array.isArray(w.tabs) ? w.tabs.length : 0;
                    folderCount += w.folders ? Object.keys(w.folders).length : 0;
                }
                return { windowCount: wins.length, tabCount, folderCount };
            };
            return {
                ok: true,
                hibernated: hibRaw.map((h) => ({
                    id: h.id,
                    name: h.name,
                    icon: h.icon || '📦',
                    color: h.color || '',
                    kind: h.kind,
                    tabCount: h.tabCount ?? (Array.isArray(h.tabs) ? h.tabs.length : 0),
                    folderCount: h.folderCount ?? (h.folders ? Object.keys(h.folders).length : 0),
                    createdAt: h.createdAt || ''
                })),
                manualSessions: manRaw.map((s) => ({
                    id: s.id,
                    name: s.name,
                    createdAt: s.createdAt || '',
                    ...snapStats(s.snapshot)
                })),
                autosaves: autoRaw.map((s, index) => ({
                    index,
                    name: s.name,
                    createdAt: s.snapshot?.createdAt || '',
                    ...snapStats(s.snapshot)
                }))
            };
        }

        case 'hibernate_branch': {
            if (!win) return { ok: false, error: 'Window not found' };
            const { entry, tabIds, folderIds } = buildHibernatedBranch(win, msg.kind, msg.id, state.tabMeta);
            if (tabIds.length === 0 && folderIds.length === 0) return { ok: false, error: 'Empty branch' };

            // Crash-safe order: persist to storage.local FIRST before closing any live tab
            const st = await browser.storage.local.get(CONFIG.STORAGE_KEYS.HIBERNATED);
            const list = Array.isArray(st[CONFIG.STORAGE_KEYS.HIBERNATED]) ? st[CONFIG.STORAGE_KEYS.HIBERNATED] : [];
            list.unshift(entry);
            await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.HIBERNATED]: list });

            // Ensure window stays alive if hibernating every tab in it
            const allWinTabs = Object.keys(win.tabs).map(Number);
            const closingAll = tabIds.length > 0 && allWinTabs.every((id) => tabIds.includes(id));
            if (closingAll) {
                await browser.tabs.create({ windowId: msg.windowId, active: true }).catch(() => {});
            }

            for (const fid of folderIds) removeFolder(win, fid);
            if (tabIds.length > 0) await browser.tabs.remove(tabIds).catch(() => {});
            syncWindowAudioTitles();
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true, entry: { id: entry.id, name: entry.name, tabCount: entry.tabCount } };
        }

        case 'restore_hibernated': {
            if (!win) return { ok: false, error: 'Window not found' };
            const st = await browser.storage.local.get(CONFIG.STORAGE_KEYS.HIBERNATED);
            const list = Array.isArray(st[CONFIG.STORAGE_KEYS.HIBERNATED]) ? st[CONFIG.STORAGE_KEYS.HIBERNATED] : [];
            const idx = list.findIndex((h) => h.id === msg.hibId);
            if (idx === -1) return { ok: false, error: 'Hibernated item not found' };
            const entry = list[idx];
            const plan = planHibernatedRestore(entry, win.activeGroupId);

            // Insert root folders after existing children in active group
            const rootBaseIdx = getSortedChildren(win, win.activeGroupId).length;
            let rootOffset = 0;
            for (const f of plan.folders) {
                const isRoot = f.parentId === win.activeGroupId;
                win.folders[f.id] = {
                    ...f,
                    index: isRoot ? rootBaseIdx + rootOffset++ : f.index
                };
            }

            const oldToNewTabId = new Map();
            const created = [];
            state.importingWindows.add(msg.windowId);
            try {
                for (const t of plan.tabs) {
                    const isPriv = /^(about|chrome|resource|file|javascript):/i.test(t.url || '');
                    const createOpts = isPriv
                        ? { windowId: msg.windowId, active: false }
                        : { windowId: msg.windowId, active: false, url: t.url, discarded: true, title: t.title || undefined };
                    if (t.cookieStoreId && state.containers[t.cookieStoreId]) createOpts.cookieStoreId = t.cookieStoreId;
                    try {
                        const bt = await browser.tabs.create(createOpts);
                        oldToNewTabId.set(String(t.id), bt.id);
                        state.tabMeta[bt.id] = serializeTabMeta(bt);
                        created.push({ old: t, bt });
                        const fav = plan.favicons && t.favIdx > 0 ? plan.favicons[t.favIdx] : '';
                        const compact = ingestFavicon(bt.id, fav, true);
                        if (compact && state.tabMeta[bt.id]) state.tabMeta[bt.id].favIconUrl = compact;
                    } catch { /* skip invalid URLs */ }
                }
            } finally {
                setTimeout(() => state.importingWindows.delete(msg.windowId), 300);
            }

            for (const f of plan.folders) {
                const fKey = String(f.parentId);
                if (oldToNewTabId.has(fKey) && win.folders[f.id]) {
                    win.folders[f.id].parentId = oldToNewTabId.get(fKey);
                }
            }

            const ordered = created.slice().sort((a, b) => (a.old.index ?? 0) - (b.old.index ?? 0));
            for (const { old, bt } of ordered) {
                const pKey = String(old.parentId);
                const mappedParent = oldToNewTabId.has(pKey) ? oldToNewTabId.get(pKey) : old.parentId;
                const isRoot = mappedParent === win.activeGroupId;
                addTab(win, bt, {
                    savedData: {
                        ttid: generateId('t_'),
                        parent: mappedParent,
                        index: isRoot ? rootBaseIdx + rootOffset++ : (old.index ?? 0),
                        expanded: old.expanded !== false,
                        color: old.color || ''
                    }
                });
            }

            normalizeContainerIndexes(win, win.activeGroupId);
            for (const f of plan.folders) normalizeContainerIndexes(win, f.id);

            if (!msg.keepCopy) {
                list.splice(idx, 1);
                await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.HIBERNATED]: list });
            }
            schedulePersist();
            scheduleBroadcast(msg.windowId);
            return { ok: true, restoredTabs: created.length, name: entry.name };
        }

        case 'delete_hibernated': {
            const st = await browser.storage.local.get(CONFIG.STORAGE_KEYS.HIBERNATED);
            const list = Array.isArray(st[CONFIG.STORAGE_KEYS.HIBERNATED]) ? st[CONFIG.STORAGE_KEYS.HIBERNATED] : [];
            const next = list.filter((h) => h.id !== msg.hibId);
            await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.HIBERNATED]: next });
            return { ok: true };
        }

        case 'save_manual_session': {
            const browserWindows = await browser.windows.getAll({ windowTypes: ['normal'], populate: true });
            const snapshot = buildSessionSnapshot(state.windows, browserWindows);
            if (snapshot.windows.length === 0) return { ok: false, error: 'Nothing to save' };
            const name = (msg.name || '').trim() || new Date().toLocaleString();
            const entry = {
                id: generateId('ses_'),
                name,
                createdAt: snapshot.createdAt,
                snapshot
            };
            const st = await browser.storage.local.get(CONFIG.STORAGE_KEYS.MANUAL_SESSIONS);
            const list = Array.isArray(st[CONFIG.STORAGE_KEYS.MANUAL_SESSIONS]) ? st[CONFIG.STORAGE_KEYS.MANUAL_SESSIONS] : [];
            list.unshift(entry);
            await browser.storage.local.set({ [CONFIG.STORAGE_KEYS.MANUAL_SESSIONS]: list });
            return { ok: true, id: entry.id, name: entry.name, windows: snapshot.windows.length };
        }

        case 'delete_session': {
            const key = msg.source === 'auto' ? CONFIG.STORAGE_KEYS.AUTOSAVES : CONFIG.STORAGE_KEYS.MANUAL_SESSIONS;
            const st = await browser.storage.local.get(key);
            const list = Array.isArray(st[key]) ? st[key] : [];
            if (msg.source === 'auto') {
                if (typeof msg.index === 'number' && msg.index >= 0 && msg.index < list.length) list.splice(msg.index, 1);
            } else {
                const idx = list.findIndex((s) => s.id === msg.id);
                if (idx !== -1) list.splice(idx, 1);
            }
            await browser.storage.local.set({ [key]: list });
            return { ok: true };
        }

        case 'restore_saved_session': {
            const key = msg.source === 'auto' ? CONFIG.STORAGE_KEYS.AUTOSAVES : CONFIG.STORAGE_KEYS.MANUAL_SESSIONS;
            const st = await browser.storage.local.get(key);
            const list = Array.isArray(st[key]) ? st[key] : [];
            const item = msg.source === 'auto' ? list[msg.index] : list.find((s) => s.id === msg.id);
            if (!item?.snapshot) return { ok: false, error: 'Snapshot not found' };
            try {
                if (msg.mode === 'merge') {
                    return { ok: true, ...(await mergeSessionData(item.snapshot)) };
                }
                return { ok: true, ...(await importSessionData(item.snapshot)) };
            } catch (err) {
                return { ok: false, error: err.message || String(err) };
            }
        }

        case 'export_manager_item': {
            let payload = null;
            let baseName = 'voyager_export';
            if (msg.kind === 'hibernated') {
                const st = await browser.storage.local.get(CONFIG.STORAGE_KEYS.HIBERNATED);
                const list = Array.isArray(st[CONFIG.STORAGE_KEYS.HIBERNATED]) ? st[CONFIG.STORAGE_KEYS.HIBERNATED] : [];
                const item = list.find((h) => h.id === msg.id);
                if (!item) return { ok: false, error: 'Not found' };
                payload = item;
                baseName = `voyager_hib_${(item.name || 'branch').replace(/[\\/:*?"<>|]+/g, '_')}`;
            } else {
                const key = msg.kind === 'auto' ? CONFIG.STORAGE_KEYS.AUTOSAVES : CONFIG.STORAGE_KEYS.MANUAL_SESSIONS;
                const st = await browser.storage.local.get(key);
                const list = Array.isArray(st[key]) ? st[key] : [];
                const item = msg.kind === 'auto' ? list[msg.index] : list.find((s) => s.id === msg.id);
                if (!item?.snapshot) return { ok: false, error: 'Not found' };
                payload = item.snapshot;
                baseName = `voyager_session_${(item.name || 'backup').replace(/[\\/:*?"<>|]+/g, '_')}`;
            }
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            try {
                await browser.downloads.download({ url, filename: `${baseName}.json`, saveAs: true });
                return { ok: true };
            } catch (err) {
                return { ok: false, error: err.message || String(err) };
            } finally {
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            }
        }

        case 'import_session':
            try {
                return { ok: true, ...(await importSessionData(msg.data)) };
            } catch (err) {
                return { ok: false, error: err.message || String(err) };
            }

        case 'import_merge_session':
            try {
                return { ok: true, ...(await mergeSessionData(msg.data)) };
            } catch (err) {
                return { ok: false, error: err.message || String(err) };
            }

        default:
            return { ok: false, error: `Unknown command: ${msg.cmd}` };
    }
}

async function init() {
    const [stored, browserWindows] = await Promise.all([
        browser.storage.local.get([CONFIG.STORAGE_KEYS.PREFS, CONFIG.STORAGE_KEYS.MRU_FOLDERS]),
        browser.windows.getAll({ windowTypes: ['normal'], populate: true }),
        loadContainers()
    ]);

    state.prefs = sanitizePrefs(stored[CONFIG.STORAGE_KEYS.PREFS] || {});
    state.mruFolders = Array.isArray(stored[CONFIG.STORAGE_KEYS.MRU_FOLDERS]) ? stored[CONFIG.STORAGE_KEYS.MRU_FOLDERS] : [];

    // Deterministic parallel session restore
    const winDataMap = {};
    const tabDataMap = {};
    const reads = [];
    for (const bw of browserWindows) {
        reads.push(browser.sessions.getWindowValue(bw.id, CONFIG.SESSION_KEYS.WINDOW)
            .then((v) => { winDataMap[bw.id] = v; }).catch(() => {}));
        for (const bt of (bw.tabs || [])) {
            reads.push(browser.sessions.getTabValue(bt.id, CONFIG.SESSION_KEYS.TAB)
                .then((v) => { tabDataMap[bt.id] = v; }).catch(() => {}));
            reads.push(browser.sessions.getTabValue(bt.id, CONFIG.SESSION_KEYS.FAVICON)
                .then((v) => {
                    if (!isLoadableFaviconUrl(v)) return;
                    const compact = ingestFavicon(bt.id, v, true);
                    if (compact) state.savedFavicons[bt.id] = compact;
                }).catch(() => {}));
        }
    }
    await Promise.all(reads);

    for (const bw of browserWindows) {
        const savedWin = winDataMap[bw.id];
        const win = createWindowState(bw.id, savedWin || {});
        state.windows[bw.id] = win;

        // First pass: register ttid -> live tabId
        for (const bt of (bw.tabs || [])) {
            const st = tabDataMap[bt.id];
            if (st?.ttid) win.ttIdToTabId[st.ttid] = bt.id;
        }
        // Second pass: add tabs with resolved parent IDs
        for (const bt of (bw.tabs || [])) {
            state.tabMeta[bt.id] = serializeTabMeta(bt);
            addTab(win, bt, { savedData: tabDataMap[bt.id] });
        }
        // Resolve group activeTabId references from ttid
        for (const g of Object.values(win.groups)) {
            if (win.ttIdToTabId[g.activeTabId]) g.activeTabId = win.ttIdToTabId[g.activeTabId];
            if (win.ttIdToTabId[g.prevActiveTabId]) g.prevActiveTabId = win.ttIdToTabId[g.prevActiveTabId];
        }
        for (const fid of Object.keys(win.folders)) normalizeContainerIndexes(win, fid);
        for (const gid of Object.keys(win.groups)) normalizeContainerIndexes(win, gid);
        normalizeContainerIndexes(win, PIN_LIST_ID);
    }

    attachBrowserListeners();
    scheduleBackupAlarm();
    syncWindowAudioTitles();
    state.ready = true;
    schedulePersist();
}

init();
