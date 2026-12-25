import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowState, addFolder, addTab, moveNodes } from '../src/shared/tree-model.js';
import { suggestFoldersForTab } from '../src/shared/folder-suggest.js';

function buildFixture() {
    const win1 = createWindowState(1);
    const fGh = addFolder(win1, { id: 'f_gh', name: 'Code Stuff', icon: '💻' });
    const fRecipes = addFolder(win1, { id: 'f_cook', name: 'Cooking & Food', icon: '🍳' });
    const fRu = addFolder(win1, { id: 'f_ru', name: 'Ремонт авто', icon: '🛠️' });

    const win2 = createWindowState(2);
    const fDocs = addFolder(win2, { id: 'f_docs', name: 'Playwright QA', icon: '🧪' });

    addTab(win1, { id: 1 });
    addTab(win1, { id: 2 });
    addTab(win1, { id: 3 });
    moveNodes({ 1: win1 }, 1, 1, [{ kind: 'tab', id: 1 }], fGh.id, 0);
    moveNodes({ 1: win1 }, 1, 1, [{ kind: 'tab', id: 2 }], fRecipes.id, 0);
    moveNodes({ 1: win1 }, 1, 1, [{ kind: 'tab', id: 3 }], fRu.id, 0);

    addTab(win2, { id: 4 });
    moveNodes({ 2: win2 }, 2, 2, [{ kind: 'tab', id: 4 }], fDocs.id, 0);

    return [
        {
            windowId: 1,
            windowIndex: 1,
            state: win1,
            tabMetaById: {
                1: { id: 1, title: 'mozilla/gecko-dev', url: 'https://github.com/mozilla/gecko-dev' },
                2: { id: 2, title: 'Best pasta recipe', url: 'https://recipes.example/pasta' },
                3: { id: 3, title: 'Замена масла Honda CR-V', url: 'https://auto.example/oil' }
            }
        },
        {
            windowId: 2,
            windowIndex: 2,
            state: win2,
            tabMetaById: {
                4: { id: 4, title: 'Assertions guide', url: 'https://playwright.dev/docs/assertions' }
            }
        }
    ];
}

test('suggests folder by exact hostname/path affinity', () => {
    const data = buildFixture();
    const res = suggestFoldersForTab({ id: 99, title: 'New PR', url: 'https://github.com/mozilla/web-ext' }, data);
    assert.ok(res.length > 0);
    assert.equal(res[0].folderId, 'f_gh');
    assert.equal(res[0].reason, 'domain');
});

test('suggests folder across windows by keyword overlap (including Cyrillic)', () => {
    const data = buildFixture();
    const qa = suggestFoldersForTab({ id: 100, title: 'Playwright locator tips', url: 'https://blog.example/tips' }, data);
    assert.equal(qa[0].folderId, 'f_docs');
    assert.equal(qa[0].windowId, 2);

    const auto = suggestFoldersForTab({ id: 101, title: 'Фильтр масла для авто', url: 'https://shop.example/part' }, data);
    assert.equal(auto[0].folderId, 'f_ru');
});

test('applies MRU boost when no domain/keyword matches', () => {
    const data = buildFixture();
    const res = suggestFoldersForTab({ id: 102, title: 'Random page', url: 'https://unknown.invalid/xyz' }, data, ['1:f_cook']);
    assert.equal(res[0].folderId, 'f_cook');
    assert.equal(res[0].reason, 'recent');
});
