// Zero-AI offline contextual folder suggestion engine.
// Combines exact hostname/path affinity, Unicode keyword overlap (IDF-weighted), and MRU boost.

import { CONFIG } from './config.js';
import { getNodeGroupId } from './tree-model.js';

const STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'about', 'into', 'http', 'https', 'www', 'com', 'org', 'net', 'html', 'php', 'new', 'tab', 'page', 'home',
    'для', 'как', 'что', 'это', 'или', 'при', 'под', 'над', 'все', 'про', 'без', 'еще', 'від', 'або', 'що', 'як', 'це', 'та', 'не', 'на', 'по', 'за', 'до'
]);

export function tokenize(text) {
    if (!text || typeof text !== 'string') return [];
    const matches = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu);
    if (!matches) return [];
    return matches.filter((tok) => !STOPWORDS.has(tok) && !/^\d+$/.test(tok));
}

export function extractUrlParts(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return { host: '', pathPrefix: '' };
    try {
        const u = new URL(urlStr);
        const host = u.hostname.replace(/^www\./, '').toLowerCase();
        const segs = u.pathname.split('/').filter(Boolean);
        const pathPrefix = segs.length > 0 ? '/' + segs[0].toLowerCase() : '';
        return { host, pathPrefix };
    } catch {
        return { host: '', pathPrefix: '' };
    }
}

export function listAllFolders(windowsData) {
    // windowsData: [{ windowId, windowIndex, state, tabMetaById }]
    const out = [];
    for (const wd of windowsData) {
        const win = wd.state;
        if (!win) continue;
        const tabMetaById = wd.tabMetaById || {};
        // Group descendant tab metas under every ancestor folder
        const tabsByFolder = new Map();
        for (const f of Object.values(win.folders)) {
            tabsByFolder.set(f.id, []);
        }
        for (const t of Object.values(win.tabs)) {
            const meta = tabMetaById[t.tabId];
            if (!meta) continue;
            let cur = t.parentId;
            const seen = new Set();
            while (cur && !seen.has(cur)) {
                seen.add(cur);
                if (win.folders[cur]) {
                    tabsByFolder.get(cur).push(meta);
                    cur = win.folders[cur].parentId;
                } else if (win.tabs[cur]) {
                    cur = win.tabs[cur].parentId;
                } else {
                    break;
                }
            }
        }

        for (const f of Object.values(win.folders)) {
            const gid = getNodeGroupId(win, 'folder', f.id);
            const group = win.groups[gid];
            out.push({
                key: `${wd.windowId}:${f.id}`,
                windowId: wd.windowId,
                windowIndex: wd.windowIndex,
                groupId: gid,
                groupName: group ? group.name : '',
                folderId: f.id,
                folderName: f.name,
                folderIcon: f.icon || '',
                folderColor: f.color || '',
                tabs: tabsByFolder.get(f.id) || []
            });
        }
    }
    return out;
}

export function suggestFoldersForTab(targetTab, windowsData, mruKeys = [], limit = CONFIG.MAX_SUGGESTIONS) {
    const folders = listAllFolders(windowsData);
    if (folders.length === 0) return [];

    const targetUrl = extractUrlParts(targetTab?.url || '');
    const targetTokens = new Set([
        ...tokenize(targetTab?.title || ''),
        ...tokenize(targetUrl.host.replace(/\./g, ' ')),
        ...tokenize(targetUrl.pathPrefix.replace(/[/\-_]/g, ' '))
    ]);

    // Build simple IDF map across folder names + folder tab titles
    const docFreq = new Map();
    const folderTokenSets = folders.map((f) => {
        const nameTokens = new Set(tokenize(f.folderName));
        const contentTokens = new Set();
        for (const t of f.tabs) {
            for (const tok of tokenize(t.title || '')) contentTokens.add(tok);
        }
        const union = new Set([...nameTokens, ...contentTokens]);
        for (const tok of union) docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
        return { nameTokens, contentTokens };
    });

    const N = folders.length + 1;
    const scored = [];

    for (let i = 0; i < folders.length; i++) {
        const f = folders[i];
        const { nameTokens, contentTokens } = folderTokenSets[i];

        let domainScore = 0;
        let pathMatches = 0;
        let domainMatches = 0;
        if (targetUrl.host) {
            for (const t of f.tabs) {
                if (t.id === targetTab?.id) continue;
                const p = extractUrlParts(t.url);
                if (p.host && p.host === targetUrl.host) {
                    domainMatches++;
                    if (targetUrl.pathPrefix && p.pathPrefix === targetUrl.pathPrefix) pathMatches++;
                }
            }
            if (domainMatches > 0) domainScore += Math.min(domainMatches, 4) * 6;
            if (pathMatches > 0) domainScore += Math.min(pathMatches, 3) * 3;
        }

        let nameKeywordScore = 0;
        let contentKeywordScore = 0;
        for (const tok of targetTokens) {
            const idf = Math.log(N / ((docFreq.get(tok) || 0) + 1)) + 1;
            if (nameTokens.has(tok)) nameKeywordScore += 8 * idf;
            else if (contentTokens.has(tok)) contentKeywordScore += 1.6 * idf;
        }
        contentKeywordScore = Math.min(contentKeywordScore, 14);

        const mruPos = mruKeys.indexOf(f.key);
        let mruScore = 0;
        if (mruPos === 0) mruScore = 4;
        else if (mruPos > 0 && mruPos < 3) mruScore = 2.5;
        else if (mruPos >= 3 && mruPos < 8) mruScore = 1.2;

        const score = domainScore + nameKeywordScore + contentKeywordScore + mruScore;
        if (score <= 0) continue;

        let reason = 'recent';
        if (domainScore >= nameKeywordScore && domainScore >= contentKeywordScore && domainScore >= mruScore) reason = 'domain';
        else if (nameKeywordScore >= contentKeywordScore && nameKeywordScore >= mruScore) reason = 'name';
        else if (contentKeywordScore >= mruScore) reason = 'keywords';

        scored.push({
            key: f.key,
            windowId: f.windowId,
            windowIndex: f.windowIndex,
            groupId: f.groupId,
            groupName: f.groupName,
            folderId: f.folderId,
            folderName: f.folderName,
            folderIcon: f.folderIcon,
            folderColor: f.folderColor,
            tabCount: f.tabs.length,
            score: Number(score.toFixed(2)),
            reason
        });
    }

    scored.sort((a, b) => b.score - a.score || a.folderName.localeCompare(b.folderName));
    return scored.slice(0, limit);
}
