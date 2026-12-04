import styles from '../styles.css?raw';

/**
 * Save what's on screen as a single self-contained HTML file: charts (SVG),
 * table and settings are copied as they are now. Inputs are swapped for their
 * values. With `hideNames`, every element marked `.names` is removed so only
 * numbers remain.
 */
export function downloadSnapshot(root: HTMLElement, title: string, hideNames: boolean) {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.no-export').forEach((el) => el.remove());
  if (hideNames) clone.querySelectorAll('.names').forEach((el) => el.remove());
  // Keep the size Recharts gave each chart so it doesn't collapse without JS.
  clone.querySelectorAll('svg').forEach((svg) => svg.setAttribute('style', `${svg.getAttribute('style') ?? ''};max-width:100%;height:auto`));

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${styles}
.export-only { display: revert !important; }
</style></head>
<body>${clone.outerHTML}</body></html>`;

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
}
