// Renders Lucide (ISC) SVG icons onto canvas, plus a few custom glyphs drawn to match the reference.
const NAMES = ['mic', 'eye', 'sparkles', 'globe', 'folder', 'settings', 'chevron-right', 'layout-grid', 'map-pin', 'layout-dashboard',
  'messages-square', 'sun', 'moon', 'search', 'arrow-left', 'x', 'check', 'file-text', 'presentation', 'sheet', 'file', 'image', 'palette',
  'calendar', 'mail', 'cloud-sun', 'bell', 'list-todo', 'brain', 'trash-2', 'plug', 'refresh-cw', 'camera', 'external-link', 'rotate-ccw',
  'power', 'volume-2', 'send', 'message-square-text', 'battery', 'battery-charging',
  'circle-play', 'tv', 'music', 'film', 'gamepad-2', 'map', 'shopping-cart', 'book-open', 'message-circle', 'video', 'headphones', 'users',
  'at-sign', 'briefcase', 'infinity', 'monitor-play', 'file-spreadsheet',
  'play', 'pause', 'skip-forward', 'skip-back', 'square', 'volume-1', 'list-music', 'house', 'shuffle', 'timer', 'info', 'layers', 'box', 'lightbulb', 'folder-open', 'sparkles', 'lock', 'lock-open', 'plus', 'copy', 'arrow-up', 'arrow-down', 'chevron-left', 'pencil', 'undo-2', 'save', 'hand',
  'cloud', 'cloud-rain', 'cloud-drizzle', 'cloud-snow', 'cloud-fog', 'cloud-lightning',
  'rotate-3d', 'scale-3d', 'audio-lines', 'thermometer', 'mic-off', 'move-3d', 'scan-eye', 'images'];

const icons = new Map();

export async function loadIcons() {
  const parser = new DOMParser();
  await Promise.all(NAMES.map(async (n) => {
    const txt = await (await fetch(`vendor/icons/${n}.svg`)).text();
    const svg = parser.parseFromString(txt, 'image/svg+xml').documentElement;
    const ops = [];
    for (const el of svg.querySelectorAll('path,circle,rect,line,polyline,polygon,ellipse')) {
      const a = (k) => parseFloat(el.getAttribute(k) || '0');
      let d;
      switch (el.tagName) {
        case 'path': d = el.getAttribute('d'); break;
        case 'circle': d = `M ${a('cx') - a('r')} ${a('cy')} a ${a('r')} ${a('r')} 0 1 0 ${2 * a('r')} 0 a ${a('r')} ${a('r')} 0 1 0 ${-2 * a('r')} 0`; break;
        case 'ellipse': d = `M ${a('cx') - a('rx')} ${a('cy')} a ${a('rx')} ${a('ry')} 0 1 0 ${2 * a('rx')} 0 a ${a('rx')} ${a('ry')} 0 1 0 ${-2 * a('rx')} 0`; break;
        case 'line': d = `M ${a('x1')} ${a('y1')} L ${a('x2')} ${a('y2')}`; break;
        case 'polyline': case 'polygon': {
          const pts = el.getAttribute('points').trim().split(/[\s,]+/).map(Number);
          d = 'M ' + pts.join(' ') + (el.tagName === 'polygon' ? ' Z' : '');
          break;
        }
        case 'rect': {
          const x = a('x'), y = a('y'), w = a('width'), h = a('height'), r = Math.min(a('rx') || a('ry'), w / 2, h / 2);
          d = r ? `M ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w} ${y + r} V ${y + h - r} A ${r} ${r} 0 0 1 ${x + w - r} ${y + h} H ${x + r} A ${r} ${r} 0 0 1 ${x} ${y + h - r} V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y} Z`
            : `M ${x} ${y} h ${w} v ${h} h ${-w} Z`;
          break;
        }
      }
      if (d) ops.push(new Path2D(d));
    }
    icons.set(n, ops);
  }));
}

/** Draw icon `name` with its top-left at (x, y), `size` px square. */
export function icon(ctx, name, x, y, size, color, stroke = 1.75) {
  const ops = icons.get(name);
  if (!ops) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = (stroke * 24) / size; // stroke is given in design px
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const p of ops) ctx.stroke(p);
  ctx.restore();
}

// --- custom glyphs matching the reference image -------------------------------------------

export function messageBubble(ctx, x, y, w, h, fill, dots) {
  ctx.save();
  const r = h * 0.28;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h * 0.78, r);
  ctx.moveTo(x + w * 0.2, y + h * 0.7);
  ctx.lineTo(x + w * 0.14, y + h);
  ctx.lineTo(x + w * 0.42, y + h * 0.76);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.fillStyle = dots;
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(x + w * (0.3 + i * 0.2), y + h * 0.39, h * 0.075, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

export function batteryGlyph(ctx, x, y, w, h, level, color, fillColor, charging) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x + w * 0.3, y, w * 0.4, h * 0.07, 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x, y + h * 0.08, w, h * 0.92, w * 0.18);
  ctx.stroke();
  if (level != null) {
    const inner = h * 0.92 - 8;
    const fh = Math.max(2, inner * level);
    ctx.beginPath();
    ctx.roundRect(x + 4, y + h - 4 - fh, w - 8, fh, w * 0.1);
    ctx.fillStyle = fillColor;
    ctx.fill();
  }
  if (charging) {
    ctx.fillStyle = color;
    ctx.beginPath();
    const cx = x + w / 2, cy = y + h * 0.55;
    ctx.moveTo(cx + 3, cy - 11); ctx.lineTo(cx - 6, cy + 2); ctx.lineTo(cx - 0.5, cy + 2); ctx.lineTo(cx - 3, cy + 12); ctx.lineTo(cx + 6, cy - 2); ctx.lineTo(cx + 0.5, cy - 2); ctx.closePath();
    ctx.globalCompositeOperation = 'xor';
    ctx.fill();
  }
  ctx.restore();
}
