import { encodeProjectZip, decodeProjectZip, MAX_PROJECT_BYTES } from './project-zip.mjs';
// E.D.E.N. v3.0 — 漫画スタジオの作業場（画面いっぱい）。
// 流れ: 依頼 → ネーム（直せる）→ 作画 → 原稿で直す（ふきだし・コマごとの描き直し・塗った所だけ直す・言葉で直す）→ 書き出し。
// 原稿は SVG で描く（縦書きのふきだし、描き文字、網点トーン）。書き出しは同じ SVG をフォントごと画像にする。
import { PAGE, layoutPage, placeBalloons, balloonBox, drawSize } from './manga-layout.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; };
// style はページの安全設定（CSP）で属性としては使えないので、CSSOM で入れる（書き出したSVGにも残る）。
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) { if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v); } return e; };
const SHOTS = { wide: '引きの絵', full: '全身', cowboy: '膝上', bust: '胸から上', closeup: '顔のアップ', detail: '物・手元のアップ' };
const SIZES = { large: '大ゴマ', medium: '中', small: '小' };
const KINDS = { speech: 'ふつう', thought: '心の声', shout: '叫び', whisper: 'ささやき', narration: 'ナレーション', sfx: '描き文字' };
const WRITERS = { local: 'PC内・標準（数分）', deep: 'PC内・じっくり（とても遅い）', claude: 'Claude Code（契約内・ネット）' };

export function initManga({ call, api, isSecret, notice }) {
  const root = el('div', null, 'manga'); root.id = 'manga'; root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', '漫画スタジオ');
  root.innerHTML = `<header class="manga-bar"><h2>漫画スタジオ</h2><input id="mg-title" aria-label="題名" maxlength="60"><nav class="mg-tabs" aria-label="作業"><button type="button" data-tab="start">はじめる</button><button type="button" data-tab="name">ネーム</button><button type="button" data-tab="page">原稿</button></nav><p id="mg-status" class="mg-status" role="status"></p><span id="mg-secret" class="chip" hidden>シークレット · 自動保存なし / ZIP保存可</span><button type="button" id="mg-close">閉じる</button></header>
  <div class="manga-body"><aside class="mg-pages" id="mg-pages" aria-label="ページ"></aside><main class="mg-stage" id="mg-stage"></main><aside class="mg-side" id="mg-side"></aside></div>
  <div class="mg-progress" id="mg-progress" hidden><div class="bar"><i id="mg-bar"></i></div><span id="mg-stage-text"></span><button type="button" id="mg-cancel">中止</button></div>
  <dialog class="mg-fix" id="mg-fix"></dialog>`;
  document.body.append(root);
  const $ = id => root.querySelector('#' + id);
  let project = null, tab = 'start', pageIndex = 0, selected = null, job = null, state = null, dirty = false, saveTimer = null;
  const styleRefs = []; // 依頼のときの参考の絵 {id,url}
  const dims = new Map(), toned = new Map();

  // ---- 共通 ----
  const page = () => project?.pages[pageIndex];
  const allPanels = () => project ? project.pages.flatMap(p => p.panels) : [];
  const imageUrl = key => `/api/manga/image?id=${project.id}&key=${key}`;
  const setStatus = text => { $('mg-status').textContent = text || ''; };
  function touch(relayout) { dirty = true; setStatus('変更あり'); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(relayout), relayout ? 0 : 900); }
  async function save(relayout) {
    if (!project) return; clearTimeout(saveTimer);
    try { const d = await call('mangaSave', { project, relayout }); if (relayout) { project = d.project; draw(); } dirty = false; setStatus(project.secret ? 'メモリに保持（シークレット）' : '保存しました'); }
    catch (e) { setStatus(e.message); }
  }
  async function runJob(kind, body, { onPartial, label } = {}) {
    if (job) { notice('いま作業中です。終わってからもう一度お試しください。'); return null; }
    if (dirty) await save();
    const { job: started } = await call(kind, body); job = started.id;
    $('mg-progress').hidden = false; $('mg-bar').style.width = '0%'; $('mg-stage-text').textContent = label || '順番待ち';
    try {
      for (;;) {
        await new Promise(r => setTimeout(r, 1500));
        const { job: j } = await api('studioJob', { id: job });
        $('mg-bar').style.width = Math.round(j.progress * 100) + '%'; $('mg-stage-text').textContent = j.stage;
        // 順番待ちのときは、前に何が並んでいるかを見せる（学習など長い作業の後ろだと、しばらく動かない）
        if (j.status === 'queued') { try { const { queue } = await api('studioQueue'); const ahead = queue.filter(q => q.id !== job && new Date(q.createdAt) <= new Date(j.createdAt)); if (ahead.length) $('mg-stage-text').textContent = `順番待ち: 前に ${ahead.length}件（${ahead.map(q => q.label || q.stage).join('、').slice(0, 80)}）。前の作業が終わると始まります。`; } catch { /* 表示だけ */ } }
        if (j.partial && onPartial) onPartial(j.partial);
        if (j.status === 'done') return j.result;
        if (['failed', 'cancelled'].includes(j.status)) throw new Error(j.error || '途中で止まりました。');
      }
    } finally { job = null; $('mg-progress').hidden = true; }
  }
  $('mg-cancel').onclick = () => { if (job) api('studioCancel', { id: job }).catch(() => {}); };
  $('mg-close').onclick = () => close();
  $('mg-title').onchange = () => { if (project) { project.title = $('mg-title').value.trim() || project.title; touch(); } };
  root.querySelectorAll('.mg-tabs button').forEach(b => { b.onclick = () => { if (b.dataset.tab !== 'start' && !project) return; tab = b.dataset.tab; selected = null; draw(); }; });
  document.addEventListener('keydown', e => {
    if (root.hidden || e.target?.closest?.('input, textarea, select, dialog')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.type === 'balloon') { e.preventDefault(); page().balloons = page().balloons.filter(b => b.id !== selected.id); selected = null; touch(); draw(); }
    if (e.key === 'Escape') { selected = null; draw(); }
  });

  async function archiveSave() {
    if (!project || job) { notice('作品を開き、作業が終わってから保存してください。'); return; }
    try {
      if (dirty) await save();
      if (dirty) throw new Error('変更を保存できていないため、ZIP作成を中止しました。');
      const r=await call('mangaExport',{id:project.id});
      const bytes=encodeProjectZip(r.archive), url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
      const a=el('a'); a.href=url; a.download=(project.title||'manga').replace(/[\\/:*?"<>|]/g,'_')+'.eden.zip'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),10000);
      notice('ZIPを保存しました。シークレットでもダウンロードしたファイルは端末に残ります。'+r.warning);
    } catch(e) { notice(e.message); }
  }
  async function receiveArchive(archive) {
    if (job) throw new Error('作業終了後に読み込んでください。');
    if(dirty) { await save(); if(dirty) throw new Error('先に現在の変更を保存してください。'); }
    const r=await call('mangaImport',{archive,secret:isSecret()});
    project=r.project; pageIndex=0; selected=null; dirty=false; tab='page'; draw(); notice(r.warning);
  }
  const zipInput=Object.assign(el('input'),{type:'file',accept:'.zip',hidden:true});
  zipInput.onchange=async()=>{ try {const f=zipInput.files[0]; if(!f)return; if(f.size>MAX_PROJECT_BYTES+122)throw new Error('ZIPは36MBまでです。'); await receiveArchive(decodeProjectZip(new Uint8Array(await f.arrayBuffer())));}catch(e){notice(e.message);}finally{zipInput.value='';} };
  $('mg-close').before(button('ZIP保存',archiveSave),button('ZIP読込',()=>zipInput.click()),zipInput);
  async function existingPages(files, context, referencePages) {
    if(!context.trim()) throw new Error('続きのために、これまでの話・人物の説明を入力してください。');
    const sorted=Array.from(files).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
    if(!sorted.length||sorted.length>20)throw new Error('既存ページは1〜20枚にしてください（ファイル名順）。');
    const chosen=referencePages.trim() ? referencePages.split(/[,、\s]+/).map(x=>Number(x)-1) : [0,1,sorted.length-2,sorted.length-1];
    const referenceIndices=[...new Set(chosen.filter(i=>i>=0&&i<sorted.length))];
    if(referencePages.trim() && (chosen.some(i=>!Number.isInteger(i)||i<0||i>=sorted.length)||referenceIndices.length>4))throw new Error('参考ページは1から始まるページ番号を4つまで指定してください。');
    const images={}, pages=[]; let total=0;
    for(let i=0;i<sorted.length;i++) {
      const f=sorted[i]; if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>20_000_000)throw new Error('20MB以下のPNG/JPEG/WebPを選んでください。');
      const bitmap=await createImageBitmap(f); if(bitmap.width>8192||bitmap.height>8192){bitmap.close();throw new Error('8192px以下の画像を選んでください。');}
      const c=el('canvas'); c.width=bitmap.width;c.height=bitmap.height;c.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
      const data=c.toDataURL('image/png').split(',')[1]; total+=data.length; if(total>32_000_000)throw new Error('画像合計が大きすぎます。枚数・解像度を減らしてください。');
      const key=(i+1).toString(16).padStart(16,'0');images[key]=data;
      pages.push({id:key,balloons:[],panels:[{id:key,size:'large',shot:'wide',desc:`持込原稿 ${i+1}ページ`,tags:'',chars:[],dialogue:[],narration:'',sfx:'',rect:{x:(1000-Math.min(1000,1414*c.width/c.height))/2,y:(1414-Math.min(1414,1000*c.height/c.width))/2,w:Math.min(1000,1414*c.width/c.height),h:Math.min(1414,1000*c.height/c.width)},image:key,history:[key],trace:null,view:{x:.5,y:.5,zoom:1}}]});
    }
    await receiveArchive({app:'E.D.E.N.',version:1,kind:'manga',project:{title:'持ち込み漫画の続き',idea:context,logline:context.slice(0,160),characters:[],pages,settings:{quality:'final',tone:'grey',mono:false,style:{keys:referenceIndices.map(i=>Object.keys(images)[i]).slice(0,4),weight:.7,tags:'',note:'持込の代表・終盤ページを画風の参考に使用'}}},images});
  }

  // ---- 網点トーン: グレーの中間調を、45度の網点に置き換える（線と真っ黒・真っ白はそのまま）----
  function loadImage(src) { return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = src; }); }
  async function tone(key, cell) {
    const id = `${key}:${cell}:${project.settings.tone}`; if (toned.has(id)) return toned.get(id);
    const img = await loadImage(imageUrl(key)); dims.set(key, { w: img.naturalWidth, h: img.naturalHeight });
    const c = el('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height), px = data.data, halftone = project.settings.tone === 'tone' && project.settings.mono !== false;
    const s = 1 / cell, k = Math.SQRT1_2;
    for (let y = 0, i = 0; y < c.height; y++) for (let x = 0; x < c.width; x++, i += 4) {
      const L = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / 255; let v = L;
      if (halftone) {
        if (L < 0.16) v = 0; else if (L > 0.9) v = 1;
        else { const u = (x + y) * k * s, w = (x - y) * k * s, fu = u - Math.floor(u) - 0.5, fw = w - Math.floor(w) - 0.5, d = (0.9 - L) / 0.74; v = fu * fu + fw * fw < d / Math.PI ? 0 : 1; }
      }
      px[i] = px[i + 1] = px[i + 2] = Math.round(v * 255);
    }
    g.putImageData(data, 0, 0);
    const url = await new Promise(r => c.toBlob(b => r(URL.createObjectURL(b)), 'image/png'));
    toned.set(id, url); return url;
  }
  const cellFor = (panel, key) => { const d = dims.get(key); if (!d || !panel.rect) return 4; const scale = Math.max(panel.rect.w / d.w, panel.rect.h / d.h); return Math.max(2.5, Math.min(9, 3.4 / scale)); };

  // ---- 原稿（SVG）----
  function placement(panel, key) {
    const r = panel.rect, d = dims.get(key) || (() => { const s = drawSize(r); return { w: s.width, h: s.height }; })(), z = panel.view?.zoom || 1;
    const scale = Math.max(r.w / d.w, r.h / d.h) * z, w = d.w * scale, h = d.h * scale;
    return { x: r.x - (w - r.w) * (panel.view?.x ?? 0.5), y: r.y - (h - r.h) * (panel.view?.y ?? 0.5), w, h };
  }
  function ellipsePoint(cx, cy, rx, ry, a) { return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }
  function balloonShapes(b) {
    const box = balloonBox(b.text, b.kind), sc = b.scale || 1, w = box.w * sc, h = box.h * sc, rx = w / 2, ry = h / 2, shapes = [];
    if (b.kind === 'narration') return { box, sc, w, h, shapes: [['rect', { x: b.x - w / 2, y: b.y - h / 2, width: w, height: h }]] };
    if (b.kind === 'shout') {
      const n = 18, pts = []; for (let i = 0; i < n * 2; i++) { const a = i / (n * 2) * Math.PI * 2, f = i % 2 ? 1.0 : 1.28; pts.push(ellipsePoint(b.x, b.y, rx * f, ry * f, a)); }
      shapes.push(['polygon', { points: pts.map(p => p.join(',')).join(' ') }]);
    } else if (b.kind === 'thought') {
      const n = 14; for (let i = 0; i < n; i++) { const [px, py] = ellipsePoint(b.x, b.y, rx * 0.92, ry * 0.92, i / n * Math.PI * 2); shapes.push(['circle', { cx: px, cy: py, r: Math.min(rx, ry) * 0.36 }]); }
      shapes.push(['ellipse', { cx: b.x, cy: b.y, rx: rx * 0.95, ry: ry * 0.95 }]);
    } else shapes.push(['ellipse', { cx: b.x, cy: b.y, rx, ry }]);
    if (b.tail && b.kind !== 'thought') {
      const a = Math.atan2((b.tail.y - b.y) / ry, (b.tail.x - b.x) / rx), spread = 0.2;
      const [x1, y1] = ellipsePoint(b.x, b.y, rx * 0.9, ry * 0.9, a - spread), [x2, y2] = ellipsePoint(b.x, b.y, rx * 0.9, ry * 0.9, a + spread);
      shapes.push(['polygon', { points: `${x1},${y1} ${b.tail.x},${b.tail.y} ${x2},${y2}` }]);
    } else if (b.tail && b.kind === 'thought') {
      for (let i = 1; i <= 2; i++) { const t = 0.55 + i * 0.18; shapes.push(['circle', { cx: b.x + (b.tail.x - b.x) * t, cy: b.y + (b.tail.y - b.y) * t, r: Math.min(rx, ry) * (0.2 - i * 0.05) }]); }
    }
    return { box, sc, w, h, shapes };
  }
  function drawBalloon(g, b, interactive) {
    const group = svg('g', { 'data-balloon': b.id, class: interactive ? 'mg-balloon' : null });
    if (b.kind === 'sfx') {
      const size = (b.size || 56) * (b.scale || 1), t = svg('text', { x: b.x, y: b.y, 'font-family': 'Dela Gothic One', 'font-size': size, 'text-anchor': 'middle', 'dominant-baseline': 'central', transform: `rotate(${b.rotate || 0} ${b.x} ${b.y})`, fill: '#111', stroke: '#fff', 'stroke-width': size * 0.13, 'paint-order': 'stroke', 'stroke-linejoin': 'round', style: [...b.text].length > 3 ? 'writing-mode: vertical-rl' : null, 'letter-spacing': size * -0.05 });
      t.textContent = b.text; group.append(t); g.append(group); return group;
    }
    const { box, sc, shapes } = balloonShapes(b), sw = b.kind === 'narration' ? 2 : 2.6, dash = b.kind === 'whisper' ? '7 5' : null;
    // 輪郭だけが外側に残るように、太い線の層の上に、線なしの白い層を重ねる。
    for (const [tag, attrs] of shapes) group.append(svg(tag, { ...attrs, fill: '#fff', stroke: '#111', 'stroke-width': sw * 2, 'stroke-dasharray': dash, 'stroke-linejoin': 'round' }));
    if (b.kind !== 'narration') for (const [tag, attrs] of shapes) group.append(svg(tag, { ...attrs, fill: '#fff', stroke: 'none' }));
    const fs = box.fs * sc, lh = box.lh * sc, innerW = box.cols.length * lh, longest = Math.max(...box.cols.map(c => [...c].length)), top = b.y - longest * fs * 1.04 / 2;
    box.cols.forEach((col, i) => {
      const t = svg('text', { x: b.x + innerW / 2 - lh / 2 - i * lh, y: top, 'font-family': 'Zen Antique', 'font-size': fs, fill: '#111', style: 'writing-mode: vertical-rl; text-orientation: mixed', 'font-weight': b.kind === 'shout' ? 700 : null });
      t.textContent = col; group.append(t);
    });
    g.append(group); return group;
  }
  async function renderPage(target, pg, { interactive = false, images = 'live' } = {}) {
    const s = svg('svg', { viewBox: `0 0 ${PAGE.w} ${PAGE.h}`, xmlns: SVG, class: 'mg-page' });
    s.append(svg('rect', { x: 0, y: 0, width: PAGE.w, height: PAGE.h, fill: '#fff' }));
    const defs = svg('defs'); s.append(defs);
    for (const [i, p] of pg.panels.entries()) {
      if (!p.rect) continue;
      const clip = svg('clipPath', { id: `cp-${p.id}` }); clip.append(svg('rect', { x: p.rect.x, y: p.rect.y, width: p.rect.w, height: p.rect.h })); defs.append(clip);
      const g = svg('g', { 'clip-path': `url(#cp-${p.id})`, 'data-panel': p.id, class: interactive ? 'mg-panel' : null });
      g.append(svg('rect', { x: p.rect.x, y: p.rect.y, width: p.rect.w, height: p.rect.h, fill: p.image ? '#fff' : '#efede7' }));
      if (p.image) {
        let href = imageUrl(p.image);
        if (images !== 'raw') { try { if (!dims.has(p.image)) { const img = await loadImage(href); dims.set(p.image, { w: img.naturalWidth, h: img.naturalHeight }); } href = await tone(p.image, Math.round(cellFor(p, p.image) * 2) / 2); } catch { /* 読めなければ元の絵 */ } }
        if (images === 'data') href = await toDataUrl(href);
        const at = placement(p, p.image); g.append(svg('image', { href, x: at.x, y: at.y, width: at.w, height: at.h, preserveAspectRatio: 'none' }));
      } else if (interactive) {
        const t = svg('text', { x: p.rect.x + p.rect.w / 2, y: p.rect.y + p.rect.h / 2, 'text-anchor': 'middle', 'font-size': 18, fill: '#8a877f' }); t.textContent = `${i + 1}. ${(p.desc || '').slice(0, 22)}`; g.append(t);
      }
      s.append(g);
      s.append(svg('rect', { x: p.rect.x, y: p.rect.y, width: p.rect.w, height: p.rect.h, fill: 'none', stroke: '#111', 'stroke-width': 3.4, 'pointer-events': 'none' }));
    }
    for (const b of pg.balloons || []) drawBalloon(s, b, interactive);
    if (interactive && selected) {
      const p = selected.type === 'panel' && pg.panels.find(x => x.id === selected.id), b = selected.type === 'balloon' && pg.balloons.find(x => x.id === selected.id);
      if (p?.rect) s.append(svg('rect', { x: p.rect.x - 5, y: p.rect.y - 5, width: p.rect.w + 10, height: p.rect.h + 10, fill: 'none', class: 'mg-select' }));
      if (b) { const { w, h } = b.kind === 'sfx' ? { w: (b.size || 56) * 2, h: (b.size || 56) * 2 } : balloonShapes(b); s.append(svg('rect', { x: b.x - w / 2 - 8, y: b.y - h / 2 - 8, width: w + 16, height: h + 16, fill: 'none', class: 'mg-select' })); if (b.tail) s.append(svg('circle', { cx: b.tail.x, cy: b.tail.y, r: 11, class: 'mg-handle', 'data-tail': b.id })); }
    }
    target.replaceChildren(s);
    return s;
  }
  async function toDataUrl(url) {
    // blob: は安全設定（connect-src）で fetch できないので、絵として読んでキャンバスで変換する
    if (url.startsWith('blob:')) { const img = await loadImage(url), c = el('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); return c.toDataURL('image/png'); }
    const blob = await (await fetch(url)).blob(); return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }); }

  // 原稿の上での操作: クリックで選ぶ、ふきだしをドラッグで動かす、しっぽの先を動かす。
  function bindStage(svgEl) {
    const toPage = e => { const pt = svgEl.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svgEl.getScreenCTM().inverse()); };
    let drag = null;
    svgEl.addEventListener('pointerdown', e => {
      const tail = e.target.closest('[data-tail]'), balloon = e.target.closest('[data-balloon]'), panel = e.target.closest('[data-panel]'), at = toPage(e);
      if (tail) { const b = page().balloons.find(x => x.id === tail.dataset.tail); drag = { b, tail: true }; }
      else if (balloon) { const b = page().balloons.find(x => x.id === balloon.dataset.balloon); selected = { type: 'balloon', id: b.id }; drag = { b, dx: at.x - b.x, dy: at.y - b.y, tx: b.tail ? b.tail.x - b.x : 0, ty: b.tail ? b.tail.y - b.y : 0 }; }
      else if (panel) { selected = { type: 'panel', id: panel.dataset.panel }; }
      else selected = null;
      drawSide();
      if (drag) svgEl.setPointerCapture(e.pointerId); else redraw(); // ドラッグ中は描き直さない（描き直すとつかんだ物が消える）
    });
    svgEl.addEventListener('pointermove', e => {
      if (!drag) return; const at = toPage(e);
      if (drag.tail) { drag.b.tail = { x: Math.round(at.x), y: Math.round(at.y) }; }
      else { drag.b.x = Math.round(at.x - drag.dx); drag.b.y = Math.round(at.y - drag.dy); if (drag.b.tail) drag.b.tail = { x: drag.b.x + drag.tx, y: drag.b.y + drag.ty }; }
      const old = svgEl.querySelector(`[data-balloon="${drag.b.id}"]`); if (old) { const g = svg('g'); drawBalloon(g, drag.b, true); old.replaceWith(g.firstChild); }
    });
    svgEl.addEventListener('pointerup', () => { if (drag) { drag = null; touch(); redraw(); } });
    // コマをダブルクリック → そのまま編集（手で描く・AIで直す・Krita）へ
    svgEl.addEventListener('dblclick', e => { if (e.target.closest('[data-balloon]')) return; const g = e.target.closest('[data-panel]'), p = g && page().panels.find(x => x.id === g.dataset.panel); if (p?.image) openEditor(p); });
  }

  // ---- 左: ページ一覧 ----
  async function drawPages() {
    const box = $('mg-pages'); box.replaceChildren();
    if (!project) return;
    for (const [i, pg] of project.pages.entries()) {
      const b = el('button', null, 'mg-thumb'); b.type = 'button'; b.setAttribute('aria-pressed', String(i === pageIndex)); b.setAttribute('aria-label', `${i + 1}ページ`);
      const holder = el('div'); b.append(holder, el('span', `${i + 1}`)); b.onclick = () => { pageIndex = i; selected = null; tab = tab === 'start' ? 'page' : tab; draw(); }; box.append(b);
      renderPage(holder, pg, { images: 'raw' });
    }
    const add = el('button', 'ページを足す', 'mg-add'); add.type = 'button'; add.onclick = () => { project.pages.push({ id: '', balloons: [], panels: [{ id: '', size: 'large', shot: 'wide', desc: '', tags: '', chars: [], dialogue: [], narration: '', sfx: '', view: { x: .5, y: .5, zoom: 1 } }] }); pageIndex = project.pages.length - 1; save('all'); }; box.append(add);
  }

  // ---- 右: 選んだものの調整 ----
  const field = (label, control) => { const w = el('label', null, 'mg-field'); w.append(el('span', label), control); return w; };
  const input = (value, onChange, attrs = {}) => { const i = Object.assign(el('input'), { value: value ?? '', ...attrs }); i.onchange = () => onChange(i.value); return i; };
  const area = (value, onChange, rows = 3, attrs = {}) => { const t = Object.assign(el('textarea'), { value: value ?? '', rows, ...attrs }); t.onchange = () => onChange(t.value); return t; };
  const choose = (options, value, onChange) => { const s = el('select'); for (const [v, t] of Object.entries(options)) s.append(Object.assign(el('option', t), { value: v })); s.value = value; s.onchange = () => onChange(s.value); return s; };
  const range = (min, max, step, value, onInput) => { const r = Object.assign(el('input'), { type: 'range', min, max, step, value }); r.oninput = () => onInput(Number(r.value)); r.onchange = () => touch(); return r; };
  function button(text, onClick, cls = '') { const b = el('button', text, cls); b.type = 'button'; b.onclick = onClick; return b; }
  const redraw = () => renderPage($('mg-stage-page'), page(), { interactive: true }).then(bindStage);

  function drawSide() {
    const side = $('mg-side'); side.replaceChildren();
    if (!project) return;
    const pg = page();
    const order=el('div',null,'mg-row');
    const move=delta=>{ if(job)return notice('作業終了後に並べ替えてください。'); const to=pageIndex+delta;if(to<0||to>=project.pages.length)return;[project.pages[pageIndex],project.pages[to]]=[project.pages[to],project.pages[pageIndex]];pageIndex=to;selected=null;touch();draw(); };
    const prev=button('ページを前へ',()=>move(-1)),next=button('ページを後へ',()=>move(1));prev.disabled=pageIndex===0;next.disabled=pageIndex===project.pages.length-1;order.append(prev,next);side.append(order);
    if (selected?.type === 'balloon') {
      const b = pg.balloons.find(x => x.id === selected.id); if (!b) { selected = null; return drawSide(); }
      side.append(el('h3', 'ふきだし'),
        field('文字', area(b.text, v => { b.text = v.trim(); touch(); redraw(); }, 3, { maxLength: 80 })),
        field('種類', choose(KINDS, b.kind, v => { b.kind = v; if (v === 'sfx') { b.size ||= 56; b.tail = null; } touch(); redraw(); })),
        field('大きさ', range(0.5, 2.5, 0.05, b.scale || 1, v => { b.scale = v; redraw(); })),
        ...(b.kind === 'sfx' ? [field('傾き', range(-45, 45, 1, b.rotate || 0, v => { b.rotate = v; redraw(); }))] : []),
        el('div', null, 'mg-row'));
      const row = side.lastChild;
      if (b.kind !== 'sfx' && b.kind !== 'narration') row.append(button(b.tail ? 'しっぽを消す' : 'しっぽを付ける', () => { b.tail = b.tail ? null : { x: b.x, y: b.y + 90 }; touch(); drawSide(); redraw(); }));
      row.append(button('消す', () => { pg.balloons = pg.balloons.filter(x => x.id !== b.id); selected = null; touch(); draw(); }, 'mg-danger'));
      side.append(el('p', 'ドラッグで動かせます。しっぽは先の丸をドラッグ。Delete キーでも消せます。', 'mg-hint'));
      return;
    }
    if (selected?.type === 'panel') {
      const p = pg.panels.find(x => x.id === selected.id); if (!p) { selected = null; return drawSide(); }
      const n = pg.panels.indexOf(p) + 1;
      side.append(el('h3', `${pageIndex + 1}ページ ${n}コマ目`));
      const tools = el('div', null, 'mg-tools');
      tools.append(button(p.image ? '別の絵で描き直す' : 'このコマを描く', () => drawPanels([p.id]), 'primary-button'));
      if (p.image) tools.append(button('編集（手で描く・AIで直す・Krita）', () => openEditor(p)));
      tools.append(button(p.trace ? '下絵を差し替える' : '下絵を貼る（なぞる）', () => pickTrace(p)));
      side.append(tools);
      if (p.history?.length > 1) {
        const hist = el('div', null, 'mg-history'); hist.append(el('span', '前の版（押すと戻す）'));
        for (const key of [...p.history].reverse()) { const b = button('', async () => { const d = await call('mangaUse', { id: project.id, panelId: p.id, key }); project = d.project; draw(); }); b.append(Object.assign(el('img'), { src: imageUrl(key), alt: '' })); b.setAttribute('aria-pressed', String(key === p.image)); hist.append(b); }
        side.append(hist);
      }
      if (p.image) side.append(field('絵の大きさ', range(1, 3, 0.02, p.view.zoom, v => { p.view.zoom = v; redraw(); })), field('左右の位置', range(0, 1, 0.01, p.view.x, v => { p.view.x = v; redraw(); })), field('上下の位置', range(0, 1, 0.01, p.view.y, v => { p.view.y = v; redraw(); })));
      const chars = el('div', null, 'mg-chars');
      for (const c of project.characters) { const l = el('label'); const box = Object.assign(el('input'), { type: 'checkbox', checked: p.chars.includes(c.id) }); box.onchange = () => { p.chars = box.checked ? [...p.chars, c.id] : p.chars.filter(x => x !== c.id); touch(); }; l.append(box, ' ' + c.name); chars.append(l); }
      side.append(field('このコマに描くもの', area(p.desc, v => { p.desc = v; touch(); }, 2)), field('出てくる人物', chars),
        field('絵の指示（英語のタグ）', area(p.tags, v => { p.tags = v; touch(); }, 4)),
        el('p', '指示を変えたら「別の絵で描き直す」。顔の向きや小物だけなら「編集」（コマをダブルクリック）で、塗った所だけAIで直すか、手で描き直すのが速く、ほかの所は変わりません。', 'mg-hint'));
      const lines = el('div', null, 'mg-row');
      lines.append(button('ふきだしを足す', () => { const b = { id: 'b' + Math.random().toString(36).slice(2, 8), kind: 'speech', text: 'セリフ', x: p.rect.x + p.rect.w * 0.7, y: p.rect.y + 80, tail: { x: p.rect.x + p.rect.w * 0.6, y: p.rect.y + p.rect.h * 0.5 } }; pg.balloons.push(b); selected = { type: 'balloon', id: b.id }; touch(); draw(); }),
        button('描き文字を足す', () => { const b = { id: 's' + Math.random().toString(36).slice(2, 8), kind: 'sfx', text: 'ドン', x: p.rect.x + p.rect.w * 0.3, y: p.rect.y + p.rect.h * 0.6, size: 64, rotate: -8, tail: null }; pg.balloons.push(b); selected = { type: 'balloon', id: b.id }; touch(); draw(); }),
        button('台詞から並べ直す', () => { const inside = b => b.x >= p.rect.x - 40 && b.x <= p.rect.x + p.rect.w + 40 && b.y >= p.rect.y - 40 && b.y <= p.rect.y + p.rect.h + 40; pg.balloons = [...pg.balloons.filter(b => !inside(b)), ...placeBalloons(p.rect, p, p.chars)]; touch(); draw(); }));
      side.append(lines);
      return;
    }
    // 何も選んでいないとき: 作品全体（人物・仕上げ）
    side.append(el('h3', '作品'), el('p', project.logline || '', 'mg-logline'));
    const quick = el('div', null, 'mg-tools');
    const missing = allPanels().filter(p => !p.image).length;
    quick.append(button(missing ? `まだ描いていない ${missing}コマを描く` : 'すべて描けています', () => drawPanels(), 'primary-button'));
    if (!missing) quick.lastChild.disabled = true;
    quick.append(button('このページを書き出す（PNG）', () => exportPages([pageIndex])), button('全ページを書き出す', () => exportPages(project.pages.map((_, i) => i))));
    // 物語を足していく: 続きを作る（1〜4ページ）／見ているページを作り直す
    const story = el('details', null, 'mg-story'); story.open = true; story.append(el('summary', '物語を足す・作り直す'));
    const morePages = choose({ 1: '1ページ', 2: '2ページ', 3: '3ページ', 4: '4ページ' }, '1', () => {});
    const direction = area('', () => {}, 2, { placeholder: '続きの方向（空ならおまかせ）。例: 雨が上がり、美咲は祖父の店の秘密を探しに行く', maxLength: 1500 });
    const alsoDraw = Object.assign(el('input'), { type: 'checkbox', checked: true }); const drawLabel = el('label'); drawLabel.append(alsoDraw, ' 続けて絵も描く');
    story.append(field('足すページ数', morePages), field('方向', direction), drawLabel, Object.assign(el('div', null, 'mg-row'), {}));
    story.lastChild.append(button(`続きを作る（${project.pages.length + 1}ページ目から）`, () => grow('mangaContinue', { pages: Number(morePages.value), direction: direction.value.trim(), draw: alsoDraw.checked }), 'primary-button'),
      button(`${pageIndex + 1}ページを作り直す`, () => { if (!confirm(`${pageIndex + 1}ページのネームと絵を書き直します（ほかのページはそのまま）。よろしいですか？`)) return; grow('mangaRedoPage', { page: pageIndex, direction: direction.value.trim(), draw: alsoDraw.checked }); }));
    story.append(el('p', 'コマだけ直すときは、原稿のコマをダブルクリック（手で描く・塗った所をAIで直す・Krita）。コマの絵ごと変えるときは、コマを選んで「別の絵で描き直す」。', 'mg-hint'));
    side.append(quick, story,
      field('仕上げ', choose({ final: '清書（1コマ約40秒）', draft: '下描き（約20秒）' }, project.settings.quality, v => { project.settings.quality = v; touch(); })),
      field('トーン', choose({ tone: '網点（漫画の印刷らしく）', grey: 'グレーのまま' }, project.settings.tone, v => { project.settings.tone = v; toned.clear(); touch(); draw(); })),
      field('全コマに足す絵の指示（英語・任意）', input(project.settings.extraTags, v => { project.settings.extraTags = v; touch(); }, { placeholder: '例: thick lines, dramatic shadows' })));
    if (project.settings.style) side.append(field(`参考の絵の効き（${project.settings.style.note || '画風を引き継ぐ'}）`, range(0, 1.2, 0.05, project.settings.style.weight, v => { project.settings.style.weight = v; })));
    side.append(el('h3', '登場人物'), el('p', 'キャラクター表を描くと、1人だけのコマでは、その絵を見本にして顔や服をそろえます。', 'mg-hint'));
    for (const c of project.characters) {
      const card = el('div', null, 'mg-char');
      if (c.sheet) card.append(Object.assign(el('img'), { src: imageUrl(c.sheet), alt: `${c.name}のキャラクター表` }));
      const body = el('div');
      body.append(field('名前', input(c.name, v => { c.name = v; touch(); })), field('見た目（英語のタグ）', area(c.tags, v => { c.tags = v; touch(); }, 2)),
        field('性別', choose({ girl: '女性', boy: '男性', other: 'そのほか' }, c.gender || 'other', v => { c.gender = v; touch(); })));
      const row = el('div', null, 'mg-row'); row.append(button(c.sheet ? '表を描き直す' : 'キャラクター表を描く', () => sheets(c.id)));
      if (c.sheet) { const l = el('label'); const box = Object.assign(el('input'), { type: 'checkbox', checked: c.useSheet !== false }); box.onchange = () => { c.useSheet = box.checked; touch(); }; l.append(box, ' 見本に使う'); row.append(l); }
      body.append(row); card.append(body); side.append(card, loraBox(c));
    }
    if (project.material?.summary) side.append(el('h3', '読んだ資料'), el('p', project.material.summary, 'mg-hint'));
  }

  // ---- 顔を固定する（人物の LoRA）: 学習用の絵を集める → 学習 → その人物に固定。持ち込んだ LoRA も使える ----
  function loraBox(c) {
    const box = el('details', null, 'mg-lora'); box.open = !!c.lora || !!c.dataset?.length;
    box.append(el('summary', c.lora ? `顔を固定中（LoRA）${c.lora.on === false ? '・いまは使わない' : ''}` : '顔を固定する（LoRA）'));
    if (c.lora) {
      const on = Object.assign(el('input'), { type: 'checkbox', checked: c.lora.on !== false }); on.onchange = () => { c.lora.on = on.checked; touch(); drawSide(); };
      const use = el('label'); use.append(on, ' 作画に使う');
      box.append(el('p', `${c.lora.source === 'imported' ? '持ち込み' : '学習'}: ${c.lora.file.replace(/^eden\//, '')}${c.lora.steps ? `（${c.lora.steps}手）` : ''}`, 'mg-hint'),
        field('合言葉（絵の指示に自動で入る）', input(c.lora.trigger, v => { c.lora.trigger = v.trim(); touch(); })),
        field(`効きの強さ（${c.lora.strength}）`, range(0.2, 1.3, 0.05, c.lora.strength, v => { c.lora.strength = v; })), use,
        button('固定を外す', async () => { const d = await call('mangaLoraAssign', { id: project.id, charId: c.id, lora: null }); project = d.project; drawSide(); }, 'mg-danger'));
    }
    // 学習用の絵（押すと外す）
    const grid = el('div', null, 'mg-dataset');
    for (const key of c.dataset || []) { const b = button('', () => { c.dataset = c.dataset.filter(k => k !== key); touch(); drawSide(); }); b.title = '押すと学習から外す'; b.append(Object.assign(el('img'), { src: imageUrl(key), alt: '学習用の絵' })); grid.append(b); }
    box.append(el('p', `学習用の絵 ${c.dataset?.length || 0}枚（10〜20枚が目安。顔が違う・崩れている絵は押して外す）`, 'mg-hint'), grid);
    const row = el('div', null, 'mg-row');
    row.append(button('学習用の絵を描く（10枚）', () => loraJob('mangaLoraDataset', { charId: c.id, count: 10 }, '学習用の絵を描いています')),
      button('自分の絵を足す', () => { const f = Object.assign(el('input'), { type: 'file', accept: 'image/*', multiple: true }); f.onchange = async () => { for (const file of f.files) { try { await sendDataset(c, await shrink(file, 1024)); } catch (e) { notice(e.message); } } drawSide(); }; f.click(); }));
    const steps = choose({ 600: '速め（600手・約15分）', 1000: '標準（1000手・約25分）', 1500: 'じっくり（1500手・約40分）' }, '1000', () => {});
    const train = button(c.lora?.source === 'trained' ? 'この絵で学習し直す' : 'この絵で学習して固定する', () => {
      if ((c.dataset?.length || 0) < 4) { notice('学習には絵が4枚以上いります（10〜20枚が目安）。'); return; }
      loraJob('mangaLoraTrain', { charId: c.id, steps: Number(steps.value) }, `${c.name} を学習しています`);
    }, 'primary-button');
    box.append(row, field('学習の長さ', steps), train);
    // 作った・持ち込んだ LoRA を選ぶ
    const pick = el('div', null, 'mg-row');
    pick.append(button('作ってある LoRA から選ぶ', async () => {
      try {
        const { loras } = await call('mangaLoraList', {}); if (!loras.length) { notice('まだ LoRA がありません。'); return; }
        const sel = choose(Object.fromEntries(loras.map(l => [l.file, `${l.name}（${Math.round(l.size / 1e6)}MB）`])), loras[0].file, () => {});
        const trig = input(c.lora?.trigger || '', () => {}, { placeholder: 'その LoRA の合言葉（学習時の言葉。無ければ空）' });
        const ok = button('この人物に固定する', async () => { const d = await call('mangaLoraAssign', { id: project.id, charId: c.id, lora: { file: sel.value, trigger: trig.value.trim(), strength: 0.85, source: 'imported' } }); project = d.project; drawSide(); }, 'primary-button');
        pick.replaceChildren(field('LoRA', sel), field('合言葉', trig), ok);
      } catch (e) { notice(e.message); }
    }), button('LoRA ファイルを取り込む', () => {
      const f = Object.assign(el('input'), { type: 'file', accept: '.safetensors' });
      f.onchange = async () => { const file = f.files[0]; if (!file) return; const name = (isSecret() ? 'secret-' : '') + file.name.replace(/\.safetensors$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 56);
        try { setStatus('取り込んでいます…'); const r = await fetch('/api/manga/lora?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Session-Token': await tokenOf() }, body: file }); const d = await r.json(); if (!r.ok) throw Error(d.error); setStatus('取り込みました'); notice(`${file.name} を取り込みました。「作ってある LoRA から選ぶ」で人物に固定できます。`); } catch (e) { notice(e.message); setStatus(''); } };
      f.click();
    }));
    box.append(pick);
    return box;
  }
  async function loraJob(kind, body, label) {
    try { const r = await runJob(kind, { id: project.id, ...body }, { label, onPartial: partial => { if (partial.project) { project = partial.project; drawSide(); } } }); if (r?.project) { project = r.project; draw(); notice(kind === 'mangaLoraTrain' ? '学習が終わり、顔を固定しました。描き直すと反映されます。' : '学習用の絵ができました。崩れている絵は押して外してから学習してください。'); } }
    catch (e) { notice(e.message); setStatus(e.message); }
  }
  async function sendDataset(c, blob) {
    const r = await fetch(`/api/manga/image?id=${project.id}&dataset=1&char=${encodeURIComponent(c.id)}`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Session-Token': await tokenOf() }, body: blob });
    const d = await r.json(); if (!r.ok) throw Error(d.error); project = d.project;
  }

  // ---- ネーム（一覧で直す）----
  function drawName() {
    const stage = $('mg-stage'); stage.replaceChildren();
    const wrap = el('div', null, 'mg-name');
    wrap.append(el('p', 'コマの大きさ・構図・台詞を直してから「このネームで描く」。大きさを変えると、コマ割りを組み直します。', 'mg-hint'));
    project.pages.forEach((pg, pi) => {
      const sec = el('section'); sec.append(el('h3', `${pi + 1}ページ`));
      pg.panels.forEach((p, i) => {
        const card = el('div', null, 'mg-name-panel');
        const head = el('div', null, 'mg-row');
        head.append(el('strong', `${i + 1}`), choose(SIZES, p.size, v => { p.size = v; touch(); }), choose(SHOTS, p.shot, v => { p.shot = v; touch(); }),
          button('消す', () => { pg.panels.splice(i, 1); touch(); drawName(); }, 'mg-danger'));
        card.append(head, area(p.desc, v => { p.desc = v; touch(); }, 2, { placeholder: 'このコマに描くもの', 'aria-label': 'このコマに描くもの' }));
        p.dialogue.forEach((d, k) => {
          const row = el('div', null, 'mg-line');
          row.append(choose(Object.fromEntries([['', '（人物）'], ...project.characters.map(c => [c.id, c.name])]), d.who || '', v => { d.who = v; touch(); }),
            input(d.text, v => { d.text = v; touch(); }, { maxLength: 60, 'aria-label': '台詞' }), choose({ speech: 'ふつう', thought: '心の声', shout: '叫び', whisper: 'ささやき' }, d.kind, v => { d.kind = v; touch(); }),
            button('×', () => { p.dialogue.splice(k, 1); touch(); drawName(); }));
          card.append(row);
        });
        const more = el('div', null, 'mg-row');
        more.append(button('台詞を足す', () => { p.dialogue.push({ who: p.chars[0] || '', text: '', kind: 'speech' }); drawName(); }),
          input(p.narration, v => { p.narration = v; touch(); }, { placeholder: 'ナレーション', maxLength: 60 }), input(p.sfx, v => { p.sfx = v; touch(); }, { placeholder: '描き文字', maxLength: 16 }));
        const tags = el('details'); tags.append(el('summary', '絵の指示（英語のタグ）'), area(p.tags, v => { p.tags = v; touch(); }, 3));
        card.append(more, tags); sec.append(card);
      });
      sec.append(button('コマを足す', () => { pg.panels.push({ id: '', size: 'medium', shot: 'bust', desc: '', tags: '', chars: [], dialogue: [], narration: '', sfx: '', view: { x: .5, y: .5, zoom: 1 } }); touch(); drawName(); }));
      wrap.append(sec);
    });
    const go = el('div', null, 'mg-row mg-sticky');
    go.append(button('コマ割りとふきだしを組み直す', async () => { await save('all'); tab = 'page'; draw(); }), button('このネームで描く', async () => { await save('all'); tab = 'page'; draw(); drawPanels(); }, 'primary-button'));
    wrap.append(go); stage.append(wrap);
  }

  // ---- はじめる ----
  async function drawStart() {
    const stage = $('mg-stage'); stage.replaceChildren(); $('mg-side').replaceChildren(); $('mg-pages').replaceChildren();
    const form = el('form', null, 'mg-start');
    const secret = isSecret();
    form.innerHTML = `<h3>${secret ? 'アビスと描く（何も保存しません）' : '新しい漫画'}</h3>`;
    const idea = Object.assign(el('textarea'), { value: pendingIdea, rows: 6, maxLength: 4000, placeholder: 'どんな話か、登場人物、雰囲気。URLを貼ると、そのページを読んで材料にします。' });
    const pages = choose({ 1: '1ページ', 2: '2ページ', 3: '3ページ', 4: '4ページ', 6: '6ページ', 8: '8ページ' }, '1', () => {});
    const writers = secret ? { secret: 'アビス（PC内・標準）', abyss: 'アビス本体（最も自由・とても遅い）' } : { ...WRITERS };
    if (!secret && !state?.claude) delete writers.claude;
    const writer = choose(writers, secret ? 'secret' : 'local', () => {});
    const quality = choose({ final: '清書（1コマ約40秒）', draft: '下描き（約20秒）' }, 'final', () => {});
    const refs = el('div', null, 'mg-refs'); const drawRefs = () => { refs.replaceChildren(...styleRefs.map((r, i) => { const f = el('figure'); f.append(Object.assign(el('img'), { src: r.url, alt: `参考の絵 ${i + 1}` }), button('外す', () => { styleRefs.splice(i, 1); drawRefs(); })); return f; }), el('span', styleRefs.length ? `参考の絵 ${styleRefs.length}枚（画風を引き継ぎます）` : '画風を引き継ぎたい絵があれば、この画面で Ctrl+V（4枚まで）', 'mg-hint')); };
    drawRefs(); refsRedraw = drawRefs;
    const submit = button('ネームを作る', async () => {
      if (idea.value.trim().length < 2) { notice('どんな漫画にするかを書いてください。'); return; }
      if (!state?.engine?.ready) { notice('作画エンジンの準備ができていません。'); }
      try {
        const r = await runJob('mangaName', { idea: idea.value.trim(), pages: Number(pages.value), writer: writer.value, quality: quality.value, secret, refs: styleRefs.map(r => r.id) }, { label: 'ネームを書いています' });
        if (r?.project) { project = r.project; pageIndex = 0; tab = 'name'; draw(); notice('ネームができました。直してから「このネームで描く」を押してください。'); }
      } catch (e) { notice(e.message); setStatus(e.message); }
    }, 'primary-button');
    form.append(field('どんな漫画にするか', idea), el('div', null, 'mg-row'), refs);
    form.children[2].append(field('ページ数', pages), field('ネームを書くAI', writer), field('仕上げ', quality));
    form.append(submit);
    const engine = el('p', null, 'mg-hint'); form.append(engine);
    stage.append(form);
    const imports=el('section',null,'mg-projects'), context=Object.assign(el('textarea'),{rows:3,maxLength:4000,placeholder:'これまでのあらすじ・人物の外見・関係・最後の場面（画像内の台詞は自動読取しません）'}), pagesInput=Object.assign(el('input'),{type:'file',multiple:true,accept:'image/png,image/jpeg,image/webp'});
    const referencePages=Object.assign(el('input'),{placeholder:'例: 1, 3, 8, 10（未指定は先頭2枚＋末尾2枚）',maxLength:60});
    imports.append(el('h3','既存の漫画から続ける'),el('p','画像はファイル名順で読み込みます。人物はネーム画面で登録してください。元ページを保持し、代表ページ（未指定は先頭2枚＋末尾2枚）を画風の参考にします。取り込んだページは1枚の絵として編集でき、台詞を重ねられます。元の絵に焼き込まれた文字やコマは自動で分離しません。完全な再現は保証されません。','mg-hint'),field('既存ページ（1〜20枚）',pagesInput),field('これまでの話・人物',context),field('画風の参考にするページ（最大4枚）',referencePages),button('ページを読み込む',async()=>{try{await existingPages(pagesInput.files,context.value,referencePages.value);}catch(e){notice(e.message);}}));
    stage.append(imports);
    try {
      state = await call('mangaState', {});
      const e = state.engine;
      engine.textContent = e.ready ? `作画エンジン: 準備できています（${e.gpu?.name?.replace(/^cuda:0\s*/, '').replace(/ : .*/, '') || 'GPU'}）。言葉で直す: ${e.edit ? '使えます' : '未導入'}。` : e.up ? '作画エンジンは起動していますが、漫画用のモデルがありません（Setup-EDEN.ps1 を実行してください）。' : e.docker ? '作画エンジンは止まっています。作画のときに自動で起動します（1分ほど）。' : 'Docker が入っていません。Setup-EDEN.ps1 を実行してください。';
      if (!e.up && e.docker) { const b = button('いま起動する', async () => { try { await runJob('mangaEngineStart', {}, { label: '作画エンジンを起動しています' }); drawStart(); } catch (err) { notice(err.message); } }); engine.append(' ', b); }
      if (secret) return;
      const list = el('section', null, 'mg-projects'); list.append(el('h3', '続きから'));
      if (!state.projects.length) list.append(el('p', 'まだ作品はありません。', 'mg-hint'));
      for (const p of state.projects) {
        const item = el('div', null, 'mg-project');
        const openBtn = button('', async () => { try { const d = await call('mangaLoad', { id: p.id }); project = d.project; pageIndex = 0; tab = 'page'; draw(); } catch (err) { notice(err.message); } });
        if (p.cover) openBtn.append(Object.assign(el('img'), { src: `/api/manga/image?id=${p.id}&key=${p.cover}`, alt: '' }));
        openBtn.append(el('strong', p.title), el('span', `${p.pages}ページ · ${new Date(p.updatedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`));
        item.append(openBtn, button('削除', async () => { if (!confirm(`「${p.title}」を削除しますか？（絵もすべて消えます）`)) return; await call('mangaDelete', { id: p.id }); drawStart(); }, 'mg-danger'));
        list.append(item);
      }
      stage.append(list);
    } catch (e) { engine.textContent = e.message; }
  }
  let refsRedraw = () => {};
  // 漫画スタジオを開いているときの Ctrl+V: はじめる画面なら参考の絵、部分修正の画面は対象外。
  document.addEventListener('paste', async event => {
    if (root.hidden || $('mg-fix').open) return;
    const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (!files.length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (tab === 'start') { for (const f of files) { if (styleRefs.length >= 4) break; const blob = await shrink(f, 1024, 'image/jpeg'); try { const id = await uploadRef(blob); styleRefs.push({ id, url: URL.createObjectURL(blob) }); } catch (e) { notice(e.message); } } refsRedraw(); return; }
    const p = selected?.type === 'panel' && page().panels.find(x => x.id === selected.id);
    if (p) { await setTrace(p, files[0]); return; }
    notice('下絵にするコマを選んでから貼り付けてください。');
  }, true);
  async function shrink(file, max, type = 'image/png') {
    const bmp = await createImageBitmap(file), s = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = el('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise(r => c.toBlob(r, type, 0.9));
  }
  async function uploadRef(blob) { const r = await fetch('/api/studio/ref' + (isSecret() ? '?secret=1' : ''), { method: 'POST', headers: { 'Content-Type': blob.type, 'X-Session-Token': await tokenOf() }, body: blob }); const d = await r.json(); if (!r.ok) throw Error(d.error); return d.id; }
  let tokenCache = ''; async function tokenOf() { if (!tokenCache) tokenCache = (await (await fetch('/api/status')).json()).token; return tokenCache; }
  async function sendImage(panel, blob, trace = false) {
    const r = await fetch(`/api/manga/image?id=${project.id}&panel=${panel.id}${trace ? '&trace=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Session-Token': await tokenOf() }, body: blob });
    const d = await r.json(); if (!r.ok) throw Error(d.error); project = d.project; return d;
  }
  function pickTrace(p) { const f = Object.assign(el('input'), { type: 'file', accept: 'image/*' }); f.onchange = () => f.files[0] && setTrace(p, f.files[0]); f.click(); }
  async function setTrace(p, file) {
    try { await sendImage(p, await shrink(file, 1536), true); notice('下絵を貼りました。「別の絵で描き直す」で、この線をなぞって描きます。'); selected = { type: 'panel', id: p.id }; draw(); } catch (e) { notice(e.message); }
  }

  // ---- 作画 ----
  async function drawPanels(ids) {
    try {
      const r = await runJob('mangaDraw', { id: project.id, panels: ids || [] }, { label: '作画の準備をしています', onPartial: partial => { if (partial.project) { project = partial.project; drawPages(); if (tab === 'page') redraw(); } } });
      if (r?.project) { project = r.project; draw(); notice('描き終わりました。'); }
    } catch (e) { notice(e.message); setStatus(e.message); }
  }
  async function grow(kind, body) {
    try {
      const r = await runJob(kind, { id: project.id, ...body }, { label: kind === 'mangaContinue' ? '続きのネームを書いています' : 'ページを作り直しています', onPartial: partial => { if (partial.project) { project = partial.project; drawPages(); } } });
      if (r?.project) { project = r.project; pageIndex = Math.max(0, r.pages?.[0] ?? pageIndex); selected = null; tab = 'page'; draw(); notice((kind === 'mangaContinue' ? `続きを${r.pages.length}ページ足しました。` : 'ページを作り直しました。') + (r.added?.length ? `新しい人物: ${r.added.join('、')}。` : '') + (body.draw ? '' : '「まだ描いていないコマを描く」で絵にできます。')); }
    } catch (e) { notice(e.message); setStatus(e.message); }
  }
  async function sheets(charId) {
    try { const r = await runJob('mangaSheet', { id: project.id, charId }, { label: 'キャラクター表を描いています' }); if (r?.project) { project = r.project; draw(); } } catch (e) { notice(e.message); }
  }

  // ---- 編集（コマの絵を、手で描く・AIで直す・外のアプリで描く を同じ画面で切り替える）----
  // 描いた結果は「確定」するまで版にならない。手で描いた上をAIで直し、またその上に手で描く、を続けられる。
  async function openEditor(panel) {
    const dlg = $('mg-fix'); dlg.replaceChildren(); dlg.classList.add('mg-editor');
    const img = await loadImage(imageUrl(panel.image)), W = img.naturalWidth, H = img.naturalHeight;
    const base = el('canvas'), mask = el('canvas'); base.width = mask.width = W; base.height = mask.height = H;
    const bg = base.getContext('2d', { willReadFrequently: true }), mg = mask.getContext('2d'); bg.drawImage(img, 0, 0);
    let tool = 'pen', size = Math.max(3, Math.round(W / 300)), zoom = 1, changed = false, drawing = null, external = null;
    const undo = [], redo = [], snapshot = () => { undo.push(bg.getImageData(0, 0, W, H)); if (undo.length > 10) undo.shift(); redo.length = 0; };
    const TOOLS = { pen: ['ペン（墨）', '#000'], white: ['修正（白）', '#fff'], tone30: ['トーン 薄', '#b3b3b3'], tone60: ['トーン 濃', '#666'], mask: ['AIで直す所を塗る', null], unmask: ['塗りを消す', null] };
    const view = el('div', null, 'mg-fix-view'), scroller = el('div', null, 'mg-ed-scroll'); view.append(base, mask); scroller.append(view);
    const fit = () => { const w = Math.round(Math.min(scroller.clientWidth - 8, (scroller.clientHeight - 8) * W / H) * zoom); view.style.width = w + 'px'; };
    // 道具
    const bar = el('div', null, 'mg-ed-tools');
    const toolButtons = Object.entries(TOOLS).map(([key, [label]]) => { const b = button(label, () => { tool = key; paintBar(); }); b.dataset.tool = key; return b; });
    const paintBar = () => { for (const b of toolButtons) b.setAttribute('aria-pressed', String(b.dataset.tool === tool)); mask.style.cursor = 'crosshair'; aiBox.hidden = !['mask', 'unmask'].includes(tool) && !aiOpen; };
    const sizeRange = range(1, Math.round(W / 8), 1, size, v => { size = v; }), zoomRange = range(0.5, 4, 0.1, 1, v => { zoom = v; fit(); });
    const undoBtn = button('元に戻す', () => { if (!undo.length) return; redo.push(bg.getImageData(0, 0, W, H)); bg.putImageData(undo.pop(), 0, 0); }), redoBtn = button('やり直す', () => { if (!redo.length) return; undo.push(bg.getImageData(0, 0, W, H)); bg.putImageData(redo.pop(), 0, 0); });
    bar.append(...toolButtons, field('線の太さ', sizeRange), field('表示の大きさ', zoomRange), Object.assign(el('div', null, 'mg-row'), {}));
    bar.lastChild.append(undoBtn, redoBtn);
    // AIで直す（塗った所）
    let aiOpen = false;
    const aiBox = el('div', null, 'mg-ed-ai');
    const op = choose({ inpaint: '塗った所を描き直す', erase: '塗った物を消す（背景で埋める）', edit: '言葉で直す（塗らなければ、コマ全体）' }, 'inpaint', v => { strengthRow.hidden = v !== 'inpaint'; });
    const prompt = Object.assign(el('input'), { placeholder: '例: 右手に古い傘を持っている／少女を笑顔にする（日本語でよい）', maxLength: 400 });
    const strength = range(0.3, 1, 0.05, 1, () => {}), strengthRow = field('描き直す強さ（低いほど元の形を残す）', strength);
    const run = button('AIで直す', () => applyAi(), 'primary-button'), clearMask = button('塗りを全部消す', () => mg.clearRect(0, 0, W, H));
    aiBox.append(el('h4', 'AIで直す'), field('やること', op), field('指示', prompt), strengthRow, Object.assign(el('div', null, 'mg-row'), {})); aiBox.lastChild.append(run, clearMask);
    const aiToggle = button('AIで直す…', () => { aiOpen = !aiOpen; if (aiOpen && !['mask', 'unmask'].includes(tool)) tool = 'mask'; paintBar(); });
    const status = el('p', null, 'mg-hint');
    const kritaBtn = button('Krita で描く（外のアプリ）', () => openExternal());
    const save = button('確定（新しい版にする）', () => commit(), 'primary-button'), cancel = button('閉じる', () => { if (changed && !confirm('確定していない変更を捨てますか？')) return; stopExternal(); dlg.close(); });
    const side = el('div', null, 'mg-ed-side'); side.append(bar, aiToggle, aiBox, kritaBtn, status);
    const head = el('div', null, 'mg-row mg-ed-head'); head.append(el('h3', `${pageIndex + 1}ページ ${page().panels.indexOf(panel) + 1}コマ目を編集`), el('span', 'ペン・修正・トーンは直接描けます（筆圧対応）。AIで直す所はピンクで塗ります。Ctrl+Z で戻す。', 'mg-hint'), save, cancel);
    const body = el('div', null, 'mg-ed-body'); body.append(scroller, side);
    dlg.append(head, body);
    dlg.showModal(); paintBar(); requestAnimationFrame(fit);
    dlg.onkeydown = e => { if (e.ctrlKey && e.key === 'z') { e.preventDefault(); undoBtn.click(); } if (e.ctrlKey && e.key === 'y') { e.preventDefault(); redoBtn.click(); } };

    // 描く（ペン・修正・トーンは絵へ、塗りはマスクへ）。ペンタブレットの筆圧を使う。
    const at = e => { const r = mask.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H, p: e.pressure > 0 ? e.pressure : 0.5 }; };
    const stroke = (from, to) => {
      const masking = tool === 'mask' || tool === 'unmask', g = masking ? mg : bg;
      g.save(); g.lineCap = g.lineJoin = 'round';
      if (masking) { g.globalCompositeOperation = tool === 'unmask' ? 'destination-out' : 'source-over'; g.strokeStyle = 'rgba(255,48,96,0.55)'; g.lineWidth = size * 3; }
      else { g.strokeStyle = TOOLS[tool][1]; g.lineWidth = Math.max(0.6, size * (0.25 + to.p * 1.5)); }
      g.beginPath(); g.moveTo(from.x, from.y); g.lineTo(to.x, to.y); g.stroke(); g.restore();
    };
    mask.onpointerdown = e => { if (e.button !== 0) return; mask.setPointerCapture(e.pointerId); if (!['mask', 'unmask'].includes(tool)) { snapshot(); changed = true; } drawing = at(e); stroke(drawing, drawing); };
    mask.onpointermove = e => { if (!drawing) return; for (const ev of e.getCoalescedEvents ? e.getCoalescedEvents() : [e]) { const p = at(ev); stroke(drawing, p); drawing = p; } };
    mask.onpointerup = mask.onpointercancel = () => { drawing = null; };

    // AIで直す: 塗った範囲を囲む四角を切り出して送り、結果を境目をぼかして絵に重ねる（まだ確定しない）。
    async function applyAi() {
      const data = mg.getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (data[(y * W + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const painted = x1 >= 0;
      if (!painted && op.value !== 'edit') { status.textContent = '直す所をピンクで塗ってください（道具「AIで直す所を塗る」）。'; return; }
      if (op.value === 'edit' && !prompt.value.trim()) { status.textContent = 'どう直すかを書いてください。'; return; }
      if (!painted) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
      const pad = Math.max(48, Math.round(Math.max(x1 - x0, y1 - y0) * 0.35)), minSide = Math.min(W, H, 640);
      let cx0 = Math.max(0, x0 - pad), cy0 = Math.max(0, y0 - pad), cx1 = Math.min(W, x1 + pad), cy1 = Math.min(H, y1 + pad);
      const grow = (a, b, max, need) => { const lack = need - (b - a); if (lack <= 0) return [a, b]; a = Math.max(0, a - Math.ceil(lack / 2)); b = Math.min(max, a + need); a = Math.max(0, b - need); return [a, b]; };
      [cx0, cx1] = grow(cx0, cx1, W, minSide); [cy0, cy1] = grow(cy0, cy1, H, minSide);
      const cw = cx1 - cx0, ch = cy1 - cy0, s = Math.sqrt(1048576 / (cw * ch)), tw = Math.max(512, Math.round(cw * s / 64) * 64), th = Math.max(512, Math.round(ch * s / 64) * 64);
      const crop = el('canvas'); crop.width = tw; crop.height = th; crop.getContext('2d').drawImage(base, cx0, cy0, cw, ch, 0, 0, tw, th);
      const cm = el('canvas'); cm.width = tw; cm.height = th; const cmg = cm.getContext('2d'); cmg.fillStyle = '#000'; cmg.fillRect(0, 0, tw, th);
      if (painted) { const tmp = el('canvas'); tmp.width = tw; tmp.height = th; tmp.getContext('2d').drawImage(mask, cx0, cy0, cw, ch, 0, 0, tw, th); const td = tmp.getContext('2d').getImageData(0, 0, tw, th), md = cmg.getImageData(0, 0, tw, th); for (let i = 0; i < td.data.length; i += 4) if (td.data[i + 3] > 10) md.data[i] = md.data[i + 1] = md.data[i + 2] = 255; cmg.putImageData(md, 0, 0); }
      else { cmg.fillStyle = '#fff'; cmg.fillRect(0, 0, tw, th); }
      const b64 = c => c.toDataURL('image/png').split(',')[1];
      run.disabled = true; status.textContent = 'AIに回しました…';
      try {
        const r = await runJob('mangaFix', { id: project.id, panelId: panel.id, op: op.value, prompt: prompt.value.trim(), image: b64(crop), mask: painted ? b64(cm) : '', strength: Number(strength.value) }, { label: 'AIで直しています' });
        if (!r?.image) return;
        const result = await loadImage('data:image/png;base64,' + r.image);
        const piece = el('canvas'); piece.width = cw; piece.height = ch; const pg2 = piece.getContext('2d'); pg2.drawImage(result, 0, 0, cw, ch);
        const feather = el('canvas'); feather.width = cw; feather.height = ch; const fg = feather.getContext('2d');
        if (painted) { fg.filter = `blur(${Math.max(4, Math.round(Math.max(cw, ch) / 70))}px)`; fg.drawImage(mask, cx0, cy0, cw, ch, 0, 0, cw, ch); fg.filter = 'none'; fg.globalCompositeOperation = 'source-in'; fg.fillStyle = '#000'; fg.fillRect(0, 0, cw, ch); const tmp = el('canvas'); tmp.width = cw; tmp.height = ch; const tg = tmp.getContext('2d'); for (let i = 0; i < 3; i++) tg.drawImage(feather, 0, 0); fg.globalCompositeOperation = 'copy'; fg.drawImage(tmp, 0, 0); }
        else { fg.fillStyle = '#000'; fg.fillRect(0, 0, cw, ch); }
        pg2.globalCompositeOperation = 'destination-in'; pg2.drawImage(feather, 0, 0);
        snapshot(); bg.drawImage(piece, cx0, cy0); changed = true; mg.clearRect(0, 0, W, H);
        if (project.settings.mono !== false) { const d = bg.getImageData(cx0, cy0, cw, ch), px = d.data; for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = Math.round(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114); bg.putImageData(d, cx0, cy0); }
        status.textContent = (r.instruction ? `直しました（指示: ${r.instruction}）。` : '直しました。') + '気に入らなければ「元に戻す」。続けて手で描き足せます。「確定」で新しい版になります。';
      } catch (e) { status.textContent = e.message; } finally { run.disabled = false; }
    }
    async function commit() {
      save.disabled = true;
      try { await sendImage(panel, await new Promise(res => base.toBlob(res, 'image/png'))); changed = false; stopExternal(); dlg.close(); selected = { type: 'panel', id: panel.id }; draw(); notice('新しい版にしました。前の版にも戻せます。'); }
      catch (e) { status.textContent = e.message; } finally { save.disabled = false; }
    }
    // 外のアプリ（Krita）: いまの絵をファイルにして開き、保存されたら自動でこの画面に取り込む。
    async function openExternal() {
      try {
        const r = await call('mangaExternal', { id: project.id, panelId: panel.id, image: base.toDataURL('image/png').split(',')[1] });
        status.textContent = `${r.app} で開きました。向こうで保存（Ctrl+S）すると、ここに取り込みます。`; external = r.token;
        const poll = async () => {
          if (!external || !dlg.open) return;
          try { const s = await call('mangaExternalPoll', { token: external }); if (s.image) { const next = await loadImage('data:image/png;base64,' + s.image); snapshot(); bg.clearRect(0, 0, W, H); bg.drawImage(next, 0, 0, W, H); changed = true; status.textContent = `${r.app} で保存された絵を取り込みました（${new Date().toLocaleTimeString('ja-JP')}）。続けて向こうで描いても、ここで描いてもかまいません。`; } } catch { /* 次で再試行 */ }
          setTimeout(poll, 2000);
        };
        poll();
      } catch (e) { status.textContent = e.message; }
    }
    function stopExternal() { if (external) { call('mangaExternalStop', { token: external }).catch(() => {}); external = null; } }
    dlg.addEventListener('close', () => { stopExternal(); dlg.classList.remove('mg-editor'); }, { once: true });
  }

  // ---- 書き出し（フォントと絵を埋め込んだ SVG を、2倍の大きさの PNG にする）----
  let fontCss = '';
  async function fonts() {
    if (fontCss) return fontCss;
    const face = async (name, file) => `@font-face{font-family:'${name}';src:url(${await toDataUrl('/fonts/' + file)}) format('truetype');}`;
    fontCss = (await face('Zen Antique', 'ZenAntique-Regular.ttf')) + (await face('Dela Gothic One', 'DelaGothicOne-Regular.ttf'));
    return fontCss;
  }
  async function exportPages(indexes) {
    setStatus('書き出しています…');
    try {
      const css = await fonts();
      for (const i of indexes) {
        const holder = el('div'), node = await renderPage(holder, project.pages[i], { images: 'data' });
        const style = svg('style'); style.textContent = css; node.prepend(style); node.setAttribute('width', PAGE.w * 2); node.setAttribute('height', PAGE.h * 2);
        const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(node)], { type: 'image/svg+xml' }));
        const img = await loadImage(url); await new Promise(r => setTimeout(r, 120));
        const c = el('canvas'); c.width = PAGE.w * 2; c.height = PAGE.h * 2; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        const a = el('a'); a.href = URL.createObjectURL(blob); a.download = `${project.title || 'manga'}-${String(i + 1).padStart(2, '0')}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      }
      setStatus(`${indexes.length}ページを書き出しました（ダウンロードフォルダ）`);
    } catch (e) { setStatus('書き出せませんでした: ' + e.message); }
  }

  // ---- 全体を描く ----
  async function draw() {
    root.querySelectorAll('.mg-tabs button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.tab === tab)); b.disabled = b.dataset.tab !== 'start' && !project; });
    $('mg-title').value = project?.title || ''; $('mg-title').hidden = !project; $('mg-secret').hidden = !isSecret();
    if (tab === 'start' || !project) return drawStart();
    drawPages(); drawSide();
    if (tab === 'name') return drawName();
    const stage = $('mg-stage'); stage.replaceChildren(); const holder = el('div', null, 'mg-paper'); holder.id = 'mg-stage-page'; stage.append(holder);
    await redraw();
  }
  let pendingIdea = '';
  function open(options = {}) { root.hidden = false; document.body.classList.add('manga-open'); if ((isSecret() && project && !project.secret) || options.idea) { project = null; tab = 'start'; } pendingIdea = options.idea || ''; draw(); }
  async function close() { if (dirty) await save(); root.hidden = true; document.body.classList.remove('manga-open'); }
  return {
    open,
    // シークレットの切替: 終わるときは、作業中の作品（メモリだけのもの）を画面から消す。
    secretChanged(on) { if (on) { project = null; tab = 'start'; styleRefs.length = 0; if (!root.hidden) draw(); } else { if (project?.secret) { project = null; tab = 'start'; } styleRefs.length = 0; toned.clear(); if (!root.hidden) draw(); } },
  };
}
