import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findApp, replaceAddress } from './media.mjs';

const url = 'https://media.craft.wiki/photocraft/layers-aaaaaaaaaaaa.webp';
const old = 'https://media.craft.wiki/photocraft/layers-bbbbbbbbbbbb.png';
const picture = { app: 'photocraft', folder: 'photocraft', file: 'Layers.webp', url };
const run = (text, more = {}) => {
  const pages = new Map([['a.md', text]]);
  return { ...replaceAddress(pages, { ...picture, ...more }), text: pages.get('a.md') };
};

test('repository paths become the address, in Markdown, HTML and frontmatter', () => {
  const path = '/assets/uploads/photocraft/Layers.webp';
  for (const wrap of [(p) => `![x](${p})`, (p) => `![x](${p} "Title")`, (p) => `<img src="${p}" alt="">`, (p) => `cover: ${p}\n`]) {
    assert.equal(run(wrap(path)).text, wrap(url));
    assert.equal(run(wrap(`https://craft.wiki${path}`)).text, wrap(url));
  }
  assert.equal(run('![x](/assets/uploads/photocraft/my%20layers.webp)', { file: 'my layers.webp' }).text, `![x](${url})`);
});

test('other pictures keep their paths', () => {
  for (const text of [
    '![x](/assets/uploads/photocraft/Layers.webp.png)',
    '![x](/assets/uploads/photocraft/Big-Layers.webp)',
    '![x](/assets/uploads/vectorcraft/Layers.webp)',
    '![x](https://example.com/assets/uploads/photocraft/Layers.webp)',
    '![x](https://media.craft.wiki/photocraft/layers-panel-bbbbbbbbbbbb.webp)',
  ]) {
    assert.deepEqual(run(text), { used: false, ambiguous: [], text });
  }
});

test('a picture taken again replaces its earlier address, unless the name stands for several', () => {
  assert.equal(run(`![x](${old}) ![y](${old})`).text, `![x](${url}) ![y](${url})`);
  assert.equal(run(`![x](${url})`).used, true);
  const other = old.replace('bbbb', 'cccc');
  const several = run(`![x](${old}) ![y](${other})`);
  assert.equal(several.text, `![x](${old}) ![y](${other})`);
  assert.deepEqual(several.ambiguous, [old, other]);
});

test('a picture outside the app folders belongs to the one app whose pages show it', () => {
  const loose = { folder: '', file: 'My Layers.png' };
  const text = '![x](/assets/uploads/My%20Layers.png)';
  const pages = new Map([['apps/photocraft/layers.md', text], ['index.mdx', '![x](/assets/uploads/photocraft/My%20Layers.png)']]);
  assert.equal(findApp(pages, loose), 'photocraft');
  replaceAddress(pages, { ...picture, ...loose });
  assert.equal(pages.get('apps/photocraft/layers.md'), `![x](${url})`);
  assert.match(pages.get('index.mdx'), /assets\/uploads\/photocraft/);
  assert.throws(() => findApp(pages, loose), /no app/);
  assert.throws(() => findApp(new Map([['apps/a/x.md', text], ['apps/b/x.md', text]]), loose), /several apps/);
  assert.throws(() => findApp(new Map([['index.mdx', text]]), loose), /no app|several/);
});
