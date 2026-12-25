// TreeTab Voyager — Live-updating Options Page

import { DEFAULT_PREFS, getEffectiveRowHeight, sanitizePrefs } from '../shared/config.js';
import { ICON_SPRITE_SVG } from '../shared/icons.js';
import { resolveLanguage, t } from '../shared/i18n.js';

const $ = (id) => document.getElementById(id);

let currentPrefs = { ...DEFAULT_PREFS };
let lang = 'en';
let savedTimer = 0;

function send(cmd, data = {}) {
    return browser.runtime.sendMessage({ cmd, ...data });
}

function L(key, vars) {
    return t(lang, key, vars);
}

function flashSaved(msgKey = 'optSaved') {
    const pill = $('saved-pill');
    pill.textContent = L(msgKey);
    pill.hidden = false;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { pill.hidden = true; }, 1600);
}

function applyTheme(theme) {
    if (theme === 'light' || theme === 'dark') {
        document.documentElement.dataset.theme = theme;
    } else {
        delete document.documentElement.dataset.theme;
    }
}

function applyTranslations() {
    document.documentElement.lang = lang;
    document.title = L('optTitle');
    $('opt-title').textContent = L('optTitle');
    $('opt-subtitle').textContent = L('optSubtitle');
    $('opt-preview-heading').textContent = L('optPreviewHeading');
    $('pv-folder-title').textContent = L('optPreviewFolder');
    $('pv-tab-1-title').textContent = L('optPreviewTab1');
    $('pv-tab-2-title').textContent = L('optPreviewTab2');
    $('pv-tab-unloaded-title').textContent = L('optPreviewTabUnloaded');
    $('opt-appearance-heading').textContent = L('optAppearanceHeading');
    $('lbl-language').textContent = L('optLanguage');
    $('opt-lang-auto').textContent = L('optLanguageAuto');
    $('lbl-theme').textContent = L('optTheme');
    $('opt-theme-auto').textContent = L('optThemeAuto');
    $('opt-theme-light').textContent = L('optThemeLight');
    $('opt-theme-dark').textContent = L('optThemeDark');
    $('lbl-tab-font').textContent = L('optTabFontSize');
    $('lbl-folder-font').textContent = L('optFolderFontSize');
    $('lbl-row-height').textContent = L('optRowHeight');
    $('lbl-indent').textContent = L('optIndentPx');
    $('lbl-show-counts').textContent = L('optShowCounts');
    $('lbl-show-group-rail').textContent = L('optShowGroupRail');
    $('lbl-dim-unloaded').textContent = L('optDimUnloaded');
    $('lbl-show-audio-title').textContent = L('optShowAudioTitle');
    $('opt-tree-heading').textContent = L('optTreeHeading');
    $('lbl-auto-nest').textContent = L('optAutoNest');
    $('lbl-append-at').textContent = L('optAppendChildAt');
    $('opt-append-bottom').textContent = L('optAppendBottom');
    $('opt-append-top').textContent = L('optAppendTop');
    $('lbl-max-depth').textContent = L('optMaxDepth');
    $('opt-depth-unlimited').textContent = L('optDepthUnlimited');
    $('lbl-promote').textContent = L('optPromoteOnClose');
    $('lbl-hide-inactive').textContent = L('optHideInactive');
    $('opt-backups-heading').textContent = L('optBackupsHeading');
    $('lbl-autosave-interval').textContent = L('optAutosaveInterval');
    $('lbl-autosave-copies').textContent = L('optAutosaveCopies');
    $('btn-backup-now').textContent = L('optBackupNow');
    $('btn-reset').textContent = L('optResetDefaults');
    $('link-github').textContent = L('optLinkGithub');
    $('link-issues').textContent = L('optLinkIssues');
}

function renderPreview(prefs) {
    const effRowH = getEffectiveRowHeight(prefs);
    const cardH = Math.max(17, effRowH - 1);
    const indent = prefs.indentPx;

    const pvFolder = $('pv-folder');
    const pvTab1 = $('pv-tab-1');
    const pvTab2 = $('pv-tab-2');

    pvFolder.style.height = `${cardH}px`;
    pvFolder.style.fontSize = `${prefs.folderFontSize}px`;
    $('pv-folder-icon').style.fontSize = `${prefs.folderFontSize + 1}px`;
    $('pv-badge').hidden = !prefs.showChildCounts;

    pvTab1.style.height = `${cardH}px`;
    pvTab1.style.fontSize = `${prefs.tabFontSize}px`;
    pvTab1.style.marginLeft = `${indent}px`;

    pvTab2.style.height = `${cardH}px`;
    pvTab2.style.fontSize = `${prefs.tabFontSize}px`;
    pvTab2.style.marginLeft = `${indent * 2}px`;

    const pvUnloaded = $('pv-tab-unloaded');
    pvUnloaded.style.height = `${cardH}px`;
    pvUnloaded.style.fontSize = `${prefs.tabFontSize}px`;
    pvUnloaded.style.marginLeft = `${indent}px`;
    pvUnloaded.classList.toggle('dimmed', prefs.dimUnloadedTabs !== false);

    const hint = $('hint-row-height');
    if (effRowH > prefs.rowHeight) {
        hint.textContent = L('optRowHeightEffective', { px: effRowH });
        hint.hidden = false;
    } else {
        hint.hidden = true;
    }
}

function syncForm(prefs) {
    currentPrefs = sanitizePrefs(prefs);
    lang = resolveLanguage(currentPrefs.language, navigator.language);
    applyTheme(currentPrefs.theme);
    applyTranslations();

    $('opt-language').value = currentPrefs.language;
    $('opt-theme').value = currentPrefs.theme;
    $('opt-tab-font').value = String(currentPrefs.tabFontSize);
    $('val-tab-font').textContent = `${currentPrefs.tabFontSize}px`;
    $('opt-folder-font').value = String(currentPrefs.folderFontSize);
    $('val-folder-font').textContent = `${currentPrefs.folderFontSize}px`;
    $('opt-row-height').value = String(currentPrefs.rowHeight);
    $('val-row-height').textContent = `${currentPrefs.rowHeight}px`;
    $('opt-indent').value = String(currentPrefs.indentPx);
    $('val-indent').textContent = `${currentPrefs.indentPx}px`;
    $('opt-show-counts').checked = currentPrefs.showChildCounts;
    $('opt-show-group-rail').checked = currentPrefs.showGroupRail;
    $('opt-dim-unloaded').checked = currentPrefs.dimUnloadedTabs;
    $('opt-show-audio-title').checked = currentPrefs.showAudioInWindowTitle;

    $('opt-auto-nest').checked = currentPrefs.autoNestChildren;
    $('opt-append-at').value = currentPrefs.appendChildAt;
    $('opt-max-depth').value = String(currentPrefs.maxTreeDepth);
    $('opt-promote').checked = currentPrefs.promoteChildrenOnClose;
    $('opt-hide-inactive').checked = currentPrefs.hideInactiveGroupTabs;

    $('opt-autosave-interval').value = String(currentPrefs.autosaveIntervalMin);
    $('opt-autosave-copies').value = String(currentPrefs.autosaveMaxCopies);

    renderPreview(currentPrefs);
}

async function patchPrefs(patch) {
    const optimistic = sanitizePrefs(patch, currentPrefs);
    syncForm(optimistic);
    const res = await send('update_prefs', { patch });
    if (res?.ok && res.prefs) syncForm(res.prefs);
    flashSaved('optSaved');
}

function bindEvents() {
    $('opt-language').addEventListener('change', (e) => patchPrefs({ language: e.target.value }));
    $('opt-theme').addEventListener('change', (e) => patchPrefs({ theme: e.target.value }));
    $('opt-tab-font').addEventListener('input', (e) => patchPrefs({ tabFontSize: Number(e.target.value) }));
    $('opt-folder-font').addEventListener('input', (e) => patchPrefs({ folderFontSize: Number(e.target.value) }));
    $('opt-row-height').addEventListener('input', (e) => patchPrefs({ rowHeight: Number(e.target.value) }));
    $('opt-indent').addEventListener('input', (e) => patchPrefs({ indentPx: Number(e.target.value) }));
    $('opt-show-counts').addEventListener('change', (e) => patchPrefs({ showChildCounts: e.target.checked }));
    $('opt-show-group-rail').addEventListener('change', (e) => patchPrefs({ showGroupRail: e.target.checked }));
    $('opt-dim-unloaded').addEventListener('change', (e) => patchPrefs({ dimUnloadedTabs: e.target.checked }));
    $('opt-show-audio-title').addEventListener('change', (e) => patchPrefs({ showAudioInWindowTitle: e.target.checked }));

    $('opt-auto-nest').addEventListener('change', (e) => patchPrefs({ autoNestChildren: e.target.checked }));
    $('opt-append-at').addEventListener('change', (e) => patchPrefs({ appendChildAt: e.target.value }));
    $('opt-max-depth').addEventListener('change', (e) => patchPrefs({ maxTreeDepth: Number(e.target.value) }));
    $('opt-promote').addEventListener('change', (e) => patchPrefs({ promoteChildrenOnClose: e.target.checked }));
    $('opt-hide-inactive').addEventListener('change', (e) => patchPrefs({ hideInactiveGroupTabs: e.target.checked }));

    $('opt-autosave-interval').addEventListener('change', (e) => patchPrefs({ autosaveIntervalMin: Number(e.target.value) }));
    $('opt-autosave-copies').addEventListener('change', (e) => patchPrefs({ autosaveMaxCopies: Number(e.target.value) }));

    $('btn-backup-now').addEventListener('click', async () => {
        const res = await send('backup_now');
        $('backup-status').textContent = res?.ok && res.windows
            ? L('statusBackupSaved', { count: res.windows })
            : L('statusBackupEmpty');
    });

    $('btn-reset').addEventListener('click', async () => {
        const res = await send('reset_prefs');
        if (res?.ok && res.prefs) syncForm(res.prefs);
        $('footer-status').textContent = L('optResetDone');
        flashSaved('optResetDone');
        setTimeout(() => { $('footer-status').textContent = ''; }, 2400);
    });
}

async function init() {
    $('sprite-host').innerHTML = ICON_SPRITE_SVG;
    const ver = browser.runtime.getManifest?.().version || '';
    if (ver) $('opt-version').textContent = `v${ver}`;
    bindEvents();
    const res = await send('get_prefs').catch(() => null);
    syncForm(res?.prefs || DEFAULT_PREFS);
}

init();
