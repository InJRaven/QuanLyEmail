// Small local outline icon set. Every mark inherits text color: no CDN, logos,
// icon font, inline handlers, innerHTML, or per-path color palettes.
const shapes = Object.freeze({
  mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }], ['path', { d: 'm3 7 9 6 9-6' }]],
  dashboard: [['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 3, width: 7, height: 7, rx: 1 }], ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }]],
  profiles: [['rect', { x: 3, y: 3, width: 18, height: 14, rx: 2 }], ['path', { d: 'M8 21h8m-4-4v4M3 7h18' }]],
  users: [['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75' }], ['circle', { cx: 9, cy: 7, r: 4 }]],
  sync: [['path', { d: 'M20 7v5h-5M4 17v-5h5m-4-4a8 8 0 0 1 13-3l2 2M4 17l2 2a8 8 0 0 0 13-3' }]],
  search: [['circle', { cx: 10.5, cy: 10.5, r: 6.5 }], ['path', { d: 'm16 16 5 5' }]],
  eye: [['path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  'eye-off': [['path', { d: 'm3 3 18 18M10.6 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3 4M6.2 6.2A20 20 0 0 0 2 12s3.5 7 10 7a11 11 0 0 0 5.8-1.8M10 10a3 3 0 0 0 4 4' }]],
  queue: [['path', { d: 'M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01' }]],
  help: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4m.1 3h.01' }]],
  shield: [['path', { d: 'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Z' }], ['path', { d: 'm9 12 2 2 4-4' }]],
  download: [['path', { d: 'M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  trash: [['path', { d: 'M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6m4-6v6' }]],
  archive: [['rect', { x: 3, y: 3, width: 18, height: 5, rx: 1 }], ['path', { d: 'M5 8v13h14V8m-9 4h4' }]],
  restore: [['path', { d: 'M3 10V4m0 6h6m-6 0a9 9 0 1 1 2 9' }]],
  pause: [['path', { d: 'M8 5v14M16 5v14' }]],
  play: [['path', { d: 'm8 4 12 8-12 8V4Z' }]],
  external: [['path', { d: 'M14 3h7v7m0-7-11 11M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6' }]],
  info: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 11v6m0-10h.01' }]],
  warning: [['path', { d: 'm12 3 10 18H2L12 3Zm0 6v5m0 3h.01' }]],
  check: [['path', { d: 'm5 12 4 4L19 6' }]],
  close: [['path', { d: 'm6 6 12 12M6 18 18 6' }]],
  link: [['path', { d: 'm10 13 4-4m-6 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 3 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0' }]],
  unplug: [['path', { d: 'm3 3 18 18M9 3v4m6-4v4M5 7h14m-2 0v5a5 5 0 0 1-5 5v4M7 7v5a5 5 0 0 0 5 5' }]],
  clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
  menu: [['path', { d: 'M4 6h16M4 12h16M4 18h16' }]],
  spark: [['path', { d: 'm12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z' }]],
});

export function icon(name, className = '') {
  if (!Object.hasOwn(shapes, name)) throw new Error(`Unknown local icon: ${name}`);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: `ui-icon ${className}`.trim() })) svg.setAttribute(key, value);
  for (const [tag, attributes] of shapes[name]) {
    const child = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, value);
    svg.append(child);
  }
  return svg;
}

export function applyIcons(root = document) {
  for (const node of root.querySelectorAll('[data-icon]')) {
    if (node.querySelector('.ui-icon')) continue;
    node.prepend(icon(node.dataset.icon));
  }
}

export function setButtonContent(node, label, name) {
  const text = document.createElement('span'); text.textContent = label;
  node.replaceChildren(...(name ? [icon(name), text] : [text]));
}