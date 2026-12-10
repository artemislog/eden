// E.D.E.N. v2.1 — 中央の「種」と、その周りを巡る3つの知性。ラファエルの下に、配下のエージェントがぶら下がる。
// 画面サイズから毎回計算するCanvas描画。声（再生音・マイク）の周波数で粒子と放射線が動く。
// 外周の印を押すと、その人格が頂点へ回ってきて切り替わる。エージェントの印を押すと、ラファエルがそのエージェントを従える。
import { personaMeta } from './persona-meta.mjs';

const TAU = Math.PI * 2;
const SECRET = personaMeta.abyss.color; // シークレットモード＝アビス

// 粒子の球（フィボナッチ格子）。回転と奥行きで立体に見せる。
function spherePoints(count) {
  const points = [], golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) { const y = 1 - (i / (count - 1)) * 2, radius = Math.sqrt(1 - y * y), a = golden * i; points.push([Math.cos(a) * radius, y, Math.sin(a) * radius, (i * 0.618) % 1]); }
  return points;
}

// 人格ごとの印（種の中に浮かぶ図形）。
const sigils = {
  hex(ctx, r, t) { poly(ctx, r * 0.56, 6, t * 0.08); poly(ctx, r * 0.36, 4, -t * 0.17 + Math.PI / 4); },
  tri(ctx, r, t) { poly(ctx, r * 0.58, 12, t * 0.045); poly(ctx, r * 0.42, 3, -t * 0.11 - Math.PI / 2); poly(ctx, r * 0.42, 3, -t * 0.11 + Math.PI / 2); },
  petal(ctx, r, t) { ctx.save(); ctx.rotate(t * 0.055); for (let i = 0; i < 6; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.ellipse(0, r * 0.3, r * 0.13, r * 0.4, 0, 0, TAU); ctx.stroke(); } ctx.restore(); },
  // カーディナル: 開いた環と3つの結節（本人指定のロゴの構成）
  ring(ctx, r, t) { ctx.save(); ctx.rotate(t * 0.05); ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0.35, TAU - 0.35); ctx.stroke(); for (const a of [Math.PI, -0.9, 0.9]) { const x = Math.cos(a) * r * 0.56, y = Math.sin(a) * r * 0.56; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(x, y); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, r * 0.05, 0, TAU); ctx.fill(); } ctx.restore(); },
  // しおん: 面取りした塩の結晶
  crystal(ctx, r, t) { ctx.save(); ctx.rotate(Math.sin(t * 0.2) * 0.08); const s = r * 0.5; ctx.beginPath(); for (const [x, y] of [[-0.55, -1], [0.55, -1], [1, -0.55], [1, 0.55], [0.55, 1], [-0.55, 1], [-1, 0.55], [-1, -0.55]]) ctx.lineTo(x * s, y * s); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-0.55 * s, -s); ctx.lineTo(0, 0); ctx.lineTo(s, -0.55 * s); ctx.moveTo(0, 0); ctx.lineTo(0.55 * s, s); ctx.moveTo(0, 0); ctx.lineTo(-s, 0.55 * s); ctx.stroke(); ctx.restore(); },
  moon(ctx, r, t) { ctx.save(); ctx.rotate(-0.5 + Math.sin(t * 0.15) * 0.1); ctx.beginPath(); ctx.arc(0, 0, r * 0.52, 0.6, TAU - 0.6); ctx.stroke(); ctx.beginPath(); ctx.arc(r * 0.2, 0, r * 0.4, 0.95, TAU - 0.95); ctx.stroke(); ctx.restore(); poly(ctx, r * 0.66, 24, t * 0.03); },
  depth(ctx, r, t) { for (let i = 0; i < 5; i++) { const k = ((t * 0.12 + i / 5) % 1); ctx.globalAlpha *= 1 - k * 0.8; ctx.beginPath(); ctx.ellipse(0, r * (k - 0.35) * 0.9, r * (0.62 - k * 0.42), r * (0.2 - k * 0.13), 0, 0, TAU); ctx.stroke(); ctx.globalAlpha /= 1 - k * 0.8; } },
  // カレッタ・デウス: 甲羅の六角と、頭上の輪
  shell(ctx, r, t) { ctx.save(); ctx.rotate(Math.sin(t * 0.18) * 0.06); poly(ctx, r * 0.3, 6, Math.PI / 6); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3); ctx.lineTo(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56); ctx.stroke(); } poly(ctx, r * 0.56, 12, Math.PI / 12); ctx.restore(); ctx.beginPath(); ctx.ellipse(0, -r * 0.74, r * 0.2, r * 0.05, 0, 0, TAU); ctx.stroke(); },
};
function poly(ctx, radius, sides, rotation) { ctx.beginPath(); for (let i = 0; i <= sides; i++) { const a = rotation + i * TAU / sides; ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius); } ctx.stroke(); }

export function initCore({ canvas, getMode, getIds, getAgents, getAgent, getBands, getSpectrum, getFlags, onSelect }) {
  const ctx = canvas?.getContext('2d'); if (!ctx) return { redraw() {} };
  const points = spherePoints(760), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, dpr = 1, ringOffset = 0, started = 0, hover = null, nodes = [], color = [...personaMeta.jarvis.color];
  const resize = () => { const r = canvas.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2); width = Math.max(1, r.width); height = Math.max(1, r.height); canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  new ResizeObserver(resize).observe(canvas); resize();
  const pick = event => { const box = canvas.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top; return nodes.find(n => Math.hypot(n.x - x, n.y - y) < n.hit) || null; };
  canvas.addEventListener('pointermove', e => { const node = pick(e); hover = node?.id || null; canvas.style.cursor = node ? 'pointer' : ''; });
  canvas.addEventListener('pointerleave', () => { hover = null; canvas.style.cursor = ''; });
  canvas.addEventListener('click', e => { const node = pick(e); if (node) onSelect(node.id); });

  function frame(ms) {
    if (!started) started = ms;
    const still = reduced.matches, t = still ? 0 : ms / 1000, boot = still ? 1 : Math.min(1, (ms - started) / 2400);
    const mode = getMode(), ids = getIds(), flags = getFlags(), bands = getBands(), spectrum = getSpectrum();
    const target = flags.secret ? SECRET : (personaMeta[mode] || personaMeta.jarvis).color;
    for (let i = 0; i < 3; i++) color[i] += (target[i] - color[i]) * 0.08;
    const c = color.map(Math.round).join(','), level = bands.level;
    const energy = Math.min(1, (flags.standby ? 0.05 : 0.16) + (flags.working ? 0.3 : 0) + (flags.listening ? 0.22 : 0) + (flags.speaking ? 0.3 : 0) + level * 0.9);
    ctx.clearRect(0, 0, width, height);
    // 左下に名前と説明が入るので、種は少し右上へ寄せる（縦長の画面では中央）。
    const portrait = height > width * 0.95, cx = width * (portrait ? 0.5 : 0.57), cy = height * (portrait ? 0.4 : 0.41);
    const orbit = Math.min(width * (portrait ? 0.4 : 0.35), height * (portrait ? 0.3 : 0.34)), r = orbit * 0.52;

    // 背景の光
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, orbit * 1.9); bg.addColorStop(0, `rgba(${c},${0.1 + energy * 0.1})`); bg.addColorStop(0.4, `rgba(${c},${0.025 + energy * 0.03})`); bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
    ctx.save(); ctx.translate(cx, cy); ctx.lineCap = 'round';

    // 軌道（起動時に描かれていく）
    ctx.lineWidth = 1; ctx.strokeStyle = `rgba(${c},${0.2 + energy * 0.2})`;
    ctx.beginPath(); ctx.arc(0, 0, orbit, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, boot * 1.25)); ctx.stroke();
    ctx.setLineDash([2, 9]); ctx.strokeStyle = `rgba(${c},${0.12 + energy * 0.12})`;
    ctx.save(); ctx.rotate(-t * 0.02); ctx.beginPath(); ctx.arc(0, 0, orbit * 1.09, 0, TAU * boot); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.rotate(t * 0.03); ctx.setLineDash([22, 10]); ctx.beginPath(); ctx.arc(0, 0, r * 1.22, 0, TAU * boot); ctx.stroke(); ctx.restore();
    ctx.setLineDash([]);

    // 声の放射線
    const bars = 96, inner = r * 1.04;
    for (let i = 0; i < bars; i++) {
      const a = i * TAU / bars - t * 0.06; let amp = 0.05 + 0.03 * Math.sin(i * 0.7 + t * 2);
      if (spectrum) amp = spectrum[Math.floor((i < bars / 2 ? i : bars - i) / (bars / 2) * Math.min(90, spectrum.length - 1))] / 255; else if (flags.speaking) amp = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(i * 0.72 + t * 9)); else if (flags.working) amp = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(i * 0.4 - t * 5));
      const outer = inner + 3 + amp * r * 0.42 * boot;
      ctx.strokeStyle = `rgba(${c},${0.14 + amp * 0.7})`; ctx.lineWidth = amp > 0.5 ? 1.8 : 0.9; ctx.beginPath(); ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner); ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer); ctx.stroke();
    }

    // 種（粒子の球）
    const spinY = t * (0.16 + energy * 0.25), spinX = 0.42 + Math.sin(t * 0.21) * 0.12, cosY = Math.cos(spinY), sinY = Math.sin(spinY), cosX = Math.cos(spinX), sinX = Math.sin(spinX);
    const swell = r * (0.9 + level * 0.16 + (flags.working ? Math.sin(t * 3) * 0.015 : 0));
    for (const [px, py, pz, seed] of points) {
      const wobble = 1 + (flags.secret ? 0.07 : 0.035) * Math.sin(t * (1.2 + seed * 2) + seed * 40) + level * 0.22 * Math.sin(seed * 90 + t * 6);
      let x = px * cosY + pz * sinY, z = -px * sinY + pz * cosY, y = py * cosX - z * sinX; z = py * sinX + z * cosX;
      const depth = (z + 1) / 2, size = (0.7 + depth * 1.9) * (0.85 + energy * 0.5) * Math.min(1, boot * 1.6);
      ctx.fillStyle = `rgba(${c},${(0.2 + depth * 0.8) * boot})`;
      ctx.beginPath(); ctx.arc(x * swell * wobble, y * swell * wobble, size, 0, TAU); ctx.fill();
    }

    // 印と核
    ctx.strokeStyle = `rgba(${c},${(0.3 + energy * 0.45) * boot})`; ctx.fillStyle = `rgba(${c},${0.8 * boot})`; ctx.lineWidth = 1.1;
    // 種の中の印。シークレット中はアビス（深みへ沈む輪）。
    (sigils[flags.secret ? 'depth' : (personaMeta[mode] || personaMeta.jarvis).sigil] || sigils.hex)(ctx, r, t);
    const coreR = r * (0.11 + energy * 0.03 + level * 0.06), glow = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 3.4);
    glow.addColorStop(0, `rgba(255,255,255,${(0.8 + energy * 0.2) * boot})`); glow.addColorStop(0.14, `rgba(${c},${0.7 * boot})`); glow.addColorStop(0.5, `rgba(${c},${(0.1 + energy * 0.18) * boot})`); glow.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, coreR * 3.4, 0, TAU); ctx.fill();

    // 表の3人（ジャービス・ラファエル・シエル）。選ばれている人格が頂点に来る。
    // ラファエルの下には、配下のエージェントがぶら下がる（声を出さない。押すとラファエルがそのエージェントを従える）。
    const active = Math.max(0, ids.indexOf(mode)), goal = -active * TAU / ids.length;
    let delta = ((goal - ringOffset + Math.PI) % TAU + TAU) % TAU - Math.PI; ringOffset += still ? delta : delta * 0.09;
    nodes = [];
    const nodeR = Math.max(13, Math.min(22, orbit * 0.085)), dim = flags.secret ? 0.3 : 1;
    const label = (text, x, y, size, pc, below) => { ctx.font = `600 ${Math.max(10, Math.round(nodeR * 0.58))}px Bahnschrift,"Yu Gothic UI",sans-serif`; ctx.fillStyle = `rgba(${pc},0.95)`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + (below ? size + 13 : -size - 11)); };
    const angleOf = i => -Math.PI / 2 + ringOffset + i * TAU / ids.length;
    const chief = ids.indexOf('raphael'), agents = chief >= 0 ? (getAgents?.() || []) : [], chosen = flags.secret ? null : getAgent?.() || null;
    if (agents.length && boot > 0.8) {
      const a0 = angleOf(chief), hx = Math.cos(a0) * orbit, hy = Math.sin(a0) * orbit, reach = orbit * 0.8, spread = Math.min(0.27, 1.05 / agents.length), small = Math.max(9, nodeR * 0.62), led = mode === 'raphael' && !flags.secret;
      const grow = Math.min(1, (boot - 0.8) / 0.19);
      agents.forEach((id, j) => {
        const a = a0 + (j - (agents.length - 1) / 2) * spread, x = Math.cos(a) * reach, y = Math.sin(a) * reach, meta = personaMeta[id], on = chosen === id && led, hot = hover === id, pc = meta.color.join(','), size = small * (on ? 1.3 : hot ? 1.15 : 1);
        // 吊り糸
        ctx.strokeStyle = `rgba(${on ? pc : c},${(on ? 0.9 : led ? 0.38 : 0.16) * dim * grow})`; ctx.lineWidth = on ? 1.4 : 0.8; ctx.setLineDash(on ? [] : [2, 4]);
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + (x - hx) * grow, hy + (y - hy) * grow); ctx.stroke(); ctx.setLineDash([]);
        if (grow < 0.999) return;
        ctx.fillStyle = 'rgba(5,9,18,0.94)'; ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.fill();
        if (on) { const halo = ctx.createRadialGradient(x, y, size * 0.6, x, y, size * 2.8); halo.addColorStop(0, `rgba(${pc},${0.4 + (flags.working ? 0.25 + 0.2 * Math.sin(t * 5) : 0)})`); halo.addColorStop(1, `rgba(${pc},0)`); ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(x, y, size * 2.8, 0, TAU); ctx.fill(); }
        ctx.strokeStyle = `rgba(${pc},${(on ? 1 : hot ? 0.9 : led ? 0.6 : 0.28) * dim})`; ctx.lineWidth = on ? 1.6 : 1; ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.stroke();
        ctx.fillStyle = `rgba(${pc},${(on || hot ? 1 : led ? 0.8 : 0.4) * dim})`; ctx.font = `${Math.round(size * 0.95)}px "Segoe UI Symbol","Yu Gothic UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(meta.glyph, x, y + 1);
        if (hot || on) label(meta.name, x, y, size, pc, y > hy);
        if (!flags.secret) nodes.push({ id, x: cx + x, y: cy + y, hit: size + 6 });
      });
    }
    ids.forEach((id, i) => {
      const lit = boot > 0.25 + i / ids.length * 0.5; if (!lit) return;
      const a = angleOf(i), x = Math.cos(a) * orbit, y = Math.sin(a) * orbit, meta = personaMeta[id], on = id === mode && !flags.secret, hot = hover === id, pc = meta.color.join(',');
      const size = nodeR * (on ? 1.28 : hot ? 1.12 : 1);
      ctx.fillStyle = 'rgba(5,9,18,0.92)'; ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.fill();
      if (on) { const halo = ctx.createRadialGradient(x, y, size * 0.6, x, y, size * 2.6); halo.addColorStop(0, `rgba(${pc},${0.35 + level * 0.4})`); halo.addColorStop(1, `rgba(${pc},0)`); ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(x, y, size * 2.6, 0, TAU); ctx.fill(); }
      ctx.strokeStyle = `rgba(${pc},${(on ? 1 : hot ? 0.9 : flags.standby ? 0.3 : 0.5) * dim})`; ctx.lineWidth = on ? 1.8 : 1; ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.stroke();
      ctx.fillStyle = `rgba(${pc},${(on || hot ? 1 : flags.standby ? 0.45 : 0.75) * dim})`; ctx.font = `${Math.round(size * 0.95)}px "Segoe UI Symbol","Yu Gothic UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(meta.glyph, x, y + 1);
      if (hot || (on && !flags.captioned)) label(meta.name, x, y, size, pc, y > -orbit * 0.3);
      if (!flags.secret) nodes.push({ id, x: cx + x, y: cy + y, hit: size + 8 });
    });
    ctx.restore();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return { restart() { started = 0; } };
}
