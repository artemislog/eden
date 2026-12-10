import { mergeNovel, validateNovelArchive } from './novel-project.mjs';
import { encodeProjectZip, decodeProjectZip } from './project-zip.mjs';
// E.D.E.N. v2.2 — 創作スタジオの画面。画像・コミック（白黒原稿）・小説と挿絵・動画を、PCの中だけで作る。
// 参考の絵を貼ると画風を引き継ぎ、URLを貼るとそのページを読んで材料にする。
// 生成はサーバーの studio.mjs（ローカルLLM + diffusers + ffmpeg）。ここは依頼を出して、進み具合と結果を見せる。
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const types = { image: '画像', comic: 'コミック', photo: '画像から漫画', novel: '小説と挿絵', video: '動画' };
const hints = {
  image: '描いてほしいものを、日本語でそのまま書いてください。例：朝焼けの海辺で塩を炊く釜、湯気、やわらかい光',
  comic: 'どんな話の漫画にするかを書いてください。URLを貼ると、そのページを読んで材料にします（URLだけでも描けます）。例：猫型のAIが、ご主人の寝坊を止めようと奮闘する4コマ',
  photo: '漫画にしたい画像（写真・スクリーンショット・下絵）を下の枠に貼り付けてください。貼った順にコマになり、線をなぞって白黒漫画に描き直します。話の方向があればここに書いてください（空のままでも作れます）。',
  novel: '書いてほしい物語を伝えてください。舞台・人物・雰囲気があると良くなります。URLを貼ると、そのページを材料にします。',
  video: '動画にしたい内容を書いてください。紙芝居は場面の絵と読み上げ、短い動きは2秒ほどの映像です。',
};
const urlsIn = text => [...new Set((text.match(/https?:\/\/[^\s<>"'「」『』（）、。]+/gi) || []).map(u => u.replace(/[),.;:!?\]]+$/, '')))].slice(0, 3);
const hostOf = url => { try { return new URL(url).hostname; } catch { return url; } };
// 貼り付けた絵は、長辺1024pxのJPEGに縮めてから渡す（画風を見るには十分で、受け渡しが軽い）。
async function shrink(file) {
  const bitmap = await createImageBitmap(file), scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('画像を読めませんでした。')), 'image/jpeg', 0.9));
}

export function initStudio({ api, uploadRef, getMode, isSecret, notice, host, openManga }) {
  const panel = el('section', undefined, 'studio'); panel.id = 'studio'; panel.setAttribute('aria-label', '創作スタジオ');
  panel.innerHTML = '<div class="studio-heading"><h2>創作スタジオ</h2><p id="studio-env" class="muted"></p></div><div class="studio-types" id="studio-types" role="group" aria-label="作るもの"></div><form id="studio-form"><label class="sr-only" for="studio-idea">作りたい内容</label><textarea id="studio-idea" rows="4" maxlength="4000"></textarea><p id="studio-links" class="studio-links" hidden></p><div class="studio-refs" id="studio-refs"><div class="ref-list" id="studio-ref-list"></div><button type="button" id="studio-ref-add">参考の絵を選ぶ</button><input type="file" id="studio-ref-file" accept="image/png,image/jpeg,image/webp" multiple hidden><p class="muted" id="studio-ref-hint">画風を引き継ぎたい絵やスクリーンショットを、ここに貼り付け（Ctrl+V）かドロップ。何枚でも続けて貼れます（8枚まで）。</p><div class="style-shelf"><label>保存した作風 <select id="studio-style-pick"><option value="">—</option></select></label><button type="button" id="studio-style-save">この作風を保存</button><button type="button" id="studio-style-drop" hidden>棚から消す</button></div></div><div class="studio-options" id="studio-options"></div><div class="studio-actions"><button type="submit" class="primary-button" id="studio-go">作る</button><button type="button" id="studio-cancel" hidden>中止</button><span id="studio-secret" class="chip" hidden>シークレット · 自動保存なし／ZIP保存は手動</span></div></form><div class="studio-progress" id="studio-progress" hidden><div class="bar"><i id="studio-bar"></i></div><p id="studio-stage" role="status"></p></div><div id="studio-result" class="studio-result"></div>';
  host.append(panel);
  const $ = id => panel.querySelector('#' + id);
  let type = 'image', status = null, current = null, timer = null, activeNovel = null, liveBox = null;
  const direction = el('textarea'); direction.id = 'studio-direction'; direction.maxLength = 4000; direction.rows = 3; direction.placeholder = '次に起こしたいこと・台詞・避けたい展開など。本文とは別の指示です。';
  const directionLabel = el('label', '作者からの指示（新規・続き共通／本文には入りません）'); directionLabel.htmlFor = direction.id;
  $('studio-idea').after(directionLabel, direction);
  const continuity = el('textarea'); continuity.id = 'studio-continuity'; continuity.rows = 3; continuity.maxLength = 5000; continuity.placeholder = '人物・設定・これまでの要点（長編で維持したい情報）';
  const continuityLabel = el('label', '小説の継続メモ'); continuityLabel.htmlFor = continuity.id; const memoryDetails=el('details'); memoryDetails.append(el('summary','作品設定・継承メモ（任意）'),continuityLabel,continuity);direction.after(memoryDetails);
  const resume = el('p', '', 'muted'); continuity.after(resume);
  const fresh = el('button', '新しい作品にする'); fresh.type = 'button'; fresh.onclick = () => { if(current){notice('生成中は新規作品へ切り替えできません。');return;} activeNovel = null; continuity.value = ''; resume.textContent = ''; $('studio-go').textContent = '作る'; }; resume.after(fresh);
  const importZip = el('button', '過去の作品を開く（ZIP）'); importZip.type = 'button'; const zipFile = el('input'); zipFile.type = 'file'; zipFile.accept = '.zip,application/zip'; zipFile.hidden = true; fresh.after(importZip, zipFile);
  importZip.onclick = () => zipFile.click();
  zipFile.onchange = async () => { const file = zipFile.files[0]; zipFile.value = ''; if (!file || current) return; try { if(file.size>40000000) throw Error('ZIPは40MBまでです。'); const parsed=decodeProjectZip(new Uint8Array(await file.arrayBuffer())); const r=validateNovelArchive(parsed); const offset=parsed.pendingCandidateChapterOffset; direction.value=r.instructions; continuity.value=r.summary; $('studio-idea').value=r.idea; type='novel'; const id='import-'+Date.now();
      if(Number.isInteger(offset)&&offset>=0&&offset<r.chapters.length){const previous=offset?{...r,chapters:r.chapters.slice(0,offset)}:null;activeNovel=previous;if(previous)await showResult({id:id+'-base',type:'novel',secret:isSecret(),result:previous});requests.set(id,{type:'novel',idea:r.idea||r.instructions||'物語の続きを書く',instructions:r.instructions,previous,secret:isSecret(),illustrate:false,chapters:1});await showResult({id,type:'novel',secret:isSecret(),result:{...r,chapters:r.chapters.slice(offset)}});}else{activeNovel=r;await showResult({id,type:'novel',secret:isSecret(),result:r});}buildTypes(); buildOptions(); notice('小説を読み込みました。自動保存や外部送信はしていません。'); } catch(e){notice(e.message);} }; 
  const fields = {}, refs = [], requests = new Map();   // refs: {id, url(画面用のblob URL), secret}

  // ---- 参考の絵（貼り付け・ドロップ・選択） ----
  function drawRefs() {
    $('studio-ref-list').replaceChildren(...refs.map((ref, i) => {
      const item = el('figure', undefined, 'ref'), img = el('img'), drop = el('button', '外す'); img.src = ref.url; img.alt = `参考の絵 ${i + 1}`;
      drop.type = 'button'; drop.setAttribute('aria-label', `参考の絵 ${i + 1} を外す`); drop.onclick = () => { URL.revokeObjectURL(ref.url); refs.splice(i, 1); drawRefs(); };
      item.append(img, drop); return item;
    }));
    $('studio-ref-hint').textContent = refs.length ? `参考の絵 ${refs.length}枚。線・陰影・トーン・顔の描き方を読み取り、できる限り同じ画風で描きます。` : '画風を引き継ぎたい絵やスクリーンショットを、ここに貼り付け（Ctrl+V）かドロップ。何枚でも続けて貼れます（8枚まで）。';
    const mode = panel.querySelector('[data-key="refMode"]'); if (type === 'photo') $('studio-ref-hint').textContent = refs.length ? `画像 ${refs.length}枚。貼った順にコマになり、線をなぞって漫画に描き直します。` : '漫画にしたい画像を、ここに貼り付け（Ctrl+V）かドロップ。何枚でも続けて貼れます（8枚まで）。';
    if (mode) mode.hidden = !refs.length || type === 'photo' || type === 'novel' && fields.illustrate?.value === 'no';
  }
  async function addRefs(files) {
    for (const file of files) {
      if (refs.length >= 8) { notice('参考の絵は8枚までです。'); break; }
      try { const blob = await shrink(file), id = await uploadRef(blob, isSecret()); refs.push({ id, url: URL.createObjectURL(blob), secret: isSecret() }); drawRefs(); }
      catch (e) { notice(e.message || '参考の絵を読めませんでした。'); }
    }
  }
  const imagesOf = list => [...(list || [])].filter(f => f.type.startsWith('image/'));
  document.addEventListener('paste', event => { if (!document.body.classList.contains('studio-open')) return; const files = imagesOf(event.clipboardData?.files); if (files.length) { event.preventDefault(); addRefs(files); } });
  panel.addEventListener('dragover', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); panel.classList.add('dropping'); } });
  panel.addEventListener('dragleave', () => panel.classList.remove('dropping'));
  panel.addEventListener('drop', event => { panel.classList.remove('dropping'); const files = imagesOf(event.dataTransfer?.files); if (files.length) { event.preventDefault(); addRefs(files); } });
  $('studio-ref-add').onclick = () => $('studio-ref-file').click();
  $('studio-ref-file').onchange = event => { addRefs(imagesOf(event.target.files)); event.target.value = ''; };
  // 貼られたURLを見つけたら、読むページを先に知らせる。
  function drawLinks() {
    const urls = urlsIn($('studio-idea').value), box = $('studio-links'); box.hidden = !urls.length;
    if (urls.length) box.textContent = `作る前に、このページを読みます: ${urls.map(hostOf).join('、')}${isSecret() ? '（シークレット中も、このページへの接続だけは外へ出ます）' : ''}`;
  }
  $('studio-idea').addEventListener('input', drawLinks);
  function option(key, label, control) { const wrap = el('label', undefined, 'studio-option'); wrap.append(el('span', label), control); wrap.dataset.key = key; fields[key] = control; return wrap; }
  function select(items, value) { const s = el('select'); for (const [v, t] of items) s.append(Object.assign(el('option', t), { value: v })); if (value !== undefined) s.value = value; return s; }

  function buildOptions() {
    const presets = Object.entries(status?.presets || { fast: { label: '速い下絵' } }).map(([k, p]) => [k, p.label]);
    const box = $('studio-options'); box.replaceChildren(
      option('preset', '画風', select(presets, type === 'image' ? 'fast' : 'illust')),
      option('shape', '形', select([['', 'おまかせ'], ['square', '正方形'], ['portrait', '縦長'], ['landscape', '横長'], ['wide', 'ワイド']], '')),
      option('count', '枚数', select([['1', '1枚'], ['2', '2枚'], ['4', '4枚']], '1')),
      option('panels', type === 'video' ? '場面の数' : 'コマ数', select([['3', '3'], ['4', '4'], ['6', '6'], ['8', '8']], '4')),
      option('chapters', '章の数', select([['1', '1章'], ['2', '2章'], ['3', '3章'], ['4', '4章']], '2')),
      option('length', '1章の長さ', select([['500', '短め（約500字）'], ['900', '標準（約900字）'], ['1600', '長め（約1600字）'], ['2600', 'たっぷり（約2600字）']], '900')),
      option('illustrate', '挿絵', select([['yes', '付ける'], ['no', '文章だけ']], 'yes')),
      option('videoMode', '動画の種類', select([['story', '紙芝居（絵＋読み上げ）'], ['animate', '短い動き（約2秒）']], 'story')),
      option('mono', '仕上げ', select([['yes', '白黒原稿'], ['no', 'カラー']], type === 'comic' || type === 'photo' ? 'yes' : 'no')),
      option('refMode', '参考の絵の効かせ方', select([['style', '画風を引き継ぐ（構図は依頼どおり）'], ['strong', '強く寄せる（人物や構図も似る）'], ['trace', 'なぞる（貼った順にコマの下絵にして清書）']], 'style')),
      option('writer', '原作を書くAI', select([['studio', '速い作家（標準）'], ['abyss', 'アビス（表現の自由度が最も高い・時間がかかる）']], isSecret() ? 'abyss' : 'studio')),
      option('style', '絵の雰囲気（任意）', Object.assign(el('input'), { maxLength: 200, placeholder: '例：劇画調、太い線、夕暮れの逆光' })),
    );
    const show = { image: ['preset', 'shape', 'count', 'mono', 'refMode', 'style'], comic: ['preset', 'panels', 'mono', 'refMode', 'writer', 'style'], photo: ['mono', 'writer', 'style'], novel: ['chapters', 'length', 'illustrate', 'preset', 'mono', 'refMode', 'writer', 'style'], video: ['videoMode', 'panels', 'preset', 'mono', 'refMode', 'writer', 'style'] }[type];
    for (const node of box.children) node.hidden = !show.includes(node.dataset.key);
    fields.videoMode.onchange = () => { const story = fields.videoMode.value === 'story'; for (const key of ['panels', 'preset', 'mono']) box.querySelector(`[data-key="${key}"]`).hidden = type === 'video' && !story; $('studio-refs').hidden = type === 'video' && !story; drawRefs(); };
    fields.illustrate.onchange = () => { for (const key of ['preset', 'mono']) box.querySelector(`[data-key="${key}"]`).hidden = type === 'novel' && fields.illustrate.value === 'no'; drawRefs(); };
    $('studio-refs').hidden = false; drawRefs();
    $('studio-idea').placeholder = hints[type];
    $('studio-idea').hidden = type === 'novel'; memoryDetails.hidden = type !== 'novel'; memoryDetails.open = type === 'novel'; continuity.hidden = continuityLabel.hidden = type !== 'novel'; fresh.hidden = importZip.hidden = type !== 'novel';
    $('studio-go').textContent = type === 'novel' ? (activeNovel ? '続きを書く →' : '新しい小説を書き始める →') : '作る';
  }
  function buildTypes() {
    // v3.0: 本格的な漫画は「漫画スタジオ」（画面いっぱいの作業場）で作る。シークレットは創作専用（漫画・小説と挿絵・動画）。
    if (isSecret() && type === 'image') type = 'comic';
    const studioButton = el('button', '漫画スタジオを開く', 'manga-entry'); studioButton.type = 'button'; studioButton.onclick = () => openManga?.();
    const list = Object.entries(types).filter(([key]) => !(isSecret() && key === 'image')).map(([key, label]) => { const b = el('button', key === 'comic' ? 'コミック（簡易）' : label); b.type = 'button'; b.setAttribute('aria-pressed', String(key === type)); b.onclick = () => { type = key; buildTypes(); buildOptions(); }; return b; });
    $('studio-types').replaceChildren(studioButton, ...list);
  }
  async function refreshStatus() {
    try {
      status = await api('studioStatus');
      $('studio-env').textContent = status.installed ? `PC内で生成します${status.engine ? `（${status.engine.cuda ? 'GPU' : 'CPU'}）` : ''}。保存先：${status.outputDir}` : '画像・動画の生成環境がまだ入っていません。E.D.E.N.のフォルダにある Install-EdenStudio.ps1 を実行すると使えるようになります（無料・数GB）。文章だけの小説は今すぐ作れます。';
    } catch (e) { $('studio-env').textContent = e.message; }
    buildOptions(); $('studio-secret').hidden = !isSecret();
  }

  const saveLink = (asset, label = '開く') => { const a = el('a', label); a.href = asset.url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  function drawImages(box, images, prompt) {
    const grid = el('div', undefined, 'studio-grid');
    for (const image of images) { const figure = el('figure'), img = el('img'); img.src = image.url; img.alt = '生成した画像'; img.loading = 'lazy'; figure.append(img); const cap = el('figcaption'); cap.append(saveLink(image, '大きく見る')); if (image.saved) cap.append(el('small', image.saved)); figure.append(cap); grid.append(figure); }
    box.append(grid); if (prompt) box.append(el('p', '絵の指示（英語）: ' + prompt, 'muted'));
  }
  // コミック: コマの絵を並べ、ふきだしとナレーションを書き込んで1枚にする。
  async function drawComic(box, result) {
    const images = await Promise.all(result.panels.map(p => new Promise(resolve => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = p.image.url; })));
    const cols = result.panels.length <= 3 ? 1 : 2, pageW = 1400, gutter = 24, margin = 40, cellW = (pageW - margin * 2 - gutter * (cols - 1)) / cols, ratio = images.find(Boolean) ? images.find(Boolean).height / images.find(Boolean).width : 0.69, cellH = Math.round(cellW * ratio), rows = Math.ceil(result.panels.length / cols), titleH = 96;
    const canvas = el('canvas'); canvas.width = pageW; canvas.height = titleH + margin + rows * cellH + (rows - 1) * gutter + margin; const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#111'; ctx.font = '700 44px "Yu Gothic UI","Meiryo",sans-serif'; ctx.textBaseline = 'middle'; ctx.fillText(result.title, margin, titleH / 2 + 12);
    const wrap = (text, max) => { const lines = []; let line = ''; for (const ch of text) { if (ctx.measureText(line + ch).width > max && !'、。！？!?）」』…ー'.includes(ch)) { lines.push(line); line = ch; } else line += ch; } if (line) lines.push(line); return lines; };
    const bubble = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#111'; ctx.stroke(); };
    result.panels.forEach((p, i) => {
      // 日本の漫画の読み順（右上から）に並べる。
      const col = cols === 1 ? 0 : cols - 1 - (i % cols), row = Math.floor(i / cols), x = margin + col * (cellW + gutter), y = titleH + margin + row * (cellH + gutter);
      if (images[i]) ctx.drawImage(images[i], x, y, cellW, cellH); else { ctx.fillStyle = '#ddd'; ctx.fillRect(x, y, cellW, cellH); }
      ctx.lineWidth = 5; ctx.strokeStyle = '#111'; ctx.strokeRect(x, y, cellW, cellH);
      ctx.font = '600 26px "Yu Gothic UI","Meiryo",sans-serif'; ctx.textBaseline = 'top';
      p.lines.forEach((line, n) => { const lines = wrap(line.text, cellW * 0.42), w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 36, h = lines.length * 34 + 26, bx = n % 2 ? x + 18 : x + cellW - w - 18, by = y + 18 + Math.floor(n / 2) * (h + 12) + (n % 2 ? cellH * 0.14 : 0); bubble(bx, by, w, h, 26); ctx.fillStyle = '#111'; lines.forEach((l, k) => ctx.fillText(l, bx + 18, by + 14 + k * 34)); });
      if (p.caption) { ctx.font = '500 22px "Yu Gothic UI","Meiryo",sans-serif'; const lines = wrap(p.caption, cellW - 60), h = lines.length * 30 + 18; ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(x + 12, y + cellH - h - 12, cellW - 24, h); ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.strokeRect(x + 12, y + cellH - h - 12, cellW - 24, h); ctx.fillStyle = '#111'; lines.forEach((l, k) => ctx.fillText(l, x + 26, y + cellH - h - 3 + k * 30)); }
    });
    canvas.className = 'comic-page'; box.append(canvas);
    const save = el('button', 'このページをPNGで保存', 'dashboard-action'); save.onclick = () => canvas.toBlob(blob => { const a = el('a'); a.href = URL.createObjectURL(blob); a.download = `${result.title || 'comic'}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png'); box.append(save);
  }
  function drawNovel(box, result) {
    const article = el('article', undefined, 'novel'); article.append(el('h3', result.title));
    result.chapters.forEach((c, i) => { article.append(el('h4', `${i + 1}. ${c.heading}`)); if (c.image) { const img = el('img'); img.src = c.image.url; img.alt = `第${i + 1}章の挿絵`; img.loading = 'lazy'; article.append(img); } for (const para of String(c.text).split(/\n+/).filter(Boolean)) article.append(el('p', para)); });
    box.append(article);
    const copy = el('button', '本文をコピー', 'dashboard-action'); copy.onclick = async () => { try { await navigator.clipboard.writeText(`${result.title}\n\n` + result.chapters.map((c, i) => `${i + 1}. ${c.heading}\n\n${c.text}`).join('\n\n')); copy.textContent = 'コピーしました'; } catch { copy.textContent = 'コピーできませんでした'; } }; box.append(copy);
    if (result.saved) box.append(el('p', '保存先: ' + result.saved, 'muted'));
  }
  function drawVideo(box, result) {
    const video = el('video'); video.controls = true; video.src = result.video.url; video.playsInline = true; box.append(video);
    if (result.title) box.prepend(el('h3', result.title));
    if (result.video.saved) box.append(el('p', '保存先: ' + result.video.saved, 'muted')); else box.append(saveLink(result.video, '別のタブで開く'));
    if (result.scenes) { const list = el('ol', undefined, 'muted'); for (const s of result.scenes) list.append(el('li', s)); box.append(list); }
  }
  // 読んだページの要点と、そこから描ける切り口。切り口を押すと、依頼欄にその案が入る。
  function drawMaterial(box, material) {
    const aside = el('aside', undefined, 'material'), read = material.sources.filter(s => s.ok), failed = material.sources.filter(s => !s.ok);
    for (const s of read) { const line = el('p', undefined, 'material-source'), a = el('a', s.title || hostOf(s.url)); a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; line.append('読んだページ: ', a, s.image ? '' : `（${s.chars.toLocaleString('ja-JP')}字${s.truncated ? '・長いため冒頭から約14,000字まで' : ''}${s.thin ? '・本文をほとんど取れませんでした' : ''}）`); aside.append(line); }
    for (const s of failed) aside.append(el('p', `読めなかったページ: ${hostOf(s.url)} — ${s.error}`, 'material-source failed'));
    if (material.summary) aside.append(el('p', material.summary, 'material-summary'));
    if (material.facts?.length) { const list = el('ul', undefined, 'material-facts'); for (const fact of material.facts) list.append(el('li', fact)); aside.append(list); }
    if (material.hooks?.length) {
      aside.append(el('h4', 'この資料から、まだ描ける話'));
      const hooks = el('div', undefined, 'hooks');
      for (const hook of material.hooks) { const b = el('button', undefined, 'hook'); b.type = 'button'; b.append(el('strong', hook.title), el('span', hook.pitch)); b.onclick = () => { $('studio-idea').value = `${hook.title}：${hook.pitch}\n${read.filter(s => !s.image).map(s => s.url).join('\n')}`; drawLinks(); $('studio-idea').focus(); panel.scrollTo({ top: 0, behavior: 'smooth' }); notice('切り口を依頼欄に入れました。「作る」で描きます（ページは読み直しません）。'); }; hooks.append(b); }
      aside.append(hooks);
    }
    box.append(aside);
  }
  async function saveNovelZip(r, secret, pendingOffset=null) {
    if(secret&&!confirm('シークレット作品を端末にZIP保存します。ZIPは暗号化されません。保存してよろしいですか？'))return;
        const chapters=[]; for(const c of r.chapters){ let image=null; if(c.image?.url){ const u=c.image.url; if(!u.startsWith('/api/studio/file?id=')&&!/^data:image\/(png|jpeg|webp);base64,/.test(u))throw Error('安全に取得できない挿絵です。'); const response=await fetch(u); if(!response.ok)throw Error('挿絵が見つかりません。保存せず中止しました。'); const blob=await response.blob(); if(!/^image\/(png|jpeg|webp)$/.test(blob.type))throw Error('挿絵の形式を確認できません。'); const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);}); image={data}; } chapters.push({heading:c.heading,text:c.text,image}); }
        const data=encodeProjectZip({app:'E.D.E.N.',version:1,kind:'novel',title:r.title,characters:r.characters||'',summary:activeNovel===r?continuity.value:r.summary||'',chapters,instructions:direction.value,idea:$('studio-idea').value,...(pendingOffset!==null?{pendingCandidateChapterOffset:pendingOffset}:{})});
        const a=el('a'); a.href=URL.createObjectURL(new Blob([data],{type:'application/zip'}));a.download='EDEN-novel.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000); notice('ZIPのダウンロードを開始しました。');

  }
  async function showResult(job) {
    if(job.result.kind==='novel' && !job.accepted && requests.has(job.id)) {
      const candidate=structuredClone(job.result), card=el('section',undefined,'studio-item');
      if(job.secret)card.dataset.secret='1';
      card.append(el('h3','続きの候補'),el('p',job.status==='done'?'原稿にはまだ反映していません。確認・修正してから採用できます。':'途中まで生成した候補です。原稿は変更していません。'));
      const editors=[];
      for(const c of candidate.chapters){card.append(el('h4',c.heading));const input=el('textarea');input.value=c.text;input.rows=12;input.style.cssText='width:100%;line-height:1.9;resize:vertical';input.setAttribute('aria-label',c.heading+'の候補本文');card.append(input);editors.push(input);}
      const accept=el('button','この続きを採用して原稿に追加','primary-button');accept.type='button';accept.onclick=async()=>{if(current){notice('現在の生成が終わってから採用してください。');return;}candidate.chapters.forEach((c,i)=>c.text=editors[i].value);if(candidate.chapters.some(c=>!c.text.trim())){notice('空の章は採用できません。');return;}accept.disabled=true;card.remove();await showResult({...job,result:candidate,accepted:true});};
      const retry=el('button','候補を作り直す');retry.type='button';retry.onclick=()=>{if(current){notice('現在の生成が終わるまでお待ちください。');return;}start({...requests.get(job.id),instructions:direction.value.trim()});};
      const discard=el('button','この候補を閉じる');discard.type='button';discard.onclick=()=>{if(confirm('未採用の候補を閉じますか？原稿は変更されません。'))card.remove();};
      const save=el('button','未採用の候補もZIPで保存');save.type='button';save.onclick=async()=>{candidate.chapters.forEach((c,i)=>c.text=editors[i].value);const previous=requests.get(job.id)?.previous;try{await saveNovelZip(previous?mergeNovel(previous,candidate):candidate,job.secret,previous?.chapters.length||0);}catch(e){notice(e.message);}}; card.append(accept,retry,save,discard);$('studio-result').prepend(card);return;
    }
    const box = el('section', undefined, 'studio-item'); box.append(el('p', `${types[job.type]} · ${new Date(job.finishedAt || Date.now()).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}${job.secret ? ' · シークレット' : ''}`, 'data-stamp'));
    let r = job.result;
    const source = requests.get(job.id);
    if (r.kind === 'novel') { if (source?.previous) r = mergeNovel(source.previous, r); activeNovel = r; continuity.value = r.summary || ''; resume.textContent = `「${r.title}」${r.chapters.length}章を保持中。続きは新しい章として追加します。`; $('studio-go').textContent = '続きを書く →'; }
    if (r.kind === 'image') drawImages(box, r.images, r.prompt); else if (r.kind === 'comic') await drawComic(box, r); else if (r.kind === 'novel') drawNovel(box, r); else if (r.kind === 'video') drawVideo(box, r);
    if (r.style) box.append(el('p', `画風: ${r.style.note || '参考の絵から引き継ぎ'}（参考の絵 ${r.style.count}枚 · ${r.style.mode === 'trace' ? (r.style.traced ? '貼った絵の線をなぞって清書し、画風は読み取った特徴で伝えました' : 'この画風のモデルでは、なぞれませんでした（「イラスト・コミック」で使えます）') : r.style.applied ? (r.style.mode === 'strong' ? '強く寄せて描きました' : '絵そのものを見ながら描きました') : '絵を参照する部品を取得できず、言葉の指示だけで反映しました'}）`, 'muted'));
    if (r.fromImages) box.append(el('p', r.fromImages.traced ? `貼った画像 ${r.fromImages.count}枚の線をなぞって、漫画に描き直しました。` : '画像をなぞる部品を使えず、説明の言葉だけで描きました。', 'muted'));
    if (r.writer) box.append(el('p', `原作: アビス（${r.writer}）`, 'muted'));
    // 再現: 同じ絵コンテ・同じ番号（seed）なら同じページになる。番号だけ変えると、同じ話を別の絵で描く。
    if (Number.isInteger(r.seed)) {
      const again = el('div', undefined, 'redo'), request = requests.get(job.id); again.append(el('span', `絵の番号 ${r.seed}${r.recipe ? ' · 設計図: ' + r.recipe : ''}`, 'muted'));
      if (request) { const same = el('button', 'まったく同じものを描く', 'dashboard-action'), other = el('button', r.board ? '同じ話を、別の絵で描く' : '同じ指示で、別の絵を描く', 'dashboard-action'); same.onclick = () => start({ ...request, seed: r.seed, board: r.board }); other.onclick = () => start({ ...request, seed: undefined, board: r.board }); again.append(same, other); }
      box.append(again);
    }
    if (r.material) drawMaterial(box, r.material);
    if (r.kind === 'novel') {
      const more = el('button', 'この作品の続きを書く →', 'primary-button'); more.type='button'; more.onclick=()=>{ if(current)return; activeNovel=r; type='novel'; continuity.value=r.summary||''; buildTypes(); buildOptions(); resume.textContent=`「${r.title}」${r.chapters.length}章の続き`; $('studio-form').requestSubmit(); };
      const pack = el('button', '作品と挿絵をZIPで保存', 'dashboard-action'); pack.type='button'; pack.onclick=async()=>{ if(job.secret&&!confirm('シークレット作品を端末にZIP保存します。ZIPは暗号化されません。保存してよろしいですか？'))return; pack.disabled=true; try {
        await saveNovelZip(r,false);
      }catch(e){notice(e.message||'ZIP保存に失敗しました。');}finally{pack.disabled=false;}}; const bar=el('div',undefined,'novel-continue-bar'); bar.style.cssText='position:sticky;bottom:12px;display:flex;gap:12px;flex-wrap:wrap;padding:16px;background:var(--panel,#20232c);border:1px solid currentColor;border-radius:12px;z-index:2';bar.append(more,pack);box.append(bar);
    }
    if (job.secret) box.dataset.secret = '1';
    $('studio-result').prepend(box);
  }
  function setBusy(on) { $('studio-go').disabled = on; $('studio-cancel').hidden = !on; $('studio-progress').hidden = !on; }
  function showLive(job) {
    if (!job.partial?.chapters?.length) return;
    if (!liveBox) { liveBox=el('section',undefined,'studio-item'); if(job.secret)liveBox.dataset.secret='1'; $('studio-result').prepend(liveBox); }
    const r=requests.get(job.id)?.previous ? mergeNovel(requests.get(job.id).previous,job.partial):job.partial;
    liveBox.replaceChildren(el('p','執筆中 · AIが生成した本文を順次表示しています（約1秒ごと）','data-stamp')); drawNovel(liveBox,r);
  }
  async function poll() {
    if (!current) return;
    try {
      const { job } = await api('studioJob', { id: current });
      $('studio-bar').style.width = Math.round(job.progress * 100) + '%'; $('studio-stage').textContent = job.stage; if(job.type==='novel')showLive(job);
      if (job.status === 'done') { current = null; setBusy(false); liveBox?.remove();liveBox=null;await showResult(job); notice(`${types[job.type]}ができました。`); refreshStatus(); return; }
      if (['failed', 'cancelled'].includes(job.status)) { current = null; setBusy(false); if(job.partial?.chapters?.length){liveBox?.remove();liveBox=null;await showResult({...job,result:job.partial});} notice(job.error || '生成できませんでした。'); $('studio-stage').textContent = job.error; $('studio-progress').hidden = false; return; }
    } catch (e) { $('studio-stage').textContent='接続を確認中です。原稿と表示済みの候補を保持し、再接続します。'; }
    timer = setTimeout(poll, 700);
  }
  $('studio-form').addEventListener('submit', async event => {
    event.preventDefault(); const idea = type === 'novel' ? (direction.value.trim() || (activeNovel ? '前の場面から自然に続ける' : '')) : $('studio-idea').value.trim(), photo = type === 'photo';
    if (photo && !refs.length) { notice('漫画にしたい画像を、下の枠に貼り付けてください（Ctrl+V）。'); return; }
    if (idea.length < 2 && !photo && !(type === 'novel' && activeNovel)) { notice('作りたい内容を入力してください。'); return; }
    start({ summary: continuity.value.trim(), instructions: direction.value.trim(), ...(type === 'novel' && activeNovel ? {previous: {...activeNovel,summary:continuity.value}} : {}), type: photo ? 'comic' : type, fromImages: photo, idea, preset: photo ? 'illust' : fields.preset.value, shape: fields.shape.value, count: Number(fields.count.value), panels: Number(fields.panels.value), chapters: Number(fields.chapters.value), length: Number(fields.length.value), illustrate: fields.illustrate.value === 'yes', videoMode: fields.videoMode.value, style: fields.style.value.trim(), mode: getMode(), secret: isSecret(), mono: fields.mono.value === 'yes', refMode: fields.refMode.value, writer: fields.writer.value, refs: refs.map(ref => ref.id), ...(photo ? { refMode: 'trace' } : {}) });
  });
  async function start(body) {
    if (current) { notice('いま作っているものが終わってから、もう一度押してください。'); return; }
    const idea = body.idea; liveBox=null;
    if(body.previous?.chapters.length>=100){notice('100章に達しました。ZIPに保存して別の巻として続けてください。');return;}
    try {
      const { job } = await api('studioStart', {...body, ...(body.previous ? {previous:{title:body.previous.title,characters:body.previous.characters,summary:body.previous.summary,chapters:body.previous.chapters.map(c=>({heading:c.heading,text:c.text}))}} : {})}); requests.set(job.id, body); current = job.id; setBusy(true); $('studio-bar').style.width = '0%'; $('studio-stage').textContent = '順番待ち'; notice(refs.length || urlsIn(idea).length ? '創作を始めました。まず資料と参考の絵を読み込みます。' : '創作を始めました。会話用のモデルを一度降ろして、絵に切り替えます。'); poll();
    } catch (e) { notice(e.message); $('studio-stage').textContent = e.message; $('studio-progress').hidden = false; }
  }
  // ---- 作風の棚 ----
  async function drawShelf(list) {
    try { const { styles } = list || await api('studioStyles'); const pick = $('studio-style-pick'); pick.replaceChildren(Object.assign(el('option', styles.length ? '選ぶ…' : 'まだありません'), { value: '' }), ...styles.map(s => Object.assign(el('option', `（${s.count}枚）`), { value: s.name }))); $('studio-style-drop').hidden = true; } catch { /* ダミーモードなどでは棚なし */ }
  }
  $('studio-style-pick').onchange = async event => {
    const name = event.target.value; $('studio-style-drop').hidden = !name; if (!name) return;
    try { const d = await api('studioStyleUse', { name, secret: isSecret() }); for (const ref of refs.splice(0)) URL.revokeObjectURL(ref.url); for (const r of d.refs) { const bytes = Uint8Array.from(atob(r.data), ch => ch.charCodeAt(0)); refs.push({ id: r.id, url: URL.createObjectURL(new Blob([bytes])), secret: isSecret() }); } drawRefs(); notice(`作風「${name}」を呼び出しました。`); } catch (e) { notice(e.message); }
  };
  $('studio-style-save').onclick = async () => {
    if (!refs.length) { notice('先に、参考の絵を貼り付けてください。'); return; } if (isSecret()) { notice('シークレット中は保存しません。'); return; }
    const name = (prompt('この作風に付ける名前（例: 劇画・太い線）') || '').trim(); if (!name) return;
    try { await drawShelf(await api('studioStyleSave', { name, refs: refs.map(r => r.id) })); notice(`作風「${name}」を保存しました。次からは「保存した作風」で呼び出せます。`); } catch (e) { notice(e.message); }
  };
  $('studio-style-drop').onclick = async () => { const name = $('studio-style-pick').value; if (!name || !confirm(`作風「${name}」を棚から消しますか？`)) return; try { await drawShelf(await api('studioStyleDelete', { name })); } catch (e) { notice(e.message); } };
  $('studio-cancel').onclick = () => { if (current) api('studioCancel', { id: current }).catch(() => {}); };
  buildTypes(); buildOptions(); refreshStatus(); drawShelf();
  return {
    open(next, idea) { if (types[next]) { type = next; buildTypes(); buildOptions(); } if (idea) { $('studio-idea').value = idea; drawLinks(); } refreshStatus(); $('studio-idea').focus(); },
    modeChanged() {},
    // シークレットの切替: 終了時は、シークレット中に作ったものを画面から消す。
    secretChanged(on) { $('studio-secret').hidden = !on; drawLinks(); buildTypes(); buildOptions(); if (fields.writer) fields.writer.value = on ? 'abyss' : 'studio'; if (!on) { for (const ref of refs.splice(0)) URL.revokeObjectURL(ref.url); drawRefs(); $('studio-links').hidden = true; clearTimeout(timer); current = null; setBusy(false); for (const node of [...$('studio-result').children]) if (node.dataset.secret) node.remove(); $('studio-idea').value = ''; direction.value=''; continuity.value=''; activeNovel=null; resume.textContent=''; requests.clear(); } },
  };
}
