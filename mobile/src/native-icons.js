/** Icons only the phone app uses, added to the page's own sprite (index.html) in the same 24 px outline style. */
const SYMBOLS = {
  'i-av-today': '<circle cx="12" cy="12" r="4"/><path d="M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M5.6 18.4l1.3-1.3M17.1 6.9l1.3-1.3"/>',
  'i-av-bike': '<circle cx="5.8" cy="16.2" r="3.8"/><circle cx="18.2" cy="16.2" r="3.8"/><path d="M5.8 16.2 9 9.4h6.6l2.6 6.8M9 9.4l3 6.8 3.6-6.8M7.4 7h3M14.8 9.4l-.9-2.9h2.6"/>',
  'i-av-run': '<circle cx="14.6" cy="4.6" r="1.8"/><path d="m6 10.6 3.4-2.7 4.2 1.2-2.7 5 3.6 2.6-.9 4.3M10.9 14.1l-2 3.6H5M13.6 9.1l2 2.6h3.4"/>',
  'i-av-server': '<rect x="3.5" y="4" width="17" height="6.8" rx="2"/><rect x="3.5" y="13.2" width="17" height="6.8" rx="2"/><path d="M7.4 7.4h.01M7.4 16.6h.01M11 7.4h5.5M11 16.6h5.5"/>'
};

export function installIcons(doc) {
  const sprite = doc.getElementById('i-grid')?.parentNode;
  if (!sprite || doc.getElementById('i-av-today')) return;
  const box = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  box.innerHTML = Object.entries(SYMBOLS).map(([id, d]) => `<symbol id="${id}" viewBox="0 0 24 24">${d}</symbol>`).join('');
  sprite.append(...box.children);
}
