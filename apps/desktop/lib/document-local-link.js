'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { failure } = require('./document-contract');
const { decodeLocalPath } = require('./document-local-path');

const previewable = new Set(['.pdf', '.mp3', '.png', '.jpg', '.jpeg', '.json']);
const inside = (base, file) => file.startsWith(base + path.sep);

// Only a link in the current main-owned projection can name a target. Quick Look
// previews known document types. Finder selects other items without launching them.
function visitLocalLink({ source, projectSource, position, filePath, preview, reveal }) {
  if (!Number.isSafeInteger(position) || position < 0) return failure('invalid-request');
  if (!filePath) return failure('link-document-unbound');
  const projection = projectSource(source);
  const contains = span => position >= span.from && position < span.to;
  const extended = projection.extended?.find(contains);
  const href = extended ? extended.links?.find(contains)?.href
    : projection.spans.find(contains)?.link?.href;
  const decoded = decodeLocalPath(href);
  if (!decoded) return failure('link-unsupported');
  try {
    const base = path.dirname(filePath);
    const target = path.resolve(base, decoded);
    if ((!inside(os.homedir(), target) && !inside(base, target)) || target.split(path.sep).some(part => part.startsWith('.'))) return failure('link-unsupported');
    const canonical = fs.realpathSync(target);
    if (canonical !== target) return failure('link-unsupported');
    const stat = fs.statSync(target);
    if (stat.isFile() && previewable.has(path.extname(target).toLowerCase()) && preview) preview(target);
    else if ((stat.isDirectory() || stat.isFile()) && reveal) reveal(target);
    else return failure('link-unsupported');
    return { ok: true };
  } catch (error) {
    return failure(['ENOENT', 'ENOTDIR'].includes(error.code) ? 'link-missing' : 'link-unavailable');
  }
}
module.exports = { visitLocalLink };
