// TreeTab Voyager — Virtual-Scroll Sidebar View
// Renders ONLY visible rows inside #viewport with 100% delegated event handling.

import { CONFIG, DEFAULT_PREFS, TINT_PALETTE, FOLDER_EMOJIS, isLoadableFaviconUrl, getEffectiveRowHeight } from '../shared/config.js';
import { ICON_SPRITE_SVG } from '../shared/icons.js';
import { resolveLanguage, t } from '../shared/i18n.js';
import { flattenVisibleTree, getSortedChildren } from '../shared/tree-model.js';

const DND_MIME = 'application/x-voyager-nodes';

const ui = {
    windowId: 0,
    port: null,
    snapshot: null,
    lang: 'en',
    rowHeight: CONFIG.ROW_HEIGHT,
    indentPx: CONFIG.INDENT_PX,
    rows: [],
    rendered: new Map(),      // rowKey -> DOM element currently mounted in #spacer
    query: '',
    selected: new Set(),      // "kind:id"
    lastSelectedKey: null,
    dragItems: null,
    dropTarget: null,         // { parentId, insertIndex, indicatorY, mode }
    quickMove: { open: false, tabIds: [], suggested: [], all: [], flat: [], focusIdx: 0 },
    editDialog: null,         // { mode, id, parentId, index, items, icon, color }
    manager: { open: false, tab: 'hibernated' },
    importMode: 'merge',      // 'merge' | 'new'
    pendingScrollTabId: null,
    sharedCloseBtn: null,     // single shared close button moved onto hovered row
    hoveredRowKey: null,
    statusTimer: 0
};

function L(key, vars) {
    return t(ui.lang, key, vars);
}

function applyStaticTranslations() {
    document.documentElement.lang = ui.lang;
    const tb = (act, key) => {
        const el = document.querySelector(`.toolbar button[data-act="${act}"]`);
        if (el) el.title = L(key);
    };
    tb('new-tab', 'tbNewTab');
    tb('toggle-search', 'tbSearch');
    tb('new-folder', 'tbNewFolder');
    tb('new-group', 'tbNewGroup');
    tb('undo-close', 'tbUndoClose');
    tb('unload-inactive', 'tbUnloadInactive');
    tb('backup-now', 'tbBackupNow');
    tb('import-session', 'tbImport');
    tb('open-manager', 'tbManager');
    tb('open-settings', 'tbSettings');

    $('mgr-title').textContent = L('mgrTitle');
    $('mgr-tab-hibernated').textContent = L('mgrTabHibernated');
    $('mgr-tab-sessions').textContent = L('mgrTabSessions');
    $('mgr-save-input').placeholder = L('mgrSavePlaceholder');
    $('mgr-save-btn').textContent = L('mgrSaveBtn');
    $('mgr-manual-heading').textContent = L('mgrManualHeading');
    $('mgr-auto-heading').textContent = L('mgrAutoHeading');

    $('search-input').placeholder = L('searchPlaceholder');
    $('group-rail').setAttribute('aria-label', L('groupsAria'));
    $('quick-move-dialog').setAttribute('aria-label', L('quickMoveAria'));
    $('quick-move-input').placeholder = L('quickMovePlaceholder');
    $('quick-move-hint').textContent = L('quickMoveHint');
    $('edit-icon-btn').title = L('editPickIcon');
    $('edit-name-input').placeholder = L('editNamePlaceholder');
    $('edit-cancel-btn').textContent = L('editCancel');
    $('edit-save-btn').textContent = L('editSave');
}

function applyPrefs(prefs = DEFAULT_PREFS) {
    const p = prefs || DEFAULT_PREFS;
    ui.rowHeight = getEffectiveRowHeight(p);
    ui.indentPx = Number(p.indentPx) || CONFIG.INDENT_PX;
    const root = document.documentElement;
    root.style.setProperty('--row-h', `${ui.rowHeight}px`);
    root.style.setProperty('--tab-font-size', `${Number(p.tabFontSize) || 12}px`);
    root.style.setProperty('--folder-font-size', `${Number(p.folderFontSize) || 12}px`);
    if (p.theme === 'light' || p.theme === 'dark') {
        root.dataset.theme = p.theme;
    } else {
        delete root.dataset.theme;
    }
    root.dataset.dimUnloaded = p.dimUnloadedTabs === false ? 'false' : 'true';
    const rail = $('group-rail');
    if (rail) rail.hidden = p.showGroupRail === false;
    const newGroupBtn = document.querySelector('.toolbar button[data-act="new-group"]');
    if (newGroupBtn) newGroupBtn.hidden = p.showGroupRail === false;
    ui.lang = resolveLanguage(p.language, navigator.language);
    applyStaticTranslations();
}

const $ = (id) => document.getElementById(id);

function send(cmd, data = {}) {
    return browser.runtime.sendMessage({ cmd, windowId: ui.windowId, ...data });
}

function showStatus(text, ms = 2200) {
    const bar = $('status-bar');
    bar.textContent = text;
    bar.hidden = false;
    clearTimeout(ui.statusTimer);
    if (ms > 0) ui.statusTimer = setTimeout(() => { bar.hidden = true; }, ms);
}

function svgIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${name}`);
    svg.appendChild(use);
    return svg;
}

function hexToRgba(hex, alpha = 0.22) {
    if (!hex) return '';
    const h = hex.replace('#', '');
    if (h.length !== 6) return '';
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
}

// ---------- Rendering ----------

function applySnapshot(snapshot) {
    ui.snapshot = snapshot;
    if (snapshot?.prefs) applyPrefs(snapshot.prefs);
    ui.rows = snapshot ? flattenVisibleTree(snapshot.state, snapshot.tabMeta, { groupId: snapshot.activeGroupId, query: ui.query }) : [];
    renderGroups();
    renderPins();
    renderAudioBar();
    renderVirtualRows(true);
    if (ui.pendingScrollTabId !== null) {
        const tid = ui.pendingScrollTabId;
        if (scrollToTab(tid)) ui.pendingScrollTabId = null;
    }
    if (ui.query) {
        $('search-count').textContent = String(ui.rows.length);
    } else {
        $('search-count').textContent = '';
    }
}

function scrollToTab(tabId) {
    const idx = ui.rows.findIndex((r) => r.kind === 'tab' && r.id === Number(tabId));
    if (idx === -1) {
        ui.pendingScrollTabId = Number(tabId);
        return false;
    }
    const viewport = $('viewport');
    const viewH = viewport.clientHeight || 400;
    const targetTop = Math.max(0, idx * ui.rowHeight - Math.floor((viewH - ui.rowHeight) / 2));
    viewport.scrollTop = targetTop;
    renderVirtualRows(false);
    return true;
}

function renderAudioBar() {
    const bar = $('audio-bar');
    if (!bar) return;
    const list = ui.snapshot?.audibleTabs || [];
    bar.textContent = '';
    if (list.length === 0) {
        bar.hidden = true;
        return;
    }
    bar.hidden = false;
    for (const item of list) {
        const pill = document.createElement('div');
        pill.className = 'audio-pill' + (item.muted ? ' muted' : '');
        pill.dataset.audioTabId = String(item.id);
        pill.title = `${L('audioJumpTooltip', { win: item.windowIndex })}\n${item.title}`;

        const ico = document.createElement('span');
        ico.className = 'audio-pill-ico';
        ico.appendChild(svgIcon(item.muted ? 'i-volume-mute' : 'i-volume'));
        pill.appendChild(ico);

        if (item.windowId !== ui.windowId) {
            const winTag = document.createElement('span');
            winTag.className = 'audio-pill-win';
            winTag.textContent = L('audioWinBadge', { win: item.windowIndex });
            pill.appendChild(winTag);
        }

        const title = document.createElement('span');
        title.className = 'audio-pill-title';
        title.textContent = item.title;
        pill.appendChild(title);

        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'audio-pill-mute';
        muteBtn.dataset.audioMute = String(item.id);
        muteBtn.title = item.muted ? L('audioUnmuteTooltip') : L('audioMuteTooltip');
        muteBtn.appendChild(svgIcon(item.muted ? 'i-volume' : 'i-volume-mute'));
        pill.appendChild(muteBtn);

        if (item.muted) {
            const dismissBtn = document.createElement('button');
            dismissBtn.type = 'button';
            dismissBtn.className = 'audio-pill-dismiss';
            dismissBtn.dataset.audioDismiss = String(item.id);
            dismissBtn.title = L('audioDismissTooltip');
            dismissBtn.appendChild(svgIcon('i-close'));
            pill.appendChild(dismissBtn);
        }

        bar.appendChild(pill);
    }
}

function renderGroups() {
    const rail = $('group-rail');
    rail.textContent = '';
    if (!ui.snapshot) return;
    const { groups, groupCounts, activeGroupId } = ui.snapshot;
    for (const g of groups) {
        const btn = document.createElement('button');
        btn.className = 'group-btn' + (g.id === activeGroupId ? ' active' : '');
        btn.dataset.groupId = g.id;
        btn.textContent = `${g.name} (${groupCounts[g.id] || 0})`;
        if (g.color) btn.style.boxShadow = `inset -2px 0 0 ${g.color}`;
        rail.appendChild(btn);
    }
}

function getTabFavicon(meta) {
    if (!meta) return '';
    if (meta.favIdx && ui.snapshot?.faviconTable?.[meta.favIdx]) {
        return ui.snapshot.faviconTable[meta.favIdx];
    }
    return isLoadableFaviconUrl(meta.favIconUrl) ? meta.favIconUrl : '';
}

function getSharedCloseBtn() {
    if (!ui.sharedCloseBtn) {
        const btn = document.createElement('button');
        btn.className = 'row-close';
        btn.dataset.act = 'close';
        btn.appendChild(svgIcon('i-close'));
        ui.sharedCloseBtn = btn;
    }
    return ui.sharedCloseBtn;
}

function renderPins() {
    const strip = $('pin-strip');
    strip.textContent = '';
    if (!ui.snapshot) { strip.hidden = true; return; }
    const pins = getSortedChildren(ui.snapshot.state, 'pin_list').filter((c) => c.kind === 'tab');
    if (pins.length === 0) { strip.hidden = true; return; }
    strip.hidden = false;
    for (const p of pins) {
        const meta = ui.snapshot.tabMeta[p.id];
        if (!meta) continue;
        const el = document.createElement('div');
        el.className = 'pin-item' + (meta.active ? ' active' : '') + (meta.discarded ? ' discarded' : '');
        el.dataset.tabId = String(p.id);
        el.title = meta.title || meta.url || L('pinnedTabFallback');
        const fav = getTabFavicon(meta);
        if (fav) {
            const img = document.createElement('img');
            img.src = fav;
            img.alt = '';
            img.decoding = 'async';
            img.addEventListener('error', () => { img.replaceWith(svgIcon('i-globe')); }, { once: true });
            el.appendChild(img);
        } else {
            el.appendChild(svgIcon('i-globe'));
        }
        strip.appendChild(el);
    }
}

function updateRowElement(el, row, index) {
    const key = `${row.kind}:${row.id}`;
    const isActive = row.kind === 'tab' && Boolean(row.meta?.active);
    const isDiscarded = row.kind === 'tab' && Boolean(row.meta?.discarded);
    const isAudible = row.kind === 'tab' && !isDiscarded && Boolean(row.meta?.audible && !row.meta?.muted);
    const isMuted = row.kind === 'tab' && !isDiscarded && Boolean(row.meta?.muted);
    const isSelected = ui.selected.has(key);
    const fav = row.kind === 'tab' ? getTabFavicon(row.meta) : '';
    const favKey = row.kind === 'tab' ? (row.meta?.favIdx || (fav ? 1 : 0)) : 0;
    const containerId = row.kind === 'tab' ? (row.meta?.cookieStoreId || '') : '';
    const showCounts = ui.snapshot.prefs.showChildCounts ? 1 : 0;
    const sig = `${key}|${row.depth}|${row.hasChildren ? 1 : 0}|${row.expanded ? 1 : 0}|${row.childCount}|${row.hasAudibleDescendant ? 1 : 0}|${row.color}|${row.icon}|${isActive ? 1 : 0}|${isSelected ? 1 : 0}|${isDiscarded ? 1 : 0}|${isAudible ? 1 : 0}|${isMuted ? 1 : 0}|${favKey}|${containerId}|${ui.indentPx}|${ui.rowHeight}|${showCounts}|${row.name}`;

    // Fast path: skip DOM rebuild when only scroll position or unrelated rows changed
    if (el.dataset.sig === sig) {
        if (el.dataset.index !== String(index)) {
            el.dataset.index = String(index);
            el.style.transform = `translateY(${index * ui.rowHeight}px)`;
        }
        return;
    }

    const hadCloseBtn = Boolean(ui.sharedCloseBtn && ui.sharedCloseBtn.parentNode === el);
    if (hadCloseBtn) ui.sharedCloseBtn.remove();

    el.dataset.sig = sig;
    el.dataset.rowKey = key;
    el.dataset.kind = row.kind;
    el.dataset.id = String(row.id);
    el.dataset.index = String(index);
    el.draggable = true;

    el.className = 'row'
        + (row.kind === 'folder' ? ' folder' : '')
        + (isActive ? ' active' : '')
        + (isSelected ? ' selected' : '')
        + (isDiscarded ? ' discarded' : '')
        + (isAudible ? ' audible' : '');
    el.style.transform = `translateY(${index * ui.rowHeight}px)`;
    el.style.boxShadow = row.color ? `inset 0 0 0 999px ${hexToRgba(row.color, 0.22)}` : '';
    el.title = row.kind === 'tab'
        ? `${row.meta?.title || ''}\n${row.meta?.url || ''}`.trim()
        : `${row.name} (${row.childCount})`;

    el.textContent = '';

    // Container colour stripe (Firefox Multi-Account Containers)
    if (containerId) {
        const c = ui.snapshot.containers[containerId];
        if (c && c.colorCode) {
            const stripe = document.createElement('span');
            stripe.className = 'container-stripe';
            stripe.setAttribute('aria-hidden', 'true');
            stripe.style.backgroundColor = c.colorCode;
            el.appendChild(stripe);
        }
    }

    // Shift the whole framed card right per nesting depth (no inner spacer box)
    const visDepth = Math.min(row.depth, CONFIG.MAX_VISUAL_DEPTH);
    const indentPx = visDepth * ui.indentPx;
    el.style.left = `${2 + indentPx}px`;
    el.style.width = `calc(100% - ${4 + indentPx}px)`;
    el.style.paddingLeft = '4px';

    // Expand chevron ONLY when node has children (pure CSS mask, zero SVG DOM clones)
    if (row.hasChildren) {
        const chev = document.createElement('span');
        chev.className = 'row-chev' + (row.expanded ? ' expanded' : '');
        chev.dataset.act = 'expand';
        chev.setAttribute('aria-hidden', 'true');
        el.appendChild(chev);
    }

    // Icon / favicon (pure CSS mask fallback, zero SVG DOM clones)
    const iconWrap = document.createElement('span');
    iconWrap.className = 'row-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    if (row.kind === 'folder') {
        if (row.icon) {
            iconWrap.textContent = row.icon;
        } else {
            iconWrap.className = 'row-icon folder-mask' + (row.expanded ? ' expanded' : '');
        }
    } else if (fav) {
        const img = document.createElement('img');
        img.src = fav;
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => {
            img.remove();
            iconWrap.className = 'row-icon globe';
        }, { once: true });
        iconWrap.appendChild(img);
    } else {
        iconWrap.className = 'row-icon globe';
    }
    el.appendChild(iconWrap);

    // Title
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = row.name;
    el.appendChild(title);

    // Right-aligned child count badge — never collides with emoji or favicon!
    if (showCounts && row.childCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'row-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = String(row.childCount);
        el.appendChild(badge);
    }

    // Speaker badge on collapsed folders/parents containing a playing tab
    if (row.hasAudibleDescendant && !row.expanded) {
        const aud = document.createElement('span');
        aud.className = 'row-audible-dot';
        aud.setAttribute('aria-hidden', 'true');
        aud.title = L('rowAudibleInside');
        aud.appendChild(svgIcon('i-volume'));
        el.appendChild(aud);
    }

    // Audio / mute control (only when relevant)
    if (row.kind === 'tab' && !isDiscarded && (isAudible || isMuted)) {
        const mediaBtn = document.createElement('button');
        mediaBtn.className = 'row-media';
        mediaBtn.dataset.act = 'mute';
        mediaBtn.title = isMuted ? L('rowUnmute') : L('rowMute');
        mediaBtn.appendChild(svgIcon(isMuted ? 'i-volume-mute' : 'i-volume'));
        el.appendChild(mediaBtn);
    }

    // Re-attach the single shared close button if this row is currently hovered
    if (hadCloseBtn || ui.hoveredRowKey === key) {
        const btn = getSharedCloseBtn();
        btn.title = row.kind === 'folder' ? L('rowDeleteFolder') : L('rowCloseTab');
        el.appendChild(btn);
    }
}

function renderVirtualRows(forceRefresh = false) {
    const viewport = $('viewport');
    const spacer = $('spacer');
    const total = ui.rows.length;
    spacer.style.height = `${total * ui.rowHeight + CONFIG.BOTTOM_EMPTY_SPACE_PX}px`;

    const viewH = viewport.clientHeight || 600;
    const scrollTop = viewport.scrollTop;
    const start = Math.max(0, Math.floor(scrollTop / ui.rowHeight) - CONFIG.VIRTUAL_OVERSCAN);
    const end = Math.min(total, Math.ceil((scrollTop + viewH) / ui.rowHeight) + CONFIG.VIRTUAL_OVERSCAN);

    const needed = new Set();
    for (let i = start; i < end; i++) {
        const row = ui.rows[i];
        needed.add(`${row.kind}:${row.id}`);
    }

    // Recycle/remove out-of-viewport rows
    for (const [key, el] of ui.rendered.entries()) {
        if (!needed.has(key)) {
            el.remove();
            ui.rendered.delete(key);
        }
    }

    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
        const row = ui.rows[i];
        const key = `${row.kind}:${row.id}`;
        let el = ui.rendered.get(key);
        if (!el) {
            el = document.createElement('div');
            updateRowElement(el, row, i);
            ui.rendered.set(key, el);
            frag.appendChild(el);
        } else if (forceRefresh || el.dataset.index !== String(i)) {
            updateRowElement(el, row, i);
        }
    }
    if (frag.childNodes.length > 0) spacer.appendChild(frag);
}

// ---------- Selection helpers ----------

function selectedItems(fallbackRow) {
    if (fallbackRow && ui.selected.has(`${fallbackRow.kind}:${fallbackRow.id}`)) {
        return [...ui.selected].map((k) => {
            const [kind, rawId] = k.split(':');
            return { kind, id: kind === 'tab' ? Number(rawId) : rawId };
        });
    }
    if (fallbackRow) return [{ kind: fallbackRow.kind, id: fallbackRow.kind === 'tab' ? Number(fallbackRow.id) : fallbackRow.id }];
    return [];
}

function getRowByElement(el) {
    const rowEl = el?.closest?.('.row');
    if (!rowEl) return null;
    const idx = Number(rowEl.dataset.index);
    return ui.rows[idx] || null;
}

// ---------- Context Menu (Shift+Right-Click opens native Firefox tab menu!) ----------

function hideContextMenu() {
    $('context-menu').hidden = true;
}

function showImportMenu(anchorEl) {
    const menu = $('context-menu');
    menu.textContent = '';

    const addOption = (label, icon, mode) => {
        const li = document.createElement('li');
        li.className = 'ctx-item';
        li.appendChild(svgIcon(icon));
        const span = document.createElement('span');
        span.textContent = label;
        li.appendChild(span);
        li.addEventListener('click', () => {
            hideContextMenu();
            ui.importMode = mode;
            $('import-file-input').click();
        });
        menu.appendChild(li);
    };

    addOption(L('importMerge'), 'i-folder', 'merge');
    addOption(L('importNewWindows'), 'i-detach', 'new');

    menu.hidden = false;
    const r = anchorEl.getBoundingClientRect();
    const mr = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - mr.width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(r.bottom + 2, window.innerHeight - mr.height - 4))}px`;
}

function getInPlaceFolderTarget() {
    const st = ui.snapshot?.state;
    if (!st) return { parentId: undefined, index: 0 };
    const gid = ui.snapshot.activeGroupId;
    const activeTab = Object.values(ui.snapshot.tabMeta || {}).find((m) => m.active);
    if (activeTab && st.tabs[activeTab.id] && st.tabs[activeTab.id].parentId !== 'pin_list') {
        const rec = st.tabs[activeTab.id];
        return { parentId: rec.parentId, index: (rec.index ?? 0) + 1 };
    }
    return { parentId: gid, index: getSortedChildren(st, gid).length };
}

function showContextMenu(x, y, row, groupId = null) {
    const menu = $('context-menu');
    menu.textContent = '';

    const addItem = (label, icon, onClick, danger = false) => {
        const li = document.createElement('li');
        li.className = 'ctx-item' + (danger ? ' danger' : '');
        if (icon) li.appendChild(svgIcon(icon));
        const span = document.createElement('span');
        span.textContent = label;
        li.appendChild(span);
        li.addEventListener('click', () => { hideContextMenu(); onClick(); });
        menu.appendChild(li);
    };
    const addSep = () => {
        const li = document.createElement('li');
        li.className = 'ctx-sep';
        menu.appendChild(li);
    };
    const addColors = (onPick) => {
        const li = document.createElement('li');
        li.className = 'ctx-colors';
        const none = document.createElement('span');
        none.className = 'ctx-swatch none';
        none.title = L('ctxClearColor');
        none.addEventListener('click', () => { hideContextMenu(); onPick(''); });
        li.appendChild(none);
        for (const hex of TINT_PALETTE) {
            const sw = document.createElement('span');
            sw.className = 'ctx-swatch';
            sw.style.backgroundColor = hex;
            sw.addEventListener('click', () => { hideContextMenu(); onPick(hex); });
            li.appendChild(sw);
        }
        menu.appendChild(li);
    };

    const st = ui.snapshot?.state;
    const activeGroupId = ui.snapshot?.activeGroupId;

    if (groupId) {
        const g = ui.snapshot?.groups.find((x) => x.id === groupId);
        if (g) {
            addColors((hex) => send('update_group', { groupId: g.id, patch: { color: hex } }));
            addSep();
        }
        addItem(L('ctxNewTab'), 'i-plus', () => send('new_tab', { parentId: groupId }));
        addItem(L('ctxNewFolder'), 'i-folder', () => {
            const idx = st ? getSortedChildren(st, groupId).length : 0;
            openEditDialog({ mode: 'create-folder', parentId: groupId, index: idx });
        });
        if (g) {
            addItem(L('ctxEditGroup'), 'i-edit', () => openEditDialog({ mode: 'edit-group', id: g.id, name: g.name, color: g.color }));
            addItem(L('ctxUnloadGroup'), 'i-unload', () => send('unload_subtree', { kind: 'group', id: g.id }));
            addItem(L('ctxHibernateGroup'), 'i-archive', async () => {
                const res = await send('hibernate_branch', { kind: 'group', id: g.id });
                if (res?.ok && res.entry) showStatus(L('statusHibernated', { name: res.entry.name, count: res.entry.tabCount }));
            });
            if (ui.snapshot.groups.length > 1) {
                addSep();
                addItem(L('ctxDeleteGroup'), 'i-trash', () => send('delete_group', { groupId: g.id }), true);
            }
        }
    } else if (row?.kind === 'tab') {
        const items = selectedItems(row);
        const tabIds = items.filter((i) => i.kind === 'tab').map((i) => i.id);
        const tabRec = st?.tabs[row.id];
        const isPinned = Boolean(row.meta?.pinned || tabRec?.parentId === 'pin_list');
        const targetParent = tabRec && !isPinned ? tabRec.parentId : activeGroupId;
        const afterIdx = tabRec && !isPinned ? (tabRec.index ?? 0) + 1 : 0;

        addColors((hex) => tabIds.forEach((id) => send('set_tab_color', { tabId: id, color: hex })));
        addSep();
        addItem(L('ctxNewTabAfter'), 'i-plus', () => send('new_tab', { parentId: targetParent, insertIndex: afterIdx }));
        addItem(L('ctxNewChildTab'), 'i-plus', () => send('new_tab', { openerTabId: row.id, parentId: row.id }));
        addItem(L('ctxNewFolderHere'), 'i-folder', () => openEditDialog({ mode: 'create-folder', parentId: targetParent, index: afterIdx }));
        if (items.length > 1) {
            addItem(L('ctxWrapInFolder'), 'i-folder', () => openEditDialog({
                mode: 'wrap-folder',
                parentId: targetParent,
                index: tabRec && !isPinned ? (tabRec.index ?? 0) : 0,
                items
            }));
        }
        addItem(L('ctxMoveToFolder'), 'i-move', () => openQuickMove(tabIds));
        addSep();
        addItem(isPinned ? L('ctxUnpin') : L('ctxPin'), 'i-pin', () => send('pin_tabs', { tabIds, pinned: !isPinned }));
        addItem(L('ctxDuplicate'), 'i-plus', () => send('duplicate_tab', { tabId: row.id }));
        addItem(L('ctxReload'), 'i-reload', () => send('reload_tabs', { tabIds }));
        addItem(L('ctxUnloadTab'), 'i-unload', () => send('discard_tabs', { tabIds }));
        if (row.hasChildren) {
            addItem(L('ctxUnloadSubtree'), 'i-unload', () => send('unload_subtree', { kind: 'tab', id: row.id }));
        }
        addItem(row.meta?.muted ? L('ctxUnmute') : L('ctxMute'), row.meta?.muted ? 'i-volume' : 'i-volume-mute', () => send('toggle_mute', { tabId: row.id }));
        if (row.hasChildren) {
            addItem(row.meta?.muted ? L('ctxUnmuteSubtree') : L('ctxMuteSubtree'), row.meta?.muted ? 'i-volume' : 'i-volume-mute', () => send('mute_subtree', { kind: 'tab', id: row.id, muted: !row.meta?.muted }));
        }
        addSep();
        if (row.hasChildren) {
            addItem(row.expanded ? L('ctxCollapseSubtree') : L('ctxExpandSubtree'), row.expanded ? 'i-collapse' : 'i-expand', () => send('expand_collapse_subtree', { kind: 'tab', id: row.id, expanded: !row.expanded }));
        }
        addItem(L('ctxExpandAll'), 'i-expand', () => send('expand_collapse_all', { groupId: activeGroupId, expanded: true }));
        addItem(L('ctxCollapseAll'), 'i-collapse', () => send('expand_collapse_all', { groupId: activeGroupId, expanded: false }));
        addItem(L('ctxDetach'), 'i-detach', () => send('detach_nodes', { items }));
        addItem(L('ctxReopenClosed'), 'i-undo', () => send('undo_close_tab'));
        addSep();
        addItem(L('ctxCloseTabs'), 'i-close', () => send('close_tabs', { tabIds }), true);
        if (row.hasChildren) {
            addItem(L('ctxCloseSubtree'), 'i-trash', () => send('close_subtree', { kind: 'tab', id: row.id }), true);
        }
        addItem(L('ctxCloseOthers'), 'i-close', () => send('close_other_tabs', { keepTabIds: tabIds }), true);
    } else if (row?.kind === 'folder') {
        const folderRec = st?.folders[row.id];
        addColors((hex) => send('update_folder', { folderId: row.id, patch: { color: hex } }));
        addSep();
        addItem(L('ctxNewTabInFolder'), 'i-plus', () => send('new_tab', { parentId: row.id }));
        addItem(L('ctxNewSubfolder'), 'i-folder', () => openEditDialog({ mode: 'create-folder', parentId: row.id, index: 0 }));
        addItem(L('ctxNewFolderAfter'), 'i-folder', () => openEditDialog({
            mode: 'create-folder',
            parentId: folderRec ? folderRec.parentId : activeGroupId,
            index: folderRec ? (folderRec.index ?? 0) + 1 : 0
        }));
        addItem(L('ctxEditFolder'), 'i-edit', () => openEditDialog({ mode: 'edit-folder', id: row.id, name: row.name, icon: row.icon, color: row.color }));
        addSep();
        addItem(row.expanded ? L('ctxCollapseFolder') : L('ctxExpandFolder'), row.expanded ? 'i-collapse' : 'i-expand', () => send('toggle_expand', { kind: 'folder', id: row.id }));
        addItem(L('ctxExpandAll'), 'i-expand', () => send('expand_collapse_all', { groupId: activeGroupId, expanded: true }));
        addItem(L('ctxCollapseAll'), 'i-collapse', () => send('expand_collapse_all', { groupId: activeGroupId, expanded: false }));
        addSep();
        addItem(L('ctxUnloadFolder'), 'i-unload', () => send('unload_subtree', { kind: 'folder', id: row.id }));
        addItem(L('ctxHibernateFolder'), 'i-archive', async () => {
            const res = await send('hibernate_branch', { kind: 'folder', id: row.id });
            if (res?.ok && res.entry) showStatus(L('statusHibernated', { name: res.entry.name, count: res.entry.tabCount }));
        });
        addItem(L('ctxMuteFolder'), 'i-volume-mute', () => send('mute_subtree', { kind: 'folder', id: row.id }));
        addItem(L('ctxDetachFolder'), 'i-detach', () => send('detach_nodes', { items: [{ kind: 'folder', id: row.id }] }));
        addSep();
        addItem(L('ctxDeleteFolderKeep'), 'i-trash', () => send('delete_folder', { folderId: row.id }), true);
        addItem(L('ctxCloseFolderTabs'), 'i-trash', () => send('close_subtree', { kind: 'folder', id: row.id }), true);
    }

    menu.hidden = false;
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 4))}px`;
}

// ---------- Quick-Move Folder Picker (zero-AI offline suggestions) ----------

async function openQuickMove(tabIds) {
    if (!tabIds || tabIds.length === 0) return;
    const res = await send('suggest_folders', { tabId: tabIds[0] });
    if (!res?.ok) return;
    ui.quickMove = {
        open: true,
        tabIds,
        suggested: res.suggested || [],
        all: res.all || [],
        flat: [],
        focusIdx: 0
    };
    const input = $('quick-move-input');
    input.value = '';
    $('quick-move-modal').hidden = false;
    renderQuickMoveList('');
    input.focus();
}

function closeQuickMove() {
    ui.quickMove.open = false;
    $('quick-move-modal').hidden = true;
}

function renderQuickMoveList(filter) {
    const listEl = $('quick-move-list');
    listEl.textContent = '';
    const needle = filter.trim().toLowerCase();
    const flat = [];

    const appendSection = (label, items, isSuggested) => {
        if (items.length === 0) return;
        const head = document.createElement('div');
        head.className = 'quick-section';
        head.textContent = label;
        listEl.appendChild(head);
        for (const f of items) {
            const idx = flat.length;
            flat.push(f);
            const row = document.createElement('div');
            row.className = 'quick-item' + (idx === ui.quickMove.focusIdx ? ' focused' : '');
            row.dataset.qidx = String(idx);

            const ico = document.createElement('span');
            ico.className = 'row-icon';
            if (f.folderIcon) ico.textContent = f.folderIcon;
            else ico.appendChild(svgIcon('i-folder'));
            row.appendChild(ico);

            const text = document.createElement('div');
            text.className = 'quick-item-text';
            const nm = document.createElement('div');
            nm.className = 'quick-item-name';
            nm.textContent = f.folderName;
            const path = document.createElement('div');
            path.className = 'quick-item-path';
            path.textContent = L('quickMovePath', { win: f.windowIndex, group: f.groupName, count: f.tabCount });
            text.appendChild(nm);
            text.appendChild(path);
            row.appendChild(text);

            if (isSuggested && f.reason) {
                const tag = document.createElement('span');
                tag.className = 'quick-reason';
                tag.textContent = f.reason;
                row.appendChild(tag);
            }
            listEl.appendChild(row);
        }
    };

    if (!needle) {
        appendSection(L('quickMoveSuggested'), ui.quickMove.suggested, true);
        const sugKeys = new Set(ui.quickMove.suggested.map((s) => s.key));
        const rest = ui.quickMove.all
            .filter((f) => !sugKeys.has(f.key))
            .sort((a, b) => a.windowIndex - b.windowIndex || a.folderName.localeCompare(b.folderName));
        appendSection(L('quickMoveAllFolders'), rest, false);
    } else {
        const matches = ui.quickMove.all.filter((f) =>
            `${f.folderName} ${f.groupName} win ${f.windowIndex}`.toLowerCase().includes(needle)
        );
        appendSection(L('quickMoveMatches', { count: matches.length }), matches, false);
    }

    if (flat.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'quick-section';
        empty.textContent = L('quickMoveEmpty');
        listEl.appendChild(empty);
    }
    ui.quickMove.flat = flat;
    if (ui.quickMove.focusIdx >= flat.length) ui.quickMove.focusIdx = 0;
}

async function commitQuickMove(folder) {
    if (!folder) return;
    const tabIds = ui.quickMove.tabIds;
    closeQuickMove();
    await send('move_nodes', {
        sourceWindowId: ui.windowId,
        targetWindowId: folder.windowId,
        items: tabIds.map((id) => ({ kind: 'tab', id })),
        targetParentId: folder.folderId,
        recordMru: true
    });
    showStatus(L('quickMoveMoved', { count: tabIds.length, name: folder.folderName }));
}

// ---------- Session & Hibernation Manager Drawer ----------

function formatShortDate(iso) {
    if (!iso) return '';
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
        return iso;
    }
}

async function openManager(tab) {
    ui.manager.open = true;
    if (tab) ui.manager.tab = tab;
    $('manager-modal').hidden = false;
    switchManagerTab(ui.manager.tab);
    await refreshManagerData();
}

function closeManager() {
    ui.manager.open = false;
    $('manager-modal').hidden = true;
}

function switchManagerTab(tab) {
    ui.manager.tab = tab === 'sessions' ? 'sessions' : 'hibernated';
    $('mgr-tab-hibernated').classList.toggle('active', ui.manager.tab === 'hibernated');
    $('mgr-tab-sessions').classList.toggle('active', ui.manager.tab === 'sessions');
    $('mgr-panel-hibernated').hidden = ui.manager.tab !== 'hibernated';
    $('mgr-panel-sessions').hidden = ui.manager.tab !== 'sessions';
}

function makeMgrBtn(icon, title, cls, dataset) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mgr-act-btn' + (cls ? ' ' + cls : '');
    btn.title = title;
    for (const [k, v] of Object.entries(dataset)) btn.dataset[k] = String(v);
    btn.appendChild(svgIcon(icon));
    return btn;
}

async function refreshManagerData() {
    const res = await send('get_manager_data').catch(() => null);
    if (!res?.ok) return;

    const hibList = $('mgr-list-hibernated');
    hibList.textContent = '';
    if (!res.hibernated.length) {
        const empty = document.createElement('div');
        empty.className = 'mgr-empty';
        empty.textContent = L('mgrEmptyHib');
        hibList.appendChild(empty);
    } else {
        for (const h of res.hibernated) {
            const row = document.createElement('div');
            row.className = 'mgr-item';
            const ico = document.createElement('span');
            ico.className = 'row-icon';
            ico.textContent = h.icon || '📦';
            row.appendChild(ico);

            const txt = document.createElement('div');
            txt.className = 'mgr-item-text';
            const nm = document.createElement('div');
            nm.className = 'mgr-item-name';
            nm.textContent = h.name;
            const meta = document.createElement('div');
            meta.className = 'mgr-item-meta';
            meta.textContent = `${L('mgrMetaBranch', { tabs: h.tabCount, folders: h.folderCount })}${h.createdAt ? ' · ' + formatShortDate(h.createdAt) : ''}`;
            txt.appendChild(nm);
            txt.appendChild(meta);
            row.appendChild(txt);

            const acts = document.createElement('div');
            acts.className = 'mgr-item-actions';
            acts.appendChild(makeMgrBtn('i-undo', L('mgrRestore'), 'accent', { mgrAct: 'restore-hib', id: h.id }));
            acts.appendChild(makeMgrBtn('i-export', L('mgrExport'), '', { mgrAct: 'export-hib', id: h.id }));
            acts.appendChild(makeMgrBtn('i-trash', L('mgrDelete'), 'danger', { mgrAct: 'delete-hib', id: h.id }));
            row.appendChild(acts);
            hibList.appendChild(row);
        }
    }

    const renderSessionList = (containerId, items, source, emptyKey) => {
        const container = $(containerId);
        container.textContent = '';
        if (!items.length) {
            const empty = document.createElement('div');
            empty.className = 'mgr-empty';
            empty.textContent = L(emptyKey);
            container.appendChild(empty);
            return;
        }
        for (const s of items) {
            const row = document.createElement('div');
            row.className = 'mgr-item';
            const txt = document.createElement('div');
            txt.className = 'mgr-item-text';
            const nm = document.createElement('div');
            nm.className = 'mgr-item-name';
            nm.textContent = s.name;
            const meta = document.createElement('div');
            meta.className = 'mgr-item-meta';
            meta.textContent = `${L('mgrMetaSession', { wins: s.windowCount, tabs: s.tabCount })}${s.createdAt ? ' · ' + formatShortDate(s.createdAt) : ''}`;
            txt.appendChild(nm);
            txt.appendChild(meta);
            row.appendChild(txt);

            const acts = document.createElement('div');
            acts.className = 'mgr-item-actions';
            const idData = source === 'auto' ? { source, index: s.index } : { source, id: s.id };
            acts.appendChild(makeMgrBtn('i-folder', L('mgrMerge'), 'accent', { mgrAct: 'merge-ses', ...idData }));
            acts.appendChild(makeMgrBtn('i-detach', L('mgrOpenNew'), '', { mgrAct: 'open-ses', ...idData }));
            acts.appendChild(makeMgrBtn('i-export', L('mgrExport'), '', { mgrAct: 'export-ses', ...idData }));
            acts.appendChild(makeMgrBtn('i-trash', L('mgrDelete'), 'danger', { mgrAct: 'delete-ses', ...idData }));
            row.appendChild(acts);
            container.appendChild(row);
        }
    };

    renderSessionList('mgr-list-manual', res.manualSessions, 'manual', 'mgrEmptyManual');
    renderSessionList('mgr-list-auto', res.autosaves, 'auto', 'mgrEmptyAuto');
}

// ---------- Folder / Group Edit Dialog ----------

function openEditDialog(cfg) {
    ui.editDialog = {
        mode: cfg.mode,
        id: cfg.id || null,
        parentId: cfg.parentId || ui.snapshot?.activeGroupId,
        index: typeof cfg.index === 'number' ? cfg.index : undefined,
        items: cfg.items || null,
        icon: cfg.icon || '',
        color: cfg.color || ''
    };
    const isFolder = cfg.mode.includes('folder');
    $('edit-modal-title').textContent = cfg.mode === 'create-folder' ? L('editNewFolder')
        : cfg.mode === 'wrap-folder' ? L('editWrapFolder')
        : cfg.mode === 'edit-folder' ? L('editEditFolder')
        : cfg.mode === 'create-group' ? L('editNewGroup') : L('editEditGroup');
    $('edit-icon-btn').hidden = !isFolder;
    $('edit-icon-btn').textContent = ui.editDialog.icon || '📁';
    $('edit-emoji-grid').hidden = true;
    $('edit-name-input').value = cfg.name || '';

    const colorRow = $('edit-color-row');
    colorRow.textContent = '';
    const clearSw = document.createElement('span');
    clearSw.className = 'ctx-swatch none';
    clearSw.addEventListener('click', () => { ui.editDialog.color = ''; highlightEditColor(); });
    colorRow.appendChild(clearSw);
    for (const hex of TINT_PALETTE) {
        const sw = document.createElement('span');
        sw.className = 'ctx-swatch';
        sw.dataset.hex = hex;
        sw.style.backgroundColor = hex;
        sw.addEventListener('click', () => { ui.editDialog.color = hex; highlightEditColor(); });
        colorRow.appendChild(sw);
    }
    highlightEditColor();

    $('edit-modal').hidden = false;
    $('edit-name-input').focus();
    $('edit-name-input').select();
}

function highlightEditColor() {
    for (const sw of $('edit-color-row').querySelectorAll('.ctx-swatch')) {
        const active = (sw.dataset.hex || '') === (ui.editDialog?.color || '');
        sw.style.outline = active ? '2px solid var(--accent)' : '';
        sw.style.outlineOffset = active ? '1px' : '';
    }
}

async function saveEditDialog() {
    const d = ui.editDialog;
    if (!d) return;
    const name = $('edit-name-input').value.trim();
    $('edit-modal').hidden = true;
    ui.editDialog = null;
    if (d.mode === 'create-folder') {
        await send('create_folder', { parentId: d.parentId, index: d.index, name: name || L('defaultFolderName'), icon: d.icon, color: d.color });
    } else if (d.mode === 'wrap-folder') {
        await send('wrap_in_folder', { parentId: d.parentId, index: d.index, items: d.items, name: name || L('defaultFolderName'), icon: d.icon, color: d.color });
        ui.selected.clear();
    } else if (d.mode === 'edit-folder') {
        await send('update_folder', { folderId: d.id, patch: { name, icon: d.icon, color: d.color } });
    } else if (d.mode === 'create-group') {
        await send('create_group', { name: name || L('defaultGroupName'), color: d.color });
    } else if (d.mode === 'edit-group') {
        await send('update_group', { groupId: d.id, patch: { name, color: d.color } });
    }
}

// ---------- Events (100% delegated!) ----------

function bindEvents() {
    // Toolbar
    document.querySelector('.toolbar').addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'new-tab') send('new_tab', { parentId: ui.snapshot?.activeGroupId });
        else if (act === 'toggle-search') {
            const bar = $('search-bar');
            bar.hidden = !bar.hidden;
            btn.classList.toggle('active', !bar.hidden);
            if (!bar.hidden) $('search-input').focus();
            else { $('search-input').value = ''; ui.query = ''; applySnapshot(ui.snapshot); }
        } else if (act === 'new-folder') {
            const target = getInPlaceFolderTarget();
            openEditDialog({ mode: 'create-folder', parentId: target.parentId, index: target.index });
        } else if (act === 'new-group') {
            openEditDialog({ mode: 'create-group' });
        } else if (act === 'undo-close') {
            send('undo_close_tab');
        } else if (act === 'unload-inactive') {
            const ids = ui.rows.filter((r) => r.kind === 'tab' && !r.meta?.active && !r.meta?.discarded).map((r) => r.id);
            if (ids.length > 0) { await send('discard_tabs', { tabIds: ids }); showStatus(L('statusUnloaded', { count: ids.length })); }
        } else if (act === 'backup-now') {
            const res = await send('backup_now');
            showStatus(res?.ok && res.windows ? L('statusBackupSaved', { count: res.windows }) : L('statusBackupEmpty'));
        } else if (act === 'import-session') {
            showImportMenu(btn);
        } else if (act === 'open-manager') {
            openManager();
        } else if (act === 'open-settings') {
            browser.runtime.openOptionsPage();
        }
    });

    $('import-file-input').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            if (ui.importMode === 'merge') {
                const res = await send('import_merge_session', { data: parsed });
                showStatus(
                    res?.ok
                        ? L('statusSessionApplied', { windows: res.matchedWindows, tabs: res.matchedTabs, folders: res.foldersRestored })
                        : L('statusImportFailed', { error: res?.error }),
                    4500
                );
            } else {
                const res = await send('import_session', { data: parsed });
                showStatus(res?.ok ? L('statusSessionImported', { count: res.windowsCreated }) : L('statusImportFailed', { error: res?.error }), 4000);
            }
        } catch (err) {
            showStatus(L('statusInvalidJson', { error: err.message }), 4000);
        }
    });

    // Search
    $('search-input').addEventListener('input', (e) => {
        ui.query = e.target.value;
        $('viewport').scrollTop = 0;
        applySnapshot(ui.snapshot);
    });

    // Group rail
    $('group-rail').addEventListener('click', (e) => {
        const btn = e.target.closest('.group-btn');
        if (btn) send('set_active_group', { groupId: btn.dataset.groupId });
    });
    $('group-rail').addEventListener('dblclick', (e) => {
        if (!ui.snapshot?.state) return;
        const btn = e.target.closest('.group-btn');
        const gid = btn ? btn.dataset.groupId : ui.snapshot.activeGroupId;
        send('new_tab', { parentId: gid, insertIndex: getSortedChildren(ui.snapshot.state, gid).length });
    });
    $('group-rail').addEventListener('contextmenu', (e) => {
        const btn = e.target.closest('.group-btn');
        if (!btn) return;
        e.preventDefault();
        showContextMenu(e.clientX, e.clientY, null, btn.dataset.groupId);
    });

    // Pin strip
    $('pin-strip').addEventListener('click', (e) => {
        const el = e.target.closest('.pin-item');
        if (el) send('activate_tab', { tabId: Number(el.dataset.tabId) });
    });
    $('pin-strip').addEventListener('dblclick', () => {
        if (!ui.snapshot?.state) return;
        const gid = ui.snapshot.activeGroupId;
        send('new_tab', { parentId: gid, insertIndex: getSortedChildren(ui.snapshot.state, gid).length });
    });

    // Cross-window audio bar
    $('audio-bar').addEventListener('click', (e) => {
        const dismissBtn = e.target.closest('button[data-audio-dismiss]');
        if (dismissBtn) {
            e.stopPropagation();
            send('dismiss_audio_pill', { tabId: Number(dismissBtn.dataset.audioDismiss) });
            return;
        }
        const muteBtn = e.target.closest('button[data-audio-mute]');
        if (muteBtn) {
            e.stopPropagation();
            send('toggle_mute', { tabId: Number(muteBtn.dataset.audioMute) });
            return;
        }
        const pill = e.target.closest('.audio-pill');
        if (pill) {
            send('focus_tab', { tabId: Number(pill.dataset.audioTabId) });
        }
    });
    $('pin-strip').addEventListener('contextmenu', (e) => {
        const el = e.target.closest('.pin-item');
        if (!el) return;
        const tabId = Number(el.dataset.tabId);
        if (e.shiftKey && browser.menus?.overrideContext) {
            browser.menus.overrideContext({ context: 'tab', tabId });
            return;
        }
        e.preventDefault();
        showContextMenu(e.clientX, e.clientY, { kind: 'tab', id: tabId, meta: ui.snapshot.tabMeta[tabId] });
    });

    // Virtual viewport
    const viewport = $('viewport');
    let rafPending = false;
    viewport.addEventListener('scroll', () => {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            rafPending = false;
            renderVirtualRows(false);
        });
    }, { passive: true });
    window.addEventListener('resize', () => renderVirtualRows(false));

    // Single shared hover close button — avoids mounting 1 button + 1 SVG per row
    viewport.addEventListener('pointerover', (e) => {
        const rowEl = e.target.closest('.row');
        if (!rowEl) return;
        const key = rowEl.dataset.rowKey;
        if (ui.hoveredRowKey === key && ui.sharedCloseBtn?.parentNode === rowEl) return;
        ui.hoveredRowKey = key;
        const btn = getSharedCloseBtn();
        btn.title = rowEl.dataset.kind === 'folder' ? L('rowDeleteFolder') : L('rowCloseTab');
        if (btn.parentNode !== rowEl) rowEl.appendChild(btn);
    });
    viewport.addEventListener('pointerleave', () => {
        ui.hoveredRowKey = null;
        ui.sharedCloseBtn?.remove();
    });

    viewport.addEventListener('click', (e) => {
        hideContextMenu();
        const row = getRowByElement(e.target);
        if (!row) { ui.selected.clear(); renderVirtualRows(true); return; }
        const actEl = e.target.closest('[data-act]');
        if (actEl) {
            e.stopPropagation();
            const act = actEl.dataset.act;
            if (act === 'expand') send('toggle_expand', { kind: row.kind, id: row.id });
            else if (act === 'mute') send('toggle_mute', { tabId: row.id });
            else if (act === 'close') {
                if (row.kind === 'folder') send('delete_folder', { folderId: row.id });
                else send('close_tabs', { tabIds: [row.id] });
            }
            return;
        }

        const key = `${row.kind}:${row.id}`;
        if (e.ctrlKey || e.metaKey) {
            if (ui.selected.has(key)) ui.selected.delete(key); else ui.selected.add(key);
            ui.lastSelectedKey = key;
            renderVirtualRows(true);
            return;
        }
        if (e.shiftKey && ui.lastSelectedKey) {
            const startIdx = ui.rows.findIndex((r) => `${r.kind}:${r.id}` === ui.lastSelectedKey);
            const endIdx = ui.rows.findIndex((r) => `${r.kind}:${r.id}` === key);
            if (startIdx !== -1 && endIdx !== -1) {
                ui.selected.clear();
                const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
                for (let i = lo; i <= hi; i++) ui.selected.add(`${ui.rows[i].kind}:${ui.rows[i].id}`);
                renderVirtualRows(true);
                return;
            }
        }
        ui.selected.clear();
        ui.lastSelectedKey = key;
        if (row.kind === 'tab') send('activate_tab', { tabId: row.id });
        else send('toggle_expand', { kind: 'folder', id: row.id });
    });

    viewport.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        const row = getRowByElement(e.target);
        if (row?.kind === 'tab') send('close_tabs', { tabIds: [row.id] });
    });

    viewport.addEventListener('dblclick', (e) => {
        if (e.target.closest('[data-act]') || !ui.snapshot?.state) return;
        const st = ui.snapshot.state;
        const gid = ui.snapshot.activeGroupId;
        const row = getRowByElement(e.target);
        if (row?.kind === 'tab') {
            const tabRec = st.tabs[row.id];
            const parentId = tabRec ? tabRec.parentId : gid;
            const sibs = getSortedChildren(st, parentId);
            const pos = sibs.findIndex((c) => c.kind === 'tab' && c.id === row.id);
            const insertIndex = pos !== -1 ? pos + 1 : sibs.length;
            send('new_tab', { parentId, insertIndex });
        } else if (row?.kind === 'folder') {
            send('new_tab', { parentId: row.id, insertIndex: getSortedChildren(st, row.id).length });
        } else {
            send('new_tab', { parentId: gid, insertIndex: getSortedChildren(st, gid).length });
        }
    });

    // Shift+Right-Click => Native Firefox tab context menu!
    viewport.addEventListener('contextmenu', (e) => {
        const row = getRowByElement(e.target);
        if (!row) return;
        if (e.shiftKey && row.kind === 'tab' && browser.menus?.overrideContext) {
            hideContextMenu();
            browser.menus.overrideContext({ context: 'tab', tabId: row.id });
            return;
        }
        e.preventDefault();
        showContextMenu(e.clientX, e.clientY, row);
    });

    // Drag & Drop inside viewport AND across open Voyager windows
    viewport.addEventListener('dragstart', (e) => {
        const row = getRowByElement(e.target);
        if (!row) return;
        ui.dragItems = selectedItems(row);
        e.dataTransfer.effectAllowed = 'move';
        const payload = JSON.stringify({ sourceWindowId: ui.windowId, items: ui.dragItems });
        e.dataTransfer.setData(DND_MIME, payload);
        e.dataTransfer.setData('text/plain', payload);
    });

    viewport.addEventListener('dragover', (e) => {
        const hasCross = Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes(DND_MIME));
        if ((!ui.dragItems && !hasCross) || !ui.snapshot) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rowEl = e.target.closest('.row');
        const ind = $('drop-indicator');
        if (!rowEl) {
            ind.hidden = true;
            const gid = ui.snapshot.activeGroupId;
            ui.dropTarget = { parentId: gid, insertIndex: getSortedChildren(ui.snapshot.state, gid).length, mode: 'root' };
            return;
        }
        const rowIdx = Number(rowEl.dataset.index);
        const row = ui.rows[rowIdx];
        if (!row) return;
        const r = rowEl.getBoundingClientRect();
        const relY = (e.clientY - r.top) / r.height;
        const topPx = rowIdx * ui.rowHeight;
        const parentRec = row.kind === 'folder' ? ui.snapshot.state.folders[row.id] : ui.snapshot.state.tabs[row.id];
        if (!parentRec) return;

        ind.hidden = false;
        ind.style.left = `${2 + Math.min(row.depth, CONFIG.MAX_VISUAL_DEPTH) * ui.indentPx}px`;
        ind.style.right = '2px';
        if (relY < 0.28) {
            ind.className = 'drop-indicator line';
            ind.style.top = `${topPx - 1}px`;
            ui.dropTarget = { parentId: parentRec.parentId, insertIndex: parentRec.index };
        } else if (relY > 0.72) {
            ind.className = 'drop-indicator line';
            ind.style.top = `${topPx + ui.rowHeight - 1}px`;
            ui.dropTarget = { parentId: parentRec.parentId, insertIndex: parentRec.index + 1 };
        } else {
            ind.className = 'drop-indicator box';
            ind.style.top = `${topPx}px`;
            ui.dropTarget = { parentId: row.id, insertIndex: undefined };
        }
    });

    viewport.addEventListener('drop', (e) => {
        e.preventDefault();
        const ind = $('drop-indicator');
        ind.hidden = true;
        let sourceWindowId = ui.windowId;
        let items = ui.dragItems;
        if (!items) {
            try {
                const raw = e.dataTransfer?.getData(DND_MIME);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.items)) {
                        sourceWindowId = Number(parsed.sourceWindowId) || ui.windowId;
                        items = parsed.items;
                    }
                }
            } catch { /* ignore invalid drop payload */ }
        }
        if (items && items.length > 0 && ui.dropTarget) {
            send('move_nodes', {
                sourceWindowId,
                targetWindowId: ui.windowId,
                items,
                targetParentId: ui.dropTarget.parentId,
                insertIndex: ui.dropTarget.insertIndex,
                recordMru: Boolean(ui.snapshot?.state.folders[ui.dropTarget.parentId])
            });
        }
        ui.dragItems = null;
        ui.dropTarget = null;
    });

    viewport.addEventListener('dragend', () => {
        $('drop-indicator').hidden = true;
        ui.dragItems = null;
        ui.dropTarget = null;
    });

    // Global dismissal
    document.addEventListener('mousedown', (e) => {
        if (!e.target.closest('#context-menu')) hideContextMenu();
    });

    // Quick-Move picker events
    $('quick-move-modal').addEventListener('mousedown', (e) => {
        if (e.target === $('quick-move-modal')) closeQuickMove();
    });
    $('quick-move-input').addEventListener('input', (e) => {
        ui.quickMove.focusIdx = 0;
        renderQuickMoveList(e.target.value);
    });
    $('quick-move-input').addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeQuickMove(); }
        else if (e.key === 'ArrowDown') {
            e.preventDefault();
            ui.quickMove.focusIdx = Math.min(ui.quickMove.flat.length - 1, ui.quickMove.focusIdx + 1);
            renderQuickMoveList(e.target.value);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            ui.quickMove.focusIdx = Math.max(0, ui.quickMove.focusIdx - 1);
            renderQuickMoveList(e.target.value);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            commitQuickMove(ui.quickMove.flat[ui.quickMove.focusIdx]);
        }
    });
    $('quick-move-list').addEventListener('click', (e) => {
        const el = e.target.closest('.quick-item');
        if (el) commitQuickMove(ui.quickMove.flat[Number(el.dataset.qidx)]);
    });

    // Edit dialog events
    const emojiGrid = $('edit-emoji-grid');
    for (const em of FOLDER_EMOJIS) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'emoji-cell';
        cell.textContent = em;
        cell.addEventListener('click', () => {
            if (!ui.editDialog) return;
            ui.editDialog.icon = em;
            $('edit-icon-btn').textContent = em;
            emojiGrid.hidden = true;
        });
        emojiGrid.appendChild(cell);
    }
    $('edit-icon-btn').addEventListener('click', () => { emojiGrid.hidden = !emojiGrid.hidden; });
    $('edit-cancel-btn').addEventListener('click', () => { $('edit-modal').hidden = true; ui.editDialog = null; });
    $('edit-save-btn').addEventListener('click', saveEditDialog);
    $('edit-name-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveEditDialog();
        else if (e.key === 'Escape') { $('edit-modal').hidden = true; ui.editDialog = null; }
    });
    $('edit-modal').addEventListener('mousedown', (e) => {
        if (e.target === $('edit-modal')) { $('edit-modal').hidden = true; ui.editDialog = null; }
    });

    // Manager drawer events
    $('mgr-close-btn').addEventListener('click', closeManager);
    $('manager-modal').addEventListener('mousedown', (e) => {
        if (e.target === $('manager-modal')) closeManager();
    });
    document.querySelector('.mgr-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-mgr-tab]');
        if (btn) switchManagerTab(btn.dataset.mgrTab);
    });
    $('mgr-save-btn').addEventListener('click', async () => {
        const input = $('mgr-save-input');
        const res = await send('save_manual_session', { name: input.value });
        if (res?.ok) {
            input.value = '';
            showStatus(L('statusSessionSaved', { name: res.name, count: res.windows }));
            await refreshManagerData();
        }
    });
    $('mgr-save-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('mgr-save-btn').click();
        else if (e.key === 'Escape') closeManager();
    });
    $('manager-dialog').addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-mgr-act]');
        if (!btn) return;
        const act = btn.dataset.mgrAct;
        const id = btn.dataset.id;
        const source = btn.dataset.source;
        const index = btn.dataset.index !== undefined ? Number(btn.dataset.index) : undefined;
        if (act === 'restore-hib') {
            const res = await send('restore_hibernated', { hibId: id });
            if (res?.ok) {
                showStatus(L('statusRestored', { name: res.name, count: res.restoredTabs }));
                await refreshManagerData();
            }
        } else if (act === 'export-hib') {
            await send('export_manager_item', { kind: 'hibernated', id });
        } else if (act === 'delete-hib') {
            await send('delete_hibernated', { hibId: id });
            await refreshManagerData();
        } else if (act === 'merge-ses' || act === 'open-ses') {
            const mode = act === 'merge-ses' ? 'merge' : 'new';
            const res = await send('restore_saved_session', { source, id, index, mode });
            if (res?.ok) {
                showStatus(mode === 'merge'
                    ? L('statusSessionApplied', { windows: res.matchedWindows, tabs: res.matchedTabs, folders: res.foldersRestored })
                    : L('statusSessionImported', { count: res.windowsCreated }), 4000);
                closeManager();
            }
        } else if (act === 'export-ses') {
            await send('export_manager_item', { kind: source, id, index });
        } else if (act === 'delete-ses') {
            await send('delete_session', { source, id, index });
            await refreshManagerData();
        }
    });

    // Keyboard shortcuts inside sidebar
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (ui.manager.open) { closeManager(); return; }
            if (!ui.quickMove.open && !ui.editDialog) {
                hideContextMenu();
                ui.selected.clear();
                renderVirtualRows(true);
            }
        } else if (e.altKey && e.key.toLowerCase() === 'm') {
            const active = ui.rows.find((r) => r.kind === 'tab' && r.meta?.active);
            if (active) { e.preventDefault(); openQuickMove(selectedItems(active).filter((i) => i.kind === 'tab').map((i) => i.id)); }
        }
    });
}

async function init() {
    $('sprite-host').innerHTML = ICON_SPRITE_SVG;
    applyPrefs(DEFAULT_PREFS);
    bindEvents();

    const win = await browser.windows.getCurrent();
    ui.windowId = win.id;

    // Wait briefly if background is still restoring session
    for (let i = 0; i < 40; i++) {
        const ready = await send('is_ready').catch(() => false);
        if (ready) break;
        await new Promise((r) => setTimeout(r, 100));
    }

    ui.port = browser.runtime.connect({ name: `sidebar:${ui.windowId}` });
    ui.port.onMessage.addListener((msg) => {
        if (msg.type === 'snapshot') applySnapshot(msg.payload);
        else if (msg.type === 'open_quick_move') openQuickMove([msg.tabId]);
        else if (msg.type === 'scroll_to_tab') scrollToTab(msg.tabId);
    });

    const snap = await send('get_snapshot');
    if (snap) applySnapshot(snap);
}

init();
