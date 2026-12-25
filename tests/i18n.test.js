import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFS, SUPPORTED_LANGUAGES, sanitizePrefs, getEffectiveRowHeight, getWindowAudioPreface } from '../src/shared/config.js';
import { MESSAGES, resolveLanguage, t } from '../src/shared/i18n.js';

test('all supported locales have identical keys and non-empty strings', () => {
    const baseKeys = Object.keys(MESSAGES.en).sort();
    assert.ok(baseKeys.length > 80);

    for (const code of SUPPORTED_LANGUAGES) {
        const dict = MESSAGES[code];
        assert.ok(dict, `Missing locale dictionary: ${code}`);
        const keys = Object.keys(dict).sort();
        assert.deepEqual(keys, baseKeys, `Key mismatch in locale ${code}`);
        for (const k of keys) {
            assert.equal(typeof dict[k], 'string', `${code}.${k} must be a string`);
            assert.ok(dict[k].trim().length > 0, `${code}.${k} must not be empty`);
        }
    }
});

test('resolveLanguage handles auto locale detection and explicit overrides', () => {
    assert.equal(resolveLanguage('auto', 'ru-RU'), 'ru');
    assert.equal(resolveLanguage('auto', 'uk-UA'), 'uk');
    assert.equal(resolveLanguage('auto', 'sv-SE'), 'sv');
    assert.equal(resolveLanguage('auto', 'de-DE'), 'en');
    assert.equal(resolveLanguage('auto', ''), 'en');
    assert.equal(resolveLanguage('uk', 'en-US'), 'uk');
    assert.equal(resolveLanguage('invalid', 'sv-SE'), 'sv');
});

test('t() substitutes placeholders and falls back cleanly', () => {
    assert.equal(t('ru', 'statusUnloaded', { count: 7 }), 'Выгружено вкладок: 7');
    assert.equal(t('en', 'quickMoveMoved', { count: 2, name: 'Work' }), 'Moved 2 tab(s) → Work');
    assert.equal(t('sv', 'optRowHeightEffective', { px: 28 }), 'effektiv: 28px för aktuell teckenstorlek');
    assert.equal(t('uk', 'missing_key_example'), 'missing_key_example');
});

test('sanitizePrefs clamps numeric bounds and validates enums', () => {
    const clean = sanitizePrefs({
        language: 'xx',
        theme: 'neon',
        tabFontSize: 99,
        folderFontSize: 4,
        rowHeight: 100,
        indentPx: 1,
        maxTreeDepth: 50,
        autosaveIntervalMin: -5,
        autosaveMaxCopies: 0,
        appendChildAt: 'middle',
        showChildCounts: 0,
        showGroupRail: 0,
        dimUnloadedTabs: 0,
        showAudioInWindowTitle: 0,
        autoNestChildren: 1
    });

    assert.equal(clean.language, DEFAULT_PREFS.language);
    assert.equal(clean.theme, DEFAULT_PREFS.theme);
    assert.equal(clean.tabFontSize, 20);
    assert.equal(clean.folderFontSize, 10);
    assert.equal(clean.rowHeight, 36);
    assert.equal(clean.indentPx, 6);
    assert.equal(clean.maxTreeDepth, 12);
    assert.equal(clean.autosaveIntervalMin, 0);
    assert.equal(clean.autosaveMaxCopies, 1);
    assert.equal(clean.appendChildAt, DEFAULT_PREFS.appendChildAt);
    assert.equal(clean.showChildCounts, false);
    assert.equal(clean.showGroupRail, false);
    assert.equal(clean.dimUnloadedTabs, false);
    assert.equal(clean.showAudioInWindowTitle, false);
    assert.equal(clean.autoNestChildren, true);
});

test('getEffectiveRowHeight prevents clipping for large fonts', () => {
    assert.equal(getEffectiveRowHeight({ rowHeight: 22, tabFontSize: 12, folderFontSize: 12 }), 22);
    assert.equal(getEffectiveRowHeight({ rowHeight: 22, tabFontSize: 18, folderFontSize: 12 }), 26);
    assert.equal(getEffectiveRowHeight({ rowHeight: 22, tabFontSize: 14, folderFontSize: 22 }), 30);
    assert.equal(getEffectiveRowHeight({ rowHeight: 34, tabFontSize: 16, folderFontSize: 16 }), 34);
});

test('getWindowAudioPreface returns crisp monochrome symbol only for unmuted playing windows', () => {
    assert.equal(getWindowAudioPreface([], true), '');
    assert.equal(getWindowAudioPreface([{ audible: false, muted: false, discarded: false }], true), '');
    assert.equal(getWindowAudioPreface([{ audible: true, muted: false, discarded: true }], true), '');
    assert.equal(getWindowAudioPreface([{ audible: true, muted: true, discarded: false }], true), '');
    assert.equal(getWindowAudioPreface([
        { audible: true, muted: true, discarded: false },
        { audible: true, muted: false, discarded: false }
    ], true), '♫ ');
    assert.equal(getWindowAudioPreface([{ audible: true, muted: false, discarded: false }], false), '');
});
