// Uploads pictures from public/assets/uploads/<app>/ to the media bucket, writes their addresses into
// the pages and removes the files:
//
//   npm run media -- public/assets/uploads/photocraft/layers.webp
//   npm run media -- public/assets/uploads/photocraft
//
// The editor saves pictures from people without upload rights straight in public/assets/uploads/. Those
// belong to the app whose pages show them.
//
// A picture taken again under the same name replaces the earlier address in the pages.
// Uploading needs write access to the repository. The token comes from CRAFT_WIKI_TOKEN or `gh auth token`.
import { execFileSync } from 'node:child_process';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVisuals } from '../src/data/appVisuals.mjs';
import { pictureName } from '../worker/media.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const uploads = join(root, 'public/assets/uploads');
const pagesFolder = join(root, 'src/content/docs');
const site = process.env.CRAFT_WIKI_URL ?? 'https://craft.wiki';

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const repositoryPath = (folder, file) => {
  const paths = [...new Set([file, encodeURI(file)])].map(escape).join('|');
  return new RegExp(`(?<![\\w/.-])(?:https://craft\\.wiki)?/assets/uploads/${folder && `${escape(folder)}/`}(?:${paths})(?!\\.?[\\w-])`, 'g');
};

// The app whose pages show a picture. `pages` maps paths in src/content/docs/ to text.
export function findApp(pages, { folder, file }) {
  if (folder) return folder;
  const path = repositoryPath(folder, file);
  const apps = new Set([...pages].filter(([, text]) => text.search(path) >= 0).map(([page]) => page.match(/^apps[\\/]([^\\/]+)[\\/]/)?.[1]));
  const [app] = apps;
  if (apps.size !== 1 || !app) throw new Error(`${file}: move it to public/assets/uploads/<app>/, because the pages of ${apps.size ? 'several apps' : 'no app'} show it`);
  return app;
}

// Replaces a picture's repository path and its earlier address in every page. `pages` maps paths to text.
// `folder` is the picture's folder in /assets/uploads/, '' for none.
// When the pages hold several earlier addresses with this name, they are different pictures, so those
// stay and are returned.
export function replaceAddress(pages, { app, folder, file, url }) {
  const path = repositoryPath(folder, file);
  const media = new RegExp(`${escape(new URL(url).origin)}/${escape(app)}/${escape(pictureName(file))}-[0-9a-f]{12}\\.(?:webp|png|jpg|avif)`, 'g');
  const earlier = new Set([...pages.values()].flatMap((text) => text.match(media) ?? []));
  earlier.delete(url);
  let used = false;
  for (const [page, text] of pages) {
    let next = text.replace(path, () => url);
    if (earlier.size === 1) next = next.replace(media, () => url);
    used ||= next.includes(url);
    pages.set(page, next);
  }
  return { used, ambiguous: earlier.size > 1 ? [...earlier] : [] };
}

const listPictures = async (argument) => {
  const path = resolve(argument);
  const paths = (await stat(path)).isDirectory()
    ? (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => join(path, name))
    : [path];
  return paths.filter((name) => /\.(webp|png|jpe?g|avif)$/i.test(name)).map((name) => {
    const parts = relative(uploads, name).split(sep);
    if (parts.length > 2 || parts[0] === '..') throw new Error(`${name} is not in public/assets/uploads/<app>/`);
    return { path: name, folder: parts.length === 2 ? parts[0] : '', file: parts.at(-1) };
  });
};

const upload = async ({ path, app, file }, token) => {
  const response = await fetch(`${site}/api/media?${new URLSearchParams({ app, name: file })}`, {
    method: 'POST',
    headers: { Authorization: `token ${token}` },
    body: await readFile(path),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${file}: ${result.message ?? `upload failed (${response.status})`}`);
  return result;
};

const main = async (args) => {
  if (!args.length) throw new Error('Name the pictures or a folder in public/assets/uploads/<app>/');
  const pages = new Map();
  for (const page of await readdir(pagesFolder, { recursive: true })) {
    if (/\.mdx?$/.test(page)) pages.set(page, await readFile(join(pagesFolder, page), 'utf8'));
  }
  const before = new Map(pages);
  const all = (await Promise.all(args.map(listPictures))).flat().map((picture) => ({ ...picture, app: findApp(pages, picture) }));
  // The app's main picture stays in the repository: the build draws it into the Discord previews.
  const isMain = ({ folder, file }) => appVisuals[folder]?.hero === file;
  for (const { file } of all.filter(isMain)) console.log(`${file} stays in the repository: it is the app's main picture`);
  const pictures = all.filter((picture) => !isMain(picture));
  const names = new Map();
  for (const { app, file } of pictures) {
    const name = `${app}/${pictureName(file)}`;
    if (names.has(name)) throw new Error(`${names.get(name)} and ${file} would get the same name; rename one`);
    names.set(name, file);
  }

  const token = process.env.CRAFT_WIKI_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  // Every upload finishes before a page changes, so a failed run leaves the pages alone.
  const uploaded = [];
  for (const picture of pictures) uploaded.push({ ...picture, ...(await upload(picture, token)) });

  for (const picture of uploaded) {
    const { used, ambiguous } = replaceAddress(pages, picture);
    if (ambiguous.length) console.log(`${picture.file}: the pages show several pictures with this name, change them by hand:\n  ${ambiguous.join('\n  ')}`);
    if (!used || ambiguous.length) console.log(picture.markdown);
  }
  let changed = 0;
  for (const [page, text] of pages) {
    if (text === before.get(page)) continue;
    await writeFile(join(pagesFolder, page), text);
    changed += 1;
  }
  for (const { path } of uploaded) await rm(path);
  console.log(`Uploaded ${uploaded.length} pictures and changed ${changed} pages`);
};

if (process.argv[1] && basename(process.argv[1]) === 'media.mjs') {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  });
}
