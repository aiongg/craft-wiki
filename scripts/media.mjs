// Uploads pictures from public/assets/uploads/ to the media bucket, writes their addresses into the
// pages that show them and removes the files:
//
//   npm run media -- public/assets/uploads/photocraft/layers.webp
//   npm run media -- public/assets/uploads/photocraft
//
// For pictures taken again under the name they were uploaded with, --replace puts the new address in
// place of the old one:
//
//   npm run media -- --replace public/assets/uploads/photocraft/layers.webp
//
// A picture that no page shows stays where it is.
// The token comes from CRAFT_WIKI_TOKEN or `gh auth token`. Its owner needs write access to the repository.
import { execFileSync } from 'node:child_process';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVisuals } from '../src/data/appVisuals.mjs';
import { pictureName } from '../worker/media.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const uploads = join(root, 'public/assets/uploads');
const source = join(root, 'src');
const site = process.env.CRAFT_WIKI_URL ?? 'https://craft.wiki';

// Makes a path as a page writes it (percent-encoded, with &amp;, any accent form) equal to the path on disk.
const plain = (text) =>
  text
    .replaceAll('&amp;', '&')
    .replace(/(?:%[0-9a-f]{2})+/gi, (codes) => {
      try {
        return decodeURIComponent(codes);
      } catch {
        return codes;
      }
    })
    .normalize('NFC');

const closing = { '"': '"', "'": "'", '<': '>' };

// Calls `change` with each picture path under /assets/uploads/ and puts its result, if any, in the path's
// place. A path in quotes or angle brackets ends at the closing one; any other ends at its extension.
const changePaths = (text, change) =>
  text.replace(/(^|[^\w/.-])((?:https:\/\/craft\.wiki)?\/assets\/uploads\/)([^\n"'<>]+)(?=(["'>]?))/gm, (all, before, base, rest, after) => {
    const path = after && closing[before] === after ? rest : rest.match(/^\S+?\.(?:webp|png|jpe?g|avif)(?!\.?[\w%-])/i)?.[0];
    if (!path) return before + base + changePaths(rest, change);
    return before + (change(plain(path)) ?? base + path) + changePaths(rest.slice(path.length), change);
  });

const pathOf = ({ folder, file }) => plain(folder ? `${folder}/${file}` : file);

const addresses = (text, app, file) =>
  text.match(new RegExp(`https://media\\.craft\\.wiki/${app}/${pictureName(file)}-[0-9a-f]{12}\\.(?:webp|png|jpg|avif)`, 'g')) ?? [];

// Finds the app a picture belongs to and, with `replace`, the address it takes the place of. `pages` maps
// paths in src/content/docs/ to text, and `folder` is '' for a picture directly in public/assets/uploads/,
// where the editor puts pictures from people who cannot upload. Returns { skip } with the reason when the
// picture has to stay.
export function planPicture(pages, { folder, file }, replace = false) {
  if (appVisuals[folder]?.hero === file) return { skip: "it is the app's main picture, which the build draws into the Discord previews" };
  const path = pathOf({ folder, file });
  const shown = [...pages].filter(([, text]) => {
    let found = false;
    changePaths(text, (other) => void (found ||= other === path));
    return found;
  });
  const apps = new Set(folder ? [folder] : shown.map(([page]) => page.split(/[\\/]/)).map(([top, app]) => (top === 'apps' ? app : null)));
  const [app] = apps;
  if (shown.length) return apps.size === 1 && app ? { app } : { skip: 'it is not shown by the pages of exactly one app; move it to that app\'s folder' };
  if (!replace || !app) return { skip: 'no page shows it' };
  if (/[^\0-\x7f]/.test(file.normalize('NFKD').replace(/\p{M}/gu, ''))) return { skip: 'its name has letters that addresses leave out, so its old address is uncertain' };
  const earlier = new Set([...pages.values()].flatMap((text) => addresses(text, app, file)));
  if (earlier.size > 1) return { skip: `the pages show several pictures with this name:\n  ${[...earlier].join('\n  ')}` };
  return earlier.size ? { app, earlier: [...earlier][0] } : { skip: 'no page shows it' };
}

export function writeAddress(pages, { earlier, url, ...picture }) {
  const path = pathOf(picture);
  for (const [page, text] of pages) {
    pages.set(page, earlier ? text.replaceAll(earlier, () => url) : changePaths(text, (other) => (other === path ? url : undefined)));
  }
}

const listFiles = async (argument) => {
  const path = resolve(argument);
  const paths = (await stat(path)).isDirectory()
    ? (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => join(path, name))
    : [path];
  return paths.map((name) => {
    const parts = relative(uploads, name).split(sep);
    if (parts.length > 2 || parts[0] === '..') throw new Error(`${name} is not in public/assets/uploads/<app>/`);
    return [name, { path: name, folder: parts.length === 2 ? parts[0] : '', file: parts.at(-1) }];
  });
};

const readSource = async (folder, pattern) => {
  const names = (await readdir(folder, { recursive: true })).filter((name) => pattern.test(name));
  return new Map(await Promise.all(names.map(async (name) => [name, await readFile(join(folder, name), 'utf8')])));
};

const upload = async ({ path, app, file }, token) => {
  const response = await fetch(`${site}/api/media?${new URLSearchParams({ app, name: file })}`, {
    method: 'POST',
    headers: { Authorization: `token ${token}` },
    body: await readFile(path),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${file}: ${result.message ?? `upload failed (${response.status})`}`);
  return result.url;
};

const main = async (args) => {
  const replace = args.includes('--replace');
  const names = args.filter((argument) => argument !== '--replace');
  if (!names.length) throw new Error('Name the pictures or a folder in public/assets/uploads/');
  const files = new Map((await Promise.all(names.map(listFiles))).flat());
  const pagesFolder = join(source, 'content/docs');
  const pages = await readSource(pagesFolder, /\.mdx?$/);
  const before = new Map(pages);

  const pictures = [];
  for (const picture of files.values()) {
    const plan = /\.(webp|png|jpe?g|avif)$/i.test(picture.file)
      ? planPicture(pages, picture, replace)
      : { skip: 'only WebP, PNG, JPEG and AVIF pictures can be uploaded' };
    if (plan.skip) console.log(`${picture.file} stays: ${plan.skip}`);
    else if (plan.earlier && pictures.some(({ earlier }) => earlier === plan.earlier)) throw new Error(`${picture.file} and another picture would replace ${plan.earlier}`);
    else pictures.push({ ...picture, ...plan });
  }
  if (!pictures.length) return;

  const token = process.env.CRAFT_WIKI_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  // Every upload finishes before a page changes, so a failed run leaves the pages alone.
  for (const picture of pictures) picture.url = await upload(picture, token);
  for (const picture of pictures) writeAddress(pages, picture);
  const changed = [...pages].filter(([page, text]) => text !== before.get(page));
  for (const [page, text] of changed) await writeFile(join(pagesFolder, page), text);

  const rest = [...(await readSource(source, /\.(mdx?|astro|mjs|js|ts|css|json)$/)).values()].map(plain);
  for (const picture of pictures) {
    if (rest.some((text) => text.includes(`/assets/uploads/${pathOf(picture)}`))) console.log(`${picture.file} stays as well: something in src/ still uses its path`);
    else await rm(picture.path);
  }
  console.log(`Uploaded ${pictures.length} pictures and changed ${changed.length} pages`);
};

if (process.argv[1] && basename(process.argv[1]) === 'media.mjs') {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  });
}
