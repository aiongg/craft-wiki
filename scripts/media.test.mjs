import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planPicture, writeAddress } from './media.mjs';

const url = 'https://media.craft.wiki/photocraft/layers-aaaaaaaaaaaa.webp';
const old = 'https://media.craft.wiki/photocraft/layers-bbbbbbbbbbbb.png';
const page = 'apps/photocraft/a.md';
// Plans and rewrites one page; the text comes back unchanged when the picture has to stay.
const run = (text, file = 'Layers.webp', { folder = 'photocraft', replace = false } = {}) => {
  const pages = new Map([[page, text]]);
  const plan = planPicture(pages, { folder, file }, replace);
  if (!plan.skip) writeAddress(pages, { folder, file, url, ...plan });
  return { ...plan, text: pages.get(page) };
};
const base = '/assets/uploads/photocraft/';

test('every way a page writes a path becomes the address', () => {
  const wraps = [(p) => `![x](${p})`, (p) => `![x](${p} "Title")![y](${p})`, (p) => `![x](<${p}>)`, (p) => `<img src="${p}" alt="">`, (p) => `<img src='${p}'>`, (p) => `cover: ${p}\n`, (p) => `See ${p}.`];
  const files = {
    'Layers.webp': ['Layers.webp'],
    'my layers.png': ['my%20layers.png'],
    'Shot (1).png': ['Shot%20(1).png', 'Shot%20%281%29.png'],
    'a&b #1.png': ['a%26b%20%231.png', 'a&amp;b%20%231.png'],
    'e\u0301.png': ['%c3%a9.png', '%C3%A9.png', 'é.png'],
  };
  for (const [file, forms] of Object.entries(files)) {
    for (const form of forms) {
      for (const wrap of wraps) {
        for (const prefix of [base, `https://craft.wiki${base}`]) assert.equal(run(wrap(prefix + form), file).text, wrap(url), wrap(prefix + form));
      }
    }
  }
  assert.equal(run(`<img src="${base}my layers.png">`, 'my layers.png').text, `<img src="${url}">`);
});

test('other pictures keep their paths, and a picture no page shows stays', () => {
  for (const text of [
    `![x](${base}Layers.webp.png)`,
    `![x](${base}Layers.webp%20copy.webp)`,
    `<img src="${base}Layers.webp copy.webp">`,
    `![x](${base}Big-Layers.webp)`,
    '![x](/assets/uploads/vectorcraft/Layers.webp)',
    '![x](/assets/uploads/Layers.webp)',
    `![x](https://example.com${base}Layers.webp)`,
    `![x](${old})`,
  ]) {
    assert.deepEqual(run(text), { skip: 'no page shows it', text });
  }
});

test('an uploaded address changes only with --replace, and only when the name stands for one picture', () => {
  const other = old.replace('bbbb', 'cccc');
  const again = { replace: true };
  assert.equal(run(`![x](${old}) ![y](${base}Layers.webp)`).text, `![x](${old}) ![y](${url})`);
  assert.equal(run(`![x](${old}) ![y](${base}Layers.webp)`, undefined, again).text, `![x](${old}) ![y](${url})`);
  assert.equal(run(`![x](${old}) ![y](${old})`, undefined, again).text, `![x](${url}) ![y](${url})`);
  assert.match(run(`![x](${old}) ![y](${other})`, undefined, again).skip, /several pictures/);
  assert.match(run('![x](https://media.craft.wiki/photocraft/layers-panel-bbbbbbbbbbbb.webp)', undefined, again).skip, /no page/);
  assert.match(run('![x](https://media.craft.wiki/photocraft/picture-bbbbbbbbbbbb.png)', 'レイヤー.png', again).skip, /letters/);
});

test('a picture outside the app folders belongs to the one app whose pages show it', () => {
  const text = '![x](/assets/uploads/My%20Layers.png)';
  const loose = { folder: '', file: 'My Layers.png' };
  assert.equal(run(text, loose.file, loose).text, `![x](${url})`);
  assert.match(planPicture(new Map([['apps/a/x.md', text], ['apps/b/x.md', text]]), loose).skip, /one app/);
  assert.match(planPicture(new Map([['index.mdx', text]]), loose).skip, /one app/);
  assert.match(planPicture(new Map(), loose, true).skip, /no page/);
});

test("an app's main picture stays", () => {
  assert.match(run(`![x](${base}hero.webp)`, 'hero.webp').skip, /main picture/);
});
