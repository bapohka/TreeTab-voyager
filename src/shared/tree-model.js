// Pure, deterministic tree state engine (zero browser API calls).
// Single source of truth used by both background and unit tests.

import { CONFIG, DEFAULT_GROUP_ID, PIN_LIST_ID, generateId, isLoadableFaviconUrl, isCompactFaviconUrl } from './config.js';

export function createWindowState(windowId, overrides = {}) {
    const activeGroupId = overrides.activeGroupId || DEFAULT_GROUP_ID;
    const groups = overrides.groups || {
        [DEFAULT_GROUP_ID]: {
            id: DEFAULT_GROUP_ID,
            name: 'Inbox',
            index: 0,
            color: '',
            activeTabId: 0,
            prevActiveTabId: 0
        }
    };
    return {
        windowId,
        ttid: overrides.ttid || generateId('w_'),
        activeGroupId: groups[activeGroupId] ? activeGroupId : Object.keys(groups)[0],
        groups,
        folders: overrides.folders || {},
        tabs: overrides.tabs || {},
        ttIdToTabId: overrides.ttIdToTabId || {}
    };
}

export function isGroupId(id, win) {
    return typeof id === 'string' && Boolean(win && win.groups && win.groups[id]);
}

export function isFolderId(id, win) {
    return typeof id === 'string' && Boolean(win && win.folders && win.folders[id]);
}

export function isContainerId(id, win) {
    return id === PIN_LIST_ID || isGroupId(id, win) || isFolderId(id, win) || Boolean(win && win.tabs && win.tabs[id]);
}

export function getSortedChildren(win, parentId) {
    const list = [];
    for (const f of Object.values(win.folders)) {
        if (f.parentId === parentId) list.push({ kind: 'folder', id: f.id, index: f.index ?? 0 });
    }
    for (const t of Object.values(win.tabs)) {
        if (t.parentId === parentId) list.push({ kind: 'tab', id: t.tabId, index: t.index ?? 0 });
    }
    list.sort((a, b) => a.index - b.index || String(a.id).localeCompare(String(b.id)));
    return list;
}

export function normalizeContainerIndexes(win, parentId) {
    const children = getSortedChildren(win, parentId);
    children.forEach((child, idx) => {
        if (child.kind === 'folder' && win.folders[child.id]) win.folders[child.id].index = idx;
        if (child.kind === 'tab' && win.tabs[child.id]) win.tabs[child.id].index = idx;
    });
}

export function getAncestors(win, kind, id) {
    const out = [];
    const seen = new Set();
    let cur = kind === 'folder' ? win.folders[id]?.parentId : win.tabs[id]?.parentId;
    while (cur !== undefined && cur !== null && cur !== '' && !seen.has(cur)) {
        seen.add(cur);
        if (win.tabs[cur]) {
            out.push({ kind: 'tab', id: Number(cur) });
            cur = win.tabs[cur].parentId;
        } else if (win.folders[cur]) {
            out.push({ kind: 'folder', id: cur });
            cur = win.folders[cur].parentId;
        } else if (win.groups[cur] || cur === PIN_LIST_ID) {
            out.push({ kind: cur === PIN_LIST_ID ? 'pin_list' : 'group', id: cur });
            break;
        } else {
            break;
        }
    }
    return out;
}

export function getNodeGroupId(win, kind, id) {
    if (kind === 'tab' && win.tabs[id]?.parentId === PIN_LIST_ID) return PIN_LIST_ID;
    const ancestors = getAncestors(win, kind, id);
    const last = ancestors[ancestors.length - 1];
    if (last && (last.kind === 'group' || last.kind === 'pin_list')) return last.id;
    return win.activeGroupId;
}

export function wouldCreateCycle(win, itemKind, itemId, targetParentId) {
    if (targetParentId === PIN_LIST_ID || isGroupId(targetParentId, win)) return false;
    if (itemKind === 'folder' && String(targetParentId) === String(itemId)) return true;
    if (itemKind === 'tab' && Number(targetParentId) === Number(itemId)) return true;
    const targetKind = isFolderId(targetParentId, win) ? 'folder' : 'tab';
    const ancestors = getAncestors(win, targetKind, targetParentId);
    return ancestors.some((a) => a.kind === itemKind && String(a.id) === String(itemId));
}

export function addTab(win, tabInfo, opts = {}) {
    const tabId = Number(tabInfo.id);
    const saved = opts.savedData;
    const ttid = saved?.ttid || generateId('t_');
    let parentId = win.activeGroupId;
    let index = 0;
    let expanded = Boolean(saved?.expanded ?? true);
    let color = saved?.color || '';

    if (tabInfo.pinned) {
        parentId = PIN_LIST_ID;
        const pins = getSortedChildren(win, PIN_LIST_ID);
        index = saved && typeof saved.index === 'number' ? Math.max(0, Math.min(saved.index, pins.length)) : pins.length;
    } else if (saved) {
        const resolved = win.ttIdToTabId[saved.parent] ?? saved.parent;
        if (resolved && isContainerId(resolved, win)) {
            parentId = resolved;
        } else {
            parentId = win.activeGroupId;
        }
        const sibs = getSortedChildren(win, parentId);
        index = typeof saved.index === 'number' ? Math.max(0, Math.min(saved.index, sibs.length)) : sibs.length;
    } else if (opts.autoNest !== false && tabInfo.openerTabId && win.tabs[tabInfo.openerTabId] && win.tabs[tabInfo.openerTabId].parentId !== PIN_LIST_ID) {
        const opener = win.tabs[tabInfo.openerTabId];
        const depth = getAncestors(win, 'tab', opener.tabId).filter((a) => a.kind === 'tab').length + 1;
        const maxDepth = opts.maxTreeDepth ?? -1;
        if (maxDepth < 0 || depth <= maxDepth) {
            parentId = opener.tabId;
            const kids = getSortedChildren(win, parentId);
            index = opts.appendChildAt === 'top' ? 0 : kids.length;
        } else {
            parentId = opener.parentId;
            index = opener.index + 1;
        }
    } else {
        const sibs = getSortedChildren(win, parentId);
        index = sibs.length;
    }

    const record = { tabId, ttid, parentId, index, expanded, color };
    win.tabs[tabId] = record;
    win.ttIdToTabId[ttid] = tabId;

    // Insert cleanly at target index and normalize container ordering
    const sibs = getSortedChildren(win, parentId).filter((c) => !(c.kind === 'tab' && c.id === tabId));
    const clamped = Math.max(0, Math.min(index, sibs.length));
    sibs.splice(clamped, 0, { kind: 'tab', id: tabId, index: clamped });
    sibs.forEach((child, idx) => {
        if (child.kind === 'folder' && win.folders[child.id]) win.folders[child.id].index = idx;
        if (child.kind === 'tab' && win.tabs[child.id]) win.tabs[child.id].index = idx;
    });

    return record;
}

export function removeTab(win, tabId, opts = { promoteChildren: true }) {
    const id = Number(tabId);
    const rec = win.tabs[id];
    if (!rec) return [];

    const parentId = rec.parentId;
    const removedIds = [id];
    const children = getSortedChildren(win, id);

    if (children.length > 0 && opts.promoteChildren !== false) {
        const sibs = getSortedChildren(win, parentId);
        const pos = sibs.findIndex((c) => c.kind === 'tab' && c.id === id);
        sibs.splice(pos === -1 ? sibs.length : pos, 1, ...children);
        children.forEach((ch) => {
            if (ch.kind === 'folder' && win.folders[ch.id]) win.folders[ch.id].parentId = parentId;
            if (ch.kind === 'tab' && win.tabs[ch.id]) win.tabs[ch.id].parentId = parentId;
        });
        sibs.forEach((ch, idx) => {
            if (ch.kind === 'folder' && win.folders[ch.id]) win.folders[ch.id].index = idx;
            if (ch.kind === 'tab' && win.tabs[ch.id]) win.tabs[ch.id].index = idx;
        });
    } else if (children.length > 0) {
        for (const ch of children) {
            if (ch.kind === 'tab') {
                removedIds.push(...removeTab(win, ch.id, { promoteChildren: false }));
            } else if (ch.kind === 'folder') {
                win.folders[ch.id].parentId = parentId;
            }
        }
    }

    if (win.ttIdToTabId[rec.ttid] === id) delete win.ttIdToTabId[rec.ttid];
    delete win.tabs[id];
    normalizeContainerIndexes(win, parentId);
    return removedIds;
}

export function addFolder(win, opts = {}) {
    const id = opts.id || generateId('f_');
    const parentId = opts.parentId && isContainerId(opts.parentId, win) && opts.parentId !== PIN_LIST_ID
        ? opts.parentId
        : win.activeGroupId;
    const sibs = getSortedChildren(win, parentId);
    const index = typeof opts.index === 'number' ? Math.max(0, Math.min(opts.index, sibs.length)) : 0;
    const folder = {
        id,
        parentId,
        index,
        name: (opts.name || 'New folder').trim() || 'New folder',
        icon: opts.icon || '',
        color: opts.color || '',
        expanded: opts.expanded !== false
    };
    win.folders[id] = folder;
    const updated = getSortedChildren(win, parentId).filter((c) => !(c.kind === 'folder' && c.id === id));
    updated.splice(index, 0, { kind: 'folder', id, index });
    updated.forEach((ch, idx) => {
        if (ch.kind === 'folder' && win.folders[ch.id]) win.folders[ch.id].index = idx;
        if (ch.kind === 'tab' && win.tabs[ch.id]) win.tabs[ch.id].index = idx;
    });
    return folder;
}

export function updateFolder(win, folderId, patch = {}) {
    const f = win.folders[folderId];
    if (!f) return null;
    if (typeof patch.name === 'string') f.name = patch.name.trim() || f.name;
    if (typeof patch.icon === 'string') f.icon = patch.icon.trim();
    if (typeof patch.color === 'string') f.color = patch.color;
    if (typeof patch.expanded === 'boolean') f.expanded = patch.expanded;
    return f;
}

export function removeFolder(win, folderId) {
    const f = win.folders[folderId];
    if (!f) return false;
    const parentId = f.parentId;
    const children = getSortedChildren(win, folderId);
    const sibs = getSortedChildren(win, parentId);
    const pos = sibs.findIndex((c) => c.kind === 'folder' && c.id === folderId);
    sibs.splice(pos === -1 ? sibs.length : pos, 1, ...children);
    children.forEach((ch) => {
        if (ch.kind === 'folder' && win.folders[ch.id]) win.folders[ch.id].parentId = parentId;
        if (ch.kind === 'tab' && win.tabs[ch.id]) win.tabs[ch.id].parentId = parentId;
    });
    sibs.forEach((ch, idx) => {
        if (ch.kind === 'folder' && win.folders[ch.id]) win.folders[ch.id].index = idx;
        if (ch.kind === 'tab' && win.tabs[ch.id]) win.tabs[ch.id].index = idx;
    });
    delete win.folders[folderId];
    return true;
}

export function addGroup(win, opts = {}) {
    const id = opts.id || generateId('g_');
    const existingCount = Object.keys(win.groups).length;
    const group = {
        id,
        name: (opts.name || 'New group').trim() || 'New group',
        index: typeof opts.index === 'number' ? opts.index : existingCount,
        color: opts.color || '',
        activeTabId: 0,
        prevActiveTabId: 0
    };
    win.groups[id] = group;
    normalizeGroupIndexes(win);
    return group;
}

export function updateGroup(win, groupId, patch = {}) {
    const g = win.groups[groupId];
    if (!g) return null;
    if (typeof patch.name === 'string') g.name = patch.name.trim() || g.name;
    if (typeof patch.color === 'string') g.color = patch.color;
    return g;
}

export function removeGroup(win, groupId) {
    if (!win.groups[groupId] || Object.keys(win.groups).length <= 1) return false;
    const fallbackId = Object.keys(win.groups)
        .filter((id) => id !== groupId)
        .sort((a, b) => (win.groups[a].index ?? 0) - (win.groups[b].index ?? 0))[0];
    for (const f of Object.values(win.folders)) {
        if (f.parentId === groupId) f.parentId = fallbackId;
    }
    for (const t of Object.values(win.tabs)) {
        if (t.parentId === groupId) t.parentId = fallbackId;
    }
    delete win.groups[groupId];
    if (win.activeGroupId === groupId) win.activeGroupId = fallbackId;
    normalizeGroupIndexes(win);
    normalizeContainerIndexes(win, fallbackId);
    return true;
}

export function normalizeGroupIndexes(win) {
    Object.values(win.groups)
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .forEach((g, idx) => { g.index = idx; });
}

export function toggleExpand(win, kind, id) {
    if (kind === 'folder' && win.folders[id]) {
        win.folders[id].expanded = !win.folders[id].expanded;
        return win.folders[id].expanded;
    }
    if (kind === 'tab' && win.tabs[id]) {
        win.tabs[id].expanded = !win.tabs[id].expanded;
        return win.tabs[id].expanded;
    }
    return undefined;
}

export function expandCollapseSubtree(win, kind, id, expanded) {
    if (!win) return 0;
    const val = Boolean(expanded);
    const sub = collectSubtree(win, kind, id);
    let changed = 0;
    for (const fid of sub.folders) {
        if (win.folders[fid] && win.folders[fid].expanded !== val) {
            win.folders[fid].expanded = val;
            changed++;
        }
    }
    for (const tid of sub.tabs) {
        if (win.tabs[tid] && win.tabs[tid].expanded !== val) {
            win.tabs[tid].expanded = val;
            changed++;
        }
    }
    return changed;
}

export function expandCollapseAll(win, groupId, expanded) {
    if (!win) return 0;
    const gid = groupId && win.groups[groupId] ? groupId : win.activeGroupId;
    return expandCollapseSubtree(win, 'group', gid, expanded);
}

export function expandAncestors(win, kind, id) {
    if (!win) return null;
    const ancestors = getAncestors(win, kind, id);
    let owningGroupId = null;
    for (const a of ancestors) {
        if (a.kind === 'folder' && win.folders[a.id]) win.folders[a.id].expanded = true;
        else if (a.kind === 'tab' && win.tabs[a.id]) win.tabs[a.id].expanded = true;
        else if (a.kind === 'group') owningGroupId = a.id;
        else if (a.kind === 'pin_list') owningGroupId = PIN_LIST_ID;
    }
    return owningGroupId;
}

export function setTabColor(win, tabId, color) {
    const t = win.tabs[Number(tabId)];
    if (!t) return false;
    t.color = color || '';
    return true;
}

export function collectSubtree(win, kind, id) {
    const tabs = [];
    const folders = [];
    const seen = new Set();
    function walk(k, curId) {
        const key = k + ':' + curId;
        if (seen.has(key)) return;
        seen.add(key);
        if (k === 'folder' && win.folders[curId]) folders.push(curId);
        if (k === 'tab' && win.tabs[curId]) tabs.push(Number(curId));
        for (const ch of getSortedChildren(win, curId)) walk(ch.kind, ch.id);
    }
    walk(kind, id);
    return { tabs, folders };
}

export function moveNodes(windowsMap, sourceWinId, targetWinId, items, targetParentId, insertIndex) {
    const srcWin = windowsMap[sourceWinId];
    const dstWin = windowsMap[targetWinId];
    if (!srcWin || !dstWin || !Array.isArray(items) || items.length === 0) return { movedTabIds: [], movedFolderIds: [] };
    if (!isContainerId(targetParentId, dstWin)) targetParentId = dstWin.activeGroupId;

    // Deduplicate items and drop descendants of already-selected items so subtrees stay intact.
    const itemKeys = new Set(items.map((it) => it.kind + ':' + it.id));
    const roots = items.filter((it) => {
        if (it.kind === 'folder' && !srcWin.folders[it.id]) return false;
        if (it.kind === 'tab' && !srcWin.tabs[it.id]) return false;
        const ancestors = getAncestors(srcWin, it.kind, it.id);
        return !ancestors.some((a) => itemKeys.has(a.kind + ':' + a.id));
    });

    // Cycle check for same-window moves
    const safeRoots = roots.filter((it) => {
        if (sourceWinId !== targetWinId) return true;
        return !wouldCreateCycle(srcWin, it.kind, it.id, targetParentId);
    });
    if (safeRoots.length === 0) return { movedTabIds: [], movedFolderIds: [] };

    const touchedSrcParents = new Set();
    const movedTabIds = [];
    const movedFolderIds = [];

    // Transfer nested subtrees if crossing windows
    if (sourceWinId !== targetWinId) {
        for (const root of safeRoots) {
            const sub = collectSubtree(srcWin, root.kind, root.id);
            for (const fid of sub.folders) {
                const f = srcWin.folders[fid];
                if (!f) continue;
                touchedSrcParents.add(f.parentId);
                dstWin.folders[fid] = f;
                delete srcWin.folders[fid];
                movedFolderIds.push(fid);
            }
            for (const tid of sub.tabs) {
                const t = srcWin.tabs[tid];
                if (!t) continue;
                touchedSrcParents.add(t.parentId);
                if (srcWin.ttIdToTabId[t.ttid] === tid) delete srcWin.ttIdToTabId[t.ttid];
                dstWin.tabs[tid] = t;
                dstWin.ttIdToTabId[t.ttid] = tid;
                delete srcWin.tabs[tid];
                movedTabIds.push(tid);
            }
        }
    }

    // Build destination sibling list without the moved root items, adjusting insertIndex if items preceded it.
    const movedRootKeys = new Set(safeRoots.map((it) => it.kind + ':' + it.id));
    const dstSibsBefore = getSortedChildren(dstWin, targetParentId);
    let adjustedIdx = typeof insertIndex === 'number' ? insertIndex : dstSibsBefore.length;
    if (sourceWinId === targetWinId) {
        for (const it of safeRoots) {
            const rec = it.kind === 'folder' ? srcWin.folders[it.id] : srcWin.tabs[it.id];
            if (rec && rec.parentId === targetParentId && rec.index < adjustedIdx) adjustedIdx--;
        }
    }
    const dstSibs = dstSibsBefore.filter((c) => !movedRootKeys.has(c.kind + ':' + c.id));
    adjustedIdx = Math.max(0, Math.min(adjustedIdx, dstSibs.length));

    for (const it of safeRoots) {
        if (it.kind === 'folder') {
            const f = dstWin.folders[it.id];
            if (!f) continue;
            touchedSrcParents.add(f.parentId);
            f.parentId = targetParentId;
            if (!movedFolderIds.includes(it.id)) movedFolderIds.push(it.id);
        } else {
            const t = dstWin.tabs[it.id];
            if (!t) continue;
            touchedSrcParents.add(t.parentId);
            t.parentId = targetParentId;
            if (!movedTabIds.includes(Number(it.id))) movedTabIds.push(Number(it.id));
        }
    }

    dstSibs.splice(adjustedIdx, 0, ...safeRoots.map((it) => ({ kind: it.kind, id: it.kind === 'tab' ? Number(it.id) : it.id, index: 0 })));
    dstSibs.forEach((ch, idx) => {
        if (ch.kind === 'folder' && dstWin.folders[ch.id]) dstWin.folders[ch.id].index = idx;
        if (ch.kind === 'tab' && dstWin.tabs[ch.id]) dstWin.tabs[ch.id].index = idx;
    });

    for (const pid of touchedSrcParents) {
        if (srcWin !== dstWin || pid !== targetParentId) normalizeContainerIndexes(srcWin, pid);
    }
    return { movedTabIds, movedFolderIds };
}

export function countDescendantTabs(win, rootId) {
    let total = 0;
    const seen = new Set();
    function walk(pid) {
        for (const ch of getSortedChildren(win, pid)) {
            const key = ch.kind + ':' + ch.id;
            if (seen.has(key)) continue;
            seen.add(key);
            if (ch.kind === 'tab') total++;
            walk(ch.id);
        }
    }
    walk(rootId);
    return total;
}

export function countGroupTabs(win) {
    const counts = {};
    for (const gid of Object.keys(win.groups)) {
        counts[gid] = countDescendantTabs(win, gid);
    }
    return counts;
}

function tabMatchesFilter(meta, query, filterMode) {
    if (!meta) return false;
    if (query === '*audible') return Boolean(meta.audible && !meta.muted && !meta.discarded);
    if (query === '*muted') return Boolean(meta.muted && !meta.discarded);
    if (query === '*unloaded') return Boolean(meta.discarded);
    if (query === '*loaded') return Boolean(!meta.discarded);
    const needle = query.toLowerCase();
    if (filterMode === 'url') return (meta.url || '').toLowerCase().includes(needle);
    if (filterMode === 'title') return (meta.title || '').toLowerCase().includes(needle);
    return (meta.title || '').toLowerCase().includes(needle) || (meta.url || '').toLowerCase().includes(needle);
}

export function flattenVisibleTree(win, tabMetaById = {}, options = {}) {
    const groupId = options.groupId || win.activeGroupId;
    const query = (options.query || '').trim();
    const filterMode = options.filterMode || 'both';
    const rows = [];
    const seen = new Set();

    // Compute descendant tab counts and audible state in one memoized pass per container
    const countMemo = new Map();
    function getChildCount(id) {
        if (countMemo.has(id)) return countMemo.get(id);
        let c = 0;
        for (const ch of getSortedChildren(win, id)) {
            if (ch.kind === 'tab') c += 1 + getChildCount(ch.id);
            else c += getChildCount(ch.id);
        }
        countMemo.set(id, c);
        return c;
    }

    const audibleMemo = new Map();
    function getHasAudible(id) {
        if (audibleMemo.has(id)) return audibleMemo.get(id);
        let found = false;
        for (const ch of getSortedChildren(win, id)) {
            if (ch.kind === 'tab') {
                const m = tabMetaById[ch.id];
                if ((m && m.audible && !m.muted && !m.discarded) || getHasAudible(ch.id)) {
                    found = true;
                    break;
                }
            } else if (getHasAudible(ch.id)) {
                found = true;
                break;
            }
        }
        audibleMemo.set(id, found);
        return found;
    }

    function walk(parentId, depth) {
        const children = getSortedChildren(win, parentId);
        for (const ch of children) {
            const key = ch.kind + ':' + ch.id;
            if (seen.has(key)) continue;
            seen.add(key);

            if (ch.kind === 'folder') {
                const f = win.folders[ch.id];
                if (!f) continue;
                const kids = getSortedChildren(win, f.id);
                const childCount = getChildCount(f.id);
                if (!query) {
                    rows.push({
                        kind: 'folder',
                        id: f.id,
                        depth,
                        hasChildren: kids.length > 0,
                        expanded: Boolean(f.expanded),
                        childCount,
                        hasAudibleDescendant: getHasAudible(f.id),
                        groupId,
                        color: f.color || '',
                        icon: f.icon || '',
                        name: f.name,
                        meta: null
                    });
                }
                if (query || f.expanded) walk(f.id, query ? 0 : depth + 1);
            } else {
                const t = win.tabs[ch.id];
                if (!t) continue;
                const meta = tabMetaById[t.tabId] || { id: t.tabId, title: '', url: '' };
                const kids = getSortedChildren(win, t.tabId);
                const childCount = getChildCount(t.tabId);
                if (!query || tabMatchesFilter(meta, query, filterMode)) {
                    rows.push({
                        kind: 'tab',
                        id: t.tabId,
                        depth: query ? 0 : depth,
                        hasChildren: kids.length > 0,
                        expanded: Boolean(t.expanded),
                        childCount,
                        hasAudibleDescendant: getHasAudible(t.tabId),
                        groupId,
                        color: t.color || '',
                        icon: '',
                        name: meta.title || meta.url || 'New Tab',
                        meta
                    });
                }
                if (query || t.expanded) walk(t.tabId, query ? 0 : depth + 1);
            }
        }
    }

    walk(groupId, 0);
    return rows;
}

export function buildSessionSnapshot(windowsMap, browserWindows) {
    const windows = [];
    for (const bw of browserWindows) {
        const win = windowsMap[bw.id];
        if (!win) continue;
        const favicons = [''];
        const tabs = [];
        for (const bt of (bw.tabs || [])) {
            const rec = win.tabs[bt.id];
            if (!rec) continue;
            const fav = isLoadableFaviconUrl(bt.favIconUrl) ? bt.favIconUrl : '';
            let favIdx = favicons.indexOf(fav);
            if (favIdx === -1) { favicons.push(fav); favIdx = favicons.length - 1; }
            tabs.push({
                id: bt.id,
                ttid: rec.ttid,
                url: bt.url || 'about:blank',
                title: bt.title || '',
                pinned: Boolean(bt.pinned),
                parentId: rec.parentId,
                index: rec.index,
                expanded: Boolean(rec.expanded),
                color: rec.color || '',
                cookieStoreId: bt.cookieStoreId || '',
                favIdx
            });
        }
        if (tabs.length === 0) continue;
        windows.push({
            ttid: win.ttid,
            activeGroupId: win.activeGroupId,
            groups: structuredClone(win.groups),
            folders: structuredClone(win.folders),
            tabs,
            favicons
        });
    }
    return {
        format: CONFIG.SESSION_FORMAT,
        version: CONFIG.SESSION_VERSION,
        createdAt: new Date().toISOString(),
        windows
    };
}

// Clean-room parser for both Voyager session JSON and legacy .tt_session JSON backups.
export function parseSessionImport(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Invalid session file: expected JSON object or array.');
    }
    if (raw.format === CONFIG.SESSION_FORMAT && Array.isArray(raw.windows)) {
        return raw;
    }
    if (!Array.isArray(raw)) {
        throw new Error('Unrecognised session format.');
    }
    const windows = raw.map((lw) => {
        if (!lw || typeof lw !== 'object' || !Array.isArray(lw.tabs)) {
            throw new Error('Invalid legacy .tt_session window entry.');
        }
        const groups = {};
        for (const g of Object.values(lw.groups || {})) {
            if (!g || !g.id) continue;
            groups[g.id] = {
                id: g.id,
                name: g.name || 'Inbox',
                index: typeof g.index === 'number' ? g.index : 0,
                color: g.color || (g.font ? '#' + String(g.font).replace(/^#/, '') : ''),
                activeTabId: 0,
                prevActiveTabId: 0
            };
        }
        if (Object.keys(groups).length === 0) {
            groups[DEFAULT_GROUP_ID] = { id: DEFAULT_GROUP_ID, name: 'Inbox', index: 0, color: '', activeTabId: 0, prevActiveTabId: 0 };
        }
        const defaultGroupId = groups.tab_list ? 'tab_list' : Object.keys(groups)[0];
        const folders = {};
        for (const f of Object.values(lw.folders || {})) {
            if (!f || !f.id) continue;
            folders[f.id] = {
                id: f.id,
                parentId: f.parent || defaultGroupId,
                index: typeof f.index === 'number' ? f.index : 0,
                name: f.name || 'Folder',
                icon: f.icon || '',
                color: f.color || '',
                expanded: f.expand !== 'c'
            };
        }
        const favicons = Array.isArray(lw.favicons) ? lw.favicons.map((u) => (isLoadableFaviconUrl(u) ? u : '')) : [''];
        const tabs = lw.tabs.map((t) => ({
            id: t.id,
            ttid: generateId('t_'),
            url: t.url || 'about:blank',
            title: t.title || '',
            pinned: t.parent === 'pin_list',
            parentId: t.parent || defaultGroupId,
            index: typeof t.index === 'number' ? t.index : 0,
            expanded: t.expand !== 'c',
            color: t.color || '',
            cookieStoreId: '',
            favIdx: typeof t.favicon === 'number' && favicons[t.favicon] ? t.favicon : 0
        }));
        return {
            ttid: lw.ttid || generateId('w_'),
            activeGroupId: groups[lw.active_group] ? lw.active_group : defaultGroupId,
            groups,
            folders,
            tabs,
            favicons
        };
    });
    return {
        format: CONFIG.SESSION_FORMAT,
        version: CONFIG.SESSION_VERSION,
        createdAt: new Date().toISOString(),
        windows
    };
}

// Merge saved session structure (groups, folders, icons, colors, tab nesting, favicons)
// directly onto currently open browser windows without duplicating or opening new windows.
export function mergeSessionIntoOpenWindows(windowsMap, browserWindows, parsedSession) {
    const savedWindows = Array.isArray(parsedSession?.windows) ? parsedSession.windows : [];
    const livePool = (browserWindows || []).filter((bw) => bw && Array.isArray(bw.tabs));

    const countOverlap = (sw, bw) => {
        const counts = new Map();
        for (const bt of bw.tabs) {
            const u = (bt.url || '').trim();
            if (!u) continue;
            counts.set(u, (counts.get(u) || 0) + 1);
        }
        let matches = 0;
        for (const st of (sw.tabs || [])) {
            const u = (st.url || '').trim();
            if (!u) continue;
            const c = counts.get(u) || 0;
            if (c > 0) {
                counts.set(u, c - 1);
                matches++;
            }
        }
        return matches;
    };

    // Greedily pair saved windows with open windows by highest 1-to-1 URL match count
    const candidatePairs = [];
    savedWindows.forEach((sw, si) => {
        if (!Array.isArray(sw.tabs) || sw.tabs.length === 0) return;
        livePool.forEach((bw, bi) => {
            const score = countOverlap(sw, bw);
            if (score > 0) candidatePairs.push({ si, bi, score });
        });
    });
    candidatePairs.sort((a, b) => b.score - a.score || a.si - b.si || a.bi - b.bi);

    const usedSaved = new Set();
    const usedLive = new Set();
    const matchedPairs = [];
    for (const p of candidatePairs) {
        if (usedSaved.has(p.si) || usedLive.has(p.bi)) continue;
        usedSaved.add(p.si);
        usedLive.add(p.bi);
        matchedPairs.push({ sw: savedWindows[p.si], bw: livePool[p.bi] });
    }

    let matchedWindows = 0;
    let matchedTabs = 0;
    let foldersRestored = 0;
    const faviconsToApply = {};
    const matchedWindowIds = [];

    for (const { sw, bw } of matchedPairs) {
        if (!windowsMap[bw.id]) windowsMap[bw.id] = createWindowState(bw.id);
        const win = windowsMap[bw.id];
        matchedWindows++;
        matchedWindowIds.push(bw.id);

        // Build 1-to-1 live tab pools keyed by URL in live order
        const liveByUrl = new Map();
        for (const bt of bw.tabs) {
            const u = (bt.url || '').trim();
            if (!liveByUrl.has(u)) liveByUrl.set(u, []);
            liveByUrl.get(u).push(bt);
        }

        const savedTabsById = new Map();
        for (const st of sw.tabs) savedTabsById.set(String(st.id), st);

        const oldToNewTabId = new Map();
        const tabMatches = [];
        for (const st of sw.tabs) {
            const u = (st.url || '').trim();
            const bucket = liveByUrl.get(u);
            if (!bucket || bucket.length === 0) continue;
            const bt = bucket.shift();
            oldToNewTabId.set(String(st.id), bt.id);
            tabMatches.push({ st, bt });
        }

        // Merge saved groups (preserving name, index, color)
        const prevGroupIds = Object.keys(win.groups);
        for (const [gid, sg] of Object.entries(sw.groups || {})) {
            if (!sg || !gid) continue;
            win.groups[gid] = {
                id: gid,
                name: sg.name || 'Inbox',
                index: typeof sg.index === 'number' ? sg.index : 0,
                color: sg.color || '',
                activeTabId: 0,
                prevActiveTabId: 0
            };
        }
        const targetActiveGroup = sw.activeGroupId && win.groups[sw.activeGroupId]
            ? sw.activeGroupId
            : Object.keys(sw.groups || {}).find((id) => win.groups[id]) || win.activeGroupId;
        win.activeGroupId = targetActiveGroup;

        // Resolve any saved parentId (tab, folder, group, or pin_list), walking up missing saved tabs
        const resolveSavedParent = (rawParentId) => {
            if (rawParentId === PIN_LIST_ID) return PIN_LIST_ID;
            const seen = new Set();
            let cur = rawParentId;
            while (cur !== undefined && cur !== null && cur !== '' && !seen.has(String(cur))) {
                const key = String(cur);
                seen.add(key);
                if (key === PIN_LIST_ID) return PIN_LIST_ID;
                if (oldToNewTabId.has(key)) return oldToNewTabId.get(key);
                if (sw.folders && sw.folders[key]) return key;
                if (win.groups[key]) return key;
                const savedParentTab = savedTabsById.get(key);
                if (savedParentTab) {
                    cur = savedParentTab.parentId;
                    continue;
                }
                break;
            }
            return win.activeGroupId;
        };

        // Merge saved folders (preserving parentId, index, name, icon, color, expanded)
        const touchedContainers = new Set([PIN_LIST_ID, ...Object.keys(win.groups)]);
        for (const [fid, sf] of Object.entries(sw.folders || {})) {
            if (!sf || !fid) continue;
            win.folders[fid] = {
                id: fid,
                parentId: resolveSavedParent(sf.parentId),
                index: typeof sf.index === 'number' ? sf.index : 0,
                name: (sf.name || 'Folder').trim() || 'Folder',
                icon: sf.icon || '',
                color: sf.color || '',
                expanded: sf.expanded !== false
            };
            touchedContainers.add(fid);
            foldersRestored++;
        }

        // Update matched live tabs with resolved parentId, index, expanded, color & favicons
        const matchedLiveIds = new Set();
        for (const { st, bt } of tabMatches) {
            matchedLiveIds.add(bt.id);
            matchedTabs++;
            const parentId = bt.pinned ? PIN_LIST_ID : resolveSavedParent(st.parentId);
            const existing = win.tabs[bt.id];
            const ttid = existing?.ttid || st.ttid || generateId('t_');
            if (existing && win.ttIdToTabId[existing.ttid] === bt.id) delete win.ttIdToTabId[existing.ttid];
            win.tabs[bt.id] = {
                tabId: bt.id,
                ttid,
                parentId,
                index: typeof st.index === 'number' ? st.index : 0,
                expanded: st.expanded !== false,
                color: st.color || ''
            };
            win.ttIdToTabId[ttid] = bt.id;
            touchedContainers.add(parentId);
            touchedContainers.add(bt.id);

            const fav = Array.isArray(sw.favicons) && st.favIdx > 0 ? sw.favicons[st.favIdx] : '';
            if (isLoadableFaviconUrl(fav)) faviconsToApply[bt.id] = fav;
        }

        // Keep unmatched live tabs intact inside valid containers
        for (const bt of bw.tabs) {
            if (matchedLiveIds.has(bt.id)) continue;
            if (!win.tabs[bt.id]) {
                addTab(win, bt);
            } else if (!isContainerId(win.tabs[bt.id].parentId, win)) {
                win.tabs[bt.id].parentId = bt.pinned ? PIN_LIST_ID : win.activeGroupId;
            }
            touchedContainers.add(win.tabs[bt.id].parentId);
        }

        // Guard against any accidental cycle in merged folder/tab parents
        for (const f of Object.values(win.folders)) {
            if (!isContainerId(f.parentId, win) || wouldCreateCycle(win, 'folder', f.id, f.parentId)) {
                f.parentId = win.activeGroupId;
            }
            touchedContainers.add(f.parentId);
        }
        for (const t of Object.values(win.tabs)) {
            if (!isContainerId(t.parentId, win) || wouldCreateCycle(win, 'tab', t.tabId, t.parentId)) {
                t.parentId = t.parentId === PIN_LIST_ID ? PIN_LIST_ID : win.activeGroupId;
            }
            touchedContainers.add(t.parentId);
        }

        // Drop empty default group if saved session replaced it with its own groups
        for (const gid of prevGroupIds) {
            if (gid === win.activeGroupId) continue;
            if (sw.groups && sw.groups[gid]) continue;
            if (Object.keys(win.groups).length <= 1) break;
            if (getSortedChildren(win, gid).length === 0) delete win.groups[gid];
        }

        normalizeGroupIndexes(win);
        for (const cid of touchedContainers) {
            if (isContainerId(cid, win)) normalizeContainerIndexes(win, cid);
        }
    }

    return { matchedWindows, matchedTabs, foldersRestored, faviconsToApply, matchedWindowIds };
}

export function buildHibernatedBranch(win, kind, id, tabMetaById = {}) {
    const sub = collectSubtree(win, kind, id);
    const folderSet = new Set(sub.folders);
    const tabSet = new Set(sub.tabs.map(String));

    let name = 'Branch';
    let icon = '📦';
    let color = '';
    if (kind === 'folder' && win.folders[id]) {
        name = win.folders[id].name || 'Folder';
        icon = win.folders[id].icon || '📁';
        color = win.folders[id].color || '';
    } else if (kind === 'group' && win.groups[id]) {
        name = win.groups[id].name || 'Group';
        icon = '📦';
        color = win.groups[id].color || '';
    } else if (kind === 'tab' && win.tabs[id]) {
        const meta = tabMetaById[id];
        name = meta?.title || meta?.url || 'Tab branch';
        icon = '🗂️';
        color = win.tabs[id].color || '';
    }

    const favicons = [''];
    const folders = {};
    for (const fid of sub.folders) {
        const f = win.folders[fid];
        if (!f) continue;
        const isRootFolder = kind === 'folder' && fid === id;
        const insideSubtree = folderSet.has(f.parentId) || tabSet.has(String(f.parentId));
        folders[fid] = {
            id: fid,
            parentId: isRootFolder || !insideSubtree ? '__ROOT__' : f.parentId,
            index: f.index ?? 0,
            name: f.name || 'Folder',
            icon: f.icon || '',
            color: f.color || '',
            expanded: f.expanded !== false
        };
    }

    const tabs = [];
    for (const tid of sub.tabs) {
        const rec = win.tabs[tid];
        if (!rec) continue;
        const meta = tabMetaById[tid] || {};
        const fav = isLoadableFaviconUrl(meta.favIconUrl) ? meta.favIconUrl : '';
        let favIdx = favicons.indexOf(fav);
        if (favIdx === -1) { favicons.push(fav); favIdx = favicons.length - 1; }
        const insideSubtree = folderSet.has(rec.parentId) || tabSet.has(String(rec.parentId));
        tabs.push({
            id: tid,
            ttid: rec.ttid,
            url: meta.url || 'about:blank',
            title: meta.title || '',
            parentId: insideSubtree ? rec.parentId : '__ROOT__',
            index: rec.index ?? 0,
            expanded: rec.expanded !== false,
            color: rec.color || '',
            cookieStoreId: meta.cookieStoreId || '',
            favIdx
        });
    }

    return {
        entry: {
            format: CONFIG.HIBERNATE_FORMAT,
            version: 1,
            id: generateId('hib_'),
            kind,
            name,
            icon,
            color,
            tabCount: tabs.length,
            folderCount: Object.keys(folders).length,
            createdAt: new Date().toISOString(),
            folders,
            tabs,
            favicons
        },
        tabIds: sub.tabs,
        folderIds: sub.folders
    };
}

export function planHibernatedRestore(entry, targetGroupId) {
    const rawFolders = entry && entry.folders && typeof entry.folders === 'object' ? Object.values(entry.folders) : [];
    const rawTabs = entry && Array.isArray(entry.tabs) ? entry.tabs : [];
    const folderIdMap = new Map();
    for (const f of rawFolders) {
        if (f && f.id) folderIdMap.set(f.id, generateId('f_'));
    }

    const remapParent = (rawParentId) => {
        if (rawParentId === '__ROOT__' || rawParentId === undefined || rawParentId === null || rawParentId === '') {
            return targetGroupId;
        }
        if (folderIdMap.has(rawParentId)) return folderIdMap.get(rawParentId);
        return rawParentId; // likely a saved tab ID, remapped once browser tabs are created
    };

    const folders = rawFolders.map((f) => ({
        id: folderIdMap.get(f.id),
        parentId: remapParent(f.parentId),
        index: f.index ?? 0,
        name: f.name || 'Folder',
        icon: f.icon || '',
        color: f.color || '',
        expanded: f.expanded !== false
    }));

    const tabs = rawTabs.map((t) => ({
        ...t,
        parentId: remapParent(t.parentId)
    }));

    return {
        folders,
        tabs,
        favicons: Array.isArray(entry?.favicons) ? entry.favicons : ['']
    };
}

// Build a deduplicated favicon lookup table and slim tabMeta objects (favIdx only, no raw favIconUrl strings).
export function buildFaviconTable(tabMetaById = {}) {
    const faviconTable = [''];
    const urlToIdx = new Map([['', 0]]);
    const tabMeta = {};

    for (const [id, m] of Object.entries(tabMetaById || {})) {
        if (!m) continue;
        const fav = isCompactFaviconUrl(m.favIconUrl) ? m.favIconUrl : '';
        let favIdx = 0;
        if (fav) {
            const existing = urlToIdx.get(fav);
            if (existing !== undefined) {
                favIdx = existing;
            } else {
                favIdx = faviconTable.length;
                faviconTable.push(fav);
                urlToIdx.set(fav, favIdx);
            }
        }
        tabMeta[id] = {
            id: m.id,
            windowId: m.windowId,
            title: m.title || '',
            url: m.url || '',
            pinned: Boolean(m.pinned),
            active: Boolean(m.active),
            discarded: Boolean(m.discarded),
            audible: Boolean(m.audible),
            muted: Boolean(m.muted),
            cookieStoreId: m.cookieStoreId || '',
            status: m.status || 'complete',
            favIdx
        };
    }

    return { faviconTable, tabMeta };
}
