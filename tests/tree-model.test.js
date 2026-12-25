import test from 'node:test';
import assert from 'node:assert/strict';
import { isLoadableFaviconUrl, isCompactFaviconUrl, DEFAULT_GROUP_ID, PIN_LIST_ID } from '../src/shared/config.js';
import {
    createWindowState, addTab, removeTab, addFolder, removeFolder, addGroup, removeGroup,
    moveNodes, wouldCreateCycle, toggleExpand, expandCollapseSubtree, expandCollapseAll,
    expandAncestors, setTabColor, flattenVisibleTree, countGroupTabs, collectSubtree,
    buildSessionSnapshot, parseSessionImport, mergeSessionIntoOpenWindows,
    buildHibernatedBranch, planHibernatedRestore, buildFaviconTable, getSortedChildren
} from '../src/shared/tree-model.js';

test('isLoadableFaviconUrl blocks privileged/local schemes', () => {
    assert.equal(isLoadableFaviconUrl('https://example.com/favicon.ico'), true);
    assert.equal(isLoadableFaviconUrl('data:image/png;base64,abc'), true);
    assert.equal(isLoadableFaviconUrl('chrome://global/skin/icons/pdf.svg'), false);
    assert.equal(isLoadableFaviconUrl('resource://gre-resources/icon.png'), false);
    assert.equal(isLoadableFaviconUrl('about:logo'), false);
    assert.equal(isLoadableFaviconUrl('file:///tmp/a.png'), false);
    assert.equal(isLoadableFaviconUrl('javascript:alert(1)'), false);
    assert.equal(isLoadableFaviconUrl(''), false);
});

test('addTab nests children, respects maxTreeDepth, and restores Ctrl+Shift+T exact index & color', () => {
    const win = createWindowState(1);
    const parent = addTab(win, { id: 10 });
    const c1 = addTab(win, { id: 11, openerTabId: 10 });
    const c2 = addTab(win, { id: 12, openerTabId: 10 });
    assert.equal(c1.parentId, 10);
    assert.equal(c2.parentId, 10);
    assert.equal(c1.index, 0);
    assert.equal(c2.index, 1);

    // maxTreeDepth=1 prevents nesting deeper than 1 level
    const flat = addTab(win, { id: 13, openerTabId: 11 }, { maxTreeDepth: 1 });
    assert.equal(flat.parentId, 10);

    // Ctrl+Shift+T restore via ttid & exact middle index & color
    const restored = addTab(win, { id: 20 }, {
        savedData: { ttid: 't_custom', parent: parent.ttid, index: 1, expanded: false, color: '#38bdf8' }
    });
    assert.equal(restored.parentId, 10);
    assert.equal(restored.index, 1);
    assert.equal(restored.color, '#38bdf8');
    assert.equal(restored.expanded, false);
    assert.equal(win.ttIdToTabId['t_custom'], 20);
    assert.deepEqual(getSortedChildren(win, 10).map((c) => c.id), [11, 20, 13, 12]);
});

test('removeTab promotes children cleanly and cleans ttIdToTabId', () => {
    const win = createWindowState(1);
    const p = addTab(win, { id: 1 });
    addTab(win, { id: 2, openerTabId: 1 });
    addTab(win, { id: 3, openerTabId: 1 });
    addTab(win, { id: 4 });

    removeTab(win, 1, { promoteChildren: true });
    assert.equal(win.tabs[1], undefined);
    assert.equal(win.ttIdToTabId[p.ttid], undefined);
    assert.deepEqual(getSortedChildren(win, DEFAULT_GROUP_ID).map((c) => c.id), [2, 3, 4]);
});

test('moveNodes prevents cycles and handles cross-window subtree moves', () => {
    const win1 = createWindowState(1);
    const win2 = createWindowState(2);
    const f1 = addFolder(win1, { name: 'Parent Folder' });
    const f2 = addFolder(win1, { name: 'Child Folder', parentId: f1.id });
    addTab(win1, { id: 100 });
    moveNodes({ 1: win1 }, 1, 1, [{ kind: 'tab', id: 100 }], f2.id, 0);

    // Cycle check: cannot move f1 inside its descendant f2
    assert.equal(wouldCreateCycle(win1, 'folder', f1.id, f2.id), true);
    const noop = moveNodes({ 1: win1 }, 1, 1, [{ kind: 'folder', id: f1.id }], f2.id, 0);
    assert.equal(noop.movedFolderIds.length, 0);

    // Cross-window move of f1 moves f2 and tab 100 with it
    const res = moveNodes({ 1: win1, 2: win2 }, 1, 2, [{ kind: 'folder', id: f1.id }], DEFAULT_GROUP_ID, 0);
    assert.equal(res.movedTabIds.includes(100), true);
    assert.equal(win1.folders[f1.id], undefined);
    assert.equal(win1.tabs[100], undefined);
    assert.ok(win2.folders[f1.id]);
    assert.ok(win2.folders[f2.id]);
    assert.ok(win2.tabs[100]);
});

test('flattenVisibleTree handles collapsed branches, child counts, and literal search', () => {
    const win = createWindowState(1);
    const f = addFolder(win, { name: 'Docs' });
    addTab(win, { id: 1 });
    addTab(win, { id: 2 });
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 1 }, { kind: 'tab', id: 2 }], f.id, 0);
    const meta = {
        1: { id: 1, title: 'API [v2] Guide', url: 'https://docs.test/api', discarded: false, audible: false, muted: false },
        2: { id: 2, title: 'Notes', url: 'https://notes.test', discarded: true, audible: false, muted: false }
    };

    toggleExpand(win, 'folder', f.id);
    const collapsed = flattenVisibleTree(win, meta);
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].childCount, 2);

    // Literal search with regex metacharacters finds tab inside collapsed folder
    const found = flattenVisibleTree(win, meta, { query: '[v2]' });
    assert.equal(found.length, 1);
    assert.equal(found[0].id, 1);

    // Special filter *unloaded
    const unloaded = flattenVisibleTree(win, meta, { query: '*unloaded' });
    assert.equal(unloaded.length, 1);
    assert.equal(unloaded[0].id, 2);
});

test('groups, pin list, collectSubtree, snapshot export, and legacy .tt_session import', () => {
    const win = createWindowState(1);
    const g2 = addGroup(win, { name: 'Work', color: '#22c55e' });
    addTab(win, { id: 10, pinned: true });
    const t = addTab(win, { id: 20 });
    setTabColor(win, 20, '#f59e0b');
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 20 }], g2.id, 0);
    const counts = countGroupTabs(win);
    assert.equal(counts[g2.id], 1);
    assert.equal(win.tabs[10].parentId, PIN_LIST_ID);

    // Legacy .tt_session import preserves group color, folder icon/color, tab color, filters chrome:// favicon
    const legacy = [{
        ttid: 'w_old',
        active_group: 'g_work',
        groups: { g_work: { id: 'g_work', name: 'Work', index: 0, font: '38bdf8' } },
        folders: { f_1: { id: 'f_1', parent: 'g_work', index: 0, name: 'QA', expand: 'c', icon: '🧪', color: '#81c784' } },
        favicons: ['', 'chrome://global/skin/icons/pdf.svg', 'https://example.com/fav.ico'],
        tabs: [
            { id: 1, url: 'https://example.com/1', title: 'One', parent: 'f_1', index: 0, expand: '', color: '#ef4444', favicon: 2 },
            { id: 2, url: 'https://example.com/2', title: 'PDF', parent: 'f_1', index: 1, expand: '', color: '', favicon: 1 }
        ]
    }];
    const imported = parseSessionImport(legacy);
    assert.equal(imported.format, 'voyager-session');
    assert.equal(imported.windows[0].folders.f_1.icon, '🧪');
    assert.equal(imported.windows[0].folders.f_1.expanded, false);
    assert.equal(imported.windows[0].tabs[0].color, '#ef4444');
    assert.equal(imported.windows[0].favicons[1], '');
    assert.equal(imported.windows[0].favicons[2], 'https://example.com/fav.ico');

    // Round-trip Voyager snapshot
    const snap = buildSessionSnapshot({ 1: win }, [{ id: 1, tabs: [{ id: 10, url: 'https://pin.test', title: 'Pin', pinned: true }, { id: 20, url: 'https://work.test', title: 'Work' }] }]);
    assert.equal(snap.windows[0].tabs.length, 2);

    // Deleting group moves tabs to remaining group; deleting folder promotes tabs
    removeGroup(win, g2.id);
    assert.equal(win.tabs[20].parentId, DEFAULT_GROUP_ID);
    const f = addFolder(win, { name: 'Temp' });
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 20 }], f.id, 0);
    assert.deepEqual(collectSubtree(win, 'folder', f.id).tabs, [20]);
    removeFolder(win, f.id);
    assert.equal(win.tabs[20].parentId, DEFAULT_GROUP_ID);
    assert.equal(t.color, '#f59e0b');
});

test('mergeSessionIntoOpenWindows restores nested folders, icons, colors, 1-to-1 duplicates, favicons, and unmatched tabs', () => {
    // Open Firefox windows: win 100 matches saved win A, win 200 matches saved win B
    const win100 = createWindowState(100);
    const win200 = createWindowState(200);
    const liveWindows = [
        {
            id: 100,
            tabs: [
                { id: 101, url: 'https://dup.test/page', title: 'Dup 1' },
                { id: 102, url: 'https://dup.test/page', title: 'Dup 2' },
                { id: 103, url: 'https://child.test/doc', title: 'Doc' },
                { id: 104, url: 'https://extra.test/new', title: 'Extra' }
            ]
        },
        {
            id: 200,
            tabs: [
                { id: 201, url: 'https://other.test/', title: 'Other' }
            ]
        }
    ];

    const legacy = [
        {
            ttid: 'w_a',
            active_group: 'g_dev',
            groups: { g_dev: { id: 'g_dev', name: 'Dev', index: 0, font: '38bdf8' } },
            folders: {
                f_root: { id: 'f_root', parent: 'g_dev', index: 0, name: 'Projects', expand: '', icon: '🚀', color: '#3b82f6' },
                f_sub: { id: 'f_sub', parent: 'f_root', index: 0, name: 'Nested', expand: 'c', icon: '🧪', color: '#22c55e' }
            },
            favicons: ['', 'chrome://global/skin/icons/info.svg', 'https://dup.test/fav.ico'],
            tabs: [
                { id: 1, url: 'https://dup.test/page', title: 'Dup 1', parent: 'f_root', index: 1, expand: '', color: '#ef4444', favicon: 2 },
                { id: 2, url: 'https://dup.test/page', title: 'Dup 2', parent: 'f_sub', index: 0, expand: '', color: '', favicon: 1 },
                // Missing saved tab 999 whose child 3 IS open -> child 3 should walk up into f_sub
                { id: 999, url: 'https://closed.test/gone', title: 'Gone', parent: 'f_sub', index: 1, expand: '', color: '', favicon: 0 },
                { id: 3, url: 'https://child.test/doc', title: 'Doc', parent: 999, index: 0, expand: '', color: '#f59e0b', favicon: 0 }
            ]
        },
        {
            ttid: 'w_b',
            active_group: 'g_misc',
            groups: { g_misc: { id: 'g_misc', name: 'Misc', index: 0 } },
            folders: {
                f_misc: { id: 'f_misc', parent: 'g_misc', index: 0, name: 'Reading', expand: '', icon: '📚', color: '' }
            },
            favicons: [''],
            tabs: [
                { id: 50, url: 'https://other.test/', title: 'Other', parent: 'f_misc', index: 0, expand: '', color: '', favicon: 0 }
            ]
        }
    ];

    const parsed = parseSessionImport(legacy);
    const map = { 100: win100, 200: win200 };
    const res = mergeSessionIntoOpenWindows(map, liveWindows, parsed);

    assert.equal(res.matchedWindows, 2);
    assert.equal(res.matchedTabs, 4);
    assert.equal(res.foldersRestored, 3);

    // Win 100 replaced empty g_default with g_dev
    assert.equal(win100.activeGroupId, 'g_dev');
    assert.equal(win100.groups[DEFAULT_GROUP_ID], undefined);
    assert.equal(win100.groups.g_dev.color, '#38bdf8');
    assert.equal(win100.folders.f_root.icon, '🚀');
    assert.equal(win100.folders.f_sub.parentId, 'f_root');
    assert.equal(win100.folders.f_sub.expanded, false);

    // Duplicate URLs mapped 1-to-1 to distinct parents
    assert.equal(win100.tabs[101].parentId, 'f_root');
    assert.equal(win100.tabs[101].color, '#ef4444');
    assert.equal(win100.tabs[102].parentId, 'f_sub');

    // Child of closed saved tab walked up into f_sub
    assert.equal(win100.tabs[103].parentId, 'f_sub');
    assert.equal(win100.tabs[103].color, '#f59e0b');

    // Unmatched live tab preserved cleanly in active group
    assert.equal(win100.tabs[104].parentId, 'g_dev');

    // Favicons collected, chrome:// blocked
    assert.equal(res.faviconsToApply[101], 'https://dup.test/fav.ico');
    assert.equal(res.faviconsToApply[102], undefined);

    // Win 200 restored independently
    assert.equal(win200.activeGroupId, 'g_misc');
    assert.equal(win200.tabs[201].parentId, 'f_misc');
});

test('expandCollapseSubtree, expandCollapseAll, and in-place addFolder indexing', () => {
    const win = createWindowState(1);
    addTab(win, { id: 1 });
    addTab(win, { id: 2 });
    addTab(win, { id: 3 });

    // Create folder right after tab 1 (index 1), not at top (index 0)
    const f1 = addFolder(win, { name: 'Mid', parentId: DEFAULT_GROUP_ID, index: 1 });
    assert.deepEqual(getSortedChildren(win, DEFAULT_GROUP_ID).map((c) => c.id), [1, f1.id, 2, 3]);

    const f2 = addFolder(win, { name: 'Sub', parentId: f1.id, index: 0 });
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 2 }], f2.id, 0);
    addTab(win, { id: 4, openerTabId: 2 });

    // Collapse subtree under f1 -> f1, f2, tab 2, tab 4 all collapsed
    expandCollapseSubtree(win, 'folder', f1.id, false);
    assert.equal(win.folders[f1.id].expanded, false);
    assert.equal(win.folders[f2.id].expanded, false);
    assert.equal(win.tabs[2].expanded, false);
    assert.equal(win.tabs[4].expanded, false);

    // Expand all in active group -> everything expanded again
    expandCollapseAll(win, DEFAULT_GROUP_ID, true);
    assert.equal(win.folders[f1.id].expanded, true);
    assert.equal(win.folders[f2.id].expanded, true);
    assert.equal(win.tabs[2].expanded, true);
    assert.equal(win.tabs[4].expanded, true);
});

test('mergeSessionIntoOpenWindows preserves tab-under-tab nesting when legacy parent IDs are strings and tab IDs are numbers', () => {
    const win = createWindowState(10);
    const liveWindows = [{
        id: 10,
        tabs: [
            { id: 1001, url: 'https://a.test/root', title: 'Root' },
            { id: 1002, url: 'https://a.test/child', title: 'Child' },
            { id: 1003, url: 'https://a.test/grandchild', title: 'Grandchild' }
        ]
    }];
    const legacy = [{
        ttid: 'w_str',
        active_group: 'tab_list',
        groups: { tab_list: { id: 'tab_list', name: 'Ungrouped', index: 0 } },
        folders: {},
        favicons: [''],
        tabs: [
            { id: 10, url: 'https://a.test/root', title: 'Root', parent: 'tab_list', index: 0, expand: '' },
            { id: 11, url: 'https://a.test/child', title: 'Child', parent: '10', index: 0, expand: '' },
            { id: 12, url: 'https://a.test/grandchild', title: 'Grandchild', parent: '11', index: 0, expand: '' }
        ]
    }];

    const parsed = parseSessionImport(legacy);
    const res = mergeSessionIntoOpenWindows({ 10: win }, liveWindows, parsed);

    assert.equal(res.matchedWindows, 1);
    assert.equal(res.matchedTabs, 3);
    assert.equal(win.tabs[1001].parentId, 'tab_list');
    assert.equal(win.tabs[1002].parentId, 1001);
    assert.equal(win.tabs[1003].parentId, 1002);

    const rows = flattenVisibleTree(win, {
        1001: { id: 1001, title: 'Root', url: 'https://a.test/root' },
        1002: { id: 1002, title: 'Child', url: 'https://a.test/child' },
        1003: { id: 1003, title: 'Grandchild', url: 'https://a.test/grandchild' }
    });
    assert.deepEqual(rows.map((r) => [r.id, r.depth]), [[1001, 0], [1002, 1], [1003, 2]]);
});

test('hasAudibleDescendant ignores muted/discarded tabs and expandAncestors reveals nested playing tab', () => {
    const win = createWindowState(1);
    const f1 = addFolder(win, { name: 'Media' });
    const f2 = addFolder(win, { name: 'Music', parentId: f1.id });
    addTab(win, { id: 10 });
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 10 }], f2.id, 0);
    addTab(win, { id: 11, openerTabId: 10 });

    const meta = {
        10: { id: 10, title: 'Playlist', url: 'https://music.test', audible: true, muted: true, discarded: false },
        11: { id: 11, title: 'Song', url: 'https://music.test/song', audible: true, muted: false, discarded: false }
    };

    // Collapse everything down to f1
    expandCollapseAll(win, DEFAULT_GROUP_ID, false);
    let rows = flattenVisibleTree(win, meta);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, f1.id);
    assert.equal(rows[0].hasAudibleDescendant, true);

    // If playing tab is muted or discarded, hasAudibleDescendant becomes false
    meta[11].muted = true;
    rows = flattenVisibleTree(win, meta);
    assert.equal(rows[0].hasAudibleDescendant, false);
    meta[11].muted = false;
    meta[11].discarded = true;
    rows = flattenVisibleTree(win, meta);
    assert.equal(rows[0].hasAudibleDescendant, false);

    // expandAncestors expands f1, f2, and parent tab 10 and returns owning group ID
    meta[11].discarded = false;
    const gid = expandAncestors(win, 'tab', 11);
    assert.equal(gid, DEFAULT_GROUP_ID);
    assert.equal(win.folders[f1.id].expanded, true);
    assert.equal(win.folders[f2.id].expanded, true);
    assert.equal(win.tabs[10].expanded, true);
});

test('buildHibernatedBranch and planHibernatedRestore round-trip nested branches with fresh folder IDs and filtered favicons', () => {
    const win = createWindowState(1);
    const f1 = addFolder(win, { name: 'Research', icon: '🔬', color: '#3b82f6' });
    const f2 = addFolder(win, { name: 'Papers', parentId: f1.id, icon: '📄', color: '#22c55e' });
    addTab(win, { id: 10 });
    moveNodes({ 1: win }, 1, 1, [{ kind: 'tab', id: 10 }], f2.id, 0);
    addTab(win, { id: 11, openerTabId: 10 });

    const meta = {
        10: { id: 10, title: 'Index', url: 'https://papers.test/', favIconUrl: 'https://papers.test/fav.ico', cookieStoreId: 'firefox-container-1' },
        11: { id: 11, title: 'Local', url: 'https://papers.test/a', favIconUrl: 'chrome://global/skin/icons/pdf.svg', cookieStoreId: '' }
    };

    const { entry, tabIds, folderIds } = buildHibernatedBranch(win, 'folder', f1.id, meta);
    assert.equal(entry.format, 'voyager-hibernated');
    assert.equal(entry.name, 'Research');
    assert.equal(entry.icon, '🔬');
    assert.equal(entry.tabCount, 2);
    assert.equal(entry.folderCount, 2);
    assert.deepEqual(folderIds.sort(), [f1.id, f2.id].sort());
    assert.deepEqual(tabIds.sort((a, b) => a - b), [10, 11]);
    assert.equal(entry.folders[f1.id].parentId, '__ROOT__');
    assert.equal(entry.folders[f2.id].parentId, f1.id);
    // Blocked chrome:// favicon stripped; loadable favicon preserved
    assert.equal(entry.favicons.includes('https://papers.test/fav.ico'), true);
    assert.equal(entry.favicons.some((u) => u.startsWith('chrome://')), false);

    // Restoring produces fresh folder IDs and maps __ROOT__ to target group
    const plan = planHibernatedRestore(entry, 'g_target');
    assert.equal(plan.folders.length, 2);
    const rRoot = plan.folders.find((f) => f.name === 'Research');
    const rSub = plan.folders.find((f) => f.name === 'Papers');
    assert.notEqual(rRoot.id, f1.id);
    assert.notEqual(rSub.id, f2.id);
    assert.equal(rRoot.parentId, 'g_target');
    assert.equal(rSub.parentId, rRoot.id);
    assert.equal(plan.tabs.find((t) => t.id === 10).parentId, rSub.id);
    assert.equal(plan.tabs.find((t) => t.id === 11).parentId, 10);
});

test('addTab with savedData places new tab strictly right after target middle tab at root and in folder', () => {
    const win = createWindowState(1);
    addTab(win, { id: 1 });
    addTab(win, { id: 2 });
    addTab(win, { id: 3 });

    const rootSibs = getSortedChildren(win, DEFAULT_GROUP_ID);
    const rootPos = rootSibs.findIndex((c) => c.kind === 'tab' && c.id === 2);
    addTab(win, { id: 99 }, { savedData: { parent: DEFAULT_GROUP_ID, index: rootPos + 1, expanded: true, color: '' } });
    assert.deepEqual(getSortedChildren(win, DEFAULT_GROUP_ID).map((c) => c.id), [1, 2, 99, 3]);

    const folder = addFolder(win, { name: 'Group', parentId: DEFAULT_GROUP_ID, index: 0 });
    addTab(win, { id: 10 }, { savedData: { parent: folder.id, index: 0, expanded: true, color: '' } });
    addTab(win, { id: 11 }, { savedData: { parent: folder.id, index: 1, expanded: true, color: '' } });
    addTab(win, { id: 12 }, { savedData: { parent: folder.id, index: 2, expanded: true, color: '' } });

    const fSibs = getSortedChildren(win, folder.id);
    const fPos = fSibs.findIndex((c) => c.kind === 'tab' && c.id === 10);
    addTab(win, { id: 100 }, { savedData: { parent: folder.id, index: fPos + 1, expanded: true, color: '' } });
    assert.deepEqual(getSortedChildren(win, folder.id).map((c) => c.id), [10, 100, 11, 12]);
});

test('isCompactFaviconUrl and buildFaviconTable deduplicate favicons and drop oversized data URLs', () => {
    const smallData = 'data:image/png;base64,AAA=';
    const hugeData = 'data:image/png;base64,' + 'A'.repeat(5000);
    const httpsFav = 'https://example.com/favicon.ico';

    assert.equal(isCompactFaviconUrl(smallData), true);
    assert.equal(isCompactFaviconUrl(httpsFav), true);
    assert.equal(isCompactFaviconUrl(hugeData), false);
    assert.equal(isCompactFaviconUrl('chrome://global/skin/icons/pdf.svg'), false);

    const { faviconTable, tabMeta } = buildFaviconTable({
        1: { id: 1, windowId: 10, title: 'A', url: 'https://a', favIconUrl: httpsFav },
        2: { id: 2, windowId: 10, title: 'B', url: 'https://b', favIconUrl: httpsFav },
        3: { id: 3, windowId: 10, title: 'C', url: 'https://c', favIconUrl: smallData },
        4: { id: 4, windowId: 10, title: 'D', url: 'https://d', favIconUrl: hugeData }
    });

    assert.deepEqual(faviconTable, ['', httpsFav, smallData]);
    assert.equal(tabMeta[1].favIdx, 1);
    assert.equal(tabMeta[2].favIdx, 1);
    assert.equal(tabMeta[3].favIdx, 2);
    assert.equal(tabMeta[4].favIdx, 0);
    assert.equal('favIconUrl' in tabMeta[1], false);
    assert.equal('favIconUrl' in tabMeta[4], false);
});
