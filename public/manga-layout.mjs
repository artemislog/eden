// E.D.E.N. v3.0 — 漫画のページ設計（コマ割り・ふきだしの大きさと置き場所）。サーバー（manga.mjs）と画面（manga-ui.mjs）の両方で使う。
// 座標は「ページ単位」: 幅1000 × 高さ1414（B5判の比率）。読む順は右上から左へ、段ごとに下へ。

export const PAGE = { w: 1000, h: 1414, top: 64, bottom: 78, side: 58, gapX: 16, gapY: 30 };
const weightOf = { large: 1.7, medium: 1, small: 0.72 };

// 段（横一列）に分ける。大ゴマは1段を占め、他は2つまで（小ゴマなら3つまで）。
export function tiersOf(panels) {
  const tiers = []; let row = [];
  const flush = () => { if (row.length) tiers.push(row); row = []; };
  for (const p of panels) {
    if (p.size === 'large') { flush(); tiers.push([p]); continue; }
    row.push(p);
    const smalls = row.every(x => x.size === 'small');
    if (row.length >= (smalls ? 3 : 2)) flush();
  }
  flush();
  // 1段だけ1コマで残った小ゴマは、前の段に寄せる（段が細切れにならないように）
  if (tiers.length > 4) { const last = tiers.pop(); tiers[tiers.length - 1].push(...last); }
  return tiers;
}

// コマの矩形を決める。panels: [{id,size,shot}] → [{id, x, y, w, h}]
export function layoutPage(panels) {
  if (!panels.length) return [];
  const tiers = tiersOf(panels), areaW = PAGE.w - PAGE.side * 2, areaH = PAGE.h - PAGE.top - PAGE.bottom - PAGE.gapY * (tiers.length - 1);
  const tierWeight = tiers.map(t => Math.max(...t.map(p => weightOf[p.size] || 1)) * (t.length === 1 && t[0].size !== 'large' ? 0.9 : 1));
  const sum = tierWeight.reduce((a, b) => a + b, 0), rects = [];
  let y = PAGE.top;
  tiers.forEach((tier, ti) => {
    const h = Math.round(areaH * tierWeight[ti] / sum), freeW = areaW - PAGE.gapX * (tier.length - 1);
    // 寄り（顔のアップ・物のアップ）は細く、引きの絵は広く
    const wish = tier.map(p => (weightOf[p.size] || 1) * ({ closeup: 0.8, detail: 0.75, wide: 1.3, full: 1.1 }[p.shot] || 1));
    const total = wish.reduce((a, b) => a + b, 0);
    let x = PAGE.w - PAGE.side; // 右から置く
    tier.forEach((p, i) => {
      const w = i === tier.length - 1 ? x - PAGE.side : Math.round(freeW * wish[i] / total);
      rects.push({ id: p.id, x: x - w, y, w, h });
      x -= w + PAGE.gapX;
    });
    y += h + PAGE.gapY;
  });
  return rects;
}

// 絵を描く大きさ: コマの比率に合わせ、約100万画素・64の倍数（SDXLが得意な大きさ）。極端に細いコマは2.4:1で止め、表示で切り抜く。
export function drawSize(rect, pixels = 1048576) {
  const aspect = Math.min(2.4, Math.max(1 / 2.4, rect.w / rect.h));
  const w = Math.round(Math.sqrt(pixels * aspect) / 64) * 64, h = Math.round(Math.sqrt(pixels / aspect) / 64) * 64;
  return { width: w, height: h };
}

// ---- ふきだし（縦書き） ----
const noHead = '、。，．・：；？！ー～…‥）」』】〉》〕｝ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ'; // 行頭に来てはいけない字
export function splitColumns(text, per) {
  const chars = [...String(text || '').replace(/\s+/g, '')], cols = [];
  // 句読点や「！？」の後ろで折れるなら優先する
  let col = '';
  for (let i = 0; i < chars.length; i++) {
    col += chars[i];
    const next = chars[i + 1];
    if ([...col].length >= per && next && !noHead.includes(next)) { cols.push(col); col = ''; }
    else if ([...col].length >= per - 2 && /[、。！？!?]/.test(chars[i]) && next && !noHead.includes(next)) { cols.push(col); col = ''; }
  }
  if (col) cols.push(col);
  return cols;
}
export const fontSize = { speech: 21, thought: 20, shout: 25, whisper: 18, narration: 19 };
// 文字の行数と長さから、ふきだしの大きさを出す（縦書きは1字が正方形なので字数で決まる）。
export function balloonBox(text, kind = 'speech') {
  const fs = fontSize[kind] || 21, len = [...String(text || '')].length;
  const per = len <= 8 ? Math.max(3, len) : len <= 20 ? Math.ceil(len / 2) : Math.min(10, Math.ceil(len / 3));
  const cols = splitColumns(text, Math.max(3, per)), longest = Math.max(1, ...cols.map(c => [...c].length));
  const lh = fs * 1.32, innerW = cols.length * lh, innerH = longest * fs * 1.04;
  if (kind === 'narration') return { cols, fs, lh, w: innerW + 26, h: innerH + 26 };
  const pad = kind === 'shout' ? 2.0 : 1.55;
  return { cols, fs, lh, w: innerW * pad + 34, h: innerH * 1.3 + 34 };
}

// 自動配置: コマの上側に、読む順（右→左）でふきだしを置く。話し手の位置が分からないので、しっぽはコマの中ほどへ向ける。
export function placeBalloons(rect, panel, speakersOrder = []) {
  const out = []; let x = rect.x + rect.w - 10, y = rect.y + 12, rowH = 0;
  const lines = (panel.dialogue || []).filter(d => d.text);
  if (panel.narration) {
    const b = balloonBox(panel.narration, 'narration');
    out.push({ id: 'n' + Math.random().toString(36).slice(2, 8), kind: 'narration', text: panel.narration, x: rect.x + rect.w - b.w / 2 - 8, y: rect.y + b.h / 2 + 8 });
    x -= b.w + 12;
  }
  lines.forEach((d, i) => {
    const b = balloonBox(d.text, d.kind);
    if (x - b.w < rect.x + 8 && out.length) { x = rect.x + rect.w - 10; y += rowH + 10; rowH = 0; }
    const cx = Math.max(rect.x + b.w / 2 - 14, x - b.w / 2), cy = y + b.h / 2;
    const who = speakersOrder.indexOf(d.who), side = who <= 0 ? 0.68 : 0.32; // 1人目は右寄り、2人目は左寄りにいると見なす
    out.push({ id: 'b' + Math.random().toString(36).slice(2, 8), kind: d.kind || 'speech', text: d.text, who: d.who || '', x: cx, y: cy,
      tail: d.kind === 'thought' || d.kind === 'narration' ? null : { x: rect.x + rect.w * side, y: Math.min(rect.y + rect.h * 0.62, cy + b.h / 2 + rect.h * 0.18) } });
    x -= b.w + 8; rowH = Math.max(rowH, b.h);
  });
  if (panel.sfx) out.push({ id: 's' + Math.random().toString(36).slice(2, 8), kind: 'sfx', text: panel.sfx, x: rect.x + rect.w * 0.3, y: rect.y + rect.h * 0.72, size: Math.min(86, Math.max(44, rect.h * 0.16)), rotate: -10 });
  return out;
}
