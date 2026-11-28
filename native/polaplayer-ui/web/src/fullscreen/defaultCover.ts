// PolaPlayer unified default cover artwork (emerald / deep-teal aurora + vinyl disc).
// Rendered once onto a 640x640 offscreen canvas as a PNG data URL so Chromium/WebView2,
// AMLL MeshGradientRenderer (createImageBitmap), CSS background-image, and Canvas2D
// consume it with zero network requests and zero console warnings.

const COVER_SIZE = 640;

let cachedDefaultCoverUrl: string | null = null;

function buildFallbackSvgDataUrl(): string {
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${COVER_SIZE}" height="${COVER_SIZE}" viewBox="0 0 640 640">`,
    '<defs>',
    '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="#0b1d24"/>',
    '<stop offset="52%" stop-color="#103738"/>',
    '<stop offset="100%" stop-color="#0d192b"/>',
    '</linearGradient>',
    '<radialGradient id="g1" cx="18%" cy="18%" r="58%">',
    '<stop offset="0%" stop-color="#2ce68a" stop-opacity="0.52"/>',
    '<stop offset="55%" stop-color="#1ed760" stop-opacity="0.18"/>',
    '<stop offset="100%" stop-color="#1ed760" stop-opacity="0"/>',
    '</radialGradient>',
    '<radialGradient id="g2" cx="84%" cy="80%" r="58%">',
    '<stop offset="0%" stop-color="#1fb5c8" stop-opacity="0.48"/>',
    '<stop offset="55%" stop-color="#1496a8" stop-opacity="0.16"/>',
    '<stop offset="100%" stop-color="#1496a8" stop-opacity="0"/>',
    '</radialGradient>',
    '<radialGradient id="g3" cx="82%" cy="18%" r="48%">',
    '<stop offset="0%" stop-color="#3e4c8a" stop-opacity="0.42"/>',
    '<stop offset="100%" stop-color="#3e4c8a" stop-opacity="0"/>',
    '</radialGradient>',
    '<radialGradient id="disc" cx="38%" cy="34%" r="68%">',
    '<stop offset="0%" stop-color="#252e32"/>',
    '<stop offset="62%" stop-color="#13181b"/>',
    '<stop offset="100%" stop-color="#0b0e11"/>',
    '</radialGradient>',
    '<linearGradient id="lbl" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0%" stop-color="#2de383"/>',
    '<stop offset="100%" stop-color="#11876b"/>',
    '</linearGradient>',
    '</defs>',
    '<rect width="640" height="640" fill="url(#bg)"/>',
    '<rect width="640" height="640" fill="url(#g1)"/>',
    '<rect width="640" height="640" fill="url(#g2)"/>',
    '<rect width="640" height="640" fill="url(#g3)"/>',
    '<circle cx="320" cy="328" r="208" fill="#000000" fill-opacity="0.34"/>',
    '<circle cx="320" cy="320" r="206" fill="url(#disc)" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>',
    '<circle cx="320" cy="320" r="180" fill="none" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1.2"/>',
    '<circle cx="320" cy="320" r="158" fill="none" stroke="#ffffff" stroke-opacity="0.05" stroke-width="1.2"/>',
    '<circle cx="320" cy="320" r="136" fill="none" stroke="#ffffff" stroke-opacity="0.055" stroke-width="1.2"/>',
    '<circle cx="320" cy="320" r="114" fill="none" stroke="#ffffff" stroke-opacity="0.05" stroke-width="1.2"/>',
    '<circle cx="320" cy="320" r="78" fill="url(#lbl)"/>',
    '<circle cx="320" cy="320" r="64" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="1.5"/>',
    '<circle cx="320" cy="320" r="16" fill="#0c1417" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>',
    '</svg>'
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function drawDefaultCoverPng(): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = COVER_SIZE;
  canvas.height = COVER_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const s = COVER_SIZE;
  const cx = s / 2;
  const cy = s / 2;

  // 1. Deep pine-teal base gradient
  const baseGrad = ctx.createLinearGradient(0, 0, s, s);
  baseGrad.addColorStop(0, '#0b1d24');
  baseGrad.addColorStop(0.52, '#103738');
  baseGrad.addColorStop(1, '#0d192b');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, s, s);

  // 2. Multi-quadrant aurora glows (gives AMLL MeshGradientRenderer rich flowing tones)
  const glows: Array<[number, number, number, string, string]> = [
    [s * 0.17, s * 0.18, s * 0.58, 'rgba(44, 230, 138, 0.50)', 'rgba(30, 215, 96, 0)'],
    [s * 0.84, s * 0.80, s * 0.58, 'rgba(31, 181, 200, 0.48)', 'rgba(20, 150, 168, 0)'],
    [s * 0.83, s * 0.17, s * 0.50, 'rgba(62, 76, 138, 0.44)', 'rgba(46, 59, 110, 0)'],
    [s * 0.18, s * 0.84, s * 0.46, 'rgba(40, 184, 120, 0.34)', 'rgba(40, 184, 120, 0)']
  ];
  for (const [gx, gy, gr, c0, c1] of glows) {
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }

  // 3. Soft radial vignette for depth
  const vig = ctx.createRadialGradient(cx, cy, s * 0.22, cx, cy, s * 0.72);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(4, 10, 14, 0.34)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, s, s);

  // 4. Vinyl disc drop shadow
  const discR = s * 0.325;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, discR, 0, Math.PI * 2);
  ctx.fillStyle = '#0e1316';
  ctx.fill();
  ctx.restore();

  // 5. Vinyl disc body
  const discGrad = ctx.createRadialGradient(cx - discR * 0.25, cy - discR * 0.28, discR * 0.08, cx, cy, discR);
  discGrad.addColorStop(0, '#273136');
  discGrad.addColorStop(0.58, '#141a1d');
  discGrad.addColorStop(1, '#0b0f12');
  ctx.beginPath();
  ctx.arc(cx, cy, discR, 0, Math.PI * 2);
  ctx.fillStyle = discGrad;
  ctx.fill();

  // 6. Diagonal vinyl sheen wedges
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, discR - 2, 0, Math.PI * 2);
  ctx.clip();
  const sheen = ctx.createLinearGradient(cx - discR, cy - discR, cx + discR, cy + discR);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(0.42, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
  sheen.addColorStop(0.58, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(cx - discR, cy - discR, discR * 2, discR * 2);
  ctx.restore();

  // 7. Concentric vinyl grooves
  const grooveFracs = [0.91, 0.84, 0.77, 0.70, 0.63, 0.56, 0.49];
  for (let i = 0; i < grooveFracs.length; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, discR * grooveFracs[i], 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  // Outer hairline rim highlight
  ctx.beginPath();
  ctx.arc(cx, cy, discR - 1, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 8. PolaPlayer emerald-teal center label
  const labelR = discR * 0.375;
  const labelGrad = ctx.createLinearGradient(cx - labelR, cy - labelR, cx + labelR, cy + labelR);
  labelGrad.addColorStop(0, '#32e88a');
  labelGrad.addColorStop(0.55, '#1ac77a');
  labelGrad.addColorStop(1, '#107e76');
  ctx.beginPath();
  ctx.arc(cx, cy, labelR, 0, Math.PI * 2);
  ctx.fillStyle = labelGrad;
  ctx.fill();

  // Label inner decorative ring
  ctx.beginPath();
  ctx.arc(cx, cy, labelR * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle dark collar around spindle
  ctx.beginPath();
  ctx.arc(cx, cy, labelR * 0.32, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8, 16, 20, 0.28)';
  ctx.fill();

  // 9. Center spindle hole
  const holeR = discR * 0.08;
  ctx.beginPath();
  ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
  ctx.fillStyle = '#0c1417';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.30)';
  ctx.lineWidth = 2;
  ctx.stroke();

  try {
    const url = canvas.toDataURL('image/png');
    if (url && url.startsWith('data:image/png')) return url;
  } catch {
    // Fall back to SVG data URL below
  }
  return null;
}

export function getDefaultCoverUrl(): string {
  if (!cachedDefaultCoverUrl) {
    cachedDefaultCoverUrl = drawDefaultCoverPng() || buildFallbackSvgDataUrl();
  }
  return cachedDefaultCoverUrl;
}
