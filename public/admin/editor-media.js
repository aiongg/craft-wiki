// Uploads pictures dropped or pasted into a page's text to the media bucket. Sveltia links an <img>
// dropped from another web page by its address, so each uploaded picture is handed over as such a drop.
import { uploadPicture } from './media.js';

const TYPES = ['image/webp', 'image/png', 'image/jpeg', 'image/avif'];
// No upload right (a contributor working on a fork) or no bucket (a preview build): Sveltia adds the
// picture to the commit instead.
const COMMIT_INSTEAD = [401, 403, 404, 503];

let handingOver = false;

const drop = (editor, fill) => {
  const dataTransfer = new DataTransfer();
  fill(dataTransfer);
  handingOver = true;
  editor.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  handingOver = false;
};

const status = document.createElement('div');
status.setAttribute('role', 'status');
status.style.cssText = 'position:fixed;inset:auto 1rem 1rem auto;z-index:9999;padding:.6rem 1rem;border-radius:.4rem;background:#b9cbff;color:#111217;font:14px system-ui,sans-serif';

const upload = async (app, editor, files) => {
  status.textContent = files.length > 1 ? `Uploading ${files.length} pictures…` : 'Uploading picture…';
  document.body.append(status);
  const errors = [];
  for (const file of files) {
    try {
      const { url } = await uploadPicture(app, file);
      const img = document.createElement('img');
      img.setAttribute('src', url);
      drop(editor, (data) => data.setData('text/html', img.outerHTML));
    } catch (error) {
      if (COMMIT_INSTEAD.includes(error.status)) drop(editor, (data) => data.items.add(file));
      else errors.push(`${file.name}: ${error.message}`);
    }
  }
  status.remove();
  if (errors.length) alert(`These pictures were not added:\n${errors.join('\n')}`);
};

const intercept = (event) => {
  if (handingOver) return;
  const editor = event.target instanceof Element && event.target.closest('.lexical-root');
  const app = location.hash.match(/^#\/collections\/([^/?]+)/)?.[1];
  const files = [...((event.dataTransfer ?? event.clipboardData)?.files ?? [])];
  if (!editor || !app || !files.length || !files.every(({ type }) => TYPES.includes(type))) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  upload(app, editor, files);
};

window.addEventListener('drop', intercept, true);
window.addEventListener('paste', intercept, true);
