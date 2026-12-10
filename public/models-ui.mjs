// E.D.E.N. v2.0 — 設定の「モデル」。入っているモデルの確認、カタログからの追加、まとめて更新、AIごとの割り当て。
// 取得は Ollama（無料・PC内）。カタログは models.catalog.json を書き換えると増やせる。
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const gb = bytes => (bytes / 1e9).toFixed(1) + ' GB';

export function initModels({ api, host, names, onChange }) {
  const box = el('section', undefined, 'models-panel');
  box.innerHTML = '<hr><h3>モデル</h3><p class="muted">PC内で動くAIの本体です。新しいモデルの追加と更新はここから行えます（無料）。大きいモデルほど賢く、遅くなります。</p><div class="inline-controls"><button type="button" id="models-update" class="primary-button">入っているモデルをまとめて更新</button><button type="button" id="models-reload">再読込</button></div><p id="models-status" class="muted" role="status"></p><h4>AIごとの担当モデル</h4><p class="muted">すべてのAIで切り替えられます。会話欄の下の「〜のモデル」でも、いま出ているAIの分を同じように変えられます。</p><div id="models-assign" class="models-assign"></div><h4>カタログ</h4><div id="models-catalog" class="models-list"></div><h4>名前を指定して追加</h4><div class="inline-controls"><input id="models-name" maxlength="120" placeholder="例：qwen3.8:27b（ollama.com/library のタグ名）" autocomplete="off" spellcheck="false"><button type="button" id="models-pull">取得</button></div><h4>入っているモデル</h4><div id="models-installed" class="models-list"></div>';
  host.append(box);
  const $ = id => box.querySelector('#' + id);
  let timer = null, last = null;
  const status = text => { $('models-status').textContent = text; };
  const labels = { ...names, studio: '創作スタジオの文章・絵コンテ', council: '合議（ラファエルが全員に諮る）', manga: '漫画のネーム（標準の書き手）' };

  function draw(d) {
    last = d;
    const installed = d.installed.map(m => m.name), active = d.pulls.filter(p => ['queued', 'running'].includes(p.status));
    $('models-assign').replaceChildren(...Object.keys(labels).filter(key => key in d.effective).map(key => {
      const row = el('label', undefined, 'assign-row'), select = el('select');
      select.append(Object.assign(el('option', `自動（今は ${d.effective[key] || 'なし'}）`), { value: '' }), ...installed.map(name => Object.assign(el('option', name), { value: name })));
      select.value = d.assign[key] || '';
      select.onchange = async () => { try { draw(await api('modelAssign', { key, model: select.value })); status(`${labels[key]}の担当モデルを変更しました。`); onChange?.(); } catch (e) { status(e.message); } };
      row.append(el('span', labels[key]), select); return row;
    }));
    $('models-catalog').replaceChildren(...d.catalog.map(m => {
      const row = el('div', undefined, 'model-row'), job = d.pulls.find(p => p.name === m.id), running = job && ['queued', 'running'].includes(job.status);
      const info = el('div'); info.append(el('b', m.label + (m.recommended ? ' ・おすすめ' : '')), el('small', `${m.id} · 約${m.sizeGB} GB · ${m.use}`));
      const action = el('button', running ? `${job.percent}%` : m.installed ? '更新' : '入れる'); action.type = 'button'; action.disabled = !!running;
      action.onclick = () => pull(m.id);
      row.append(info, action); if (m.installed) row.classList.add('installed'); return row;
    }));
    $('models-installed').replaceChildren(...d.installed.map(m => { const row = el('div', undefined, 'model-row installed'), info = el('div'); info.append(el('b', m.name), el('small', `${gb(m.size)}${m.params ? ' · ' + m.params : ''} · ${new Date(m.modified).toLocaleDateString('ja-JP')} · ${m.digest}`)); row.append(info); return row; }));
    if (active.length) { status(active.map(p => `${p.name}: ${p.status === 'queued' ? '順番待ち' : p.percent + '% ' + p.detail}`).join(' / ')); clearTimeout(timer); timer = setTimeout(refresh, 2000); }
    else { const failed = d.pulls.filter(p => p.status === 'failed'); if (failed.length) status(failed.map(p => `${p.name}: ${p.detail}`).join(' / ')); else if (d.pulls.some(p => p.status === 'done')) { status('取得・更新が終わりました。'); } }
  }
  async function refresh() { try { const before = last?.pulls.some(p => ['queued', 'running'].includes(p.status)); const d = await api('modelList'); draw(d); if (before && !d.pulls.some(p => ['queued', 'running'].includes(p.status))) onChange?.(); } catch (e) { status(e.message); } }
  async function pull(name) { try { await api('modelPull', { name }); status(`${name} の取得を始めました。画面を閉じても続きます。`); refresh(); } catch (e) { status(e.message); } }
  $('models-reload').onclick = refresh;
  $('models-pull').onclick = () => { const name = $('models-name').value.trim(); if (name) pull(name); };
  $('models-update').onclick = async () => { try { const r = await api('modelUpdateAll'); status(`${r.jobs.length}本の更新を始めました。変わった部分だけ取得します。`); refresh(); } catch (e) { status(e.message); } };
  return { refresh };
}
