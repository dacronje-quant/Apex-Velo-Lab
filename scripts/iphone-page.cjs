// The iPhone app's page (/app): the PC's index.html with the phone screens of mobile/ on top, made when it is asked for,
// so it is always the same version as the PC app. What it changes is in docs/IPHONE-APP.md.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const STYLES = ['apex-native', 'apex-shell', 'apex-ride', 'apex-train', 'apex-progress', 'apex-polish', 'apex-scene', 'apex-training', 'apex-activity', 'companion'];

function swap(html, from, to) {
  if (!html.includes(from)) throw new Error(`iphone-page: "${from}" is not in index.html any more - update scripts/iphone-page.cjs`);
  return html.replace(from, () => to);
}

function buildPage(html) {
  html = html.replace(/\r\n/g, '\n');
  html = swap(html, '<html lang="en">', '<html lang="en" class="apex-native apex-companion">');
  html = swap(html, 'content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
  html = swap(html, 'href="manifest.json"', 'href="manifest-iphone.json"');
  html = swap(html, '<title>Apex Velo Lab</title>', `<title>Apex Velo</title>
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Apex Velo">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="format-detection" content="telephone=no">`);
  html = swap(html, '</head>', `${STYLES.map((n) => `  <link rel="stylesheet" href="mobile/web/${n}.css">`).join('\n')}\n</head>`);
  return swap(html, '</body>', '  <script type="module" src="mobile/src/companion.js"></script>\n</body>');
}

let kept = null;
/** { body, etag } of the page; made again when index.html changes. */
function iphonePage(root) {
  const file = path.join(root, 'index.html'), at = fs.statSync(file).mtimeMs;
  if (!kept || kept.file !== file || kept.at !== at) {
    const body = Buffer.from(buildPage(fs.readFileSync(file, 'utf8')));
    kept = { file, at, body, etag: `W/"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"` };
  }
  return kept;
}

/** For a phone that is not on Tailscale (saved data is only answered over it) or that this server does not know. */
const NOT_HERE = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Apex Velo</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#060812;color:#f1f4ff;font:17px/1.5 -apple-system,system-ui,sans-serif}main{max-width:22rem;padding:24px}h1{font-size:24px}</style></head>
<body><main><h1>Open the Tailscale address</h1><p>The iPhone app works over Tailscale only, so that nobody else on this Wi-Fi can open your training data.</p>
<p>On your PC, open Settings, then Phone view, and scan the code under iPhone app.</p></main></body></html>`;

module.exports = { iphonePage, buildPage, NOT_HERE };
