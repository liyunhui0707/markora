'use strict';
// Shared syntax check only. The main process still derives the destination
// from a bound file and its current revision, then verifies the actual path.
function decodeLocalPath(href) {
  if (typeof href !== 'string' || !href || /[?#]/.test(href)) return null;
  let decoded;
  try { decoded = decodeURIComponent(href); } catch { return null; }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)|[\x00-\x1f\x7f\\]/i.test(decoded)
      || decoded.split('/').some(part => part.startsWith('.') && part !== '.' && part !== '..')) return null;
  return decoded;
}
module.exports = { decodeLocalPath };
