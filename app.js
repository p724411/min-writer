'use strict';

// ---- Constants ----

const COLORS = ['#E57373','#81C784','#64B5F6','#FFD54F','#BA68C8','#4DB6AC','#FF8A65','#A1887F','#90A4AE','#F06292'];

const DEFAULT_STATE = () => ({
  project: { title: '새 소설', subtitle: '', phrase: '' },
  attrSchema: [],
  plots: [{ id: 'pl1', name: '플롯 1' }],
  acts: [],
  stages: [
    { id: 'st1', name: '발단' },
    { id: 'st2', name: '전개' },
    { id: 'st3', name: '위기' },
    { id: 'st4', name: '절정' },
    { id: 'st5', name: '결말' },
  ],
  characters: [],
  scenes: [],
  folders: [
    { id: 'fl1', name: '원고', open: true },
    { id: 'fl2', name: '자료', open: true },
  ],
  documents: [],
  memos: [],
  foreshadow: [],
});

// ---- State ----

let S = {};
let GM = []; // global memos, shared across all novels
let GMTabs = []; // global memo tabs/categories
let GT = []; // global trash (memos + docs)
let GStats = []; // global writing stats [{id, date, novelId, novelName, duration, charsStart, charsEnd}]
let _timerRunning = false;
let _timerStart = null;
let _timerElapsed = 0;
let _timerInterval = null;
let _timerCharsStart = 0;
let _memoTabId = null; // null = "전체"
let ui = { view: 'plot', novelId: null, novelSort: '', plotId: null, sceneId: null, docId: null, charId: null, charViewMode: 'grid' };
let graphVB = { x: 0, y: 0, w: 300, h: 260 };
let _charSorts = [];
let _charPhotoData = null;
let _docTreeSortables = [];
let _fbKey = null;
let _openPalette = null;
let _syncTimer = null;
let _pollId = null;
let _visibilityListenerAdded = false;

const $ = id => document.getElementById(id);

function uid() { return Math.random().toString(36).slice(2, 9); }

function save() {
  S._savedAt = Date.now();
  try { localStorage.setItem('novel-data-' + ui.novelId, JSON.stringify(S)); } catch {}
  if (_fbKey) {
    clearTimeout(_syncTimer);
    _syncTimer = setTimeout(() => syncToCloud(), 3000);
  }
}

function loadGM() {
  try { GM = JSON.parse(localStorage.getItem('global-memos') || '[]'); } catch { GM = []; }
}

function saveGM() {
  try { localStorage.setItem('global-memos', JSON.stringify(GM)); } catch {}
}

function loadGMTabs() {
  try { GMTabs = JSON.parse(localStorage.getItem('global-memo-tabs') || '[]'); } catch { GMTabs = []; }
}

function saveGMTabs() {
  try { localStorage.setItem('global-memo-tabs', JSON.stringify(GMTabs)); } catch {}
}

function loadGT() {
  try { GT = JSON.parse(localStorage.getItem('global-trash') || '[]'); } catch { GT = []; }
}
function saveGT() {
  try { localStorage.setItem('global-trash', JSON.stringify(GT)); } catch {}
}

function loadStats() {
  try { GStats = JSON.parse(localStorage.getItem('w-stats') || '[]'); } catch { GStats = []; }
}
function saveStats() {
  localStorage.setItem('w-stats', JSON.stringify(GStats));
}

function getMemoTitle(memo) {
  const plain = (memo.content || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(div|p|li|h[1-6])[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '').trim();
  return plain.split('\n').map(l => l.trim()).filter(Boolean)[0]?.slice(0, 30) || '제목 없음';
}

function trashMemo(memo) {
  GT.push({ id: uid(), type: 'memo', title: getMemoTitle(memo), deletedAt: Date.now(), data: memo });
  saveGT();
}

function trashDoc(doc) {
  GT.push({ id: uid(), type: 'doc', title: doc.title || '제목 없음', deletedAt: Date.now(), novelId: ui.novelId, data: doc });
  saveGT();
}

function migrateMemosToGlobal() {
  if (localStorage.getItem('global-memos-migrated')) return;
  const registry = getRegistry();
  registry.forEach(novel => {
    try {
      const raw = localStorage.getItem('novel-data-' + novel.id);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.memos && data.memos.length > 0) {
        data.memos.forEach(m => { if (!GM.find(g => g.id === m.id)) GM.push(m); });
        data.memos = [];
        localStorage.setItem('novel-data-' + novel.id, JSON.stringify(data));
      }
    } catch {}
  });
  saveGM();
  localStorage.setItem('global-memos-migrated', '1');
}

function load() {
  try {
    let registry = getRegistry();
    const oldData = localStorage.getItem('novel-writer-v1');
    if (oldData && registry.length === 0) {
      const parsed = JSON.parse(oldData);
      const id = uid();
      registry = [{ id, name: parsed.project?.title || '새 소설' }];
      localStorage.setItem('novels-registry', JSON.stringify(registry));
      localStorage.setItem('novel-data-' + id, oldData);
      localStorage.removeItem('novel-writer-v1');
    }
    if (registry.length === 0) {
      const id = uid();
      registry = [{ id, name: '새 소설' }];
      localStorage.setItem('novels-registry', JSON.stringify(registry));
    }
    const savedId = localStorage.getItem('current-novel-id');
    if (!ui.novelId || !registry.find(n => n.id === ui.novelId)) {
      ui.novelId = (savedId && registry.find(n => n.id === savedId)) ? savedId : registry[0].id;
    }
    localStorage.setItem('current-novel-id', ui.novelId);
    try {
      const savedUi = JSON.parse(localStorage.getItem('ui-state') || '{}');
      if (savedUi.view) ui.view = savedUi.view;
      if (savedUi.docId) ui.docId = savedUi.docId;
      if (savedUi.plotId) ui.plotId = savedUi.plotId;
    } catch {}
    const raw = localStorage.getItem('novel-data-' + ui.novelId);
    S = raw ? JSON.parse(raw) : DEFAULT_STATE();
    // Migrate: ensure all required fields exist
    S.project = S.project || { title: '새 소설', subtitle: '', phrase: '' };
    if (S.project.phrase === undefined) S.project.phrase = '';
    S.stages = S.stages || DEFAULT_STATE().stages;
    S.characters = S.characters || [];
    S.charGroups = S.charGroups || [];
    S.charGroups.forEach(g => {
      if (!g.type) g.type = 'small';
      if (!('parentId' in g)) g.parentId = null;
    });
    S.scenes = S.scenes || [];
    S.folders = S.folders || DEFAULT_STATE().folders;
    S.documents = S.documents || [];
    S.acts = S.acts || [];
    S.memos = S.memos || [];
    S.docNotes = (S.docNotes || []).map(n => n.subs ? n : { ...n, subs: [] });
    S.statusChars = S.statusChars || [];
    S.plots = S.plots || [{ id: uid(), name: '플롯 1' }];
    S.stages.forEach(s => { if (s.actId === undefined) s.actId = null; });
    S.acts.forEach(a => { if (!a.plotId) a.plotId = S.plots[0].id; });
    if (!ui.plotId || !S.plots.find(p => p.id === ui.plotId)) ui.plotId = S.plots[0]?.id || null;
    S.folders.forEach(f => { if (f.open === undefined) f.open = true; });

    // Clean up foreshadow refs to deleted docs
    if (S.foreshadow) {
      const docIds = new Set(S.documents.map(d => d.id));
      S.foreshadow.forEach(e => {
        e.hints = (e.hints || []).filter(h => docIds.has(h.docId));
        if (e.payoff && !docIds.has(e.payoff.docId)) e.payoff = null;
      });
    }

    // Build global attrSchema from existing character attributes (array → object migration)
    if (!S.attrSchema) {
      const keys = [];
      S.characters.forEach(c => {
        if (Array.isArray(c.attributes)) {
          c.attributes.forEach(a => { if (a.key && !keys.includes(a.key)) keys.push(a.key); });
        } else if (c.attributes && typeof c.attributes === 'object') {
          Object.keys(c.attributes).forEach(k => { if (k && !keys.includes(k)) keys.push(k); });
        }
      });
      S.attrSchema = keys;
    }

    // Migrate characters to new data model
    S.characters.forEach(c => {
      // Convert attributes array → object keyed by attr name
      if (Array.isArray(c.attributes)) {
        const obj = {};
        c.attributes.forEach(a => { if (a.key) obj[a.key] = a.value || ''; });
        c.attributes = obj;
      } else if (!c.attributes || typeof c.attributes !== 'object') {
        c.attributes = {};
      }
      if (!c.tags) c.tags = [];
      if (!c.relationships) c.relationships = [];
      if (!('groupId' in c)) c.groupId = null;
      if (!c.notes) c.notes = '';
      if (!c.sections) c.sections = [
        { id: uid(), title: '개요', content: '' },
        { id: uid(), title: '비밀', content: '' },
      ];
    });
  } catch {
    S = DEFAULT_STATE();
  }
}

// ---- Render ----

function renderAll() {
  renderProjectMeta();
  renderPlotTabs();
  renderDocTree();
  renderActiveView();
}

function renderProjectMeta() {
  $('sidebar-phrase').textContent = S.project.phrase || '';
  $('project-title-display').textContent = S.project.title;
  $('plot-title').textContent = S.project.title;

  const subEl = $('plot-subtitle');
  if (document.activeElement !== subEl) subEl.textContent = S.project.subtitle || '';
}

// ---- Doc Tree ----

function renderDocTree() {
  _docTreeSortables.forEach(s => { try { s.destroy(); } catch(e) {} });
  _docTreeSortables = [];

  const tree = $('document-tree');
  tree.innerHTML = '';

  const sortOpts = { animation: 150, ghostClass: 'sortable-ghost' };

  S.folders.forEach(folder => {
    const wrap = document.createElement('div');
    wrap.className = 'folder-item';
    wrap.dataset.folderId = folder.id;

    const header = document.createElement('div');
    header.className = 'folder-header';
    header.innerHTML = `
      <span class="folder-toggle ${folder.open ? 'open' : ''}"><svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><polygon points="4,2 12,8 4,14"/></svg></span>
      <span class="folder-icon"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1Z"/></svg></span>
      <span class="folder-name">${escHtml(folder.name)}</span>
      <span class="folder-actions">
        <button class="btn-icon" data-action="add-doc" data-folder="${folder.id}" title="문서 추가">+</button>
        <button class="btn-icon" data-action="rename-folder" data-folder="${folder.id}" title="이름 변경"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg></button>
        <button class="btn-icon" data-action="delete-folder" data-folder="${folder.id}" title="폴더 삭제"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3,4 13,4"/><path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="M6 7v5M10 7v5"/><rect x="3" y="4" width="10" height="10" rx="1"/></svg></button>
      </span>
    `;
    header.addEventListener('click', e => {
      if (e.target.closest('[data-action]')) return;
      folder.open = !folder.open;
      save();
      renderDocTree();
    });

    const children = document.createElement('div');
    children.className = `folder-children ${folder.open ? 'open' : ''}`;
    children.dataset.folderId = folder.id;

    S.documents.filter(d => d.folderId === folder.id)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .forEach(doc => {
        const item = document.createElement('div');
        item.className = `doc-item${(ui.view === 'document' && ui.docId === doc.id) ? ' active' : ''}`;
        item.dataset.docId = doc.id;
        const lockSvg = doc.locked
          ? `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="10" height="8" rx="1"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>`
          : `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="10" height="8" rx="1"/><path d="M5 7V4a3 3 0 0 1 5.83-1"/></svg>`;
        item.innerHTML = `
          <span class="doc-item-icon"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6Z"/><polyline points="9,1 9,6 14,6" stroke-linejoin="round"/></svg></span>
          <span class="doc-item-title">${escHtml(doc.title || '제목 없음')}</span>
          <span class="doc-item-actions">
            <button class="doc-item-btn" data-action="lock-doc" data-doc="${doc.id}" title="${doc.locked ? '잠금 해제' : '잠금'}">${lockSvg}</button>
            <button class="doc-item-btn" data-action="rename-doc" data-doc="${doc.id}" title="제목 수정"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg></button>
            <button class="doc-item-btn" data-action="delete-doc" data-doc="${doc.id}" title="삭제"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3,4 13,4"/><path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="M6 7v5M10 7v5"/><rect x="3" y="4" width="10" height="10" rx="1"/></svg></button>
          </span>`;
        item.addEventListener('click', e => { if (e.target.closest('[data-action]')) return; openDoc(doc.id); });
        children.appendChild(item);
      });

    // Sortable for docs within this folder (cross-folder allowed)
    _docTreeSortables.push(Sortable.create(children, {
      ...sortOpts,
      group: 'docs',
      onEnd(evt) {
        const newFolderId = evt.to.dataset.folderId;
        [...evt.to.querySelectorAll('.doc-item')].forEach((el, idx) => {
          const doc = S.documents.find(d => d.id === el.dataset.docId);
          if (doc) { doc.folderId = newFolderId; doc.order = idx; }
        });
        if (evt.from !== evt.to) {
          [...evt.from.querySelectorAll('.doc-item')].forEach((el, idx) => {
            const doc = S.documents.find(d => d.id === el.dataset.docId);
            if (doc) doc.order = idx;
          });
        }
        save();
      },
    }));

    wrap.appendChild(header);
    wrap.appendChild(children);
    tree.appendChild(wrap);
  });

  // Sortable for folders
  _docTreeSortables.push(Sortable.create(tree, {
    ...sortOpts,
    handle: '.folder-header',
    onEnd() {
      const ids = [...tree.querySelectorAll('.folder-item')].map(el => el.dataset.folderId);
      S.folders = ids.map(id => S.folders.find(f => f.id === id)).filter(Boolean);
      save();
    },
  }));

  tree.querySelectorAll('[data-action="add-doc"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showAddDocModal(btn.dataset.folder); });
  });
  tree.querySelectorAll('[data-action="rename-folder"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showRenameFolderModal(btn.dataset.folder); });
  });
  tree.querySelectorAll('[data-action="delete-folder"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); deleteFolderById(btn.dataset.folder); });
  });
  tree.querySelectorAll('[data-action="lock-doc"]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const doc = S.documents.find(d => d.id === btn.dataset.doc);
      if (!doc) return;
      doc.locked = !doc.locked;
      save();
      renderDocTree();
      if (ui.docId === doc.id) renderDocEditor();
    });
  });
  tree.querySelectorAll('[data-action="rename-doc"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showRenameDocModal(btn.dataset.doc); });
  });
  tree.querySelectorAll('[data-action="delete-doc"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); deleteDocById(btn.dataset.doc); });
  });
}

// ---- Views ----

function renderActiveView() {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  try { localStorage.setItem('ui-state', JSON.stringify({ view: ui.view, docId: ui.docId, plotId: ui.plotId })); } catch {}

  if (ui.view === 'novels') {
    $('view-novels').classList.add('active');
    $('nav-novels').classList.add('active');
    renderNovels();
  } else if (ui.view === 'plot') {
    $('view-plot').classList.add('active');
    $('nav-plot').classList.add('active');
    renderBoard();
  } else if (ui.view === 'characters') {
    $('view-characters').classList.add('active');
    $('nav-characters').classList.add('active');
    renderCharacters();
  } else if (ui.view === 'char-detail') {
    $('view-char-detail').classList.add('active');
    $('nav-characters').classList.add('active');
    renderCharDetail(ui.charId);
  } else if (ui.view === 'document') {
    const docExists = ui.docId && S.documents.find(d => d.id === ui.docId);
    if (docExists) {
      $('view-document').classList.add('active');
      renderDocEditor();
    } else {
      ui.view = 'plot';
      $('view-plot').classList.add('active');
      $('nav-plot').classList.add('active');
      renderBoard();
    }
  } else if (ui.view === 'memo') {
    $('view-memo').classList.add('active');
    $('nav-memo').classList.add('active');
    renderMemoView();
  } else if (ui.view === 'stats') {
    $('view-stats').classList.add('active');
    $('nav-stats').classList.add('active');
    renderStats();
  }

}

function switchView(view) {
  ui.view = view;
  if (view !== 'plot') closeDetail();
  if (view !== 'document') {
    if (_timerRunning) stopTimer();
    $('timer-panel').classList.add('hidden');
    closeSpellPanel();
  }
  renderActiveView();
  if (view !== 'document') renderDocTree();
}

// ---- Plots ----

function renderPlotTabs() {
  const container = $('plot-tabs');
  if (!container) return;
  container.innerHTML = '';
  S.plots.forEach(plot => {
    const tab = document.createElement('button');
    tab.className = 'tab' + (plot.id === ui.plotId ? ' active' : '');
    tab.dataset.plotId = plot.id;
    tab.textContent = plot.name;
    tab.addEventListener('click', e => {
      if (plot.id === ui.plotId) {
        showPlotTabDropdown(plot.id, tab);
      } else {
        ui.plotId = plot.id;
        renderPlotTabs();
        renderBoard();
      }
      e.stopPropagation();
    });
    container.appendChild(tab);
  });
}

let _dropdownPlotId = null;

function showPlotTabDropdown(plotId, anchorEl) {
  const dd = $('plot-tab-dropdown');
  const rect = anchorEl.getBoundingClientRect();
  dd.style.left = rect.left + 'px';
  dd.style.top = (rect.bottom + 4) + 'px';
  dd.classList.remove('hidden');
  _dropdownPlotId = plotId;
}

function hidePlotTabDropdown() {
  $('plot-tab-dropdown').classList.add('hidden');
  _dropdownPlotId = null;
}

function showAddPlotModal() {
  showModal('새 플롯 추가', `
    <div class="form-group">
      <label class="form-label">플롯 이름</label>
      <input id="m-plot-name" class="form-input" type="text" placeholder="예: 플롯 1, 외전...">
    </div>
  `, () => {
    const name = $('m-plot-name').value.trim();
    if (!name) return;
    const plot = { id: uid(), name };
    S.plots.push(plot);
    ui.plotId = plot.id;
    save();
    renderPlotTabs();
    renderBoard();
  });
  setTimeout(() => $('m-plot-name')?.focus(), 60);
}

function renamePlot(plotId) {
  const plot = S.plots.find(p => p.id === plotId);
  if (!plot) return;
  showModal('플롯 이름 수정', `
    <div class="form-group">
      <label class="form-label">플롯 이름</label>
      <input id="m-plot-name" class="form-input" type="text" value="${escAttr(plot.name)}">
    </div>
  `, () => {
    const name = $('m-plot-name').value.trim();
    if (!name) return;
    plot.name = name;
    save();
    renderPlotTabs();
  });
  setTimeout(() => { const el = $('m-plot-name'); if (el) { el.focus(); el.select(); } }, 60);
}

function deletePlot(plotId) {
  if (S.plots.length <= 1) { alert('마지막 플롯은 삭제할 수 없습니다.'); return; }
  const actIds = S.acts.filter(a => a.plotId === plotId).map(a => a.id);
  const stageIds = S.stages.filter(s => actIds.includes(s.actId)).map(s => s.id);
  S.scenes = S.scenes.filter(s => !stageIds.includes(s.stageId));
  S.stages = S.stages.filter(s => !actIds.includes(s.actId));
  S.acts = S.acts.filter(a => a.plotId !== plotId);
  S.plots = S.plots.filter(p => p.id !== plotId);
  if (ui.plotId === plotId) ui.plotId = S.plots[0]?.id || null;
  save();
  renderPlotTabs();
  renderBoard();
}

function togglePlotTree() {
  const side = $('plot-tree-side');
  if (side.classList.contains('hidden')) {
    renderPlotTree();
    side.classList.remove('hidden');
  } else {
    side.classList.add('hidden');
  }
}

const _ptOpen = {};
function _ptIsOpen(id) { return _ptOpen[id] !== false; }

function _ptNode(id, label, labelClass, children) {
  const open = _ptIsOpen(id);
  const wrap = document.createElement('div');
  wrap.className = 'pt-node';

  const header = document.createElement('div');
  header.className = 'pt-header';

  const arrow = document.createElement('span');
  arrow.className = 'pt-arrow';
  arrow.textContent = open ? '▾' : '▸';

  const lbl = document.createElement('span');
  lbl.className = labelClass;
  lbl.textContent = label;

  header.appendChild(arrow);
  header.appendChild(lbl);

  const childWrap = document.createElement('div');
  childWrap.className = 'pt-children';
  if (!open) childWrap.style.display = 'none';
  children.forEach(c => childWrap.appendChild(c));

  header.addEventListener('click', () => {
    const nowOpen = !_ptIsOpen(id);
    _ptOpen[id] = nowOpen;
    arrow.textContent = nowOpen ? '▾' : '▸';
    childWrap.style.display = nowOpen ? '' : 'none';
  });

  wrap.appendChild(header);
  wrap.appendChild(childWrap);
  return wrap;
}

function _ptSetAll(open) {
  S.plots.forEach(p => { _ptOpen['plt-' + p.id] = open; });
  S.acts.forEach(a => { _ptOpen['act-' + a.id] = open; });
  S.stages.forEach(s => { _ptOpen['stg-' + s.id] = open; });
  renderPlotTree();
}

function renderPlotTree() {
  const body = $('plot-tree-body');
  body.innerHTML = '';
  S.plots.forEach(plot => {
    const acts = S.acts.filter(a => a.plotId === plot.id).map(act => {
      const stages = S.stages.filter(s => s.actId === act.id).map(stage => {
        const scenes = S.scenes
          .filter(s => s.stageId === stage.id)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map(scene => {
            const el = document.createElement('div');
            el.className = 'pt-leaf';
            el.textContent = scene.title || '제목 없음';
            el.addEventListener('click', () => {
              ui.plotId = plot.id;
              switchView('plot');
              openDetail(scene.id);
              renderPlotTabs();
              renderBoard();
            });
            return el;
          });
        return _ptNode('stg-' + stage.id, stage.name, 'pt-stage-lbl', scenes);
      });
      return _ptNode('act-' + act.id, act.name, 'pt-act-lbl', stages);
    });
    body.appendChild(_ptNode('plt-' + plot.id, plot.name, 'pt-plot-lbl', acts));
  });
}

// ---- Kanban Board ----

function renderBoard() {
  const board = $('kanban-board');
  board.innerHTML = '';

  S.acts.filter(a => a.plotId === ui.plotId).forEach(act => board.appendChild(createActElement(act)));

  const addActBtn = document.createElement('button');
  addActBtn.className = 'add-act-btn';
  addActBtn.textContent = '+ 대분류 추가';
  addActBtn.addEventListener('click', showAddActModal);
  board.appendChild(addActBtn);

  Sortable.create(board, {
    handle: '.kanban-act-header',
    filter: '.add-act-btn',
    animation: 150,
    ghostClass: 'sortable-ghost',
    onEnd() {
      const orderedIds = [...board.querySelectorAll('.kanban-act')].map(el => el.dataset.actId);
      S.acts.sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id));
      save();
    }
  });
}

function createStageColumn(stage) {
  const scenes = S.scenes
    .filter(s => s.stageId === stage.id)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const col = document.createElement('div');
  col.className = 'kanban-column';
  col.dataset.stageId = stage.id;

  col.innerHTML = `
    <div class="column-header">
      <span class="column-title">${escHtml(stage.name)}</span>
      <div class="column-actions">
        <span class="column-count">${scenes.length}</span>
        <button class="btn-icon" data-action="rename-stage" data-id="${stage.id}" title="이름 변경"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg></button>
        <button class="btn-icon" data-action="delete-stage" data-id="${stage.id}" title="삭제">×</button>
      </div>
    </div>
    <div class="column-cards" data-stage-id="${stage.id}"></div>
    <button class="add-card-btn" data-action="add-scene" data-stage="${stage.id}">+ 장면 추가</button>
  `;

  const cardsEl = col.querySelector('.column-cards');
  scenes.forEach((scene, idx) => cardsEl.appendChild(makeSceneCard(scene, idx + 1)));

  col.querySelector('[data-action="add-scene"]').addEventListener('click', () => showAddSceneModal(stage.id));
  col.querySelector('[data-action="rename-stage"]').addEventListener('click', () => showRenameStageModal(stage.id));
  col.querySelector('[data-action="delete-stage"]').addEventListener('click', () => deleteStage(stage.id));

  Sortable.create(cardsEl, {
    group: 'scenes',
    animation: 150,
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    onEnd(evt) {
      const newStageId = evt.to.dataset.stageId;
      [...evt.to.querySelectorAll('.scene-card')].forEach((el, idx) => {
        const sc = S.scenes.find(s => s.id === el.dataset.sceneId);
        if (sc) { sc.stageId = newStageId; sc.order = idx; }
      });
      if (evt.from !== evt.to) {
        const fromStageId = evt.from.dataset.stageId;
        [...evt.from.querySelectorAll('.scene-card')].forEach((el, idx) => {
          const sc = S.scenes.find(s => s.id === el.dataset.sceneId);
          if (sc) sc.order = idx;
        });
        evt.from.closest('.kanban-column').querySelector('.column-count').textContent =
          S.scenes.filter(s => s.stageId === fromStageId).length;
      }
      evt.to.closest('.kanban-column').querySelector('.column-count').textContent =
        S.scenes.filter(s => s.stageId === newStageId).length;
      updateSceneNums(evt.to);
      if (evt.from !== evt.to) updateSceneNums(evt.from);
      if (ui.sceneId) {
        const sc = S.scenes.find(s => s.id === ui.sceneId);
        if (sc) {
          const st = S.stages.find(x => x.id === sc.stageId);
          $('detail-stage-label').textContent = st ? `t. ${st.name}` : '';
        }
      }
      save();
    },
  });

  return col;
}

function createActElement(act) {
  const actEl = document.createElement('div');
  actEl.className = 'kanban-act';
  actEl.dataset.actId = act.id;

  const titleEl = document.createElement('div');
  titleEl.className = 'kanban-act-title';
  titleEl.textContent = act.name;

  const descEl = document.createElement('div');
  descEl.className = 'kanban-act-desc';
  descEl.textContent = act.description || '';

  const renameBtn = document.createElement('button');
  renameBtn.className = 'btn-icon';
  renameBtn.title = '대분류 수정';
  renameBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg>`;
  renameBtn.addEventListener('click', () => showRenameActModal(act.id));

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'btn-icon kanban-act-delete';
  deleteBtn.textContent = '×';
  deleteBtn.title = '대분류 삭제';
  deleteBtn.addEventListener('click', () => deleteAct(act.id));

  const info = document.createElement('div');
  info.className = 'kanban-act-info';
  info.appendChild(titleEl);
  info.appendChild(descEl);

  const actBtns = document.createElement('div');
  actBtns.className = 'kanban-act-btns';
  actBtns.appendChild(renameBtn);
  actBtns.appendChild(deleteBtn);

  const header = document.createElement('div');
  header.className = 'kanban-act-header';
  header.appendChild(info);
  header.appendChild(actBtns);

  const columns = document.createElement('div');
  columns.className = 'kanban-act-columns';
  S.stages.filter(s => s.actId === act.id).forEach(stage => columns.appendChild(createStageColumn(stage)));

  const addStageBtn = document.createElement('button');
  addStageBtn.className = 'add-column-btn';
  addStageBtn.textContent = '+ 단계 추가';
  addStageBtn.addEventListener('click', () => showAddStageModal(act.id));
  columns.appendChild(addStageBtn);

  actEl.appendChild(header);
  actEl.appendChild(columns);

  Sortable.create(columns, {
    group: 'stages',
    handle: '.column-header',
    filter: '.add-column-btn',
    animation: 150,
    ghostClass: 'sortable-ghost',
    onEnd(evt) {
      const movedStageId = evt.item.dataset.stageId;
      const newActId = evt.to.closest('.kanban-act').dataset.actId;
      const stage = S.stages.find(s => s.id === movedStageId);
      if (stage) stage.actId = newActId;
      const orderedIds = [...document.querySelectorAll('.kanban-column')].map(el => el.dataset.stageId);
      S.stages.sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id));
      save();
    }
  });

  return actEl;
}

function makeSceneCard(scene, num = 0) {
  const card = document.createElement('div');
  card.className = `scene-card${ui.sceneId === scene.id ? ' selected' : ''}`;
  card.dataset.sceneId = scene.id;

  const chars = (scene.characterIds || [])
    .map(cid => S.characters.find(c => c.id === cid))
    .filter(Boolean);

  const doc = scene.docId ? S.documents.find(d => d.id === scene.docId) : null;

  card.innerHTML = `
    <div class="scene-card-title-row">
      <span class="scene-num">${num}</span>
      <span class="scene-card-title">${escHtml(scene.title || '제목 없음')}</span>
    </div>
    ${scene.content ? `<div class="scene-card-preview">${escHtml(scene.content)}</div>` : ''}
    <div class="scene-card-footer">
      ${doc ? `<div class="scene-card-doc"><svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6Z"/><polyline points="9,1 9,6 14,6" stroke-linejoin="round"/></svg> ${escHtml(doc.title || '제목 없음')}</div>` : '<div></div>'}
      <div class="scene-card-avatars">
        ${chars.map(c => avatarHtml(c, '', c.name)).join('')}
      </div>
    </div>
  `;

  card.addEventListener('click', () => { if (ui.sceneId === scene.id) closeDetail(); else openDetail(scene.id); });
  return card;
}

function updateSceneNums(colEl) {
  colEl.querySelectorAll('.scene-card').forEach((card, idx) => {
    const n = card.querySelector('.scene-num');
    if (n) n.textContent = idx + 1;
  });
}

function refreshCard(sceneId) {
  const scene = S.scenes.find(s => s.id === sceneId);
  const old = document.querySelector(`.scene-card[data-scene-id="${sceneId}"]`);
  if (!scene || !old) return;
  const num = old.querySelector('.scene-num')?.textContent || 0;
  old.replaceWith(makeSceneCard(scene, +num));
}

// ---- Characters ----

const GROUP_DEFAULT_COLOR = '#d0d0d0';

function makeCharCard(char) {
  const card = document.createElement('div');
  card.className = 'character-card';
  card.dataset.charId = char.id;
  const cardTags = (char.tags || []).map(t => {
    const tc = tagColor(t);
    return `<span class="char-tag" style="background:${tc.bg};color:${tc.text}">${escHtml(t)}</span>`;
  }).join('');
  card.innerHTML = `
    ${avatarHtml(char, 'lg')}
    <div class="char-name">${escHtml(char.name)}</div>
    ${cardTags ? `<div class="char-card-tags">${cardTags}</div>` : ''}
    <div class="char-desc">${escHtml(char.description || '')}</div>
  `;
  card.addEventListener('click', () => openCharDetail(char.id));
  return card;
}

function makeCharLargeGroupBox(group) {
  const color = group.color || GROUP_DEFAULT_COLOR;
  const box = document.createElement('div');
  box.className = 'char-large-group';
  box.dataset.lgroupId = group.id;
  box.style.borderTopColor = color;
  box.style.background = color + '28';

  const header = document.createElement('div');
  header.className = 'char-large-group-header';

  const dot = document.createElement('div');
  dot.className = 'char-group-color-dot';
  dot.style.background = color;
  dot.addEventListener('click', e => showGroupColorPicker(e, group));

  const nameEl = document.createElement('span');
  nameEl.className = 'char-large-group-name';
  nameEl.textContent = group.name;

  const actions = document.createElement('div');
  actions.className = 'char-group-actions';

  const renameBtn = document.createElement('button');
  renameBtn.className = 'char-group-btn';
  renameBtn.title = '이름 수정';
  renameBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg>`;
  renameBtn.addEventListener('click', () => renameCharGroup(group));

  const delBtn = document.createElement('button');
  delBtn.className = 'char-group-btn';
  delBtn.title = '대그룹 삭제 (소그룹은 독립으로)';
  delBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="3" x2="13" y2="13"/><line x1="13" y1="3" x2="3" y2="13"/></svg>`;
  delBtn.addEventListener('click', () => deleteCharGroup(group.id));

  actions.append(renameBtn, delBtn);
  header.append(dot, nameEl, actions);
  box.appendChild(header);

  const body = document.createElement('div');
  body.className = 'char-large-group-body';
  body.dataset.lgroupId = group.id;

  const childGroups = (S.charGroups || []).filter(g => g.parentId === group.id && g.type !== 'large');
  childGroups.forEach(sg => {
    const chars = S.characters.filter(c => c.groupId === sg.id);
    body.appendChild(makeCharGroupBox(sg, chars, false));
  });

  const addSmallBtn = document.createElement('button');
  addSmallBtn.className = 'char-add-small-group-btn';
  addSmallBtn.textContent = '+ 소그룹 추가';
  addSmallBtn.addEventListener('click', () => showAddGroupModal('small', group.id));
  body.appendChild(addSmallBtn);

  box.appendChild(body);
  return box;
}

function makeCharGroupBox(group, chars, isVirtual) {
  const color = group.color || GROUP_DEFAULT_COLOR;
  const box = document.createElement('div');
  box.className = 'char-group';
  box.dataset.groupId = group.id || '';
  box.style.borderTopColor = color;

  const header = document.createElement('div');
  header.className = 'char-group-header';

  const dot = document.createElement('div');
  dot.className = 'char-group-color-dot';
  dot.style.background = color;

  const nameEl = document.createElement('span');
  nameEl.className = 'char-group-name';
  nameEl.textContent = group.name;

  const countEl = document.createElement('span');
  countEl.className = 'char-group-count';
  countEl.textContent = chars.length;

  header.append(dot, nameEl, countEl);

  if (!isVirtual) {
    dot.addEventListener('click', e => showGroupColorPicker(e, group));

    const actions = document.createElement('div');
    actions.className = 'char-group-actions';

    const renameBtn = document.createElement('button');
    renameBtn.className = 'char-group-btn';
    renameBtn.title = '이름 수정';
    renameBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg>`;
    renameBtn.addEventListener('click', () => renameCharGroup(group));

    const delBtn = document.createElement('button');
    delBtn.className = 'char-group-btn';
    delBtn.title = '그룹 삭제 (인물은 미그룹으로)';
    delBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="3" x2="13" y2="13"/><line x1="13" y1="3" x2="3" y2="13"/></svg>`;
    delBtn.addEventListener('click', () => deleteCharGroup(group.id));

    actions.append(renameBtn, delBtn);
    header.appendChild(actions);
  }

  box.appendChild(header);

  const body = document.createElement('div');
  body.className = 'char-group-body';
  body.dataset.groupId = group.id || '';

  chars.forEach(char => body.appendChild(makeCharCard(char)));

  const addBtn = document.createElement('button');
  addBtn.className = 'char-group-add-btn';
  addBtn.innerHTML = '<span style="font-size:18px;line-height:1">+</span><span>인물 추가</span>';
  addBtn.addEventListener('click', () => showAddCharModal(group.id));
  body.appendChild(addBtn);

  box.appendChild(body);

  const sort = Sortable.create(body, {
    animation: 150,
    filter: '.char-group-add-btn',
    preventOnFilter: false,
    group: 'char-cards',
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    onEnd(evt) {
      [evt.from, evt.to].forEach(el => { const btn = el.querySelector('.char-group-add-btn'); if (btn) el.appendChild(btn); });
      const dstGroupId = evt.to.dataset.groupId || null;
      const charId = evt.item.dataset.charId;
      const char = S.characters.find(c => c.id === charId);
      if (char) char.groupId = dstGroupId === '' ? null : dstGroupId;
      const allIds = [...document.querySelectorAll('.char-group-body .character-card')].map(el => el.dataset.charId);
      S.characters.sort((a, b) => {
        const ai = allIds.indexOf(a.id), bi = allIds.indexOf(b.id);
        return (ai < 0 ? 9999 : ai) - (bi < 0 ? 9999 : bi);
      });
      save();
      // update counts without full re-render
      document.querySelectorAll('.char-group').forEach(gEl => {
        const cnt = gEl.querySelector('.char-group-body .character-card')?.parentElement?.querySelectorAll('.character-card').length || 0;
        const c = gEl.querySelector('.char-group-count');
        if (c) c.textContent = cnt;
      });
    },
  });
  _charSorts.push(sort);

  return box;
}

function renderCharacters() {
  const grid = $('characters-grid');
  grid.innerHTML = '';

  _charSorts.forEach(s => { try { s.destroy(); } catch(e) {} });
  _charSorts = [];

  $('toggle-grid').classList.toggle('active', ui.charViewMode === 'grid');
  $('toggle-table').classList.toggle('active', ui.charViewMode === 'table');

  if (ui.charViewMode === 'table') {
    grid.classList.remove('group-mode');
    grid.classList.add('table-mode');
    renderCharTable(grid);
    return;
  }

  grid.classList.remove('table-mode');
  grid.classList.add('group-mode');

  const groups = S.charGroups || [];

  // 대그룹
  groups.filter(g => g.type === 'large').forEach(lg => {
    grid.appendChild(makeCharLargeGroupBox(lg));
  });

  // 독립 소그룹 wrapper
  const standaloneWrap = document.createElement('div');
  standaloneWrap.className = 'char-standalone-wrap';
  standaloneWrap.dataset.lgroupId = '';
  groups.filter(g => g.type !== 'large' && !g.parentId).forEach(group => {
    const chars = S.characters.filter(c => c.groupId === group.id);
    standaloneWrap.appendChild(makeCharGroupBox(group, chars, false));
  });
  grid.appendChild(standaloneWrap);

  const ungrouped = S.characters.filter(c => !c.groupId || !groups.find(g => g.id === c.groupId));
  {
    const ungroupedWrap = document.createElement('div');
    ungroupedWrap.className = 'char-group-body';
    ungroupedWrap.dataset.groupId = '';
    ungrouped.forEach(char => ungroupedWrap.appendChild(makeCharCard(char)));
    const addBtn = document.createElement('button');
    addBtn.className = 'char-group-add-btn';
    addBtn.innerHTML = '<span style="font-size:18px;line-height:1">+</span><span>인물 추가</span>';
    addBtn.addEventListener('click', () => showAddCharModal(null));
    ungroupedWrap.appendChild(addBtn);
    grid.appendChild(ungroupedWrap);
    const sort = Sortable.create(ungroupedWrap, {
      animation: 150,
      filter: '.char-group-add-btn',
      preventOnFilter: false,
      group: 'char-cards',
      ghostClass: 'sortable-ghost',
      dragClass: 'sortable-drag',
      onEnd(evt) {
        [evt.from, evt.to].forEach(el => { const btn = el.querySelector('.char-group-add-btn'); if (btn) el.appendChild(btn); });
        const dstGroupId = evt.to.dataset.groupId || null;
        const charId = evt.item.dataset.charId;
        const char = S.characters.find(c => c.id === charId);
        if (char) char.groupId = dstGroupId === '' ? null : dstGroupId;
        const allIds = [...document.querySelectorAll('.char-group-body .character-card')].map(el => el.dataset.charId);
        S.characters.sort((a, b) => {
          const ai = allIds.indexOf(a.id), bi = allIds.indexOf(b.id);
          return (ai < 0 ? 9999 : ai) - (bi < 0 ? 9999 : bi);
        });
        save();
      },
    });
    _charSorts.push(sort);
  }

  // 소그룹 드래그: 독립 wrap + 각 대그룹 body
  const sgContainers = [standaloneWrap, ...grid.querySelectorAll('.char-large-group-body')];
  sgContainers.forEach(container => {
    const s = Sortable.create(container, {
      group: 'small-groups',
      handle: '.char-group-header',
      draggable: '.char-group',
      animation: 150,
      ghostClass: 'sortable-ghost',
      onEnd(evt) {
        const groupId = evt.item.dataset.groupId;
        const newParentId = evt.to.dataset.lgroupId || null;
        const sg = S.charGroups.find(g => g.id === groupId);
        if (sg) sg.parentId = newParentId === '' ? null : newParentId;
        save();
        renderCharacters();
      },
    });
    _charSorts.push(s);
  });
}

function showAddGroupTypeDropdown(e) {
  e.stopPropagation();
  document.querySelector('.group-type-dd')?.remove();
  const dd = document.createElement('div');
  dd.className = 'group-type-dd novel-status-dropdown';
  [['소그룹', 'small'], ['대그룹', 'large']].forEach(([label, type]) => {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.addEventListener('click', ev => { ev.stopPropagation(); dd.remove(); showAddGroupModal(type, null); });
    dd.appendChild(btn);
  });
  const rect = e.target.getBoundingClientRect();
  dd.style.top = (rect.bottom + window.scrollY + 4) + 'px';
  dd.style.left = rect.left + 'px';
  document.body.appendChild(dd);
  const close = ev => { if (!dd.contains(ev.target)) { dd.remove(); document.removeEventListener('click', close); } };
  setTimeout(() => document.addEventListener('click', close), 0);
}

function showAddGroupModal(type = 'small', parentId = null) {
  showModal('그룹 추가', `
    <div class="form-group">
      <label class="form-label">그룹 이름</label>
      <input id="m-group-name" class="form-input" type="text" placeholder="그룹 이름">
    </div>
    <div class="form-group">
      <label class="form-label">색상</label>
      <div class="color-picker">${colorPickerHtml(null)}</div>
    </div>
  `, () => {
    const name = $('m-group-name').value.trim();
    if (!name) return;
    S.charGroups = S.charGroups || [];
    S.charGroups.push({ id: uid(), name, color: getSelectedColor(), type, parentId });
    save();
    renderCharacters();
  });
  setTimeout(() => { $('m-group-name')?.focus(); activateColorPicker(); }, 60);
}

function renameCharGroup(group) {
  showModal('그룹 이름 수정', `
    <div class="form-group">
      <input id="m-group-rename" class="form-input" type="text" value="${escHtml(group.name)}">
    </div>
  `, () => {
    const name = $('m-group-rename').value.trim();
    if (!name) return;
    group.name = name;
    save();
    renderCharacters();
  });
  setTimeout(() => { $('m-group-rename')?.select(); }, 60);
}

function deleteCharGroup(groupId) {
  const group = (S.charGroups || []).find(g => g.id === groupId);
  if (group?.type === 'large') {
    // 자식 소그룹을 독립으로
    S.charGroups.forEach(g => { if (g.parentId === groupId) g.parentId = null; });
  } else {
    // 소그룹: 소속 인물을 미그룹으로
    S.characters.forEach(c => { if (c.groupId === groupId) c.groupId = null; });
  }
  S.charGroups = (S.charGroups || []).filter(g => g.id !== groupId);
  save();
  renderCharacters();
}

function showGroupColorPicker(e, group) {
  e.stopPropagation();
  document.querySelector('.group-color-picker-dd')?.remove();
  const dd = document.createElement('div');
  dd.className = 'group-color-picker-dd';
  COLORS.forEach(c => {
    const dot = document.createElement('div');
    dot.style.cssText = `width:22px;height:22px;border-radius:50%;background:${c};cursor:pointer;border:2px solid ${c === group.color ? '#333' : 'transparent'};box-sizing:border-box`;
    dot.addEventListener('click', ev => {
      ev.stopPropagation();
      group.color = c;
      save();
      renderCharacters();
      dd.remove();
    });
    dd.appendChild(dot);
  });
  const rect = e.target.getBoundingClientRect();
  dd.style.top = (rect.bottom + window.scrollY + 4) + 'px';
  dd.style.left = rect.left + 'px';
  document.body.appendChild(dd);
  const close = ev => { if (!dd.contains(ev.target)) { dd.remove(); document.removeEventListener('click', close); } };
  setTimeout(() => document.addEventListener('click', close), 0);
}

function renderCharTable(container) {
  const wrap = document.createElement('div');
  wrap.className = 'char-table-wrap';
  const table = document.createElement('table');
  table.className = 'char-table';

  const _getCharGroupLabel = (char) => {
    if (!char.groupId) return '';
    const sg = (S.charGroups || []).find(g => g.id === char.groupId);
    if (!sg) return '';
    if (sg.parentId) {
      const lg = (S.charGroups || []).find(g => g.id === sg.parentId);
      return lg ? `${lg.name} > ${sg.name}` : sg.name;
    }
    return sg.name;
  };
  const hasGroups = S.characters.some(c => c.groupId && (S.charGroups || []).find(g => g.id === c.groupId));

  // Header
  const thead = document.createElement('thead');
  const hRow = document.createElement('tr');
  const cols = ['이름', ...(hasGroups ? ['그룹'] : []), '태그', ...S.attrSchema];
  cols.forEach(col => {
    const th = document.createElement('th');
    th.textContent = col;
    hRow.appendChild(th);
  });
  thead.appendChild(hRow);
  table.appendChild(thead);

  // Body
  const tbody = document.createElement('tbody');
  S.characters.forEach(char => {
    const tr = document.createElement('tr');
    tr.dataset.charId = char.id;
    tr.addEventListener('click', () => openCharDetail(char.id));

    const tdName = document.createElement('td');
    tdName.className = 'char-table-name';
    tdName.innerHTML = `${avatarHtml(char)}<span>${escHtml(char.name)}</span>`;
    tr.appendChild(tdName);

    if (hasGroups) {
      const tdGroup = document.createElement('td');
      tdGroup.textContent = _getCharGroupLabel(char);
      tdGroup.style.cssText = 'color:var(--text-secondary);font-size:12px;white-space:nowrap';
      tr.appendChild(tdGroup);
    }

    const tdTags = document.createElement('td');
    tdTags.innerHTML = (char.tags || []).map(t => {
      const tc = tagColor(t);
      return `<span class="char-tag" style="background:${tc.bg};color:${tc.text}">${escHtml(t)}</span>`;
    }).join(' ');
    tr.appendChild(tdTags);

    S.attrSchema.forEach(key => {
      const td = document.createElement('td');
      td.textContent = (char.attributes || {})[key] || '';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);


  const addBtn = document.createElement('button');
  addBtn.className = 'char-table-add';
  addBtn.textContent = '+ 등장인물 추가';
  addBtn.addEventListener('click', showAddCharModal);
  wrap.appendChild(addBtn);

  container.appendChild(wrap);
}

// ---- Doc Editor ----

function openDoc(docId) {
  closeDetail();
  ui.docId = docId;
  ui.view = 'document';
  try { localStorage.setItem('ui-state', JSON.stringify({ view: ui.view, docId: ui.docId, plotId: ui.plotId })); } catch {}
  renderDocTree();
  renderDocEditor();
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  $('view-document').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
}

function renderDocEditor() {
  const doc = S.documents.find(d => d.id === ui.docId);
  if (!doc) return;
  const titleEl = $('doc-title');
  const bodyEl = $('doc-body');
  if (document.activeElement !== titleEl) titleEl.textContent = doc.title || '';
  const anyBlockActive = bodyEl.contains(document.activeElement) && document.activeElement.classList.contains('block-inner');
  if (!anyBlockActive) renderBlocks(doc.content || '');

  const locked = !!doc.locked;
  titleEl.contentEditable = locked ? 'false' : 'true';
  bodyEl.querySelectorAll('.block-inner').forEach(el => { el.contentEditable = locked ? 'false' : 'true'; });
  $('view-document').classList.toggle('doc-editor-locked', locked);

  const folder = S.folders.find(f => f.id === doc.folderId);
  const folderEl = $('doc-bread-folder');
  const nameEl = $('doc-bread-name');
  if (folderEl) folderEl.textContent = folder ? folder.name : '';
  if (nameEl) nameEl.textContent = doc.title || '제목 없음';

  updateWordCount();
  closeFindBar();
}

// ---- Block Editor ----

const _DRAG_HANDLE_SVG = `<svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor"><circle cx="3" cy="3" r="1.5"/><circle cx="3" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="7" cy="3" r="1.5"/><circle cx="7" cy="8" r="1.5"/><circle cx="7" cy="13" r="1.5"/></svg>`;
let _bidSeq = 0;
function _genBid() { return 'b' + Date.now().toString(36) + (++_bidSeq).toString(36); }

function renderBlocks(html) {
  _lastBlock = null;
  const body = $('doc-body');
  const temp = document.createElement('div');
  temp.innerHTML = html || '';
  const nodes = [...temp.childNodes].filter(n => !(n.nodeType === 3 && !n.textContent.trim()) && n.nodeName !== 'BR');
  if (!nodes.length) { const p = document.createElement('p'); p.innerHTML = '<br>'; nodes.push(p); }
  body.innerHTML = '';
  nodes.forEach(n => body.appendChild(_makeDocBlock(n)));
  attachForeshadowNotes();
}

function _makeDocBlock(node) {
  const block = document.createElement('div');
  block.className = 'doc-block';
  const handle = document.createElement('div');
  handle.className = 'block-drag-handle';
  handle.contentEditable = 'false';
  handle.draggable = false;
  handle.innerHTML = _DRAG_HANDLE_SVG;
  handle.addEventListener('dragstart', e => e.preventDefault());
  const inner = document.createElement('div');
  inner.className = 'block-inner';
  inner.contentEditable = 'true';
  inner.spellcheck = false;
  let bid;
  if (node) {
    const clone = node.cloneNode ? node.cloneNode(true) : node;
    if (clone.nodeType === 1) {
      bid = clone.dataset.bid || _genBid();
      clone.dataset.bid = bid;
    } else {
      bid = _genBid();
    }
    inner.appendChild(clone);
  } else {
    bid = _genBid();
  }
  block.dataset.bid = bid;
  block.appendChild(handle);
  block.appendChild(inner);
  return block;
}

function _isCaretAtStart(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  const test = document.createRange();
  test.selectNodeContents(el);
  test.setEnd(range.startContainer, range.startOffset);
  return test.toString() === '' && !test.cloneContents().querySelector('img');
}

function _isCaretAtEnd(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  const test = document.createRange();
  test.selectNodeContents(el);
  test.setStart(range.endContainer, range.endOffset);
  return test.toString() === '' && !test.cloneContents().querySelector('img');
}

function _splitBlockAtCursor(inner) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  if (!sel.isCollapsed) sel.deleteFromDocument();
  const range = sel.getRangeAt(0);
  const afterRange = document.createRange();
  try {
    afterRange.selectNodeContents(inner);
    afterRange.setStart(range.endContainer, range.endOffset);
  } catch { return; }
  const frag = afterRange.extractContents();
  const newHandle = document.createElement('div');
  newHandle.className = 'block-drag-handle';
  newHandle.contentEditable = 'false';
  newHandle.innerHTML = _DRAG_HANDLE_SVG;
  const newInner = document.createElement('div');
  newInner.className = 'block-inner';
  newInner.contentEditable = 'true';
  newInner.appendChild(frag);
  if (!newInner.textContent.trim() && !newInner.querySelector('br,img')) newInner.innerHTML = '<br>';
  const newBlock = document.createElement('div');
  newBlock.className = 'doc-block';
  newBlock.dataset.bid = _genBid();
  newBlock.appendChild(newHandle);
  newBlock.appendChild(newInner);
  inner.closest('.doc-block').after(newBlock);
  if (!inner.textContent.trim() && !inner.querySelector('br,img')) inner.innerHTML = '<br>';
  newInner.focus();
  const nr = document.createRange();
  nr.setStart(newInner, 0);
  nr.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nr);
}

function _mergeWithPrevBlock(inner) {
  const block = inner.closest('.doc-block');
  const prev = block.previousElementSibling;
  if (!prev || !prev.classList.contains('doc-block')) return;
  const prevInner = prev.querySelector('.block-inner');
  if (!prevInner) return;
  const range = document.createRange();
  range.selectNodeContents(prevInner);
  range.collapse(false);
  if (!prevInner.textContent.trim() && prevInner.querySelector('br')) {
    prevInner.innerHTML = '';
    range.setStart(prevInner, 0);
  }
  while (inner.firstChild) prevInner.appendChild(inner.firstChild);
  const _removedBid = block.dataset.bid;
  if (_removedBid && S.foreshadow) {
    S.foreshadow.forEach(e => {
      e.hints = (e.hints || []).filter(h => h.bid !== _removedBid);
      if (e.payoff?.bid === _removedBid) e.payoff = null;
    });
    S.foreshadow = S.foreshadow.filter(e => (e.hints || []).length || e.payoff);
    renderForeshadowPanel();
  }
  block.remove();
  prevInner.focus();
  const sel = window.getSelection();
  sel.removeAllRanges();
  try { sel.addRange(range); } catch {}
}

// ---- Foreshadow v2 ----

let _pendingFsBlock = null;
let _pendingFsMode = null; // 'hint' | 'payoff-new' | 'edit'
let _editingFsId = null;
let _fsFilterStatus = ''; // '' | 'hint-only' | 'resolved'

function migrateForeshadow() {
  if (!S.foreshadow?.length) return;
  let changed = false;
  // v1: {type:'hint'|'payoff'} → v2 (hint single)
  if (S.foreshadow.some(e => 'type' in e)) {
    const newEntries = [];
    S.foreshadow.filter(e => e.type === 'hint').forEach(h => {
      newEntries.push({
        id: h.id, title: (h.preview || '').slice(0, 20) || '복선',
        note: h.text || '',
        hints: [{ docId: h.docId, bid: h.bid, preview: h.preview || '', paraNum: 1 }],
        payoff: null, expanded: false
      });
    });
    S.foreshadow = newEntries;
    changed = true;
  }
  // v2: {hint:{}} → v3 (hints:[])
  S.foreshadow.forEach(e => {
    if ('hint' in e && !('hints' in e)) {
      e.hints = e.hint ? [e.hint] : [];
      delete e.hint;
      changed = true;
    }
    if (!e.hints) { e.hints = []; changed = true; }
  });
  if (changed) save();
}

function _getDocLabel(docId) {
  return S.documents.find(d => d.id === docId)?.title || '문서';
}

function _getBlockParaNum(bid) {
  const blocks = [...($('doc-body')?.querySelectorAll('.doc-block') || [])];
  const idx = blocks.findIndex(b => b.dataset.bid === bid);
  return idx >= 0 ? idx + 1 : '?';
}

function _findBlockByPreview(body, preview) {
  if (!preview) return null;
  const needle = preview.slice(0, 30).toLowerCase();
  for (const block of body.querySelectorAll('.doc-block')) {
    const text = (block.querySelector('.block-inner')?.textContent || '').toLowerCase();
    if (needle && text.includes(needle)) return block;
  }
  return null;
}

function attachForeshadowNotes() {
  const body = $('doc-body');
  let repaired = false;
  (S.foreshadow || []).forEach(e => {
    (e.hints || []).forEach(h => {
      if (h.docId !== ui.docId) return;
      let block = body.querySelector(`.doc-block[data-bid="${h.bid}"]`);
      if (!block) {
        block = _findBlockByPreview(body, h.preview);
        if (block) { h.bid = block.dataset.bid; repaired = true; }
      }
      if (block && !block.querySelector(`.bfn[data-id="${e.id}"][data-hint-bid="${h.bid}"]`))
        _addForeshadowNoteEl(block, e, 'hint', h.bid);
    });
    if (e.payoff?.docId === ui.docId) {
      let block = body.querySelector(`.doc-block[data-bid="${e.payoff.bid}"]`);
      if (!block) {
        block = _findBlockByPreview(body, e.payoff.preview);
        if (block) { e.payoff.bid = block.dataset.bid; repaired = true; }
      }
      if (block && !block.querySelector(`.bfn[data-id="${e.id}"][data-role="payoff"]`))
        _addForeshadowNoteEl(block, e, 'payoff', null);
    }
  });
  if (repaired) {
    const doc = S.documents.find(d => d.id === ui.docId);
    if (doc) doc.content = getBodyContent();
    save();
  }
}

function _addForeshadowNoteEl(block, entry, role, hintBid) {
  // 같은 역할+bid의 기존 칩 제거
  const selector = role === 'hint'
    ? `.bfn[data-id="${entry.id}"][data-hint-bid="${hintBid}"]`
    : `.bfn[data-id="${entry.id}"][data-role="payoff"]`;
  block.querySelectorAll(selector).forEach(el => el.remove());

  const el = document.createElement('div');
  el.className = 'bfn';
  el.dataset.id = entry.id;
  el.dataset.role = role;
  if (hintBid) el.dataset.hintBid = hintBid;
  const label = role === 'hint' ? '복선 제시' : '복선 회수';
  const cls = role === 'hint' ? 'bfn-label-hint' : 'bfn-label-payoff';
  el.innerHTML = `<span class="bfn-label ${cls}">${label}</span><span class="bfn-entry-title">${escHtml(entry.title || '')}</span><button class="bfn-del" title="연결 해제">×</button>`;
  block.appendChild(el);
  el.querySelector('.bfn-del').addEventListener('click', () => {
    const fe = (S.foreshadow || []).find(e => e.id === entry.id);
    if (fe) {
      if (role === 'hint') {
        fe.hints = (fe.hints || []).filter(h => h.bid !== hintBid);
      } else {
        fe.payoff = null;
      }
      if (!(fe.hints || []).length && !fe.payoff)
        S.foreshadow = (S.foreshadow || []).filter(e => e.id !== entry.id);
      save(); renderForeshadowPanel();
    }
    el.remove();
  });
}

function _setFsModalType(type) {
  $('fs-modal-type-toggle').querySelectorAll('.fs-type-btn').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.type === type)
  );
  $('fs-modal-new-fields').classList.toggle('hidden', type !== 'new');
  $('fs-modal-existing-fields').classList.toggle('hidden', type !== 'existing');
  $('fs-modal-save').textContent = type === 'existing' ? '연결' : '등록';
  if (type === 'new') setTimeout(() => $('fs-modal-name').focus(), 30);
}

function openFsHintModal(block) {
  _pendingFsBlock = block;
  _pendingFsMode = 'hint';
  _editingFsId = null;
  $('fs-modal-name').value = '';
  $('fs-modal-note-input').value = '';
  $('fs-modal-title-label').textContent = '복선 추가';

  const entries = S.foreshadow || [];
  const sel = $('fs-modal-existing-select');
  sel.innerHTML = entries.length
    ? entries.map(e => `<option value="${e.id}">${escHtml(e.title || '제목 없음')}</option>`).join('')
    : '<option value="">등록된 복선 없음</option>';
  $('fs-modal-type-toggle').querySelector('[data-type="existing"]').disabled = !entries.length;
  $('fs-modal-type-toggle').classList.remove('hidden');
  _setFsModalType('new');

  $('fs-modal-overlay').classList.remove('hidden');
}

function openFsPayoffPicker(block) {
  _pendingFsBlock = block;
  const unresolved = (S.foreshadow || []).filter(e => !e.payoff);
  if (!unresolved.length) {
    // No unresolved - create new entry with payoff
    _pendingFsMode = 'payoff-new';
    _editingFsId = null;
    $('fs-modal-name').value = '';
    $('fs-modal-note-input').value = '';
    $('fs-modal-title-label').textContent = '새 복선';
    $('fs-modal-overlay').classList.remove('hidden');
    setTimeout(() => $('fs-modal-name').focus(), 50);
    return;
  }
  const list = $('fs-picker-list');
  list.innerHTML = unresolved.map(e => `<button class="fs-picker-item" data-id="${e.id}">${escHtml(e.title || '제목 없음')}</button>`).join('');
  list.querySelectorAll('.fs-picker-item').forEach(btn => {
    btn.addEventListener('click', () => {
      linkFsPayoff(btn.dataset.id, _pendingFsBlock);
      $('fs-payoff-picker').classList.add('hidden');
    });
  });
  const handle = block.querySelector('.block-drag-handle');
  const rect = handle.getBoundingClientRect();
  const picker = $('fs-payoff-picker');
  picker.style.left = (rect.right + 4) + 'px';
  picker.style.top = rect.top + 'px';
  picker.classList.remove('hidden');
}

function linkFsPayoff(id, block) {
  const entry = (S.foreshadow || []).find(e => e.id === id);
  if (!entry || !block) return;
  const bid = block.dataset.bid;
  const preview = (block.querySelector('.block-inner')?.textContent || '');
  entry.payoff = { docId: ui.docId, bid, preview, paraNum: _getBlockParaNum(bid) };
  _addForeshadowNoteEl(block, entry, 'payoff');
  const _lDoc = S.documents.find(d => d.id === ui.docId);
  if (_lDoc) _lDoc.content = getBodyContent();
  save(); renderForeshadowPanel();
}

function openFsEditModal(id) {
  const entry = (S.foreshadow || []).find(e => e.id === id);
  if (!entry) return;
  _editingFsId = id;
  _pendingFsBlock = null;
  _pendingFsMode = 'edit';
  $('fs-modal-name').value = entry.title || '';
  $('fs-modal-note-input').value = entry.note || '';
  $('fs-modal-title-label').textContent = '복선 수정';
  $('fs-modal-overlay').classList.remove('hidden');
  setTimeout(() => $('fs-modal-name').focus(), 50);
}

function saveFsModal() {
  const title = $('fs-modal-name').value.trim() || '제목 없음';
  const note = $('fs-modal-note-input').value.trim();
  if (!S.foreshadow) S.foreshadow = [];

  // 기존 복선에 연결 (hint 모드에서 "기존 복선" 탭 선택 시)
  const isExistingMode = _pendingFsMode === 'hint' && !$('fs-modal-existing-fields').classList.contains('hidden');
  if (isExistingMode) {
    const selectedId = $('fs-modal-existing-select').value;
    const entry = S.foreshadow.find(e => e.id === selectedId);
    if (entry && _pendingFsBlock) {
      const bid = _pendingFsBlock.dataset.bid;
      const preview = (_pendingFsBlock.querySelector('.block-inner')?.textContent || '');
      const paraNum = _getBlockParaNum(bid);
      if (!entry.hints) entry.hints = [];
      // 같은 bid 중복 방지
      if (!entry.hints.some(h => h.bid === bid)) {
        entry.hints.push({ docId: ui.docId, bid, preview, paraNum });
        _addForeshadowNoteEl(_pendingFsBlock, entry, 'hint', bid);
      }
      const _fsDoc = S.documents.find(d => d.id === ui.docId);
      if (_fsDoc) _fsDoc.content = getBodyContent();
      save(); renderForeshadowPanel();
    }
    closeFsModal();
    return;
  }

  if (_pendingFsMode === 'edit' && _editingFsId) {
    const entry = S.foreshadow.find(e => e.id === _editingFsId);
    if (entry) {
      entry.title = title; entry.note = note;
      $('doc-body')?.querySelectorAll(`.bfn[data-id="${entry.id}"] .bfn-entry-title`).forEach(el => { el.textContent = title; });
    }
  } else {
    const block = _pendingFsBlock;
    const bid = block?.dataset.bid;
    const preview = (block?.querySelector('.block-inner')?.textContent || '');
    const paraNum = bid ? _getBlockParaNum(bid) : '?';
    const isHint = _pendingFsMode === 'hint';
    const entry = {
      id: 'fs' + Date.now().toString(36), title, note,
      hints: (isHint && bid) ? [{ docId: ui.docId, bid, preview, paraNum }] : [],
      payoff: (!isHint && bid) ? { docId: ui.docId, bid, preview, paraNum } : null,
      expanded: false
    };
    S.foreshadow.push(entry);
    if (block && bid) _addForeshadowNoteEl(block, entry, isHint ? 'hint' : 'payoff', isHint ? bid : null);
  }
  // Flush current bid-tagged content so bids survive a reload
  const _fsDoc = S.documents.find(d => d.id === ui.docId);
  if (_fsDoc) _fsDoc.content = getBodyContent();
  save(); renderForeshadowPanel();
  closeFsModal();
}

function closeFsModal() {
  $('fs-modal-overlay').classList.add('hidden');
  $('fs-modal-type-toggle').classList.add('hidden');
  $('fs-modal-new-fields').classList.remove('hidden');
  $('fs-modal-existing-fields').classList.add('hidden');
  $('fs-modal-save').textContent = '등록';
  _pendingFsBlock = null; _pendingFsMode = null; _editingFsId = null;
}

function deleteForeshadowEntry(id) {
  const body = $('doc-body');
  body?.querySelectorAll(`.bfn[data-id="${id}"]`).forEach(el => el.remove());
  S.foreshadow = (S.foreshadow || []).filter(e => e.id !== id);
  save(); renderForeshadowPanel();
}

function renderForeshadowPanel() {
  const list = $('doc-foreshadow-list');
  if (!list || $('doc-foreshadow-panel')?.classList.contains('hidden')) return;
  const q = ($('fs-search-input')?.value || '').toLowerCase();
  let entries = S.foreshadow || [];
  if (q) entries = entries.filter(e => (e.title || '').toLowerCase().includes(q) || (e.note || '').toLowerCase().includes(q));
  if (_fsFilterStatus === 'hint-only') entries = entries.filter(e => !e.payoff);
  if (_fsFilterStatus === 'resolved') entries = entries.filter(e => e.payoff);

  if (!entries.length) {
    list.innerHTML = '<div class="doc-foreshadow-empty">복선이 없습니다</div>';
    return;
  }

  const pencilSvg = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M11 2l3 3-9 9H2v-3L11 2z"/></svg>`;
  const trashSvg = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><polyline points="3,4 13,4"/><path d="M5 4V3h6v1"/><rect x="4" y="4" width="8" height="9" rx="1"/></svg>`;

  list.innerHTML = entries.map(e => {
    const hints = e.hints || [];
    const resolved = !!e.payoff;
    const statusLabel = resolved ? '회수' : '미회수';
    const payoffDoc = e.payoff ? _getDocLabel(e.payoff.docId) : null;
    const tagHint = hints.length ? `<span class="fs-tag fs-tag-hint">제시${hints.length >= 2 ? ' ' + hints.length : ''}</span>` : '';
    const tagPayoff = e.payoff ? `<span class="fs-tag fs-tag-payoff">회수</span>` : '';
    const toggleArrow = e.expanded
      ? `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polyline points="3,10 8,5 13,10"/></svg>`
      : `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polyline points="3,6 8,11 13,6"/></svg>`;
    const resolvedIcon = resolved
      ? `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="#2383e2" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="8" r="6.5"/><polyline points="5,8 7,10.5 11,5.5"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"><line x1="9" y1="18" x2="15" y2="18"/><line x1="10" y1="22" x2="14" y2="22"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/></svg>`;

    let expandedHtml = '';
    if (e.expanded) {
      const hintsHtml = hints.length ? `
        <div class="fs-section-label">제시된 회차</div>
        ${hints.map(h => {
          const doc = _getDocLabel(h.docId);
          return `<div class="fs-quote">
            <div class="fs-quote-text">${escHtml((h.preview || ''))}</div>
            <button class="fs-scroll-to" data-bid="${h.bid}" data-docid="${h.docId}">${escHtml(doc)} · ${h.paraNum}번째 단락</button>
          </div>`;
        }).join('')}` : '';
      const payoffSection = e.payoff ? `
        <div class="fs-section-label">회수된 회차</div>
        <div class="fs-quote">
          <div class="fs-quote-text">${escHtml((e.payoff.preview || ''))}</div>
          <button class="fs-scroll-to" data-bid="${e.payoff.bid}" data-docid="${e.payoff.docId}">${escHtml(payoffDoc)} · ${e.payoff.paraNum}번째 단락</button>
        </div>` : '';
      expandedHtml = `<div class="fs-card-expanded">
        ${hintsHtml}${payoffSection}
        <div class="fs-card-actions">
          <button class="fs-card-edit" data-id="${e.id}">${pencilSvg} 복선 수정</button>
          <button class="fs-card-del" data-id="${e.id}">${trashSvg} 삭제하기</button>
        </div>
      </div>`;
    }

    return `<div class="fs-card${e.expanded ? ' fs-card-open' : ''}" data-id="${e.id}">
      <div class="fs-card-head">
        <span class="fs-card-icon">${resolvedIcon}</span>
        <div class="fs-card-clickable">
          <div class="fs-card-info">
            <div class="fs-card-title">${escHtml(e.title || '제목 없음')}</div>
            ${e.note ? `<div class="fs-card-note">${escHtml(e.note)}</div>` : ''}
            <div class="fs-tags">${tagHint}${tagPayoff}</div>
          </div>
          <span class="fs-status${resolved ? ' fs-status-resolved' : ''}">${statusLabel}</span>
          <button class="fs-card-toggle" data-id="${e.id}">${toggleArrow}</button>
        </div>
      </div>
      ${expandedHtml}
    </div>`;
  }).join('');

  list.querySelectorAll('.fs-card-head').forEach(head => {
    head.addEventListener('click', e => {
      if (e.target.closest('.fs-card-edit, .fs-card-del')) return;
      const id = head.closest('.fs-card')?.dataset.id;
      const entry = S.foreshadow?.find(en => en.id === id);
      if (entry) { entry.expanded = !entry.expanded; renderForeshadowPanel(); }
    });
  });

  if (!list._fsSortable) {
    list._fsSortable = Sortable.create(list, {
      animation: 150,
      handle: '.fs-card-head',
      ghostClass: 'fs-card-ghost',
      onEnd() {
        const order = Array.from(list.querySelectorAll('.fs-card')).map(c => c.dataset.id);
        S.foreshadow.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        save();
      }
    });
  }
  list.querySelectorAll('.fs-card-edit').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openFsEditModal(btn.dataset.id); });
  });
  list.querySelectorAll('.fs-card-del').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); deleteForeshadowEntry(btn.dataset.id); });
  });
  list.querySelectorAll('.fs-scroll-to').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetBid = btn.dataset.bid;
      const targetDocId = btn.dataset.docid;
      if (targetDocId !== ui.docId) {
        openDoc(targetDocId);
        // 문서 렌더 후 스크롤 (renderBlocks는 동기지만 DOM 반영 후 실행)
        setTimeout(() => {
          const block = $('doc-body')?.querySelector(`.doc-block[data-bid="${targetBid}"]`);
          if (block) block.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
      } else {
        const block = $('doc-body')?.querySelector(`.doc-block[data-bid="${targetBid}"]`);
        if (block) block.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
}

// Legacy alias
function addForeshadowEntry(block, type) {
  if (type === 'hint') openFsHintModal(block);
  else openFsPayoffPicker(block);
}

function openStatusInsertModal(block) {
  const chars = (S.statusChars||[]).map(cid => (S.characters||[]).find(c => c.id === cid)).filter(Boolean);
  if (!chars.length) {
    showModal('상태창', '<p>상태창에 추가된 인물이 없습니다.</p>', null);
    $('modal-confirm').style.display = 'none';
    return;
  }
  chars.forEach(c => _migrateStatusChar(c));
  const charOpts = chars.map(c => `<option value="${c.id}">${escHtml(c.name||'이름 없음')}</option>`).join('');
  showModal('상태창 삽입', `<div style="display:flex;flex-direction:column;gap:8px">
    <select id="si-char" class="sr-fi">${charOpts}</select>
    <select id="si-type" class="sr-fi"></select>
  </div>`, () => {
    const cid = document.getElementById('si-char')?.value;
    const typeVal = document.getElementById('si-type')?.value;
    const c = chars.find(x => x.id === cid);
    if (c) _insertStatusBox(block, c, typeVal);
  });
  function updateTypeOpts() {
    const cid = document.getElementById('si-char')?.value;
    const c = chars.find(x => x.id === cid);
    if (!c) return;
    const seen = new Set((c.statusRows||[]).map(r => r.type||'stat'));
    const all = [{v:'전체',l:'전체'},{v:'tag',l:'태그'},{v:'stat',l:'스탯'},{v:'skill',l:'스킬'},{v:'etc',l:'기타'}];
    document.getElementById('si-type').innerHTML = all
      .filter(t => t.v === '전체' || seen.has(t.v))
      .map(t => `<option value="${t.v}">${t.l}</option>`).join('');
  }
  updateTypeOpts();
  document.getElementById('si-char')?.addEventListener('change', updateTypeOpts);
}

function _insertStatusBox(block, c, typeVal) {
  const _typeOrder = {tag:0, stat:1, skill:2, etc:3};
  const rows = (typeVal === '전체'
    ? (c.statusRows||[])
    : (c.statusRows||[]).filter(r => (r.type||'stat') === typeVal))
    .slice().sort((a,b) => (_typeOrder[a.type||'stat']??1) - (_typeOrder[b.type||'stat']??1));
  if (!rows.length) return;
  const rowsHtml = rows.map((r, i) => {
    const type = r.type||'stat';
    const sep = (i > 0 && type !== (rows[i-1].type||'stat')) ? '<div class="sib-sep"></div>' : '';
    let row;
    if (type === 'tag') row = `<div class="sib-row"><span class="sib-label">${escHtml(r.name||'')}</span><span class="sib-val">${escHtml(r.value||'')}</span></div>`;
    else if (type === 'stat') row = `<div class="sib-row"><span class="sib-label">${escHtml(r.label||'')}</span><span class="sib-val">${escHtml(r.value||'')}</span></div>`;
    else row = `<div class="sib-row sib-row-skill"><div class="sib-label">${escHtml(r.name||'')}</div><div class="sib-skill-content">${escHtml(r.content||'')}</div></div>`;
    return sep + row;
  }).join('');
  const newBlock = _makeDocBlock();
  newBlock.querySelector('.block-inner').innerHTML =
    `<div class="status-inline-box" contenteditable="false"><div class="sib-name">${escHtml(c.name||'')}</div>${rowsHtml}</div>`;
  block.after(newBlock);
  // log insertion
  if (ui.docId) {
    const allBlocks = Array.from($('doc-body')?.querySelectorAll('.doc-block') || []);
    const blockNum = allBlocks.indexOf(newBlock) + 1;
    if (!c.insertLog) c.insertLog = [];
    c.insertLog.push({ date: new Date().toISOString(), docId: ui.docId, bid: newBlock.dataset.bid, blockNum, type: typeVal });
  }
  const emptyBlock = _makeDocBlock();
  emptyBlock.querySelector('.block-inner').innerHTML = '<br>';
  newBlock.after(emptyBlock);
  const emptyInner = emptyBlock.querySelector('.block-inner');
  emptyInner.focus();
  const r = document.createRange(); r.setStart(emptyInner, 0); r.collapse(true);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  const doc = S.documents.find(d => d.id === ui.docId);
  if (doc) doc.content = getBodyContent();
  save();
}
function removeForeshadowEntry(fid) { deleteForeshadowEntry(fid); }

// ---- Detail Panel ----

function openDetail(sceneId) {
  const scene = S.scenes.find(s => s.id === sceneId);
  if (!scene) return;
  ui.sceneId = sceneId;

  $('detail-panel').classList.remove('closed');

  const stage = S.stages.find(st => st.id === scene.stageId);
  const act = S.acts.find(a => a.id === stage?.actId);
  const stagePath = [act?.name, stage?.name].filter(Boolean).join(' > ');
  $('detail-stage-label').textContent = stagePath;

  const titleEl = $('detail-title');
  if (document.activeElement !== titleEl) titleEl.textContent = scene.title || '';

  const contentEl = $('detail-content');
  if (document.activeElement !== contentEl) contentEl.textContent = scene.content || '';

  // Characters
  const charsEl = $('detail-characters');
  charsEl.innerHTML = '';
  if (S.characters.length === 0) {
    charsEl.innerHTML = '<span class="detail-no-chars">등장인물을 먼저 추가하세요</span>';
  } else {
    S.characters.forEach(char => {
      const active = (scene.characterIds || []).includes(char.id);
      const btn = document.createElement('button');
      btn.className = `char-toggle${active ? ' active' : ''}`;
      btn.innerHTML = `${avatarHtml(char)}${escHtml(char.name)}`;
      btn.addEventListener('click', () => {
        scene.characterIds = scene.characterIds || [];
        if (active) {
          scene.characterIds = scene.characterIds.filter(id => id !== char.id);
        } else {
          scene.characterIds.push(char.id);
        }
        save();
        openDetail(sceneId);
        refreshCard(sceneId);
      });
      charsEl.appendChild(btn);
    });
  }

  // Doc link
  const docLinkEl = $('detail-doc-link');
  const sel = document.createElement('select');
  sel.className = 'detail-doc-select';
  sel.innerHTML = '<option value="">— 연결 없음 —</option>';
  S.documents.forEach(doc => {
    const opt = document.createElement('option');
    opt.value = doc.id;
    opt.textContent = doc.title || '제목 없음';
    opt.selected = scene.docId === doc.id;
    sel.appendChild(opt);
  });
  sel.addEventListener('change', () => {
    scene.docId = sel.value || null;
    save();
    refreshCard(sceneId);
    const sceneList = document.querySelector('.doc-plot-scene-list');
    if (sceneList) renderDocPlotScenes(sceneList);
  });
  docLinkEl.innerHTML = '';
  docLinkEl.appendChild(sel);

  // Highlight selected card
  document.querySelectorAll('.scene-card').forEach(el => el.classList.remove('selected'));
  const selCard = document.querySelector(`.scene-card[data-scene-id="${sceneId}"]`);
  if (selCard) selCard.classList.add('selected');
}

function closeDetail() {
  ui.sceneId = null;
  $('detail-panel').classList.add('closed');
  document.querySelectorAll('.scene-card').forEach(el => el.classList.remove('selected'));
}

// ---- Auto-save: detail ----

function setupDetailAutoSave() {
  let timer;

  $('detail-title').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scene = S.scenes.find(s => s.id === ui.sceneId);
      if (!scene) return;
      scene.title = $('detail-title').textContent.trim();
      save();
      refreshCard(ui.sceneId);
    }, 300);
  });

  $('detail-content').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scene = S.scenes.find(s => s.id === ui.sceneId);
      if (!scene) return;
      scene.content = $('detail-content').textContent.trim();
      save();
      refreshCard(ui.sceneId);
    }, 300);
  });

  $('detail-close').addEventListener('click', closeDetail);

  $('detail-delete').addEventListener('click', () => {
    if (!ui.sceneId) return;
    showConfirm('이 장면을 삭제할까요?', () => {
      S.scenes = S.scenes.filter(s => s.id !== ui.sceneId);
      save();
      closeDetail();
      renderBoard();
    }, '삭제');
  });
}

// ---- Auto-save: doc editor ----

function setupDocAutoSave() {
  let timer;

  $('doc-title').addEventListener('input', () => {
    clearTimeout(timer);
    const doc = S.documents.find(d => d.id === ui.docId);
    if (!doc) return;
    const name = $('doc-title').textContent.trim() || '제목 없음';
    const nameEl = $('doc-bread-name');
    if (nameEl) nameEl.textContent = name;
    timer = setTimeout(() => {
      doc.title = name;
      save();
      renderDocTree();
    }, 400);
  });

  $('doc-body').addEventListener('focusin', e => {
    if (e.target.classList.contains('block-inner')) {
      _lastBlock = e.target;
      _lastEditEl = e.target;
    }
  });
  $('doc-body').addEventListener('input', e => {
    if (!e.target.classList.contains('block-inner')) return;
    clearTimeout(timer);
    updateWordCount();
    timer = setTimeout(() => {
      const doc = S.documents.find(d => d.id === ui.docId);
      if (!doc) return;
      doc.content = getBodyContent();
      save();
    }, 400);
  });
  $('doc-body').addEventListener('keydown', e => {
    const inner = e.target.closest?.('.block-inner');
    if (!inner) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      _splitBlockAtCursor(inner);
    } else if (e.key === 'Backspace' && _isCaretAtStart(inner)) {
      e.preventDefault();
      _mergeWithPrevBlock(inner);
    } else if (['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)) {
      const goBack = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
      const block = inner.closest('.doc-block');
      const _jumpTo = (target) => {
        e.preventDefault();
        target.focus();
        const r = document.createRange();
        r.selectNodeContents(target);
        r.collapse(!goBack);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(r);
      };
      const _isStatusOnly = (el) => el?.children.length === 1 && !!el.firstElementChild?.classList.contains('status-inline-box');

      if (_isStatusOnly(inner)) {
        // 케이스1: 현재 블록이 상태창 → 항상 옆 블록으로
        const sib = (goBack ? block.previousElementSibling : block.nextElementSibling)?.querySelector('.block-inner');
        if (sib) _jumpTo(sib);
      } else if (goBack ? _isCaretAtStart(inner) : _isCaretAtEnd(inner)) {
        // 케이스2: 경계에서 옆 블록이 상태창 → 상태창을 건너뜀
        const adjBlock = goBack ? block.previousElementSibling : block.nextElementSibling;
        const adjInner = adjBlock?.querySelector('.block-inner');
        if (!_isStatusOnly(adjInner)) return;
        const beyondBlock = goBack ? adjBlock.previousElementSibling : adjBlock.nextElementSibling;
        const target = beyondBlock?.querySelector('.block-inner');
        if (target) _jumpTo(target);
      }
    }
  });
}

// ---- Doc Plot Panel ----

let _plotPanelActId = null;
let _plotPanelStageId = null;

function renderDocPlotPanel() {
  const actSel = $('doc-plot-act-select');
  const stageSel = $('doc-plot-stage-select');
  const sceneList = $('doc-plot-scene-list');
  if (!stageSel) return;

  if (S.scenes.length === 0) {
    actSel && (actSel.style.display = 'none');
    stageSel.style.display = 'none';
    sceneList.innerHTML = '<div class="doc-plot-empty">작성된 장면 없음</div>';
    return;
  }

  const hasActs = S.acts.length > 0;

  // 대분류 select
  if (actSel) {
    actSel.style.display = hasActs ? '' : 'none';
    if (hasActs) {
      if (!_plotPanelActId) _plotPanelActId = S.acts[0]?.id || null;
      actSel.innerHTML =
        `<option value="">미분류</option>` +
        S.acts.map(a => `<option value="${a.id}"${a.id === _plotPanelActId ? ' selected' : ''}>${escHtml(a.name)}</option>`).join('');
      actSel.onchange = () => {
        _plotPanelActId = actSel.value || null;
        _plotPanelStageId = null;
        populateStageSelect();
        renderDocPlotScenes(sceneList);
      };
    }
  }

  populateStageSelect();
  renderDocPlotScenes(sceneList);

  function populateStageSelect() {
    const hasActs = S.acts.length > 0;
    let stages;
    if (!hasActs) {
      stages = S.stages;
    } else if (_plotPanelActId) {
      stages = S.stages.filter(s => s.actId === _plotPanelActId);
    } else {
      stages = S.stages.filter(s => !s.actId);
    }
    if (!_plotPanelStageId || !stages.find(s => s.id === _plotPanelStageId)) {
      _plotPanelStageId = stages[0]?.id || null;
    }
    stageSel.innerHTML = stages.map(st =>
      `<option value="${st.id}"${st.id === _plotPanelStageId ? ' selected' : ''}>${escHtml(st.name)}</option>`
    ).join('');
    stageSel.onchange = () => { _plotPanelStageId = stageSel.value; renderDocPlotScenes(sceneList); };
  }
}

function renderDocPlotScenes(sceneList) {
  if (!_plotPanelStageId) { sceneList.innerHTML = ''; return; }
  const scenes = S.scenes.filter(s => s.stageId === _plotPanelStageId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (scenes.length === 0) {
    sceneList.innerHTML = '<div class="doc-plot-empty">장면 없음</div>';
    return;
  }

  sceneList.innerHTML = scenes.map(sc => {
    const linked = sc.docId === ui.docId;
    const selected = sc.id === ui.sceneId;
    const cls = ['doc-plot-scene-card', selected && 'selected', linked && 'linked'].filter(Boolean).join(' ');
    const snippet = (sc.content || '').replace(/<[^>]+>/g, '').slice(0, 60);
    return `
      <div class="${cls}" data-scid="${sc.id}">
        <svg class="link-badge" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5L5.5 3.5"/><path d="M11.5 6.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5l1-1"/></svg>
        <div class="doc-plot-scene-title">${escHtml(sc.title || '제목 없음')}</div>
        ${snippet ? `<div class="doc-plot-scene-snippet">${escHtml(snippet)}</div>` : ''}
      </div>
    `;
  }).join('');

  sceneList.querySelectorAll('.doc-plot-scene-card').forEach(el => {
    el.addEventListener('click', () => {
      if (el.dataset.scid === ui.sceneId) { closeDetail(); }
      else { openDetail(el.dataset.scid); }
      renderDocPlotScenes(sceneList);
    });
  });
}

let _notesReplyOpen = null;
let _notesDrag = null;
let _lastEditEl = null;
let _lastBlock = null;
let _notesAdding = false;
let _notesMenuOpen = null;
let _notesColorPicking = null;
let _notesMenuCloseHandler = null;
const NOTE_COLORS = ['#fef3c7', '#6ea8de', '#e8a265', '#e888a0', '#a67ec8', '#c0c0c0', '#fef3c7'];

let _statusExpanded = {};
let _statusAddingRowFor = null; // cid string
let _statusEditingChar = null; // cid string when in char-level edit mode
let _statusRowType = 'tag';
let _statusRowFormData = { name: '', value: '', label: '', content: '' };
let _pendingSnapshot = null; // { cid, rows: deepcopy, date }
let _shmChar = null; // character open in history modal
let _shmIdx = 0; // 0 = most recent comparison

const _SX = `<svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="1" y1="1" x2="9" y2="9"/><line x1="9" y1="1" x2="1" y2="9"/></svg>`;

function _migrateStatusChar(c) {
  // flatten categories → flat rows
  if (c.statusCategories) {
    c.statusRows = c.statusRows || [];
    c.statusCategories.forEach(cat => (cat.rows || []).forEach(r => c.statusRows.push(r)));
    delete c.statusCategories;
  }
  if (!c.statusRows) c.statusRows = [];
  c.statusRows = c.statusRows.map(r => r.type ? r : { ...r, type: 'stat' });
}

function _renderSRow(r, cid, i) {
  const attrs = `data-cid="${cid}" data-ridx="${i}"`;
  const type = r.type || 'stat';
  const editing = _statusEditingChar === cid;
  if (editing) {
    const ce = col => `contenteditable="true" spellcheck="false" data-cid="${cid}" data-ridx="${i}" data-col="${col}"`;
    if (type === 'tag') return `<div class="sr-row sr-tag-row sr-row-editing" ${attrs}>
      <span class="sr-tag-name" ${ce('name')}>${escHtml(r.name||'')}</span>
      <span class="sr-tag-value" ${ce('value')}>${escHtml(r.value||'')}</span></div>`;
    if (type === 'stat') return `<div class="sr-row sr-stat-row sr-row-editing" ${attrs}>
      <span class="sr-stat-label" ${ce('label')}>${escHtml(r.label||'')}</span>
      <span class="sr-stat-value" ${ce('value')}>${escHtml(r.value||'')}</span></div>`;
    return `<div class="sr-row sr-skill-row sr-row-editing" ${attrs}>
      <div class="sr-skill-top"><span class="sr-skill-name" ${ce('name')}>${escHtml(r.name||'')}</span></div>
      <div class="sr-skill-content" ${ce('content')}>${escHtml(r.content||'')}</div>
    </div>`;
  }
  if (type === 'tag') return `<div class="sr-row sr-tag-row" ${attrs}>
    <span class="sr-tag-name">${escHtml(r.name||'')}</span>
    <span class="sr-tag-value">${escHtml(r.value||'')}</span></div>`;
  if (type === 'stat') return `<div class="sr-row sr-stat-row" ${attrs}>
    <span class="sr-stat-label">${escHtml(r.label||'')}</span>
    <span class="sr-stat-value">${escHtml(r.value||'')}</span></div>`;
  return `<div class="sr-row sr-skill-row" ${attrs}>
    <div class="sr-skill-top"><span class="sr-skill-name">${escHtml(r.name||'')}</span></div>
    <div class="sr-skill-content">${escHtml(r.content||'')}</div>
  </div>`;
}

function _showSRowMenu(rowEl) {
  document.querySelectorAll('.sr-row-menu').forEach(m => m.remove());
  const cid = rowEl.dataset.cid;
  const ridx = +rowEl.dataset.ridx;
  const c = (S.characters||[]).find(x => x.id === cid);
  if (!c) return;
  const r = c.statusRows[ridx];
  if (!r) return;
  const menu = document.createElement('div');
  menu.className = 'sr-row-menu';
  menu.innerHTML = `<button data-action="log">기록</button><button data-action="del">삭제</button>`;
  const rect = rowEl.getBoundingClientRect();
  menu.style.top = (rect.bottom + 2) + 'px';
  menu.style.left = rect.left + 'px';
  document.body.appendChild(menu);
  menu.addEventListener('click', e => {
    const action = e.target.dataset.action;
    menu.remove();
    if (action === 'log') _openSRowLog(c, r);
    else if (action === 'del') {
      const label = r.name || r.label || '이 항목';
      showModal('항목 삭제', `<p><b>${escHtml(label)}</b>을(를) 삭제할까요?</p>`, () => {
        c.statusRows.splice(ridx, 1); save(); renderStatusPanel();
      });
    }
  });
  setTimeout(() => document.addEventListener('pointerdown', function dismiss(ev) {
    if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', dismiss, true); }
  }, true), 150);
}


function _openSRowLog(c, r) {
  const label = r.name || r.label || '항목';
  const logs = r.logs || [];
  const logsHtml = logs.length ? `<div class="sr-log-list">${logs.map(l =>
    `<div class="sr-log-entry"><span class="sr-log-date">${new Date(l.date).toLocaleDateString('ko-KR')}</span><span class="sr-log-text">${escHtml(l.text)}</span></div>`
  ).join('')}</div>` : '';
  showModal('기록: ' + escHtml(label), `${logsHtml}<textarea id="srl-input" class="sr-fi sr-fta" placeholder="새 기록 입력..."></textarea>`, () => {
    const text = document.getElementById('srl-input')?.value?.trim();
    if (!text) return;
    if (!r.logs) r.logs = [];
    r.logs.push({ date: new Date().toISOString(), text });
    save();
  });
}

function _sRowFormHtml(cid) {
  const type = _statusRowType;
  const d = _statusRowFormData;
  const opts = [{v:'tag',l:'태그'},{v:'stat',l:'스탯'},{v:'skill',l:'스킬(패시브)'},{v:'etc',l:'기타'}];
  const sel = `<select class="sr-type-sel">${opts.map(o=>`<option value="${o.v}"${o.v===type?' selected':''}>${o.l}</option>`).join('')}</select>`;
  let fields = '';
  if (type === 'tag') {
    fields = `<div class="sr-fi-stat">
      <input class="sr-fi" data-field="name" placeholder="이름" value="${escHtml(d.name)}">
      <input class="sr-fi" data-field="value" placeholder="내용" value="${escHtml(d.value)}">
    </div>`;
  } else if (type === 'stat') {
    fields = `<div class="sr-fi-stat">
      <input class="sr-fi" data-field="label" placeholder="항목" value="${escHtml(d.label)}">
      <input class="sr-fi" data-field="value" placeholder="값" value="${escHtml(d.value)}">
    </div>`;
  } else {
    fields = `<input class="sr-fi" data-field="name" placeholder="이름" value="${escHtml(d.name)}">
      <textarea class="sr-fi sr-fta" data-field="content" placeholder="내용">${escHtml(d.content)}</textarea>`;
  }
  return `<div class="sr-form" data-cid="${cid}">
    ${sel}<div class="sr-form-fields">${fields}</div>
    <div class="sr-form-btns">
      <button class="sr-cancel btn-secondary">취소</button>
      <button class="sr-submit btn-primary">등록</button>
    </div></div>`;
}

function _saveSnapshot(c) {
  if (!_pendingSnapshot || _pendingSnapshot.cid !== c.id) return;
  if (JSON.stringify(c.statusRows) !== JSON.stringify(_pendingSnapshot.rows)) {
    if (!c.snapshots) c.snapshots = [];
    c.snapshots.push({ date: _pendingSnapshot.date, rows: _pendingSnapshot.rows });
    if (c.snapshots.length > 30) c.snapshots.splice(0, c.snapshots.length - 30);
    save();
  }
  _pendingSnapshot = null;
}

function _enterCharEdit(c) {
  _pendingSnapshot = { cid: c.id, rows: JSON.parse(JSON.stringify(c.statusRows)), date: new Date().toISOString() };
  _statusEditingChar = c.id;
  _statusExpanded[c.id] = true;
  renderStatusPanel();
  setTimeout(() => document.addEventListener('pointerdown', _charEditOutsideHandler, true), 150);
}

function _cancelCharEdit(c) {
  document.removeEventListener('pointerdown', _charEditOutsideHandler, true);
  _statusEditingChar = null;
  if (_pendingSnapshot && _pendingSnapshot.cid === c.id) {
    c.statusRows = JSON.parse(JSON.stringify(_pendingSnapshot.rows));
    _pendingSnapshot = null;
    save();
  }
  renderStatusPanel();
}

function _exitCharEdit(c) {
  document.removeEventListener('pointerdown', _charEditOutsideHandler, true);
  _statusEditingChar = null;
  _saveSnapshot(c);
  renderStatusPanel();
}

function _charEditOutsideHandler(e) {
  if (!_statusEditingChar) return;
  const list = $('doc-status-list');
  const charBox = list?.querySelector(`.doc-status-char-box[data-cid="${_statusEditingChar}"]`);
  if (charBox && !charBox.contains(e.target)) {
    const c = (S.characters||[]).find(x => x.id === _statusEditingChar);
    if (c) _exitCharEdit(c);
  }
}

function renderStatusPanel() {
  const list = $('doc-status-list');
  if (!list) return;
  const chars = S.characters || [];
  const ids = S.statusChars || [];

  if (!ids.length) {
    list.innerHTML = '<div class="doc-status-empty">+ 버튼으로 인물을 추가하세요</div>';
    return;
  }

  list.innerHTML = ids.map(cid => {
    const c = chars.find(x => x.id === cid);
    if (!c) return '';
    _migrateStatusChar(c);
    const expanded = !!_statusExpanded[cid];
    const _typeOrder = {tag:0, stat:1, skill:2, etc:3};
    const sortedRows = [...(c.statusRows || [])].sort((a,b) => (_typeOrder[a.type||'stat']??1) - (_typeOrder[b.type||'stat']??1));
    const rowsHtml = sortedRows.map((r, i) => {
      const sep = (i > 0 && r.type !== sortedRows[i-1].type) ? '<div class="sr-type-sep"></div>' : '';
      return sep + _renderSRow(r, cid, c.statusRows.indexOf(r));
    }).join('');
    const formHtml = _statusAddingRowFor === cid ? _sRowFormHtml(cid) : '';

    const _HOURGLASS = `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="4.5"/><polyline points="6,3.5 6,6 7.5,7.5"/></svg>`;
    const editingThis = _statusEditingChar === cid;
    const _PENCIL = `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l2 2-6 6H2V8L8 2z"/></svg>`;
    const _CHECK  = `<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6 5,9 10,3"/></svg>`;
    return `<div class="doc-status-char-box${expanded?' expanded':''}${editingThis?' editing':''}" data-cid="${cid}">
      <div class="doc-status-char-hd" data-cid="${cid}">
        <svg class="doc-status-caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="${expanded?'1,7 5,3 9,7':'1,3 5,7 9,3'}"/></svg>
        <span class="doc-status-char-name">${escHtml(c.name||'이름 없음')}</span>
        <div class="doc-status-char-btns">
          <button class="doc-status-char-history btn-icon" data-cid="${cid}" title="변경 기록">${_HOURGLASS}</button>
          <button class="doc-status-char-edit btn-icon${editingThis?' active':''}" data-cid="${cid}" title="수정">${_PENCIL}</button>
          <button class="doc-status-char-addrow btn-icon" data-cid="${cid}">+</button>
          <button class="doc-status-char-remove btn-icon" data-cid="${cid}">${_SX}</button>
        </div>
      </div>
      ${expanded&&(formHtml||rowsHtml||editingThis)?`<div class="doc-status-char-body">${formHtml}${rowsHtml}${editingThis?`<div class="sr-edit-actions"><button class="sr-cancel-edit btn-secondary" data-cid="${cid}">취소</button><button class="sr-confirm-edit btn-primary" data-cid="${cid}">수정완료</button></div>`:''}</div>`:''}
    </div>`;
  }).join('');

  list.querySelectorAll('.doc-status-char-hd').forEach(hd => {
    hd.addEventListener('click', e => {
      if (e.target.closest('.doc-status-char-remove,.doc-status-char-addrow,.doc-status-char-history,.doc-status-char-edit')) return;
      const cid = hd.dataset.cid;
      _statusExpanded[cid] = !_statusExpanded[cid];
      if (!_statusExpanded[cid]) _statusAddingRowFor = null;
      renderStatusPanel();
    });
  });

  list.querySelectorAll('.doc-status-char-edit').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const c = chars.find(x => x.id === btn.dataset.cid);
      if (!c) return;
      if (_statusEditingChar !== c.id) _enterCharEdit(c);
    });
  });

  list.querySelectorAll('.sr-confirm-edit').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const c = chars.find(x => x.id === btn.dataset.cid);
      if (c) _exitCharEdit(c);
    });
  });

  list.querySelectorAll('.sr-cancel-edit').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const c = chars.find(x => x.id === btn.dataset.cid);
      if (c) _cancelCharEdit(c);
    });
  });

  list.querySelectorAll('.doc-status-char-history').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const c = (S.characters||[]).find(x => x.id === btn.dataset.cid);
      if (c) openStatusHistoryModal(c);
    });
  });

  list.querySelectorAll('.doc-status-char-addrow').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      _statusExpanded[btn.dataset.cid] = true;
      _statusAddingRowFor = btn.dataset.cid;
      _statusRowFormData = { name: '', value: '', label: '', content: '' };
      renderStatusPanel();
    });
  });

  list.querySelectorAll('.doc-status-char-remove').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const cid = btn.dataset.cid;
      const c = chars.find(x => x.id === cid);
      showModal('인물 삭제', `<p><b>${escHtml(c?.name||'')}</b>을(를) 상태창에서 삭제할까요?</p>`, () => {
        S.statusChars = S.statusChars.filter(id => id !== cid);
        delete _statusExpanded[cid];
        save(); renderStatusPanel();
      });
    });
  });

  const form = list.querySelector('.sr-form');
  if (form) {
    form.querySelector('.sr-type-sel')?.addEventListener('change', e => {
      form.querySelectorAll('[data-field]').forEach(f => { _statusRowFormData[f.dataset.field] = f.value; });
      _statusRowType = e.target.value;
      renderStatusPanel();
    });
    form.querySelectorAll('[data-field]').forEach(f => f.addEventListener('input', () => { _statusRowFormData[f.dataset.field] = f.value; }));
    form.querySelector('.sr-cancel')?.addEventListener('click', () => {
      _statusAddingRowFor = null;
      _statusRowFormData = { name: '', value: '', label: '', content: '' };
      renderStatusPanel();
    });
    form.querySelector('.sr-submit')?.addEventListener('click', () => {
      form.querySelectorAll('[data-field]').forEach(f => { _statusRowFormData[f.dataset.field] = f.value; });
      const c = chars.find(x => x.id === form.dataset.cid);
      if (!c) return;
      const type = _statusRowType;
      const d = _statusRowFormData;
      c.statusRows.push({ id: uid(), type,
        ...(type==='tag' ? {name:d.name,value:d.value} :
            type==='stat' ? {label:d.label,value:d.value} :
            {name:d.name,content:d.content}) });
      save();
      _statusAddingRowFor = null;
      _statusRowFormData = { name: '', value: '', label: '', content: '' };
      renderStatusPanel();
    });
  }

  list.querySelectorAll('[contenteditable][data-cid][data-ridx]').forEach(cell => {
    cell.addEventListener('input', () => {
      const c = chars.find(x => x.id === cell.dataset.cid);
      if (!c) return;
      const r = c.statusRows[+cell.dataset.ridx];
      if (r) { r[cell.dataset.col] = cell.textContent; save(); }
    });
    // edit mode exit handled by button/outside-click; blur only needed for tab-away edge case
    cell.addEventListener('blur', () => {
      setTimeout(() => {
        if (_statusEditingChar !== cell.dataset.cid) return;
        const charBox = list.querySelector(`.doc-status-char-box[data-cid="${cell.dataset.cid}"]`);
        if (!charBox || charBox.contains(document.activeElement)) return;
        const c = chars.find(x => x.id === cell.dataset.cid);
        if (c) _exitCharEdit(c);
      }, 150);
    });
  });

  list.querySelectorAll('.sr-row:not(.sr-row-editing)').forEach(row => {
    let timer;
    row.addEventListener('pointerdown', () => { timer = setTimeout(() => _showSRowMenu(row), 500); });
    row.addEventListener('pointerup', () => clearTimeout(timer));
    row.addEventListener('pointercancel', () => clearTimeout(timer));
    row.addEventListener('pointermove', () => clearTimeout(timer));
  });

  requestAnimationFrame(() => {
    const panel = $('doc-status-panel');
    const header = panel?.querySelector('.doc-status-header');
    const listEl = $('doc-status-list');
    if (!panel || !header || !listEl) return;
    const h = panel.clientHeight - header.offsetHeight;
    if (h > 10) { listEl.style.height = h + 'px'; listEl.style.overflowY = 'auto'; }
  });

  if (!list._statusSortable) {
    list._statusSortable = Sortable.create(list, {
      animation: 150,
      handle: '.doc-status-char-hd',
      ghostClass: 'status-char-ghost',
      onEnd() {
        const order = Array.from(list.querySelectorAll('.doc-status-char-box')).map(el => el.dataset.cid).filter(Boolean);
        if (order.length) { S.statusChars = order; save(); }
      }
    });
  }

}

// ---- Status History Modal ----

function _shmRowKey(r) {
  return r.id || (r.name||'') + '|' + (r.label||'') + '|' + (r.type||'');
}

function _shmColHtml(rows, compareRows, isAfter, insertLogs) {
  const logs = insertLogs || [];
  const _logRefs = (type) => {
    const matched = logs.filter(l => l.type === type);
    const inner = matched.map(l => {
      const doc = (S.documents||[]).find(d => d.id === l.docId);
      const name = escHtml(doc?.title || '제목 없음');
      return `<button class="shm-ref-btn" data-bid="${l.bid}" data-docid="${l.docId}">${name} · ${l.blockNum}번째 단락</button>`;
    }).join('');
    return `<div class="shm-refs" data-type="${type}">${inner}</div>`;
  };

  if (!rows || !rows.length) return '<div class="shm-empty">데이터 없음</div>';

  const _typeOrder = {tag:0, stat:1, skill:2, etc:3};
  const sorted = [...rows].sort((a,b) => (_typeOrder[a.type||'stat']??1) - (_typeOrder[b.type||'stat']??1));
  const compareMap = {};
  if (compareRows) compareRows.forEach(r => { compareMap[_shmRowKey(r)] = r; });

  const rowsHtml = sorted.map((r, i) => {
    const type = r.type || 'stat';
    const sep = (i > 0 && type !== (sorted[i-1].type||'stat')) ? '<div class="sib-sep"></div>' : '';
    const peer = compareMap[_shmRowKey(r)];
    const _diff = (val, peerVal) => {
      if (!isAfter || !peer) return escHtml(val||'');
      const changed = (val||'') !== (peerVal||'');
      if (!changed) return escHtml(val||'');
      let delta = '';
      const n = parseFloat(val), p = parseFloat(peerVal);
      if (!isNaN(n) && !isNaN(p) && n !== p) {
        const d = n - p;
        delta = `<span class="shm-delta ${d > 0 ? 'shm-delta-up' : 'shm-delta-dn'}">${d > 0 ? '+' : ''}${d}</span>`;
      }
      return `<span class="shm-changed">${escHtml(val||'')}${delta}</span>`;
    };
    let row;
    if (type === 'tag') row = `<div class="sib-row"><span class="sib-label">${_diff(r.name, peer?.name)}</span><span class="sib-val">${_diff(r.value, peer?.value)}</span></div>`;
    else if (type === 'stat') row = `<div class="sib-row"><span class="sib-label">${_diff(r.label, peer?.label)}</span><span class="sib-val">${_diff(r.value, peer?.value)}</span></div>`;
    else row = `<div class="sib-row sib-row-skill"><div class="sib-label">${_diff(r.name, peer?.name)}</div><div class="sib-skill-content">${_diff(r.content, peer?.content)}</div></div>`;
    // append type-refs after last row of each type group
    const isLastOfType = i === sorted.length - 1 || (sorted[i+1]?.type||'stat') !== type;
    return sep + row + (isLastOfType ? _logRefs(type) : '');
  }).join('');

  return rowsHtml;
}

function _shmGetEl(id) { return document.getElementById(id); }

function _renderShmView(c) {
  const snapshots   = c.snapshots || [];
  const modal       = document.querySelector('#shm-overlay .shm-modal');
  const beforeWrap  = document.querySelector('#shm-overlay .shm-col-wrap:first-child');
  const divider     = document.querySelector('#shm-overlay .shm-divider');
  const beforeTitle = document.getElementById('shm-before-title');
  const afterTitle  = document.getElementById('shm-after-title');

  if (snapshots.length === 0) {
    if (modal)      modal.classList.add('single');
    if (beforeWrap) beforeWrap.style.display = 'none';
    if (divider)    divider.style.display    = 'none';
    if (afterTitle) afterTitle.textContent   = '현재';
    const allFullLogs = (c.insertLog||[]).filter(l => l.type === '전체');
    _shmGetEl('shm-after-refs').innerHTML = allFullLogs.map(l => {
      const doc = (S.documents||[]).find(d => d.id === l.docId);
      return `<button class="shm-ref-btn" data-bid="${l.bid}" data-docid="${l.docId}">${escHtml(doc?.title||'제목 없음')} · ${l.blockNum}번째 단락</button>`;
    }).join('');
    _shmGetEl('shm-after').innerHTML = _shmColHtml(c.statusRows, null, false, c.insertLog);
    _shmGetEl('shm-nav-label').textContent = '';
    _shmGetEl('shm-prev').style.display = 'none';
    _shmGetEl('shm-next').style.display = 'none';
    _shmGetEl('shm-del').style.display  = 'none';
    _shmGetEl('shm-prev').disabled = true;
    _shmGetEl('shm-next').disabled = true;
    _shmGetEl('shm-del').disabled  = true;
    return;
  }

  if (modal)      modal.classList.remove('single');
  if (beforeWrap) beforeWrap.style.display = '';
  if (divider)    divider.style.display    = '';
  _shmGetEl('shm-prev').style.display = '';
  _shmGetEl('shm-next').style.display = '';
  _shmGetEl('shm-del').style.display  = '';

  // page 0 = oldest (baseline), page N-1 = most recent (vs current)
  const pageCount  = snapshots.length; // N snapshots → N pages
  _shmIdx = Math.max(0, Math.min(_shmIdx, pageCount - 1));
  const isLastPage = _shmIdx === pageCount - 1;

  const beforeEntry = snapshots[_shmIdx];
  const afterEntry  = isLastPage ? { rows: c.statusRows, date: null } : snapshots[_shmIdx + 1];

  if (beforeTitle) beforeTitle.textContent = _shmIdx === 0 ? '기준' : '수정 전';
  if (afterTitle)  afterTitle.textContent  = isLastPage    ? '현재' : '수정 후';

  // distribute insert logs by time period
  const _ms = s => s?.date ? new Date(s.date).getTime() : 0;
  const logs = c.insertLog || [];
  const leftStart  = _shmIdx === 0 ? 0 : _ms(snapshots[_shmIdx - 1]);
  const leftEnd    = _ms(snapshots[_shmIdx]);
  const rightStart = leftEnd;
  const rightEnd   = isLastPage ? Infinity : _ms(snapshots[_shmIdx + 1]);
  const leftLogs   = logs.filter(l => { const t = _ms(l); return t >= leftStart && t < leftEnd; });
  const rightLogs  = logs.filter(l => { const t = _ms(l); return t >= rightStart && (rightEnd === Infinity || t < rightEnd); });

  const _headerRefs = (logs) => logs.filter(l => l.type === '전체').map(l => {
    const doc = (S.documents||[]).find(d => d.id === l.docId);
    return `<button class="shm-ref-btn" data-bid="${l.bid}" data-docid="${l.docId}">${escHtml(doc?.title||'제목 없음')} · ${l.blockNum}번째 단락</button>`;
  }).join('');
  _shmGetEl('shm-before-refs').innerHTML = _headerRefs(leftLogs);
  _shmGetEl('shm-after-refs').innerHTML  = _headerRefs(rightLogs);
  requestAnimationFrame(() => {
    // match header heights
    const bh = _shmGetEl('shm-before-refs')?.closest('.shm-col-title');
    const ah = _shmGetEl('shm-after-refs')?.closest('.shm-col-title');
    if (bh && ah) {
      bh.style.minHeight = ah.style.minHeight = '';
      const h = Math.max(bh.offsetHeight, ah.offsetHeight);
      bh.style.minHeight = ah.style.minHeight = h + 'px';
    }
    // match type-group ref heights
    const bc = _shmGetEl('shm-before');
    const ac = _shmGetEl('shm-after');
    if (bc && ac) {
      ['tag','stat','skill','etc'].forEach(type => {
        const br = bc.querySelector(`.shm-refs[data-type="${type}"]`);
        const ar = ac.querySelector(`.shm-refs[data-type="${type}"]`);
        if (!br || !ar) return;
        br.style.minHeight = ar.style.minHeight = '';
        const h = Math.max(br.offsetHeight, ar.offsetHeight);
        if (h > 0) br.style.minHeight = ar.style.minHeight = h + 'px';
      });
    }
  });

  _shmGetEl('shm-before').innerHTML = _shmColHtml(beforeEntry.rows, afterEntry.rows, false, leftLogs);
  _shmGetEl('shm-after').innerHTML  = _shmColHtml(afterEntry.rows, beforeEntry.rows, true,  rightLogs);

  const entryDate = afterEntry.date ? new Date(afterEntry.date).toLocaleDateString('ko-KR') : '현재';
  _shmGetEl('shm-nav-label').textContent = `${_shmIdx + 1} / ${pageCount}  (${entryDate})`;
  _shmGetEl('shm-prev').style.visibility = _shmIdx <= 0  ? 'hidden' : '';
  _shmGetEl('shm-next').style.visibility = isLastPage    ? 'hidden' : '';
  _shmGetEl('shm-prev').disabled = _shmIdx <= 0;
  _shmGetEl('shm-next').disabled = isLastPage;
  _shmGetEl('shm-del').disabled  = isLastPage;          // can't delete current state page
}

function openStatusHistoryModal(c) {
  _shmChar = c;
  _shmIdx = Math.max(0, (c.snapshots || []).length - 1); // open at last page (current state)
  const overlay = document.getElementById('shm-overlay');
  if (!overlay) return;
  document.getElementById('shm-char-name').textContent = c.name || '이름 없음';
  overlay.classList.remove('hidden');
  _renderShmView(c);
  document.getElementById('shm-close').onclick = () => overlay.classList.add('hidden');
  document.getElementById('shm-reset').onclick = () => {
    const snapshots = _shmChar.snapshots || [];
    if (!snapshots.length) return;
    if (!confirm('기준값으로 초기화하고 모든 수정 기록을 삭제할까요?')) return;
    _shmChar.statusRows = JSON.parse(JSON.stringify(snapshots[0].rows));
    _shmChar.snapshots = [snapshots[0]];
    save();
    renderStatusPanel();
    _shmIdx = 0;
    _renderShmView(_shmChar);
  };
  document.getElementById('shm-restore').onclick = () => {
    const snap = (_shmChar.snapshots || [])[_shmIdx];
    if (!snap) return;
    if (!confirm('상태창을 이 시점의 값으로 되돌릴까요?')) return;
    _shmChar.statusRows = JSON.parse(JSON.stringify(snap.rows));
    save();
    renderStatusPanel();
    _renderShmView(_shmChar);
  };
  document.getElementById('shm-prev').onclick = () => { _shmIdx = Math.max(0, _shmIdx - 1); _renderShmView(_shmChar); };
  document.getElementById('shm-next').onclick = () => { _shmIdx++; _renderShmView(_shmChar); };
  document.getElementById('shm-del').onclick = () => {
    const snapshots = _shmChar.snapshots || [];
    const isLastPage = _shmIdx === snapshots.length - 1;
    if (isLastPage) return;
    if (isLastPage) return; // right column is current state, can't delete
    if (!confirm('이 기록을 삭제할까요?')) return;
    snapshots.splice(_shmIdx + 1, 1); // remove the "after" of current page
    save();
    _shmIdx = Math.min(_shmIdx, snapshots.length - 1);
    _renderShmView(_shmChar);
  };
  overlay.onclick = e => { if (e.target === overlay) overlay.classList.add('hidden'); };
  if (!overlay._refHandler) {
    overlay.addEventListener('click', e => {
      const btn = e.target.closest('.shm-ref-btn');
      if (!btn) return;
      overlay.classList.add('hidden');
      const { bid, docid } = btn.dataset;
      const go = () => $('doc-body')?.querySelector(`.doc-block[data-bid="${bid}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (docid !== ui.docId) { openDoc(docid); setTimeout(go, 60); } else go();
    });
    overlay._refHandler = true;
  }
}

function setupBlockDrag() {
  const body = $('doc-body');
  if (!body) return;
  let drag = null;

  body.addEventListener('dragstart', e => e.preventDefault());

  body.addEventListener('pointerdown', e => {
    if (!e.target.closest('.block-drag-handle')) return;
    const block = e.target.closest('.doc-block');
    if (!block) return;
    drag = { block, startX: e.clientX, startY: e.clientY, active: false, clone: null, cloneTop: 0 };
  });

  body.addEventListener('pointermove', e => {
    if (!drag) return;
    const { block } = drag;
    if (!drag.active) {
      if (Math.abs(e.clientY - drag.startY) > 5 || Math.abs(e.clientX - drag.startX) > 5) {
        drag.active = true;
        document.body.classList.add('dragging');
        const rect = block.getBoundingClientRect();
        const clone = block.cloneNode(true);
        clone.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;pointer-events:none;z-index:9999;opacity:0.85;box-shadow:0 4px 16px rgba(0,0,0,.18);border-radius:4px;background:var(--bg);`;
        document.body.appendChild(clone);
        block.classList.add('doc-block-ghost');
        drag.clone = clone; drag.cloneTop = rect.top;
      }
    }
    if (!drag.active || !drag.clone) return;
    drag.clone.style.top = (drag.cloneTop + (e.clientY - drag.startY)) + 'px';
    const blocks = [...body.querySelectorAll('.doc-block')];
    let target = null, before = true;
    for (const b of blocks) {
      if (b === block) continue;
      const r = b.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { target = b; before = true; break; }
      target = b; before = false;
    }
    blocks.forEach(b => b.classList.remove('block-drop-above', 'block-drop-below'));
    if (target) target.classList.add(before ? 'block-drop-above' : 'block-drop-below');
  });

  const finish = (e) => {
    if (!drag) return;
    const { block, active, clone } = drag; drag = null;
    document.body.classList.remove('dragging');
    body.querySelectorAll('.doc-block').forEach(b => b.classList.remove('block-drop-above', 'block-drop-below'));
    block.classList.remove('doc-block-ghost');
    if (!active || !clone) { if (clone) clone.remove(); return; }
    clone.remove();
    const blocks = [...body.querySelectorAll('.doc-block')];
    let target = null, before = true;
    for (const b of blocks) {
      if (b === block) continue;
      const r = b.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { target = b; before = true; break; }
      target = b; before = false;
    }
    if (!target) return;
    if (before) body.insertBefore(block, target); else target.after(block);
    const doc = S.documents.find(d => d.id === ui.docId);
    if (doc) { doc.content = getBodyContent(); save(); }
  };

  body.addEventListener('pointerup', finish);
  body.addEventListener('pointercancel', () => {
    if (!drag) return;
    const { block, clone } = drag; drag = null;
    document.body.classList.remove('dragging');
    body.querySelectorAll('.doc-block').forEach(b => b.classList.remove('block-drop-above', 'block-drop-below'));
    block.classList.remove('doc-block-ghost');
    if (clone) clone.remove();
  });
}

function setupNotesDrag(list) {
  let longPressTimer = null;
  let startPos = null;
  let longPressActive = false;

  list.addEventListener('pointerdown', e => {
    const card = e.target.closest('.doc-note-card');
    if (!card || e.target.closest('button, [contenteditable], input, textarea, .doc-note-dropdown')) return;
    if (_notesMenuOpen) return;
    startPos = { x: e.clientX, y: e.clientY, nid: card.dataset.nid };
    longPressActive = false;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      longPressActive = true;
      _notesMenuOpen = startPos?.nid;
      _notesColorPicking = null;
      renderDocNotes();
    }, 500);
  });

  list.addEventListener('pointermove', e => {
    const dx = startPos ? Math.abs(e.clientX - startPos.x) : 0;
    const dy = startPos ? Math.abs(e.clientY - startPos.y) : 0;
    if (startPos && longPressTimer && (dx > 6 || dy > 6)) {
      clearTimeout(longPressTimer); longPressTimer = null;
      // 타이머 전에 움직이면 즉시 드래그 시작
      const nid = startPos.nid; startPos = null;
      const card = list.querySelector(`[data-nid="${nid}"]`);
      if (card) {
        const rect = card.getBoundingClientRect();
        const clone = card.cloneNode(true);
        clone.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;pointer-events:none;z-index:9999;box-shadow:0 6px 20px rgba(0,0,0,.2);transform:scale(1.03);border-radius:8px;opacity:.9;`;
        document.body.appendChild(clone);
        card.style.opacity = '0.3';
        _notesDrag = { nid, clone, card, startY: e.clientY, cloneTop: rect.top };
      }
    }
    if (longPressActive && !_notesDrag && startPos && (dx > 10 || dy > 10)) {
      const nid = startPos.nid;
      longPressActive = false; startPos = null;
      _notesMenuOpen = null;
      renderDocNotes();
      const card = list.querySelector(`[data-nid="${nid}"]`);
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const clone = card.cloneNode(true);
      clone.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;pointer-events:none;z-index:9999;box-shadow:0 6px 20px rgba(0,0,0,.2);transform:scale(1.03);border-radius:8px;opacity:.9;`;
      document.body.appendChild(clone);
      card.style.opacity = '0.3';
      _notesDrag = { nid, clone, card, startY: e.clientY, cloneTop: rect.top };
    }
    if (!_notesDrag) return;
    _notesDrag.clone.style.top = (_notesDrag.cloneTop + (e.clientY - _notesDrag.startY)) + 'px';
    const cards = [...list.querySelectorAll('.doc-note-card')];
    let targetNid = null, before = true;
    for (const c of cards) {
      if (c.dataset.nid === _notesDrag.nid) continue;
      const r = c.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { targetNid = c.dataset.nid; before = true; break; }
      targetNid = c.dataset.nid; before = false;
    }
    cards.forEach(c => c.classList.remove('drop-above', 'drop-below'));
    if (targetNid) list.querySelector(`[data-nid="${targetNid}"]`)?.classList.add(before ? 'drop-above' : 'drop-below');
  });

  const endEvent = (e) => {
    clearTimeout(longPressTimer); longPressTimer = null; longPressActive = false; startPos = null;
    if (!_notesDrag) return;
    const { nid, clone, card } = _notesDrag;
    _notesDrag = null; clone.remove(); card.style.opacity = '';
    const cards = [...list.querySelectorAll('.doc-note-card')];
    cards.forEach(c => c.classList.remove('drop-above', 'drop-below'));
    let targetNid = null, before = true;
    for (const c of cards) {
      if (c.dataset.nid === nid) continue;
      const r = c.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { targetNid = c.dataset.nid; before = true; break; }
      targetNid = c.dataset.nid; before = false;
    }
    if (!targetNid) return;
    const notes = S.docNotes || [];
    const fromIdx = notes.findIndex(n => n.id === nid);
    const toIdx = notes.findIndex(n => n.id === targetNid);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const [item] = notes.splice(fromIdx, 1);
    const adj = toIdx > fromIdx ? toIdx - 1 : toIdx;
    notes.splice(before ? adj : adj + 1, 0, item);
    save(); renderDocNotes();
  };

  list.addEventListener('pointerup', endEvent);
  list.addEventListener('pointercancel', () => {
    clearTimeout(longPressTimer); longPressTimer = null; longPressActive = false; startPos = null;
    if (_notesDrag) { _notesDrag.clone.remove(); _notesDrag.card.style.opacity = ''; _notesDrag = null; }
    list.querySelectorAll('.doc-note-card').forEach(c => c.classList.remove('drop-above', 'drop-below'));
  });
}

function renderDocNotes() {
  const list = $('doc-notes-list');
  const notes = S.docNotes || [];
  const arrowSvg = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4,4 4,12 12,12"/></svg>`;
  const trashSvg = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline fill="none" points="3,4 13,4"/><path fill="none" d="M5 4V3h6v1"/><rect fill="none" x="4" y="4" width="8" height="9" rx="1"/></svg>`;
  const sendSvg = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="8" x2="14" y2="8"/><polyline points="9,3 14,8 9,13"/></svg>`;
  const pencilSvg = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path fill="none" d="M11 2l3 3-9 9H2v-3L11 2z"/></svg>`;
  const paletteSvg = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><circle cx="6" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="10.5" r="1" fill="currentColor" stroke="none"/></svg>`;

  list.innerHTML = !notes.length ? '' : notes.map(n => {
    const subs = n.subs || [];
    const subsHtml = subs.length ? `<div class="doc-note-subs">${subs.map(s => {
      const d = new Date(s.createdAt);
      const dateStr = `${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;
      return `<div class="doc-note-sub" data-nid="${n.id}" data-sid="${s.id}">
        <span class="doc-note-sub-arrow">${arrowSvg}</span>
        <div class="doc-note-sub-body">
          <div class="doc-note-sub-date">Update ${new Date().getFullYear().toString().slice(2)}.${dateStr}</div>
          <div class="doc-note-sub-text" contenteditable="true" data-nid="${n.id}" data-sid="${s.id}" data-orig="${escHtml(s.text)}">${escHtml(s.text)}</div>
        </div>
        <button class="doc-note-sub-del" title="삭제">${trashSvg}</button>
      </div>`;
    }).join('')}</div>` : '';

    const replyWrap = _notesReplyOpen === n.id
      ? `<div class="doc-note-reply-wrap">
          <span class="doc-note-reply-arrow">${arrowSvg}</span>
          <input class="doc-note-reply-input" type="text" placeholder="댓글 입력 중.." data-nid="${n.id}">
          <button class="doc-note-reply-send" data-nid="${n.id}">${sendSvg}</button>
          <button class="doc-note-reply-cancel" data-nid="${n.id}">${trashSvg}</button>
        </div>`
      : '';

    const replyBtnHtml = _notesReplyOpen !== n.id
      ? `<button class="doc-note-reply-btn" data-nid="${n.id}">댓글</button>`
      : '';

    let dropdownHtml = '';
    if (_notesMenuOpen === n.id) {
      if (_notesColorPicking === n.id) {
        const swatches = NOTE_COLORS.map(c =>
          `<button class="doc-note-color-swatch" data-nid="${n.id}" data-color="${c}" style="background:${c};${(n.color||'#fef3c7')===c?'outline:2px solid '+c+';outline-offset:2px;':''}" title="${c}"></button>`
        ).join('');
        dropdownHtml = `<div class="doc-note-dropdown">${swatches}</div>`;
      } else {
        dropdownHtml = `<div class="doc-note-dropdown">
          <button class="doc-note-dd-btn" data-nid="${n.id}" data-action="color" title="색상">${paletteSvg}</button>
          <div class="doc-note-dd-sep"></div>
          <button class="doc-note-dd-btn" data-nid="${n.id}" data-action="edit" title="수정">${pencilSvg}</button>
          <div class="doc-note-dd-sep"></div>
          <button class="doc-note-dd-btn" data-nid="${n.id}" data-action="del" title="삭제">${trashSvg}</button>
        </div>`;
      }
    }

    return `<div class="doc-note-card" data-nid="${n.id}" style="border-left-color:${n.color||'#fef3c7'}">
      ${dropdownHtml}
      <div class="doc-note-head">
        <div class="doc-note-text" data-nid="${n.id}">${escHtml(n.text)}</div>
        ${replyBtnHtml}
      </div>
      ${subsHtml}
      ${replyWrap}
    </div>`;
  }).join('');


  // dropdown menu actions
  list.querySelectorAll('.doc-note-dd-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const { nid, action } = btn.dataset;
      if (action === 'color') {
        _notesColorPicking = nid; renderDocNotes();
      } else if (action === 'edit') {
        _notesMenuOpen = null; _notesColorPicking = null;
        renderDocNotes();
        const el = list.querySelector(`.doc-note-text[data-nid="${nid}"]`);
        if (!el) return;
        const orig = el.innerText;
        el.contentEditable = 'true';
        el.focus();
        const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        const done = () => {
          el.contentEditable = 'false';
          const text = el.innerText.trim();
          if (!text) { el.innerText = orig; return; }
          const note = (S.docNotes || []).find(n => n.id === nid);
          if (note && note.text !== text) { note.text = text; save(); }
        };
        el.addEventListener('blur', done, { once: true });
        el.addEventListener('keydown', ev => {
          if (ev.key === 'Escape') { ev.preventDefault(); el.innerText = orig; el.blur(); }
          if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); el.blur(); }
        }, { once: true });
      } else if (action === 'del') {
        _notesMenuOpen = null; _notesColorPicking = null;
        S.docNotes = (S.docNotes || []).filter(n => n.id !== nid);
        if (_notesReplyOpen === nid) _notesReplyOpen = null;
        save(); renderDocNotes();
      }
    });
  });
  list.querySelectorAll('.doc-note-color-swatch').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const { nid, color } = btn.dataset;
      const note = (S.docNotes || []).find(n => n.id === nid);
      if (note) { note.color = color; save(); }
      _notesMenuOpen = null; _notesColorPicking = null;
      renderDocNotes();
    });
  });

  // close menu on outside click
  if (_notesMenuCloseHandler) { document.removeEventListener('pointerdown', _notesMenuCloseHandler, true); _notesMenuCloseHandler = null; }
  if (_notesMenuOpen) {
    _notesMenuCloseHandler = e => {
      if (!e.target.closest('.doc-note-dropdown')) {
        _notesMenuOpen = null; _notesColorPicking = null;
        document.removeEventListener('pointerdown', _notesMenuCloseHandler, true);
        _notesMenuCloseHandler = null;
        renderDocNotes();
      }
    };
    setTimeout(() => { if (_notesMenuCloseHandler) document.addEventListener('pointerdown', _notesMenuCloseHandler, true); }, 50);
  }

  // edit sub inline
  list.querySelectorAll('.doc-note-sub-text').forEach(el => {
    el.addEventListener('blur', () => {
      const { nid, sid } = el.dataset;
      const text = el.innerText.trim();
      if (!text) { el.innerText = el.dataset.orig; return; }
      const note = (S.docNotes || []).find(n => n.id === nid);
      const sub = note?.subs?.find(s => s.id === sid);
      if (sub && sub.text !== text) { sub.text = text; save(); }
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); el.innerText = el.dataset.orig; el.blur(); }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el.blur(); }
    });
  });

  // delete sub
  list.querySelectorAll('.doc-note-sub-del').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const { nid, sid } = btn.closest('.doc-note-sub').dataset;
      const note = (S.docNotes || []).find(n => n.id === nid);
      if (note) { note.subs = (note.subs || []).filter(s => s.id !== sid); save(); renderDocNotes(); }
    });
  });

  // open reply input
  list.querySelectorAll('.doc-note-reply-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      _notesReplyOpen = btn.dataset.nid;
      renderDocNotes();
      const inp = list.querySelector('.doc-note-reply-input');
      if (inp) inp.focus();
    });
  });

  // send reply
  const sendReply = (nid) => {
    const inp = list.querySelector(`.doc-note-reply-input[data-nid="${nid}"]`);
    if (!inp) return;
    const text = inp.value.trim();
    if (!text) return;
    const note = (S.docNotes || []).find(n => n.id === nid);
    if (note) { note.subs = note.subs || []; note.subs.push({ id: uid(), text, createdAt: Date.now() }); }
    _notesReplyOpen = null;
    save(); renderDocNotes();
  };

  list.querySelectorAll('.doc-note-reply-send').forEach(btn => {
    btn.addEventListener('click', () => sendReply(btn.dataset.nid));
  });
  list.querySelectorAll('.doc-note-reply-input').forEach(inp => {
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendReply(inp.dataset.nid); } });
  });

  // cancel reply
  list.querySelectorAll('.doc-note-reply-cancel').forEach(btn => {
    btn.addEventListener('click', () => { _notesReplyOpen = null; renderDocNotes(); });
  });

  // add button / inline input at bottom
  const addEl = document.createElement('div');
  if (_notesAdding) {
    addEl.className = 'doc-notes-inline-add';
    addEl.innerHTML = `<textarea class="doc-notes-inline-input" placeholder="메모 입력..."></textarea><div class="doc-notes-inline-btns"><button class="doc-notes-inline-cancel">취소</button><button class="doc-notes-inline-submit">등록</button></div>`;
    list.appendChild(addEl);
    const ta = addEl.querySelector('textarea');
    ta.focus();
    const commit = () => {
      const text = ta.value.trim();
      _notesAdding = false;
      if (text) { S.docNotes = S.docNotes || []; S.docNotes.push({ id: uid(), text, createdAt: Date.now(), subs: [] }); save(); }
      renderDocNotes();
    };
    const cancel = () => { _notesAdding = false; renderDocNotes(); };
    ta.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(); });
    addEl.querySelector('.doc-notes-inline-submit').addEventListener('mousedown', e => { e.preventDefault(); commit(); });
    addEl.querySelector('.doc-notes-inline-cancel').addEventListener('mousedown', e => { e.preventDefault(); cancel(); });
  }
}

// ---- Doc Toolbar ----

function insertBlock(type) {
  const block = document.createElement('div');
  block.className = type === 'quote' ? 'memo-quote' : 'memo-callout';
  if (type === 'callout') {
    block.contentEditable = 'false';
    const icon = document.createElement('span');
    icon.className = 'memo-callout-icon';
    const text = document.createElement('span');
    text.className = 'memo-callout-text';
    text.contentEditable = 'true';
    text.innerHTML = '<br>';
    block.append(icon, text);
  }
  const target = _lastEditEl || $('doc-body').querySelector('.block-inner') || $('doc-body');
  const sel = window.getSelection();
  // Validate selection is inside a real contenteditable, else focus target
  let inEdit = null;
  if (sel.rangeCount) {
    const anchor = sel.getRangeAt(0).commonAncestorContainer;
    const el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    inEdit = el && el.closest('[contenteditable="true"]');
  }
  if (!inEdit) { target.focus(); }
  if (sel.rangeCount) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(block);
    const p = document.createElement('p'); p.innerHTML = '<br>';
    block.after(p);
    const newRange = document.createRange();
    const cursor = type === 'callout' ? block.querySelector('.memo-callout-text') : block;
    newRange.setStart(cursor, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
  } else {
    target.appendChild(block);
    const p = document.createElement('p'); p.innerHTML = '<br>';
    target.appendChild(p);
  }
}

function setupDocToolbar() {
  const body = $('doc-body');
  let _savedRange = null;

  // mousedown fires BEFORE blur, so we capture selection while it's still alive
  $('doc-toolbar').addEventListener('mousedown', () => {
    const sel = window.getSelection();
    if (sel.rangeCount) {
      const r = sel.getRangeAt(0);
      if (body.contains(r.commonAncestorContainer)) {
        _savedRange = r.cloneRange();
        const node = r.commonAncestorContainer;
        const inner = (node.nodeType === 3 ? node.parentElement : node).closest?.('.block-inner');
        if (inner) _lastBlock = inner;
      }
    }
  });

  function restoreSelection() {
    const target = _lastBlock || body.querySelector('.block-inner');
    if (target) target.focus();
    if (_savedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(_savedRange);
    }
  }

  function exec(cmd, val) {
    restoreSelection();
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(cmd, false, val);
  }

  // Simple format buttons
  document.querySelectorAll('.tb-btn[data-cmd]').forEach(btn => {
    btn.addEventListener('mousedown', e => {
      e.preventDefault();
      exec(btn.dataset.cmd);
    });
  });

  // Font family
  $('tb-font').addEventListener('change', e => {
    const val = e.target.value;
    if (!val) return;
    exec('fontName', val);
  });

  // Font size (px via placeholder hack)
  function applyFontSize(px) {
    restoreSelection();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontSize', false, '7');
    body.querySelectorAll('font[size="7"]').forEach(el => {
      el.removeAttribute('size');
      el.style.fontSize = px + 'px';
    });
  }
  $('tb-size').addEventListener('change', e => {
    const px = parseInt(e.target.value, 10);
    if (px && px >= 8 && px <= 72) applyFontSize(px);
  });
  $('tb-size').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); applyFontSize(parseInt(e.target.value, 10)); body.focus(); }
  });

  // Color
  $('tb-color').addEventListener('input', e => {
    document.documentElement.style.setProperty('--tb-color', e.target.value);
    exec('foreColor', e.target.value);
  });

  // Horizontal rule
  $('tb-hr').addEventListener('mousedown', e => {
    e.preventDefault();
    exec('insertHorizontalRule');
  });

  // Table
  $('tb-table').addEventListener('mousedown', e => {
    e.preventDefault();
    const rows = 3, cols = 3;
    const cells = Array.from({length: cols}, () => '<td style="border:1px solid #ccc;padding:6px 10px;min-width:60px;">&nbsp;</td>').join('');
    const trs = Array.from({length: rows}, () => `<tr>${cells}</tr>`).join('');
    exec('insertHTML', `<table style="border-collapse:collapse;margin:12px 0;">${trs}</table><p><br></p>`);
  });

  // Link
  $('tb-link').addEventListener('mousedown', e => {
    e.preventDefault();
    const sel = window.getSelection();
    const url = prompt('링크 주소:', 'https://');
    if (url) exec('createLink', url);
  });

  // Line height
  $('tb-line-height').addEventListener('change', e => {
    const val = e.target.value;
    const sel = window.getSelection();
    if (!sel.rangeCount) { body.style.lineHeight = val; return; }
    const range = sel.getRangeAt(0);
    const blocks = getSelectedBlocks(range, body);
    blocks.forEach(b => { b.style.lineHeight = val; });
    const doc = S.documents.find(d => d.id === ui.docId);
    if (doc) { doc.content = getBodyContent(); save(); }
  });

  // Find bar toggle
  $('tb-find').addEventListener('click', () => toggleFindBar());
  $('tb-copy-content').addEventListener('mousedown', e => e.preventDefault());
  $('tb-copy-content').addEventListener('click', () => {
    const body = $('doc-body');
    if (!body) return;
    const inners = body.querySelectorAll('.block-inner');
    const text = inners.length ? [...inners].map(el => el.innerText || '').join('\n') : (body.innerText || '');
    navigator.clipboard.writeText(text).then(() => showToast('내용이 복사 되었습니다.'));
  });
  $('doc-find-close').addEventListener('click', () => closeFindBar());
  $('doc-find-input').addEventListener('input', () => runFind());
  $('doc-find-prev').addEventListener('click', () => stepFind(-1));
  $('doc-find-next').addEventListener('click', () => stepFind(1));
  $('doc-find-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') closeFindBar();
  });

  // Keyboard shortcut: Ctrl+F
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'f' && ui.view === 'document') {
      e.preventDefault();
      toggleFindBar();
    }
  });



  // Background color
  $('tb-bgcolor').addEventListener('input', e => {
    const color = e.target.value;
    $('tb-bgcolor-a').style.background = `linear-gradient(to bottom, transparent 55%, ${color} 55%)`;
    exec('hiliteColor', color);
  });

  $('tb-quote-btn').addEventListener('mousedown', e => { e.preventDefault(); insertBlock('quote'); });
  $('tb-callout-btn').addEventListener('mousedown', e => { e.preventDefault(); insertBlock('callout'); });

  // 백스페이스로 빈 블록 삭제 (문서 에디터)
  body.addEventListener('keydown', e => {
    if (e.key !== 'Backspace') return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.getRangeAt(0).collapsed) return;
    const node = sel.getRangeAt(0).startContainer;
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const quote = el.closest('.memo-quote');
    if (quote) {
      const isEmpty = quote.textContent.trim() === '' || quote.innerHTML === '<br>';
      if (isEmpty) { e.preventDefault(); quote.remove(); }
      return;
    }
    const calloutText = el.closest('.memo-callout-text');
    if (calloutText) {
      const isEmpty = calloutText.textContent.trim() === '' || calloutText.innerHTML === '<br>';
      if (isEmpty) { e.preventDefault(); calloutText.closest('.memo-callout')?.remove(); }
    }
  });

  // Plot panel toggle
  $('doc-plot-toggle-btn').addEventListener('click', () => {
    const panel = $('doc-plot-panel');
    const btn = $('doc-plot-toggle-btn');
    const hidden = panel.classList.toggle('hidden');
    btn.classList.toggle('active', !hidden);
    if (!hidden) renderDocPlotPanel();
  });

  // Notes panel toggle
  $('doc-notes-toggle-btn').addEventListener('click', () => {
    const panel = $('doc-notes-panel');
    const btn = $('doc-notes-toggle-btn');
    const hidden = panel.classList.toggle('hidden');
    btn.classList.toggle('active', !hidden);
    if (!hidden) renderDocNotes();
  });
  $('doc-notes-close-btn').addEventListener('click', () => {
    $('doc-notes-panel').classList.add('hidden');
    $('doc-notes-toggle-btn').classList.remove('active');
  });
  $('doc-notes-add-btn').addEventListener('click', () => {
    _notesAdding = true;
    renderDocNotes();
  });

  // Foreshadow panel toggle
  $('tb-foreshadow-btn').addEventListener('click', () => {
    const panel = $('doc-foreshadow-panel');
    const btn = $('tb-foreshadow-btn');
    const hidden = panel.classList.toggle('hidden');
    btn.classList.toggle('active', !hidden);
    if (!hidden) renderForeshadowPanel();
  });

  $('fs-panel-close-btn').addEventListener('click', () => {
    $('doc-foreshadow-panel').classList.add('hidden');
    $('tb-foreshadow-btn').classList.remove('active');
  });

  // Status panel toggle
  $('tb-status-btn').addEventListener('click', () => {
    const panel = $('doc-status-panel');
    const btn = $('tb-status-btn');
    const hidden = panel.classList.toggle('hidden');
    btn.classList.toggle('active', !hidden);
    if (!hidden) renderStatusPanel();
  });
  $('doc-status-close-btn').addEventListener('click', () => {
    $('doc-status-panel').classList.add('hidden');
    $('tb-status-btn').classList.remove('active');
  });
  $('doc-status-add-btn').addEventListener('click', () => {
    const added = new Set(S.statusChars || []);
    const available = (S.characters || []).filter(c => !added.has(c.id));
    if (!available.length) return;
    const opts = available.map(c => `<option value="${c.id}">${escHtml(c.name || '이름 없음')}</option>`).join('');
    showModal('인물 추가', `<select id="status-char-pick" style="width:100%;font-size:13px;padding:6px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);color:var(--text)">${opts}</select>`, () => {
      const val = $('status-char-pick')?.value;
      if (!val) return;
      if (!S.statusChars) S.statusChars = [];
      if (!S.statusChars.includes(val)) {
        S.statusChars.push(val);
        _statusExpanded[val] = true;
        save(); renderStatusPanel();
      }
    });
  });

  // Modal events
  $('fs-modal-close').addEventListener('click', closeFsModal);
  $('fs-modal-cancel').addEventListener('click', closeFsModal);
  $('fs-modal-save').addEventListener('click', saveFsModal);
  $('fs-modal-overlay').addEventListener('click', e => { if (e.target === $('fs-modal-overlay')) closeFsModal(); });
  $('fs-modal-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveFsModal(); } });
  $('fs-modal-type-toggle').addEventListener('click', e => {
    const btn = e.target.closest('.fs-type-btn');
    if (btn && !btn.disabled) _setFsModalType(btn.dataset.type);
  });

  // Search + filter
  $('fs-search-input').addEventListener('input', renderForeshadowPanel);
  $('fs-filter-btn').addEventListener('click', () => {
    const states = ['', 'hint-only', 'resolved'];
    _fsFilterStatus = states[(states.indexOf(_fsFilterStatus) + 1) % states.length];
    $('fs-filter-btn').classList.toggle('active', _fsFilterStatus !== '');
    renderForeshadowPanel();
  });

  // Close payoff picker on outside click
  document.addEventListener('click', e => {
    if (!e.target.closest('#fs-payoff-picker') && !e.target.closest('.block-drag-handle')) {
      $('fs-payoff-picker')?.classList.add('hidden');
    }
  });

  // Block handle click → foreshadow dropdown
  let _handleClickBlock = null;
  const _handleMenu = $('block-handle-menu');

  function _closeHandleMenu() {
    _handleMenu.classList.add('hidden');
    _handleMenu.style.top = '';
    _handleMenu.style.bottom = '';
    _handleClickBlock = null;
  }

  $('doc-body').addEventListener('click', e => {
    const handle = e.target.closest('.block-drag-handle');
    if (!handle) return;
    e.stopPropagation();
    _handleClickBlock = handle.closest('.doc-block');
    if (!_handleClickBlock) return;
    const rect = handle.getBoundingClientRect();
    _handleMenu.style.left = (rect.right + 4) + 'px';
    _handleMenu.style.top = '';
    _handleMenu.style.bottom = '';
    _handleMenu.classList.remove('hidden');
    const menuH = _handleMenu.offsetHeight;
    if (rect.top + menuH > window.innerHeight - 8) {
      _handleMenu.style.top = '';
      _handleMenu.style.bottom = (window.innerHeight - rect.bottom) + 'px';
    } else {
      _handleMenu.style.top = rect.top + 'px';
    }
  });

  _handleMenu.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]');
    if (!btn || !_handleClickBlock) return;
    e.stopPropagation();
    const block = _handleClickBlock;
    _closeHandleMenu();
    if (btn.dataset.action === 'status') openStatusInsertModal(block);
    else if (btn.dataset.action === 'delete-block') {
      const body = $('doc-body');
      const bid = block.dataset.bid;
      // 1. 복선 데이터 정리 먼저 (block.remove() 전에)
      if (bid && S.foreshadow) {
        S.foreshadow.forEach(e => {
          e.hints = (e.hints || []).filter(h => h.bid !== bid);
          if (e.payoff?.bid === bid) e.payoff = null;
        });
        S.foreshadow = S.foreshadow.filter(e => (e.hints || []).length || e.payoff);
      }
      // 2. insertLog 정리
      if (bid) {
        (S.characters||[]).forEach(ch => {
          if (ch.insertLog) ch.insertLog = ch.insertLog.filter(l => l.bid !== bid);
        });
      }
      // 3. 에디터 내 bfn 칩 명시적 제거
      block.querySelectorAll('.bfn').forEach(el => el.remove());
      // 3. 패널 갱신 (block 아직 DOM에 있음)
      renderForeshadowPanel();
      // 4. 블록 삭제
      const blocks = body.querySelectorAll('.doc-block');
      if (blocks.length <= 1) {
        block.querySelector('.block-inner').innerHTML = '<br>';
      } else {
        const prev = block.previousElementSibling;
        const next = block.nextElementSibling;
        block.remove();
        const focusTarget = (prev || next)?.querySelector('.block-inner');
        if (focusTarget) {
          focusTarget.focus();
          const r = document.createRange(); r.selectNodeContents(focusTarget); r.collapse(false);
          const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        }
      }
      const doc = S.documents.find(d => d.id === ui.docId);
      if (doc) { doc.content = getBodyContent(); save(); }
    }
    else addForeshadowEntry(block, btn.dataset.action);
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#block-handle-menu') && !e.target.closest('.block-drag-handle')) _closeHandleMenu();
  });

  setupBlockDrag();
  setupNotesDrag($('doc-notes-list'));

  // Track active state on selection change
  document.addEventListener('selectionchange', updateToolbarState);
}

let _findMatches = [], _findIdx = 0;

const BLOCK_TAGS = new Set(['P','DIV','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE']);

function getBlock(node, root) {
  let el = node.nodeType === 3 ? node.parentElement : node;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    el = el.parentElement;
  }
  return root;
}

function getSelectedBlocks(range, root) {
  const start = getBlock(range.startContainer, root);
  const end = getBlock(range.endContainer, root);
  if (start === end) return [start];
  const blocks = [];
  let el = start;
  while (el && el !== end) { blocks.push(el); el = el.nextElementSibling; }
  blocks.push(end);
  return blocks;
}

function updateToolbarState() {
  if (ui.view !== 'document') return;
  ['bold','italic','underline','strikeThrough'].forEach(cmd => {
    const btn = document.querySelector(`.tb-btn[data-cmd="${cmd}"]`);
    if (btn) btn.classList.toggle('active', document.queryCommandState(cmd));
  });
  ['justifyLeft','justifyCenter','justifyRight','justifyFull'].forEach(cmd => {
    const btn = document.querySelector(`.tb-btn[data-cmd="${cmd}"]`);
    if (btn) btn.classList.toggle('active', document.queryCommandState(cmd));
  });
}

const DOC_BG_COLORS = ['#fbfaf8', '#fff'];
let _docBgIdx = 0;

function applyDocBg() {
  const color = DOC_BG_COLORS[_docBgIdx];
  const wrap = $('doc-body-wrap');
  if (wrap) wrap.style.background = color;
}

function updateDocBgBtn() {
  const btn = $('doc-bg-toggle-btn');
  if (!btn) return;
  const next = DOC_BG_COLORS[(_docBgIdx + 1) % DOC_BG_COLORS.length];
  btn.style.background = next;
}

function initToolbarExpand() {
  const btn = $('tb-expand-btn');
  const row2 = $('tb-row-2');
  const icon = $('tb-expand-icon');
  if (!btn || !row2) return;
  const poly = icon.querySelector('polyline');
  let open = localStorage.getItem('tb-expanded') === '1';
  const apply = () => {
    row2.classList.toggle('hidden', !open);
    btn.classList.toggle('active', open);
    poly.setAttribute('points', open ? '1,5 5,1 9,5' : '1,1 5,5 9,1');
  };
  apply();
  btn.addEventListener('click', () => { open = !open; localStorage.setItem('tb-expanded', open ? '1' : '0'); apply(); });
}

function initDocBgToggle() {
  const saved = localStorage.getItem('doc-bg-idx');
  _docBgIdx = saved ? +saved : 0;
  applyDocBg();
  updateDocBgBtn();
  $('doc-bg-toggle-btn').addEventListener('click', () => {
    _docBgIdx = (_docBgIdx + 1) % DOC_BG_COLORS.length;
    localStorage.setItem('doc-bg-idx', _docBgIdx);
    applyDocBg();
    updateDocBgBtn();
  });
}

function updateWordCount() {
  const body = $('doc-body');
  const wc = $('tb-wc');
  if (!body || !wc) return;
  const inners = body.querySelectorAll('.block-inner');
  const text = inners.length ? [...inners].map(el => el.textContent || '').join('') : (body.textContent || '');
  const noSpace = text.replace(/\s/g, '').length;
  const withSpace = text.length;
  wc.textContent = `${noSpace.toLocaleString('ko')} / ${withSpace.toLocaleString('ko')} 자`;
}

function toggleFindBar() {
  const bar = $('doc-find-bar');
  if (bar.classList.contains('hidden')) {
    bar.classList.remove('hidden');
    $('doc-find-input').focus();
    $('doc-find-input').select();
    runFind();
  } else {
    closeFindBar();
  }
}

function closeFindBar() {
  $('doc-find-bar').classList.add('hidden');
  clearFindHighlights();
  _findMatches = []; _findIdx = 0;
  $('doc-find-count').textContent = '';
}

function clearFindHighlights() {
  const body = $('doc-body');
  body.querySelectorAll('.search-highlight').forEach(el => {
    el.replaceWith(...el.childNodes);
  });
  body.normalize();
}

function runFind() {
  clearFindHighlights();
  _findMatches = []; _findIdx = 0;
  const q = $('doc-find-input').value;
  if (!q) { $('doc-find-count').textContent = ''; return; }

  const body = $('doc-body');
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  const lq = q.toLowerCase();
  nodes.forEach(node => {
    const text = node.textContent;
    const ltext = text.toLowerCase();
    let idx = 0, found;
    const parts = [];
    while ((found = ltext.indexOf(lq, idx)) !== -1) {
      if (found > idx) parts.push(document.createTextNode(text.slice(idx, found)));
      const mark = document.createElement('span');
      mark.className = 'search-highlight';
      mark.textContent = text.slice(found, found + q.length);
      parts.push(mark);
      _findMatches.push(mark);
      idx = found + q.length;
    }
    if (parts.length > 0) {
      if (idx < text.length) parts.push(document.createTextNode(text.slice(idx)));
      node.replaceWith(...parts);
    }
  });

  updateFindCount();
  if (_findMatches.length > 0) highlightCurrent();
}

function highlightCurrent() {
  _findMatches.forEach((m, i) => m.classList.toggle('current', i === _findIdx));
  if (_findMatches[_findIdx]) _findMatches[_findIdx].scrollIntoView({ block: 'center' });
}

function stepFind(dir) {
  if (!_findMatches.length) return;
  _findIdx = (_findIdx + dir + _findMatches.length) % _findMatches.length;
  highlightCurrent();
  updateFindCount();
}

function updateFindCount() {
  const el = $('doc-find-count');
  if (!el) return;
  el.textContent = _findMatches.length ? `${_findIdx + 1} / ${_findMatches.length}` : '없음';
}

// ---- Novel Management ----

const NOVEL_STATUSES = ['연재중', '기획중', '연중', '완결'];
const NOVEL_STATUS_COLOR = { '연재중': '#2383e2', '기획중': '#f59e0b', '연중': '#9b9a97', '완결': '#16a34a' };

function getRegistry() { return JSON.parse(localStorage.getItem('novels-registry') || '[]'); }
function setRegistry(list) { localStorage.setItem('novels-registry', JSON.stringify(list)); }

const STATUS_ORDER = { '연재중': 0, '기획중': 1, '연중': 2, '완결': 3 };

function sortedNovels(list) {
  if (!ui.novelSort) return list;
  const copy = [...list];
  if (ui.novelSort === 'name') {
    copy.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  } else if (ui.novelSort === 'status') {
    copy.sort((a, b) => {
      const sd = (STATUS_ORDER[a.status ?? '기획중'] ?? 9) - (STATUS_ORDER[b.status ?? '기획중'] ?? 9);
      return sd !== 0 ? sd : a.name.localeCompare(b.name, 'ko');
    });
  }
  return copy;
}

function renderNovels() {
  const container = $('novels-list');
  container.innerHTML = '';

  // Update filter button state
  const filterBtn = $('novels-filter-btn');
  const filterLabel = $('novels-filter-label');
  const labelMap = { '': '정렬', name: '이름순', status: '상태순' };
  filterLabel.textContent = labelMap[ui.novelSort] || '정렬';
  filterBtn.classList.toggle('novels-filter-active', !!ui.novelSort);
  document.querySelectorAll('.novels-filter-opt').forEach(el => {
    el.classList.toggle('active', el.dataset.sort === ui.novelSort);
  });

  const rawList = getRegistry();
  const list = sortedNovels(rawList);
  const pinned = list.filter(n => n.pinned);
  const rest = list.filter(n => !n.pinned);

  function makeCard(novel) {
    const card = document.createElement('div');
    card.className = 'novel-card' + (novel.id === ui.novelId ? ' novel-card-current' : '') + (novel.hidden ? ' novel-card-hidden' : '');
    card.dataset.novelId = novel.id;

    // Pin button
    const pinBtn = document.createElement('button');
    pinBtn.className = 'novel-card-pin' + (novel.pinned ? ' pinned' : '');
    pinBtn.title = novel.pinned ? '고정 해제' : '최우선 고정';
    pinBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="${novel.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 1.5 L14.5 6.5 L10 8 L8 14 L6 9 L1.5 7 L7.5 5 Z"/><line x1="1.5" y1="14.5" x2="5.5" y2="10.5"/></svg>`;
    pinBtn.addEventListener('click', () => {
      novel.pinned = !novel.pinned;
      setRegistry(list);
      renderNovels();
    });

    // Name
    const nameEl = document.createElement('div');
    nameEl.className = 'novel-card-name';
    nameEl.textContent = novel.name;
    nameEl.addEventListener('click', () => switchNovel(novel.id));

    // Status badge
    const statusBtn = document.createElement('button');
    statusBtn.className = 'novel-card-status';
    statusBtn.style.color = NOVEL_STATUS_COLOR[novel.status] || '#9b9a97';
    statusBtn.textContent = novel.status || '기획중';
    statusBtn.title = '클릭하여 상태 변경';
    statusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelector('.novel-status-dropdown')?.remove();
      const dd = document.createElement('div');
      dd.className = 'novel-status-dropdown';
      NOVEL_STATUSES.forEach(s => {
        const opt = document.createElement('button');
        opt.textContent = s;
        opt.style.color = NOVEL_STATUS_COLOR[s];
        opt.addEventListener('click', (ev) => {
          ev.stopPropagation();
          novel.status = s;
          setRegistry(list);
          renderNovels();
          dd.remove();
        });
        dd.appendChild(opt);
      });
      const rect = statusBtn.getBoundingClientRect();
      dd.style.top = (rect.bottom + window.scrollY) + 'px';
      dd.style.left = rect.left + 'px';
      document.body.appendChild(dd);
      const close = (ev) => { if (!dd.contains(ev.target)) { dd.remove(); document.removeEventListener('click', close); } };
      setTimeout(() => document.addEventListener('click', close), 0);
    });

    // Actions
    const eyeBtn = document.createElement('button');
    eyeBtn.className = 'novel-card-btn';
    eyeBtn.title = novel.hidden ? '드롭다운에 보이기' : '드롭다운에서 숨기기';
    eyeBtn.innerHTML = novel.hidden
      ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 8c1.5-3.5 4-5 7-5s5.5 1.5 7 5c-1.5 3.5-4 5-7 5s-5.5-1.5-7-5z"/><circle cx="8" cy="8" r="2.5"/><line x1="2" y1="2" x2="14" y2="14"/></svg>`
      : `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 8c1.5-3.5 4-5 7-5s5.5 1.5 7 5c-1.5 3.5-4 5-7 5s-5.5-1.5-7-5z"/><circle cx="8" cy="8" r="2.5"/></svg>`;
    eyeBtn.addEventListener('click', () => { toggleNovelVisibility(novel.id); renderNovels(); });

    const renameBtn = document.createElement('button');
    renameBtn.className = 'novel-card-btn';
    renameBtn.title = '이름 수정';
    renameBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg>`;
    renameBtn.addEventListener('click', () => renameNovel(novel.id));

    const delBtn = document.createElement('button');
    delBtn.className = 'novel-card-btn';
    delBtn.title = '삭제';
    delBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3,4 13,4"/><path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="M6 7v5M10 7v5"/><rect x="3" y="4" width="10" height="10" rx="1"/></svg>`;
    delBtn.addEventListener('click', () => deleteNovel(novel.id));

    card.appendChild(pinBtn);
    card.appendChild(nameEl);
    card.appendChild(statusBtn);
    card.appendChild(eyeBtn);
    card.appendChild(renameBtn);
    card.appendChild(delBtn);
    return card;
  }

  if (pinned.length) {
    const pinnedSection = document.createElement('div');
    pinnedSection.className = 'novels-section';
    const pinnedLabel = document.createElement('div');
    pinnedLabel.className = 'novels-section-label';
    pinnedLabel.textContent = '최우선';
    pinnedSection.appendChild(pinnedLabel);
    pinned.forEach(n => pinnedSection.appendChild(makeCard(n)));
    container.appendChild(pinnedSection);
  }

  const mainSection = document.createElement('div');
  mainSection.className = 'novels-section';
  if (pinned.length) {
    const label = document.createElement('div');
    label.className = 'novels-section-label';
    label.textContent = '전체';
    mainSection.appendChild(label);
  }
  const sortableWrap = document.createElement('div');
  sortableWrap.id = 'novels-sortable';
  rest.forEach(n => sortableWrap.appendChild(makeCard(n)));
  mainSection.appendChild(sortableWrap);
  container.appendChild(mainSection);

  if (!ui.novelSort) {
    Sortable.create(sortableWrap, {
      animation: 150,
      ghostClass: 'sortable-ghost',
      onEnd() {
        const ids = [...sortableWrap.querySelectorAll('.novel-card')].map(el => el.dataset.novelId);
        const rawRestIds = rawList.filter(n => !n.pinned).map(n => n.id);
        const reordered = ids.map(id => rawList.find(n => n.id === id)).filter(Boolean);
        const newList = [...rawList.filter(n => n.pinned), ...reordered];
        setRegistry(newList);
      }
    });
  }
}

function renderNovelDropdown() {
  const menu = $('novel-dropdown-menu');
  const raw = sortedNovels(getRegistry());
  const list = [...raw.filter(n => n.pinned && !n.hidden), ...raw.filter(n => !n.pinned && !n.hidden)];
  menu.innerHTML = '';
  list.forEach(novel => {
    const btn = document.createElement('button');
    btn.className = 'novel-item-name' + (novel.id === ui.novelId ? ' novel-item-name-active' : '');
    btn.textContent = novel.name;
    btn.addEventListener('click', () => {
      if (novel.id !== ui.novelId) switchNovel(novel.id);
      else menu.classList.add('hidden');
    });
    menu.appendChild(btn);
  });
}

function switchNovel(id) {
  save();
  localStorage.setItem('current-novel-id', id);
  ui.novelId = id;
  ui.plotId = null; ui.sceneId = null; ui.docId = null; ui.charId = null;
  load();
  renderAll();
  $('novel-dropdown-menu').classList.add('hidden');
}

function createNovel() {
  showModal('새 소설 추가', `
    <div class="form-group">
      <label class="form-label">소설 이름</label>
      <input id="m-novel-new" class="form-input" type="text" placeholder="소설 이름">
    </div>
  `, () => {
    const name = $('m-novel-new').value.trim();
    if (!name) return;
    const id = uid();
    const list = getRegistry();
    list.push({ id, name });
    localStorage.setItem('novels-registry', JSON.stringify(list));
    const newState = DEFAULT_STATE();
    newState.project.title = name;
    newState.project.phrase = S.project.phrase || '';
    localStorage.setItem('novel-data-' + id, JSON.stringify(newState));
    switchNovel(id);
  });
  setTimeout(() => $('m-novel-new')?.focus(), 60);
}

function toggleNovelVisibility(id) {
  const list = getRegistry();
  const novel = list.find(n => n.id === id);
  if (!novel) return;
  novel.hidden = !novel.hidden;
  setRegistry(list);
}

function deleteNovel(id) {
  const list = getRegistry();
  if (list.length <= 1) { alert('마지막 소설은 삭제할 수 없습니다.'); return; }
  showConfirm('이 소설을 삭제하시겠습니까? 되돌릴 수 없습니다.', () => {
    const newList = list.filter(n => n.id !== id);
    localStorage.setItem('novels-registry', JSON.stringify(newList));
    localStorage.removeItem('novel-data-' + id);
    if (ui.novelId === id) switchNovel(newList[0].id);
    else { $('novel-dropdown-menu').classList.add('hidden'); renderNovelDropdown(); }
  }, '삭제');
}

function renameNovel(id) {
  const list = getRegistry();
  const novel = list.find(n => n.id === id);
  if (!novel) return;
  showModal('소설 이름 수정', `
    <div class="form-group">
      <label class="form-label">소설 이름</label>
      <input id="m-novel-rename" class="form-input" type="text" value="${escAttr(novel.name)}">
    </div>
  `, () => {
    const name = $('m-novel-rename').value.trim();
    if (!name) return;
    novel.name = name;
    setRegistry(list);
    if (id === ui.novelId) {
      S.project.title = name;
      save();
      renderProjectMeta();
    }
    if (ui.view === 'novels') renderNovels();
  });
  setTimeout(() => { const el = $('m-novel-rename'); if (el) { el.focus(); el.select(); } }, 60);
}

// ---- Auto-save: project meta ----

function setupProjectAutoSave() {
  $('plot-subtitle').addEventListener('input', () => {
    S.project.subtitle = $('plot-subtitle').textContent.trim();
    save();
  });

  // Novel dropdown
  $('novel-dropdown-btn').addEventListener('click', e => {
    const menu = $('novel-dropdown-menu');
    if (menu.classList.contains('hidden')) {
      renderNovelDropdown();
      menu.style.cssText = '';
      menu.classList.remove('hidden');
    } else {
      menu.classList.add('hidden');
    }
    e.stopPropagation();
  });

  // Collapsed-mode book icon → dropdown to the right
  $('novel-icon-btn').addEventListener('click', e => {
    const menu = $('novel-dropdown-menu');
    if (menu.classList.contains('hidden')) {
      renderNovelDropdown();
      const rect = $('novel-icon-btn').getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.left = (rect.right + 4) + 'px';
      menu.style.top = rect.top + 'px';
      menu.style.right = 'auto';
      menu.style.width = '200px';
      menu.classList.remove('hidden');
    } else {
      menu.classList.add('hidden');
    }
    e.stopPropagation();
  });

  // Collapsed-mode magnifier icon → open search palette
  $('search-icon-btn').addEventListener('click', () => {
    if (_openPalette) _openPalette();
  });

  // Collapsed-mode doc icon → add document modal with folder selection
  $('doc-icon-btn').addEventListener('click', () => showAddDocModalFull());

  document.addEventListener('click', e => {
    if (!$('novel-dropdown-menu').classList.contains('hidden') &&
        !e.target.closest('#novel-dropdown-btn') &&
        !e.target.closest('#novel-icon-btn') &&
        !e.target.closest('#novel-dropdown-menu')) {
      $('novel-dropdown-menu').classList.add('hidden');
    }
  });
}

// ---- Search ----

function setupSearch() {
  const triggerInput = $('search-input');
  const clearBtn = $('search-clear-btn');
  const paletteInput = $('search-palette-input');
  const paletteClearBtn = $('palette-clear-btn');
  const resultsEl = $('search-results');
  const backdrop = $('search-backdrop');
  const body = $('search-results-body');
  let activeIdx = -1;
  let _hits = [];

  function highlight(text, q) {
    const safe = escHtml(text);
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return safe.replace(re, m => `<mark>${m}</mark>`);
  }

  function stripTags(html) {
    return html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function snippet(text, q) {
    if (!text) return '';
    const plain = stripTags(text);
    const idx = plain.toLowerCase().indexOf(q);
    if (idx === -1) return '';
    const start = Math.max(0, idx - 30);
    const raw = (start > 0 ? '…' : '') + plain.slice(start, idx + q.length + 60);
    return highlight(raw, q);
  }

  function openPalette() {
    resultsEl.classList.remove('hidden');
    backdrop.classList.remove('hidden');
    paletteInput.value = triggerInput.value;
    paletteInput.focus();
    runSearch(paletteInput.value);
  }
  _openPalette = openPalette;

  function closePalette() {
    resultsEl.classList.add('hidden');
    backdrop.classList.add('hidden');
    triggerInput.value = '';
    paletteInput.value = '';
    activeIdx = -1;
    clearBtn.classList.add('hidden');
    paletteClearBtn.classList.add('hidden');
  }

  function openHit(hit) {
    if (!hit) return;
    if (hit.kind === 'scene') {
      switchView('plot');
      setTimeout(() => openDetail(hit.id), 60);
    } else if (hit.kind === 'doc') {
      openDoc(hit.id);
    } else if (hit.kind === 'char') {
      openCharDetail(hit.id);
    } else if (hit.kind === 'memo') {
      switchView('memo');
      setTimeout(() => { openMemo(hit.id); }, 60);
    }
    closePalette();
  }

  function setActive(idx) {
    activeIdx = idx;
    body.querySelectorAll('.search-result-item').forEach((el, i) => {
      el.classList.toggle('active', i === idx);
    });
    const active = body.querySelector('.search-result-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function runSearch(val) {
    const q = val.trim().toLowerCase();
    activeIdx = -1;
    if (!q) { body.innerHTML = ''; return; }

    const strip = html => html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
    const docs = S.documents.filter(d => (d.title + strip(d.content || '')).toLowerCase().includes(q))
      .map(d => {
        const folder = S.folders.find(f => f.id === d.folderId);
        const parts = [folder?.name, d.title || '제목 없음'].filter(Boolean);
        return { kind: 'doc', id: d.id, title: d.title || '제목 없음',
          path: parts.join(' > '), snip: snippet(d.content || '', q) };
      });

    const chars = S.characters.filter(c => (c.name + (c.shortDesc || '') + (c.notes || '')).toLowerCase().includes(q))
      .map(c => ({ kind: 'char', id: c.id, title: c.name,
        path: c.tags ? c.tags.join(', ') : '', snip: snippet(c.shortDesc || c.notes || '', q) }));

    const scenes = S.scenes.filter(s => (s.title + (s.content || '')).toLowerCase().includes(q))
      .map(s => {
        const stage = S.stages.find(x => x.id === s.stageId);
        const act = stage ? S.acts.find(a => a.id === stage.actId) : null;
        const plot = act ? S.plots.find(p => p.id === act.plotId) : null;
        const siblings = S.scenes.filter(x => x.stageId === s.stageId).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const num = siblings.findIndex(x => x.id === s.id) + 1;
        const parts = [plot?.name, act?.name, stage?.name, `${num}.${s.title || '제목 없음'}`].filter(Boolean);
        return { kind: 'scene', id: s.id, title: s.title || '제목 없음',
          path: parts.join(' > '), snip: snippet(s.content || '', q) };
      });

    const memos = GM.filter(m => (m.content || '').toLowerCase().includes(q))
      .map(m => {
        const tab = GMTabs.find(t => t.id === m.tabId);
        return { kind: 'memo', id: m.id, title: getMemoTitle(m) || '메모',
          path: tab ? tab.name : '', snip: snippet(m.content || '', q) };
      });

    _hits = [...docs, ...chars, ...scenes, ...memos];

    if (_hits.length === 0) {
      body.innerHTML = '<div class="search-empty">결과 없음</div>';
      return;
    }

    const iconDoc = `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="1" width="10" height="12" rx="1"/><line x1="4" y1="4" x2="10" y2="4"/><line x1="4" y1="7" x2="10" y2="7"/><line x1="4" y1="10" x2="8" y2="10"/></svg>`;
    const iconChar = `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="5" r="3"/><path d="M2 13c0-2.76 2.24-5 5-5s5 2.24 5 5"/></svg>`;
    const iconScene = `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="1" width="5" height="5" rx="0.5"/><rect x="8" y="1" width="5" height="5" rx="0.5"/><rect x="1" y="8" width="5" height="5" rx="0.5"/><rect x="8" y="8" width="5" height="5" rx="0.5"/></svg>`;
    const iconMemo = `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 2h7l3 3v7H2V2z"/><path d="M9 2v3h3"/><line x1="4" y1="7" x2="9" y2="7"/><line x1="4" y1="10" x2="7" y2="10"/></svg>`;

    const sections = [
      { label: '문서', icon: iconDoc, items: docs },
      { label: '인물', icon: iconChar, items: chars },
      { label: '플롯', icon: iconScene, items: scenes },
      { label: '메모', icon: iconMemo, items: memos },
    ].filter(s => s.items.length > 0);

    let itemIdx = 0;
    body.innerHTML = sections.map(sec => `
      <div class="search-category">${sec.label} <span class="search-category-count">${sec.items.length}건</span></div>
      ${sec.items.map(h => `
        <div class="search-result-item" data-idx="${itemIdx++}" data-kind="${h.kind}" data-id="${h.id}">
          <div class="search-result-icon">${sec.icon}</div>
          <div class="search-result-body">
            <div class="search-result-title">${highlight(h.title, q)}</div>
            ${h.path ? `<div class="search-result-path">${escHtml(h.path)}</div>` : ''}
            ${h.snip ? `<div class="search-result-snippet">${h.snip}</div>` : ''}
          </div>
        </div>
      `).join('')}
    `).join('');

    body.querySelectorAll('.search-result-item').forEach(el => {
      el.addEventListener('click', () => openHit(_hits[+el.dataset.idx]));
      el.addEventListener('mouseenter', () => setActive(+el.dataset.idx));
    });
  }

  triggerInput.addEventListener('input', () => {
    clearBtn.classList.toggle('hidden', !triggerInput.value);
  });
  triggerInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); openPalette(); }
    if (e.key === 'Escape') { triggerInput.blur(); }
  });
  clearBtn.addEventListener('click', () => {
    triggerInput.value = '';
    clearBtn.classList.add('hidden');
    triggerInput.focus();
  });

  paletteInput.addEventListener('input', () => {
    runSearch(paletteInput.value);
    paletteClearBtn.classList.toggle('hidden', !paletteInput.value);
  });
  paletteClearBtn.addEventListener('click', () => {
    paletteInput.value = '';
    paletteClearBtn.classList.add('hidden');
    runSearch('');
    paletteInput.focus();
  });

  paletteInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closePalette(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(activeIdx + 1, _hits.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(activeIdx - 1, 0)); }
    if (e.key === 'Enter') { openHit(_hits[activeIdx]); }
  });

  backdrop.addEventListener('click', closePalette);
}

// ---- Modals ----

let onConfirmCb = null;

function showToast(msg, duration = 1800) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 400);
  }, duration);
}

function showModal(title, bodyHtml, onConfirm) {
  $('modal-title').textContent = title;
  $('modal-body').innerHTML = bodyHtml;
  $('modal-confirm').textContent = '확인';
  $('modal-confirm').style.display = '';
  $('modal-cancel').textContent = '취소';
  $('modal-cancel').onclick = null;
  $('modal-cancel').style.display = '';
  document.querySelector('.modal-footer').style.display = '';
  onConfirmCb = onConfirm;
  $('modal-overlay').classList.remove('hidden');
  // Remove any leftover delete button from previous modal
  const existingDel = $('modal-footer-delete');
  if (existingDel) existingDel.remove();
}

function hideModal() {
  $('modal-overlay').classList.add('hidden');
  $('modal-body').innerHTML = '';
  $('modal-confirm').style.display = '';
  $('modal-cancel').style.display = '';
  document.querySelector('.modal-footer').style.display = '';
  onConfirmCb = null;
  const existingDel = $('modal-footer-delete');
  if (existingDel) existingDel.remove();
}

function showConfirm(message, onYes, confirmText = '확인') {
  showModal('확인', `<p style="font-size:14px;color:var(--text);line-height:1.6;margin:0">${escHtml(message).replace(/\n/g, '<br>')}</p>`, onYes);
  $('modal-confirm').textContent = confirmText;
}

function setupModalEvents() {
  $('modal-close').addEventListener('click', hideModal);
  $('modal-cancel').addEventListener('click', hideModal);
  $('modal-overlay').addEventListener('click', e => {
    if (e.target === $('modal-overlay')) hideModal();
  });
  $('modal-confirm').addEventListener('click', () => {
    if (onConfirmCb) onConfirmCb();
    hideModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('modal-overlay').classList.contains('hidden')) hideModal();
  });
}

// Scene modal
function showAddSceneModal(stageId) {
  showModal('장면 추가', `
    <div class="form-group">
      <label class="form-label">제목</label>
      <input id="m-scene-title" class="form-input" type="text" placeholder="장면 제목">
    </div>
    <div class="form-group">
      <label class="form-label">내용</label>
      <textarea id="m-scene-content" class="form-textarea" placeholder="장면 내용..."></textarea>
    </div>
  `, () => {
    const title = ($('m-scene-title').value.trim()) || '새 장면';
    const content = $('m-scene-content').value.trim();
    const order = S.scenes.filter(s => s.stageId === stageId).length;
    S.scenes.push({ id: uid(), title, content, stageId, characterIds: [], docId: null, order });
    save();
    renderBoard();
  });
  setTimeout(() => $('m-scene-title')?.focus(), 60);
}

// Stage modals
function showAddStageModal(actId = null) {
  showModal('단계 추가 (중분류)', `
    <div class="form-group">
      <label class="form-label">단계 이름</label>
      <input id="m-stage-name" class="form-input" type="text" placeholder="예: 발단, 전개, 절정...">
    </div>
  `, () => {
    const name = $('m-stage-name').value.trim();
    if (!name) return;
    S.stages.push({ id: uid(), name, actId });
    save();
    renderBoard();
  });
  setTimeout(() => $('m-stage-name')?.focus(), 60);
}

function showAddActModal() {
  showModal('대분류 추가', `
    <div class="form-group">
      <label class="form-label">대분류 이름</label>
      <input id="m-act-name" class="form-input" type="text" placeholder="예: 1부, 2부, 프롤로그...">
    </div>
    <div class="form-group">
      <label class="form-label">설명 (선택)</label>
      <textarea id="m-act-desc" class="form-input" rows="2" placeholder="대분류 설명..."></textarea>
    </div>
  `, () => {
    const name = $('m-act-name').value.trim();
    if (!name) return;
    S.acts.push({ id: uid(), name, description: $('m-act-desc')?.value.trim() || '', plotId: ui.plotId });
    save();
    renderBoard();
  });
  setTimeout(() => $('m-act-name')?.focus(), 60);
}

function showRenameActModal(actId) {
  const act = S.acts.find(a => a.id === actId);
  if (!act) return;
  showModal('대분류 수정', `
    <div class="form-group">
      <label class="form-label">대분류 이름</label>
      <input id="m-act-name" class="form-input" type="text" value="${escAttr(act.name)}">
    </div>
    <div class="form-group">
      <label class="form-label">설명 (선택)</label>
      <textarea id="m-act-desc" class="form-input" rows="2" placeholder="대분류 설명...">${escHtml(act.description || '')}</textarea>
    </div>
  `, () => {
    const name = $('m-act-name').value.trim();
    if (!name) return;
    act.name = name;
    act.description = $('m-act-desc').value.trim();
    save();
    renderBoard();
  });
  setTimeout(() => { const el = $('m-act-name'); if (el) { el.focus(); el.select(); } }, 60);
}

function deleteAct(actId) {
  const act = S.acts.find(a => a.id === actId);
  if (!act) return;
  showConfirm(`"${act.name}" 대분류를 삭제할까요?\n포함된 단계와 장면도 모두 삭제됩니다.`, () => {
    const stageIds = S.stages.filter(s => s.actId === actId).map(s => s.id);
    S.stages = S.stages.filter(s => s.actId !== actId);
    S.scenes = S.scenes.filter(s => !stageIds.includes(s.stageId));
    S.acts = S.acts.filter(a => a.id !== actId);
    if (ui.sceneId && !S.scenes.find(s => s.id === ui.sceneId)) closeDetail();
    save();
    renderBoard();
  }, '삭제');
}

function showRenameStageModal(stageId) {
  const stage = S.stages.find(s => s.id === stageId);
  if (!stage) return;
  showModal('단계 이름 변경', `
    <div class="form-group">
      <label class="form-label">단계 이름</label>
      <input id="m-stage-name" class="form-input" type="text" value="${escAttr(stage.name)}">
    </div>
  `, () => {
    const name = $('m-stage-name').value.trim();
    if (!name) return;
    stage.name = name;
    save();
    renderBoard();
    if (ui.sceneId) openDetail(ui.sceneId);
  });
  setTimeout(() => { const el = $('m-stage-name'); if (el) { el.focus(); el.select(); } }, 60);
}

function deleteStage(stageId) {
  const stage = S.stages.find(s => s.id === stageId);
  if (!stage) return;
  showConfirm(`"${stage.name}" 단계를 삭제할까요?\n이 단계의 장면도 모두 삭제됩니다.`, () => {
    S.stages = S.stages.filter(s => s.id !== stageId);
    S.scenes = S.scenes.filter(s => s.stageId !== stageId);
    if (ui.sceneId && !S.scenes.find(s => s.id === ui.sceneId)) closeDetail();
    save();
    renderBoard();
  }, '삭제');
}

// Character modals
function avatarHtml(char, extraClass = '', title = '') {
  const cls = `avatar${extraClass ? ' ' + extraClass : ''}`;
  const tip = title ? ` title="${escHtml(title)}"` : '';
  if (char.photo) {
    return `<div class="${cls}"${tip} style="background-image:url(${char.photo});background-size:cover;background-position:center"></div>`;
  }
  return `<div class="${cls}"${tip} style="background:${char.color}">${escHtml(char.name[0] || '?')}</div>`;
}

function colorPickerHtml(selectedColor) {
  return COLORS.map(c =>
    `<div class="color-swatch${(selectedColor || COLORS[0]) === c ? ' selected' : ''}" data-color="${c}" style="background:${c}"></div>`
  ).join('');
}

function activateColorPicker() {
  document.querySelectorAll('.color-swatch').forEach(el => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.color-swatch').forEach(e => e.classList.remove('selected'));
      el.classList.add('selected');
    });
  });
}

function getSelectedColor() {
  return document.querySelector('.color-swatch.selected')?.dataset.color || COLORS[0];
}

function showAddCharModal(groupId = null) {
  _charPhotoData = null;
  showModal('등장인물 추가', `
    <div class="form-group">
      <label class="form-label">이름</label>
      <input id="m-char-name" class="form-input" type="text" placeholder="등장인물 이름">
    </div>
    <div class="form-group">
      <label class="form-label">색상 / 사진</label>
      <div class="color-picker">
        ${colorPickerHtml(null)}
        <label id="m-char-photo-btn" class="char-photo-btn" title="사진 첨부">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 12a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1H4l1.5-2h5L12 5h1.5a1 1 0 0 1 1 1z"/><circle cx="8" cy="8.5" r="2"/></svg>
          <input type="file" accept="image/*" id="m-char-photo-input" style="display:none">
        </label>
      </div>
    </div>
  `, () => {
    const name = $('m-char-name').value.trim();
    if (!name) return;
    const newChar = {
      id: uid(), name, color: getSelectedColor(),
      groupId: groupId,
      photo: _charPhotoData || null,
      description: '', notes: '', tags: [], attributes: [], relationships: [],
      sections: [
        { id: uid(), title: '개요', content: '' },
        { id: uid(), title: '비밀', content: '' },
      ],
    };
    S.characters.push(newChar);
    save();
    openCharDetail(newChar.id);
  });
  setTimeout(() => {
    $('m-char-name')?.focus();
    activateColorPicker();
    const input = $('m-char-photo-input');
    const btn = $('m-char-photo-btn');
    input?.addEventListener('change', () => {
      const file = input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = e => {
        _charPhotoData = e.target.result;
        btn.style.backgroundImage = `url(${_charPhotoData})`;
        btn.classList.add('has-photo');
        btn.querySelector('svg').style.display = 'none';
      };
      reader.readAsDataURL(file);
    });
  }, 60);
}

function showCharPhotoModal(charId) {
  const char = S.characters.find(c => c.id === charId);
  if (!char?.photo) return;
  const overlay = document.createElement('div');
  overlay.className = 'char-photo-modal-overlay';
  const modal = document.createElement('div');
  modal.className = 'char-photo-modal';
  const pencilSvg = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 2l3 3-9 9H2v-3L11 2z"/></svg>`;
  const header = document.createElement('div');
  header.className = 'char-photo-modal-header';
  header.innerHTML = `
    <button class="char-photo-modal-btn" id="cpm-edit" title="사진 변경">${pencilSvg}</button>
    <button class="char-photo-modal-btn" id="cpm-close" title="닫기">×</button>
  `;
  const img = document.createElement('img');
  img.className = 'char-photo-modal-img';
  img.src = char.photo;
  modal.appendChild(header);
  modal.appendChild(img);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  header.querySelector('#cpm-close').addEventListener('click', close);
  header.querySelector('#cpm-edit').addEventListener('click', () => { close(); showChangeColorModal(charId); });
}

function showChangeColorModal(charId) {
  const char = S.characters.find(c => c.id === charId);
  if (!char) return;
  _charPhotoData = undefined; // undefined = no change, null = remove, string = new photo
  const hasPhoto = !!char.photo;
  showModal('아바타 수정', `
    <div class="form-group">
      <label class="form-label">사진</label>
      <div style="display:flex;align-items:center;gap:10px">
        <label id="m-char-photo-btn" class="char-photo-btn${hasPhoto ? ' has-photo' : ''}"
          style="${hasPhoto ? `background-image:url(${char.photo});background-size:cover;background-position:center` : 'background:#1a1a1a'}"
          title="사진 첨부">
          <svg id="m-photo-cam-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="white" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="${hasPhoto ? 'display:none' : ''}"><path d="M14.5 12a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1H4l1.5-2h5L12 5h1.5a1 1 0 0 1 1 1z"/><circle cx="8" cy="8.5" r="2"/></svg>
          <input type="file" accept="image/*" id="m-char-photo-input" style="display:none">
        </label>
        ${hasPhoto ? `<button id="m-char-photo-remove" class="btn-secondary" style="font-size:12px;padding:4px 10px">사진 제거</button>` : ''}
      </div>
    </div>
    <div class="form-group">
      <label class="form-label">색상</label>
      <div class="color-picker">${colorPickerHtml(char.color)}</div>
    </div>
  `, () => {
    if (_charPhotoData === null) char.photo = null;
    else if (typeof _charPhotoData === 'string') char.photo = _charPhotoData;
    if (!char.photo) char.color = getSelectedColor();
    save();
    renderCharDetail(charId);
    renderBoard();
    if (ui.sceneId) openDetail(ui.sceneId);
  });
  setTimeout(() => {
    activateColorPicker();
    const input = $('m-char-photo-input');
    const btn = $('m-char-photo-btn');
    const camIcon = $('m-photo-cam-icon');
    input?.addEventListener('change', () => {
      const file = input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = e => {
        _charPhotoData = e.target.result;
        btn.style.backgroundImage = `url(${_charPhotoData})`;
        btn.style.backgroundSize = 'cover';
        btn.style.backgroundPosition = 'center';
        btn.classList.add('has-photo');
        if (camIcon) camIcon.style.display = 'none';
      };
      reader.readAsDataURL(file);
    });
    $('m-char-photo-remove')?.addEventListener('click', e => {
      e.preventDefault();
      _charPhotoData = null;
      btn.style.backgroundImage = '';
      btn.style.background = '#1a1a1a';
      btn.classList.remove('has-photo');
      if (camIcon) camIcon.style.display = '';
      $('m-char-photo-remove').remove();
    });
  }, 60);
}

// Folder modals
function showAddDocModalFull() {
  if (!S.folders.length) { alert('폴더를 먼저 추가하세요.'); return; }
  const folderOpts = S.folders.map(f =>
    `<option value="${escAttr(f.id)}">${escHtml(f.name)}</option>`
  ).join('');
  showModal('문서 추가', `
    <div class="form-group">
      <label class="form-label">폴더</label>
      <select id="m-folder-sel" class="form-select">${folderOpts}</select>
    </div>
    <div class="form-group">
      <label class="form-label">제목</label>
      <input id="m-doc-title-new" class="form-input" type="text" placeholder="문서 제목">
    </div>
  `, () => {
    const folderId = $('m-folder-sel')?.value;
    if (!folderId) return;
    const title = $('m-doc-title-new').value.trim() || '새 문서';
    const doc = { id: uid(), title, content: '', folderId };
    S.documents.push(doc);
    save();
    openDoc(doc.id);
  });
  setTimeout(() => $('m-doc-title-new')?.focus(), 60);
}

function showAddDocModal(folderId) {
  showModal('문서 추가', `
    <div class="form-group">
      <label class="form-label">제목</label>
      <input id="m-doc-title" class="form-input" type="text" placeholder="문서 제목">
    </div>
  `, () => {
    const title = $('m-doc-title').value.trim() || '새 문서';
    const doc = { id: uid(), title, content: '', folderId };
    S.documents.push(doc);
    save();
    openDoc(doc.id);
  });
  setTimeout(() => $('m-doc-title')?.focus(), 60);
}

function showRenameDocModal(docId) {
  const doc = S.documents.find(d => d.id === docId);
  if (!doc) return;
  showModal('문서 제목 수정', `
    <div class="form-group">
      <label class="form-label">문서 제목</label>
      <input id="m-doc-rename" class="form-input" type="text" value="${escAttr(doc.title || '')}">
    </div>
  `, () => {
    const name = $('m-doc-rename').value.trim();
    if (!name) return;
    doc.title = name;
    save();
    renderDocTree();
    if (ui.docId === docId) renderDocEditor();
  });
  setTimeout(() => { const el = $('m-doc-rename'); if (el) { el.focus(); el.select(); } }, 60);
}

function _cleanForeshadowForDoc(docId) {
  if (!S.foreshadow) return;
  S.foreshadow.forEach(e => {
    e.hints = (e.hints || []).filter(h => h.docId !== docId);
    if (e.payoff?.docId === docId) e.payoff = null;
  });
}

function deleteDocById(docId) {
  const doc = S.documents.find(d => d.id === docId);
  if (!doc) return;
  showConfirm(`"${doc.title || '제목 없음'}" 문서를 삭제하시겠습니까?`, () => {
    trashDoc(doc);
    S.documents = S.documents.filter(d => d.id !== docId);
    _cleanForeshadowForDoc(docId);
    if (ui.docId === docId) { ui.docId = null; ui.view = 'plot'; }
    save();
    renderAll();
  }, '삭제');
}

function deleteFolderById(folderId) {
  const folder = S.folders.find(f => f.id === folderId);
  if (!folder) return;
  const docCount = S.documents.filter(d => d.folderId === folderId).length;
  const msg = docCount ? `"${folder.name}" 폴더와 문서 ${docCount}개를 삭제하시겠습니까?` : `"${folder.name}" 폴더를 삭제하시겠습니까?`;
  showConfirm(msg, () => {
    S.documents.filter(d => d.folderId === folderId).forEach(d => _cleanForeshadowForDoc(d.id));
    S.documents = S.documents.filter(d => d.folderId !== folderId);
    S.folders = S.folders.filter(f => f.id !== folderId);
    if (S.documents.every(d => d.id !== ui.docId)) ui.docId = null;
    save();
    renderAll();
  }, '삭제');
}

function showRenameFolderModal(folderId) {
  const folder = S.folders.find(f => f.id === folderId);
  if (!folder) return;
  showModal('폴더 이름 변경', `
    <div class="form-group">
      <label class="form-label">폴더 이름</label>
      <input id="m-folder-name" class="form-input" type="text" value="${escAttr(folder.name)}">
    </div>
  `, () => {
    const name = $('m-folder-name').value.trim();
    if (!name) return;
    folder.name = name;
    save();
    renderDocTree();
  });
  setTimeout(() => { const el = $('m-folder-name'); if (el) { el.focus(); el.select(); } }, 60);
}

function showAddFolderModal() {
  showModal('폴더 추가', `
    <div class="form-group">
      <label class="form-label">폴더 이름</label>
      <input id="m-folder-name" class="form-input" type="text" placeholder="예: 원고, 메모, 자료...">
    </div>
  `, () => {
    const name = $('m-folder-name').value.trim();
    if (!name) return;
    S.folders.push({ id: uid(), name, open: true });
    save();
    renderDocTree();
  });
  setTimeout(() => $('m-folder-name')?.focus(), 60);
}

// ---- Sidebar toggle ----

function setupSidebarToggle() {
  $('sidebar-toggle').addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
  });
}

// ---- Nav ----

function setupNav() {
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  $('add-character-btn').addEventListener('click', () => showAddCharModal(null));
  $('add-char-group-btn').addEventListener('click', e => showAddGroupTypeDropdown(e));
  $('add-folder-btn').addEventListener('click', showAddFolderModal);

  $('toggle-grid').addEventListener('click', () => {
    ui.charViewMode = 'grid';
    renderCharacters();
  });
  $('toggle-table').addEventListener('click', () => {
    ui.charViewMode = 'table';
    renderCharacters();
  });

  $('sync-settings-btn').addEventListener('click', showSyncSettingsModal);
  $('trash-btn').addEventListener('click', showTrashModal);
  $('sync-now-btn').addEventListener('click', () => syncFromCloud());
}

// ---- Timer ----

function getDocChars() {
  const body = $('doc-body');
  if (!body) return 0;
  const inners = body.querySelectorAll('.block-inner');
  return inners.length ? [...inners].map(el => el.innerText || '').join('').length : (body.innerText || '').length;
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
}

function getTodayTotal() {
  const today = new Date().toISOString().slice(0,10);
  return GStats.filter(s => s.date === today).reduce((sum, s) => sum + s.duration, 0);
}

function startTimer() {
  if (_timerRunning) return;
  _timerRunning = true;
  _timerStart = Date.now();
  _timerCharsStart = getDocChars();
  _timerInterval = setInterval(updateTimerTick, 1000);
  $('timer-start-btn').textContent = '정지';
  $('timer-btn').classList.add('active');
}

function stopTimer() {
  if (!_timerRunning) return;
  _timerRunning = false;
  clearInterval(_timerInterval);
  _timerInterval = null;
  const duration = _timerElapsed + (Date.now() - _timerStart);
  _timerElapsed = 0;
  _timerStart = null;
  const doc = S.documents.find(d => d.id === ui.docId);
  GStats.push({
    id: uid(),
    date: new Date().toISOString().slice(0,10),
    novelId: ui.novelId || null,
    docId: ui.docId || null,
    docName: doc?.title || '(문서 없음)',
    duration,
    charsStart: _timerCharsStart,
    charsEnd: getDocChars(),
  });
  saveStats();
  $('timer-start-btn').textContent = '시작';
  $('timer-btn').classList.remove('active');
  $('timer-display').textContent = '00:00:00';
  updateTimerToday();
  if (ui.view === 'stats') renderStats();
}

function updateTimerTick() {
  const elapsed = _timerElapsed + (Date.now() - _timerStart);
  $('timer-display').textContent = formatDuration(elapsed);
  updateTimerToday();
}

function updateTimerToday() {
  const today = new Date().toISOString().slice(0,10);
  const sessionMs = _timerRunning ? (_timerElapsed + (Date.now() - _timerStart)) : 0;
  const docTotalMs = GStats.filter(s => s.docId === ui.docId).reduce((sum, s) => sum + s.duration, 0) + sessionMs;
  const todayTotalMs = GStats.filter(s => s.date === today).reduce((sum, s) => sum + s.duration, 0) + sessionMs;
  const curDoc = S.documents.find(d => d.id === ui.docId);
  const docName = curDoc?.title || '';
  $('timer-novel-name').innerHTML = docName ? `${escHtml(docName)}<br>${formatDuration(docTotalMs)}` : '';
  $('timer-today').textContent = '오늘: ' + formatDuration(todayTotalMs);
}

function initTimer() {
  loadStats();
  $('timer-btn').addEventListener('click', () => {
    $('timer-panel').classList.toggle('hidden');
    if (!$('timer-panel').classList.contains('hidden')) updateTimerToday();
  });
  $('timer-panel-close').addEventListener('click', () => $('timer-panel').classList.add('hidden'));
  $('timer-start-btn').addEventListener('click', () => {
    if (_timerRunning) stopTimer(); else startTimer();
  });
}

// ---- Stats ----

function renderStats() {
  const body = $('stats-body');
  body.innerHTML = '';

  const today = new Date().toISOString().slice(0,10);
  const weekAgo = new Date(Date.now() - 7*24*3600*1000).toISOString().slice(0,10);
  const novelStats = GStats.filter(s => s.novelId === ui.novelId);

  const todayMs = novelStats.filter(s => s.date === today).reduce((a,s) => a + s.duration, 0);
  const weekMs = novelStats.filter(s => s.date >= weekAgo).reduce((a,s) => a + s.duration, 0);
  const totalMs = novelStats.reduce((a,s) => a + s.duration, 0);

  const summary = document.createElement('div');
  summary.className = 'stats-summary';
  [['오늘', todayMs], ['이번 주', weekMs], ['전체', totalMs]].forEach(([label, ms]) => {
    const card = document.createElement('div');
    card.className = 'stats-card';
    card.innerHTML = `<div class="stats-card-label">${label}</div><div class="stats-card-value">${formatDuration(ms)}</div>`;
    summary.appendChild(card);
  });
  body.appendChild(summary);

  const recent = [...novelStats].reverse().slice(0, 50);
  if (recent.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'stats-empty';
    empty.textContent = '기록된 집필 세션이 없습니다.';
    body.appendChild(empty);
    return;
  }

  // 문서별 합산
  const byDoc = {};
  novelStats.forEach(s => {
    const key = s.docId || '__none__';
    if (!byDoc[key]) byDoc[key] = { name: s.docName || s.novelName || '(문서 없음)', ms: 0, chars: 0 };
    byDoc[key].ms += s.duration;
    byDoc[key].chars += (s.charsEnd || 0) - (s.charsStart || 0);
  });
  const docRows = Object.values(byDoc).sort((a, b) => b.ms - a.ms);
  if (docRows.length > 0) {
    const docTable = document.createElement('table');
    docTable.className = 'stats-table';
    docTable.innerHTML = `<thead><tr><th>문서</th><th>총 집필 시간</th><th>총 글자 변화</th></tr></thead>`;
    const docTbody = document.createElement('tbody');
    docRows.forEach(r => {
      const tr = document.createElement('tr');
      const diffStr = r.chars > 0 ? `+${r.chars}` : `${r.chars}`;
      tr.innerHTML = `<td>${escHtml(r.name)}</td><td>${formatDuration(r.ms)}</td><td style="color:${r.chars>=0?'#16a34a':'#dc2626'}">${diffStr}자</td>`;
      docTbody.appendChild(tr);
    });
    docTable.appendChild(docTbody);
    body.appendChild(docTable);
  }

  const table = document.createElement('table');
  table.className = 'stats-table';
  table.innerHTML = `<thead><tr><th>날짜</th><th>문서</th><th>시간</th><th>글자 변화</th><th></th></tr></thead>`;
  const tbody = document.createElement('tbody');
  recent.forEach(s => {
    const tr = document.createElement('tr');
    const charDiff = s.charsEnd - s.charsStart;
    const diffStr = charDiff > 0 ? `+${charDiff}` : `${charDiff}`;
    tr.innerHTML = `<td>${s.date}</td><td>${escHtml(s.docName || s.novelName || '')}</td><td>${formatDuration(s.duration)}</td><td style="color:${charDiff>=0?'#16a34a':'#dc2626'}">${diffStr}자</td><td><button class="stats-del-btn" data-id="${s.id}">×</button></td>`;
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  body.appendChild(table);

  body.querySelectorAll('.stats-del-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      GStats = GStats.filter(s => s.id !== btn.dataset.id); // ponytail: GStats stays global, only view is filtered
      saveStats();
      renderStats();
    });
  });
}

// ---- Spell Check ----

async function runSpellCheck() {
  let proxyUrl = localStorage.getItem('spell-proxy-url') || '';
  if (!proxyUrl) {
    proxyUrl = (prompt('맞춤법 검사 Worker URL을 입력하세요:') || '').trim();
    if (!proxyUrl) return;
    if (!/^https?:\/\//i.test(proxyUrl)) proxyUrl = 'https://' + proxyUrl;
    localStorage.setItem('spell-proxy-url', proxyUrl);
  }

  const panel = $('doc-spell-panel');
  panel.classList.remove('hidden');
  $('spell-results').innerHTML = '<div class="spell-loading">검사 중...</div>';
  $('spell-count').textContent = '';

  const inners = $('doc-body').querySelectorAll('.block-inner');
  const text = (inners.length ? [...inners].map(el => el.innerText || '').join(' ') : $('doc-body').innerText).trim().replace(/\n+/g, ' ');
  if (!text) {
    $('spell-results').innerHTML = '<div class="spell-empty">내용이 없습니다.</div>';
    return;
  }

  const errors = [];
  try {
    for (let i = 0; i < text.length; i += 500) {
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.slice(i, i + 500) }),
      });
      const data = await res.json();
      if (Array.isArray(data.errataList)) data.errataList.forEach(item => { if (Array.isArray(item.errInfo)) errors.push(...item.errInfo); });
    }
  } catch (e) {
    $('spell-results').innerHTML = `<div class="spell-empty">오류: ${escHtml(e.message)}</div>`;
    return;
  }

  $('spell-count').textContent = errors.length ? `${errors.length}개` : '';
  if (errors.length === 0) {
    $('spell-results').innerHTML = '<div class="spell-empty">맞춤법 오류 없음 ✓</div>';
    return;
  }

  const wrap = document.createElement('div');
  errors.forEach(e => {
    const item = document.createElement('div');
    item.className = 'spell-item';
    const fix = (e.candWord || '').split('|')[0].trim();
    const help = (e.help || '').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,'').trim().slice(0, 80);
    item.innerHTML = `<div class="spell-row"><span class="spell-orig">${escHtml(e.orgStr)}</span><span class="spell-arrow">→</span><span class="spell-fix">${escHtml(fix)}</span></div>${help ? `<div class="spell-help">${escHtml(help)}</div>` : ''}`;
    item.style.cursor = 'pointer';
    item.addEventListener('click', () => spellHighlight(e.orgStr));
    wrap.appendChild(item);
  });
  $('spell-results').innerHTML = '';
  $('spell-results').appendChild(wrap);
  spellMarkAll(errors);
}

function spellClearMarks() {
  $('doc-body').querySelectorAll('.spell-err').forEach(el => {
    const p = el.parentNode;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  });
  $('doc-body').normalize();
}

function getBodyContent() {
  const body = $('doc-body');
  const inners = body.querySelectorAll('.block-inner');
  if (!inners.length) return '';
  const parts = [];
  inners.forEach(inner => {
    // Stamp the .doc-block's bid onto the first element child so bids survive save/reload
    const bid = inner.closest('.doc-block')?.dataset.bid;
    if (bid) {
      const firstEl = inner.firstElementChild;
      if (firstEl) firstEl.dataset.bid = bid;
    }
    const clone = inner.cloneNode(true);
    clone.querySelectorAll('.spell-err').forEach(el => {
      const p = el.parentNode;
      while (el.firstChild) p.insertBefore(el.firstChild, el);
      p.removeChild(el);
    });
    clone.querySelectorAll('.search-highlight').forEach(el => el.replaceWith(...el.childNodes));
    parts.push(clone.innerHTML);
  });
  return parts.join('');
}

function spellMarkAll(errors) {
  spellClearMarks();
  errors.forEach(e => {
    if (!e.orgStr) return;
    const walker = document.createTreeWalker($('doc-body'), NodeFilter.SHOW_TEXT);
    let node;
    while (node = walker.nextNode()) {
      if (node.parentElement.closest('.spell-err')) continue;
      const idx = node.textContent.indexOf(e.orgStr);
      if (idx === -1) continue;
      const mid = node.splitText(idx);
      mid.splitText(e.orgStr.length);
      const span = document.createElement('span');
      span.className = 'spell-err';
      mid.parentNode.insertBefore(span, mid);
      span.appendChild(mid);
      break;
    }
  });
}

function spellHighlight(text) {
  for (const el of $('doc-body').querySelectorAll('.spell-err')) {
    if (el.textContent === text) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      break;
    }
  }
}

function closeSpellPanel() {
  spellClearMarks();
  $('doc-spell-panel').classList.add('hidden');
  $('tb-spell').classList.remove('active');
}

function initSpellCheck() {
  $('tb-spell').addEventListener('click', () => {
    if ($('doc-spell-panel').classList.contains('hidden')) {
      $('tb-spell').classList.add('active');
      runSpellCheck();
    } else {
      closeSpellPanel();
    }
  });
  $('spell-refresh-btn').addEventListener('click', runSpellCheck);
  $('spell-close-btn').addEventListener('click', closeSpellPanel);
  $('spell-url-btn').addEventListener('click', () => {
    const current = localStorage.getItem('spell-proxy-url') || '';
    const url = (prompt('프록시 URL을 입력하세요:', current) || '').trim();
    if (url) localStorage.setItem('spell-proxy-url', url);
  });
}

// ---- Utils ----

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escAttr(str) { return escHtml(str); }

// ---- Init ----

// PC Chrome: native HTML5 drag unreliable; force pointer-event fallback for all Sortable instances
{ const _orig = Sortable.create.bind(Sortable); Sortable.create = (el, opts) => _orig(el, { forceFallback: !['TABLE','THEAD','TBODY','TR'].includes(el.tagName), onChoose(e) { document.body.classList.add('dragging'); opts?.onChoose?.(e); }, onUnchoose(e) { document.body.classList.remove('dragging'); opts?.onUnchoose?.(e); }, onEnd(e) { document.body.classList.remove('dragging'); opts?.onEnd?.(e); }, ...opts }); }

function init() {
  loadGM();
  loadGMTabs();
  loadGT();
  migrateMemosToGlobal();
  load();
  migrateForeshadow();
  renderAll();
  setupDetailAutoSave();
  setupDocAutoSave();
  setupDocToolbar();
  setupProjectAutoSave();
  setupSearch();
  setupSidebarToggle();
  setupNav();
  setupModalEvents();
  setupCharDetailEvents();
  setupMemoTabDropdown();
  setupMemoBlockInsert();
  initToolbarExpand();
  initDocBgToggle();
  initTimer();
  initSpellCheck();
  initFirebase();

  // Novel management
  $('add-novel-btn').addEventListener('click', createNovel);
  $('novels-filter-btn').addEventListener('click', e => {
    $('novels-filter-menu').classList.toggle('hidden');
    e.stopPropagation();
  });
  document.querySelectorAll('.novels-filter-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.novelSort = btn.dataset.sort;
      $('novels-filter-menu').classList.add('hidden');
      renderNovels();
    });
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#novels-filter-btn') && !e.target.closest('#novels-filter-menu')) {
      $('novels-filter-menu')?.classList.add('hidden');
    }
  });

  // Plot controls
  $('add-plot-btn').addEventListener('click', showAddPlotModal);
  $('plot-tree-btn').addEventListener('click', () => togglePlotTree());
  $('pt-expand-all').addEventListener('click', () => _ptSetAll(true));
  $('pt-collapse-all').addEventListener('click', () => _ptSetAll(false));
  $('plot-tab-rename-btn').addEventListener('click', () => { hidePlotTabDropdown(); if (_dropdownPlotId) renamePlot(_dropdownPlotId); });
  $('plot-tab-delete-btn').addEventListener('click', () => { const id = _dropdownPlotId; hidePlotTabDropdown(); if (id) deletePlot(id); });
  document.addEventListener('click', e => {
    if (!$('plot-tab-dropdown').classList.contains('hidden') && !e.target.closest('#plot-tab-dropdown') && !e.target.closest('#plot-tabs')) {
      hidePlotTabDropdown();
    }
  });

  // Enter key submits modals
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !$('modal-overlay').classList.contains('hidden')) {
      const target = e.target;
      if (target.tagName !== 'TEXTAREA') {
        e.preventDefault();
        if (onConfirmCb) onConfirmCb();
        hideModal();
      }
    }
  });

  // Memo
  $('memo-add-btn').addEventListener('click', () => addMemo());
  $('memo-delete-btn').addEventListener('click', () => {
    if (!_memoId) return;
    showConfirm('메모를 삭제할까요?', () => {
      const memo = GM.find(m => m.id === _memoId);
      if (memo) trashMemo(memo);
      GM = GM.filter(m => m.id !== _memoId);
      _memoId = null;
      saveGM();
      renderMemoView();
    }, '삭제');
  });
  $('memo-content').addEventListener('focus', () => { _lastEditEl = $('memo-content'); });
  $('memo-content').addEventListener('input', () => {
    const memo = GM.find(m => m.id === _memoId);
    if (!memo) return;
    memo.content = $('memo-content').innerHTML;
    memo.updatedAt = Date.now();
    saveGM();
    renderMemoList();
  });

  // Quick memo
  $('quick-memo-btn').addEventListener('click', e => {
    e.stopPropagation();
    $('quick-memo-popup').classList.toggle('hidden');
    if (!$('quick-memo-popup').classList.contains('hidden')) {
      $('quick-memo-content').focus();
    }
  });
  $('quick-memo-popup').addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', () => $('quick-memo-popup').classList.add('hidden'));
  $('quick-memo-save').addEventListener('click', () => {
    const content = $('quick-memo-content').innerHTML.trim();
    if (!content || content === '<br>') return;
    const memo = { id: uid(), content, createdAt: Date.now(), updatedAt: Date.now() };
    GM.unshift(memo);
    saveGM();
    $('quick-memo-content').innerHTML = '';
    $('quick-memo-popup').classList.add('hidden');
  });
}

document.addEventListener('DOMContentLoaded', init);

// ---- Character Detail ----

function tagColor(tag) {
  const palette = [
    { bg: '#dbeafe', text: '#1d4ed8' },
    { bg: '#dcfce7', text: '#166534' },
    { bg: '#fef3c7', text: '#92400e' },
    { bg: '#fce7f3', text: '#9d174d' },
    { bg: '#ede9fe', text: '#5b21b6' },
    { bg: '#e0f2fe', text: '#0369a1' },
    { bg: '#fee2e2', text: '#991b1b' },
    { bg: '#d1fae5', text: '#065f46' },
  ];
  let hash = 0;
  for (const c of tag) hash = (hash * 31 + c.charCodeAt(0)) & 0xff;
  return palette[hash % palette.length];
}

function openCharDetail(charId) {
  ui.charId = charId;
  ui.view = 'char-detail';
  closeDetail(); // close scene panel if open
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  $('view-char-detail').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  $('nav-characters').classList.add('active');
  renderDocTree();
  renderCharDetail(charId);
}

function _openGroupSelectModal(char) {
  const allGroups = S.charGroups || [];
  const largeGroups = allGroups.filter(g => g.type === 'large');
  const smallGroups = allGroups.filter(g => g.type !== 'large');
  const curSg = allGroups.find(g => g.id === char.groupId);
  const curLgId = curSg ? (curSg.parentId || '') : '';

  const hasLarge = largeGroups.length > 0;

  function buildSmallOpts(lgId) {
    const filtered = lgId ? smallGroups.filter(g => g.parentId === lgId) : smallGroups;
    return `<option value="">무소속</option>` +
      filtered.map(g => `<option value="${g.id}"${g.id === char.groupId ? ' selected' : ''}>${escHtml(g.name)}</option>`).join('');
  }

  const lgSel = hasLarge ? `
    <div class="form-group">
      <label class="form-label">대분류</label>
      <select id="cg-large-sel" class="form-input">
        <option value="">없음</option>
        ${largeGroups.map(g => `<option value="${g.id}"${g.id === curLgId ? ' selected' : ''}>${escHtml(g.name)}</option>`).join('')}
      </select>
    </div>` : '';

  showModal(char.groupId ? '그룹 수정' : '그룹 선택', `
    ${lgSel}
    <div class="form-group">
      <label class="form-label">소그룹</label>
      <select id="cg-small-sel" class="form-input">${buildSmallOpts(curLgId)}</select>
    </div>
  `, () => {
    char.groupId = $('cg-small-sel').value || null;
    save();
    renderCharDetail(char.id);
  });

  if (hasLarge) {
    $('cg-large-sel').addEventListener('change', e => {
      $('cg-small-sel').innerHTML = buildSmallOpts(e.target.value);
    });
  }
}

function renderCharDetail(charId) {
  const char = S.characters.find(c => c.id === charId);
  if (!char) { switchView('characters'); return; }

  // Backlinks
  const blScenes = S.scenes.filter(s => (s.characterIds || []).includes(charId));
  const blBtn = $('char-backlink-btn');
  blBtn.classList.toggle('hidden', blScenes.length === 0);

  const BL_PER_PAGE = 5;
  let blPage = 0;

  function renderBacklinkPopup() {
    const popup = $('backlink-popup');
    $('backlink-popup-title').textContent = `백링크 ${blScenes.length}건`; // id matches index.html
    const list = $('backlink-popup-list');
    list.innerHTML = '';
    const start = blPage * BL_PER_PAGE;
    blScenes.slice(start, start + BL_PER_PAGE).forEach(scene => {
      const stage = S.stages.find(st => st.id === scene.stageId);
      const act = S.acts.find(a => a.id === stage?.actId);
      const path = [act?.name, stage?.name].filter(Boolean).join(' > ') || '플롯';
      const excerpt = scene.content ? scene.content.replace(/<[^>]+>/g, '').slice(0, 60).trim() : '';
      const item = document.createElement('a');
      item.className = 'backlink-item';
      item.href = '#';
      item.innerHTML = `
        <span class="backlink-item-stage">${escHtml(path)}</span>
        <span class="backlink-item-title">${escHtml(scene.title || '제목 없음')}</span>
        ${excerpt ? `<span class="backlink-item-excerpt">${escHtml(excerpt)}${scene.content.replace(/<[^>]+>/g, '').length > 60 ? '…' : ''}</span>` : ''}
      `;
      item.addEventListener('click', e => {
        e.preventDefault();
        popup.classList.add('hidden');
        switchView('plot');
        setTimeout(() => openSceneDetail(scene.id), 100);
      });
      list.appendChild(item);
    });
    // Pagination
    const totalPages = Math.ceil(blScenes.length / BL_PER_PAGE);
    if (totalPages > 1) {
      const pager = document.createElement('div');
      pager.className = 'backlink-pager';
      const prev = document.createElement('button');
      prev.className = 'backlink-pager-btn';
      prev.textContent = '‹';
      prev.disabled = blPage === 0;
      prev.onclick = () => { blPage--; renderBacklinkPopup(); };
      pager.appendChild(prev);
      for (let p = 0; p < totalPages; p++) {
        const pb = document.createElement('button');
        pb.className = 'backlink-pager-btn' + (p === blPage ? ' active' : '');
        pb.textContent = p + 1;
        pb.onclick = () => { blPage = p; renderBacklinkPopup(); };
        pager.appendChild(pb);
      }
      const next = document.createElement('button');
      next.className = 'backlink-pager-btn';
      next.textContent = '›';
      next.disabled = blPage === totalPages - 1;
      next.onclick = () => { blPage++; renderBacklinkPopup(); };
      pager.appendChild(next);
      list.appendChild(pager);
    }
  }

  function openBacklinkPopup() {
    blPage = 0;
    renderBacklinkPopup();
    $('backlink-popup').classList.remove('hidden');
    $('backlink-backdrop').classList.remove('hidden');
  }
  function closeBacklinkPopup() {
    $('backlink-popup').classList.add('hidden');
    $('backlink-backdrop').classList.add('hidden');
  }

  blBtn.onclick = openBacklinkPopup;
  $('backlink-popup-close').onclick = closeBacklinkPopup;
  $('backlink-backdrop').onclick = closeBacklinkPopup;
  $('backlink-popup').classList.add('hidden');
  $('backlink-backdrop').classList.add('hidden');

  // Avatar
  const av = $('char-detail-avatar');
  if (char.photo) {
    av.textContent = '';
    av.style.background = '';
    av.style.backgroundImage = `url(${char.photo})`;
    av.style.backgroundSize = 'cover';
    av.style.backgroundPosition = 'center';
  } else {
    av.style.backgroundImage = '';
    av.style.backgroundSize = '';
    av.style.backgroundPosition = '';
    av.style.background = char.color;
    av.textContent = char.name[0] || '?';
  }

  // Group breadcrumb
  const groupEl = $('char-detail-group');
  const allGroups = S.charGroups || [];
  const anySmall = allGroups.some(g => g.type !== 'large');
  const sg = allGroups.find(g => g.id === char.groupId);
  if (anySmall) {
    if (sg) {
      const lg = allGroups.find(g => g.id === sg.parentId && g.type === 'large');
      groupEl.textContent = lg ? `${lg.name} > ${sg.name}` : sg.name;
    } else {
      groupEl.textContent = '무소속';
    }
    groupEl.style.cursor = 'pointer';
    groupEl.onclick = () => _openGroupSelectModal(char);
  } else {
    groupEl.textContent = '';
    groupEl.style.cursor = '';
    groupEl.onclick = null;
  }

  // Name
  const nameEl = $('char-detail-name');
  if (document.activeElement !== nameEl) nameEl.textContent = char.name;

  // Tags
  renderCharTags(char);

  // Short desc
  const sdEl = $('char-short-desc');
  if (document.activeElement !== sdEl) sdEl.textContent = char.description || '';

  // Notes
  const notesEl = $('char-notes');
  if (document.activeElement !== notesEl) notesEl.textContent = char.notes || '';

  // Attributes + Relationships
  renderCharAttrs(char);
  renderCharRels(char);

  // Graph
  graphVB = { x: 0, y: 0, w: 300, h: 260 };
  renderRelGraph(char);

  // Sections + ToC
  renderCharSections(char);
  renderCharToc(char);
}

function renderCharTags(char) {
  const container = $('char-tags-row');
  container.innerHTML = '';

  (char.tags || []).forEach((tag, i) => {
    const tc = tagColor(tag);
    const chip = document.createElement('span');
    chip.className = 'char-tag';
    chip.style.background = tc.bg;
    chip.style.color = tc.text;
    chip.innerHTML = `${escHtml(tag)}<button class="char-tag-remove" title="제거">×</button>`;
    chip.querySelector('.char-tag-remove').addEventListener('click', e => {
      e.stopPropagation();
      char.tags.splice(i, 1);
      save();
      renderCharTags(char);
    });
    container.appendChild(chip);
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'char-tag-add';
  addBtn.textContent = '+ 태그';
  addBtn.addEventListener('click', () => {
    addBtn.style.display = 'none';
    const inp = document.createElement('input');
    inp.className = 'char-tag-input';
    inp.placeholder = '태그 입력 후 Enter';
    const commit = () => {
      const val = inp.value.trim();
      if (val && !(char.tags || []).includes(val)) {
        char.tags = char.tags || [];
        char.tags.push(val);
        save();
      }
      renderCharTags(char);
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') renderCharTags(char); });
    inp.addEventListener('blur', commit);
    container.appendChild(inp);
    inp.focus();
  });
  container.appendChild(addBtn);
}

function renderCharAttrs(char) {
  const container = $('char-attrs');
  container.innerHTML = '';
  if (!char.attributes || typeof char.attributes !== 'object' || Array.isArray(char.attributes)) {
    char.attributes = {};
  }
  S.attrSchema.forEach(key => {
    const row = document.createElement('div');
    row.className = 'char-prop-row';

    const keyLabel = document.createElement('span');
    keyLabel.className = 'char-prop-key-label';
    keyLabel.textContent = key;

    const valInp = document.createElement('input');
    valInp.className = 'char-prop-val';
    valInp.value = (char.attributes)[key] || '';
    valInp.placeholder = '값';
    valInp.addEventListener('input', () => { char.attributes[key] = valInp.value; save(); });
    valInp.addEventListener('keydown', e => { if (e.key === 'Enter') valInp.blur(); });

    // Deletes key from ALL characters
    const del = document.createElement('button');
    del.className = 'btn-icon char-prop-del';
    del.textContent = '×';
    del.title = `"${key}" 속성을 모든 인물에서 삭제`;
    del.addEventListener('click', () => {
      showConfirm(`"${key}" 속성을 모든 등장인물에서 삭제할까요?`, () => {
        S.attrSchema = S.attrSchema.filter(k => k !== key);
        S.characters.forEach(c => { if (c.attributes) delete c.attributes[key]; });
        save();
        renderCharAttrs(char);
      }, '삭제');
    });

    row.append(keyLabel, valInp, del);
    container.appendChild(row);
  });
}

function renderCharRels(char) {
  const container = $('char-rels');
  container.innerHTML = '';
  (char.relationships || []).forEach((rel, i) => {
    const target = S.characters.find(c => c.id === rel.targetId);
    const row = document.createElement('div');
    row.className = 'char-prop-row';

    const keyInp = document.createElement('input');
    keyInp.className = 'char-prop-key';
    keyInp.value = rel.label || '';
    keyInp.placeholder = '관계';
    keyInp.addEventListener('input', () => { rel.label = keyInp.value; save(); renderRelGraph(char); });

    const dot = document.createElement('span');
    dot.className = 'char-rel-dot';
    if (target?.photo) {
      dot.style.backgroundImage = `url(${target.photo})`;
      dot.style.backgroundSize = 'cover';
      dot.style.backgroundPosition = 'center';
    } else {
      dot.style.background = target ? target.color : '#ccc';
      dot.textContent = target ? (target.name[0] || '?') : '?';
    }

    const nameEl = document.createElement('span');
    nameEl.className = `char-rel-target${target ? ' linked' : ''}`;
    nameEl.textContent = target ? target.name : '—';
    if (target) nameEl.addEventListener('click', () => openCharDetail(target.id));

    const changeBtn = document.createElement('button');
    changeBtn.className = 'char-rel-change';
    changeBtn.textContent = '변경';
    changeBtn.addEventListener('click', () => showRelTargetModal(char, rel));

    const del = document.createElement('button');
    del.className = 'btn-icon char-prop-del';
    del.textContent = '×';
    del.addEventListener('click', () => {
      char.relationships.splice(i, 1);
      save();
      renderCharRels(char);
      renderRelGraph(char);
    });

    row.append(keyInp, dot, nameEl, changeBtn, del);
    container.appendChild(row);
  });
}

// ---- Relationship Graph ----

function renderRelGraph(char) {
  const svg = $('char-graph');
  svg.innerHTML = '';
  svg.setAttribute('viewBox', `${graphVB.x} ${graphVB.y} ${graphVB.w} ${graphVB.h}`);

  const W = 300, H = 260, cx = W / 2, cy = H / 2;
  const ns = 'http://www.w3.org/2000/svg';
  const rels = (char.relationships || []).filter(r => r.targetId);

  if (rels.length === 0) {
    addGraphNode(svg, cx, cy, char.color, char.name, 20, true, null, char.photo);
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', cx); t.setAttribute('y', cy + 36);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '10');
    t.setAttribute('fill', '#ccc');
    t.textContent = '관계를 추가하세요';
    svg.appendChild(t);
    return;
  }

  const r = Math.min(W, H) * 0.5;

  // Measure dash width once
  const _dprobe = document.createElementNS(ns, 'text');
  _dprobe.setAttribute('font-size', '9'); _dprobe.textContent = '─';
  svg.appendChild(_dprobe);
  const _dw = _dprobe.getComputedTextLength() || 5.5;
  svg.removeChild(_dprobe);

  // Edges first (render below nodes)
  rels.forEach((rel, i) => {
    const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
    const cosA = Math.cos(angle), sinA = Math.sin(angle);
    const x = cx + r * cosA, y = cy + r * sinA;
    // Start text from center node edge
    const sx = cx + 22 * cosA, sy = cy + 22 * sinA;
    let deg = angle * 180 / Math.PI;
    if (cosA < 0) deg += 180;
    const availW = r - 37; // space between node edges (center r20+gap2 + target r14+gap1)
    let content;
    if (rel.label) {
      // Measure prefix: ─ label ─
      const pp = document.createElementNS(ns, 'text');
      pp.setAttribute('font-size', '9'); pp.textContent = `─ ${rel.label} ─`;
      svg.appendChild(pp); const pw = pp.getComputedTextLength(); svg.removeChild(pp);
      const nRight = Math.max(1, Math.floor((availW - pw) / _dw));
      content = `─ ${rel.label} ${'─'.repeat(nRight)}`;
    } else {
      content = '─'.repeat(Math.max(1, Math.floor(availW / _dw)));
    }
    const lt = document.createElementNS(ns, 'text');
    lt.setAttribute('x', sx); lt.setAttribute('y', sy);
    lt.setAttribute('text-anchor', 'start'); lt.setAttribute('dominant-baseline', 'middle');
    lt.setAttribute('font-size', '9'); lt.setAttribute('fill', '#9b9a97');
    lt.setAttribute('transform', `rotate(${deg}, ${sx}, ${sy})`);
    lt.textContent = content;
    svg.appendChild(lt);
  });

  // Center node
  addGraphNode(svg, cx, cy, char.color, char.name, 20, true, null, char.photo);

  // Target nodes
  rels.forEach((rel, i) => {
    const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    const target = S.characters.find(c => c.id === rel.targetId);
    addGraphNode(svg, x, y, target ? target.color : '#ccc', target ? target.name : '?', 14, false,
      target ? () => openCharDetail(target.id) : null, target?.photo);
  });
}

function addGraphNode(svg, x, y, color, name, r, isCenter, onClick, photo) {
  const ns = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(ns, 'g');
  if (onClick) { g.style.cursor = 'pointer'; g.addEventListener('click', onClick); }

  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', x); circle.setAttribute('cy', y);
  circle.setAttribute('r', r); circle.setAttribute('fill', color);
  if (isCenter) { circle.setAttribute('stroke', 'white'); circle.setAttribute('stroke-width', '2'); }
  g.appendChild(circle);

  if (photo) {
    const clipId = `gc-${Math.random().toString(36).slice(2, 7)}`;
    const defs = document.createElementNS(ns, 'defs');
    const clip = document.createElementNS(ns, 'clipPath');
    clip.setAttribute('id', clipId);
    const clipCircle = document.createElementNS(ns, 'circle');
    clipCircle.setAttribute('cx', x); clipCircle.setAttribute('cy', y); clipCircle.setAttribute('r', r);
    clip.appendChild(clipCircle);
    defs.appendChild(clip);
    svg.appendChild(defs);
    const img = document.createElementNS(ns, 'image');
    img.setAttribute('href', photo);
    img.setAttribute('x', x - r); img.setAttribute('y', y - r);
    img.setAttribute('width', r * 2); img.setAttribute('height', r * 2);
    img.setAttribute('clip-path', `url(#${clipId})`);
    img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    img.setAttribute('pointer-events', 'none');
    g.appendChild(img);
  } else {
    const initial = document.createElementNS(ns, 'text');
    initial.setAttribute('x', x); initial.setAttribute('y', y + 4);
    initial.setAttribute('text-anchor', 'middle');
    initial.setAttribute('font-size', isCenter ? '12' : '10');
    initial.setAttribute('font-weight', '700'); initial.setAttribute('fill', 'white');
    initial.setAttribute('pointer-events', 'none');
    initial.textContent = (name || '?')[0];
    g.appendChild(initial);
  }

  const labelText = name && name.length > 7 ? name.slice(0, 6) + '…' : (name || '?');
  const label = document.createElementNS(ns, 'text');
  label.setAttribute('x', x); label.setAttribute('y', y + r + 13);
  label.setAttribute('text-anchor', 'middle'); label.setAttribute('dominant-baseline', 'middle');
  label.setAttribute('font-size', '10'); label.setAttribute('fill', '#374151');
  label.setAttribute('pointer-events', 'none');
  label.textContent = labelText;
  svg.appendChild(label);
  const lw = label.getComputedTextLength();
  svg.removeChild(label);
  const lbg = document.createElementNS(ns, 'rect');
  lbg.setAttribute('x', x - lw / 2 - 2); lbg.setAttribute('y', y + r + 5);
  lbg.setAttribute('width', lw + 4); lbg.setAttribute('height', '13');
  lbg.setAttribute('fill', 'white'); lbg.setAttribute('rx', '2');
  lbg.setAttribute('pointer-events', 'none');
  g.appendChild(lbg);
  g.appendChild(label);

  svg.appendChild(g);
}

// ---- Sections + ToC ----

function renderCharSections(char) {
  const container = $('char-sections');
  container.innerHTML = '';
  (char.sections || []).forEach((section, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'char-section';
    wrap.id = `section-${section.id}`;

    const header = document.createElement('div');
    header.className = 'char-section-header';

    const titleEl = document.createElement('div');
    titleEl.className = 'char-section-title-input';
    titleEl.contentEditable = true;
    titleEl.textContent = section.title;
    titleEl.addEventListener('input', () => { section.title = titleEl.textContent.trim(); save(); renderCharToc(char); });

    const del = document.createElement('button');
    del.className = 'btn-icon';
    del.textContent = '×';
    del.title = '섹션 삭제';
    del.addEventListener('click', () => {
      showConfirm(`"${section.title}" 섹션을 삭제할까요?`, () => {
        char.sections.splice(i, 1);
        save();
        renderCharSections(char);
        renderCharToc(char);
      }, '삭제');
    });

    header.append(titleEl, del);

    const body = document.createElement('div');
    body.className = 'char-section-body';
    body.contentEditable = true;
    body.innerHTML = section.content || '';
    body.dataset.placeholder = '내용을 입력하세요...';
    body.addEventListener('input', () => { section.content = body.innerHTML; save(); });

    wrap.append(header, body);
    container.appendChild(wrap);
  });
}

function renderCharToc(char) {
  const toc = $('char-toc');
  if (toc._sortable) { toc._sortable.destroy(); toc._sortable = null; }
  toc.innerHTML = '';
  (char.sections || []).forEach(section => {
    const a = document.createElement('div');
    a.className = 'char-toc-item';
    a.textContent = section.title;
    a.dataset.sectionId = section.id;
    a.addEventListener('click', () => $(`section-${section.id}`)?.scrollIntoView({ behavior: 'smooth' }));
    toc.appendChild(a);
  });
  toc._sortable = Sortable.create(toc, {
    animation: 150,
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    onEnd() {
      const newOrder = [...toc.querySelectorAll('.char-toc-item')].map(el => el.dataset.sectionId);
      char.sections.sort((a, b) => newOrder.indexOf(a.id) - newOrder.indexOf(b.id));
      save();
      renderCharSections(char);
      renderCharToc(char);
    }
  });
}

// ---- Add Relationship Modal ----

function showAddRelModal(char) {
  const opts = S.characters.filter(c => c.id !== char.id)
    .map(c => `<option value="${c.id}">${escHtml(c.name)}</option>`).join('');
  showModal('관계 추가', `
    <div class="form-group">
      <label class="form-label">관계 유형</label>
      <input id="m-rel-label" class="form-input" placeholder="예: 아버지, 친구, 적...">
    </div>
    <div class="form-group">
      <label class="form-label">대상 등장인물</label>
      <select id="m-rel-target" class="form-select">
        <option value="">— 선택 —</option>
        ${opts}
      </select>
    </div>
  `, () => {
    const label = $('m-rel-label').value.trim();
    const targetId = $('m-rel-target').value;
    if (!label || !targetId) return;
    char.relationships = char.relationships || [];
    char.relationships.push({ id: uid(), label, targetId });
    save();
    renderCharRels(char);
    renderRelGraph(char);
  });
  setTimeout(() => $('m-rel-label')?.focus(), 60);
}

function showRelTargetModal(char, rel) {
  const opts = S.characters.filter(c => c.id !== char.id)
    .map(c => `<option value="${c.id}" ${rel.targetId === c.id ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('');
  showModal('대상 변경', `
    <div class="form-group">
      <label class="form-label">대상 등장인물</label>
      <select id="m-rel-target" class="form-select">
        <option value="">— 선택 —</option>
        ${opts}
      </select>
    </div>
  `, () => {
    const targetId = $('m-rel-target').value;
    if (!targetId) return;
    rel.targetId = targetId;
    save();
    renderCharRels(char);
    renderRelGraph(char);
  });
}

// ---- Character Detail Event Listeners ----

function setupCharDetailEvents() {
  let timer;

  $('char-back-btn').addEventListener('click', () => switchView('characters'));

  $('char-delete-btn').addEventListener('click', () => {
    const char = S.characters.find(c => c.id === ui.charId);
    if (!char) return;
    showConfirm(`"${char.name}"을(를) 삭제할까요?`, () => {
      S.characters = S.characters.filter(c => c.id !== ui.charId);
      S.scenes.forEach(s => { s.characterIds = (s.characterIds || []).filter(id => id !== ui.charId); });
      save();
      switchView('characters');
    }, '삭제');
  });

  $('char-detail-avatar').addEventListener('click', () => {
    const c = S.characters.find(x => x.id === ui.charId);
    if (c?.photo) showCharPhotoModal(ui.charId);
    else showChangeColorModal(ui.charId);
  });

  $('char-detail-name').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const char = S.characters.find(c => c.id === ui.charId);
      if (!char) return;
      const v = $('char-detail-name').textContent.trim();
      if (!v) return;
      char.name = v;
      $('char-detail-avatar').textContent = v[0];
      save();
    }, 300);
  });

  $('char-short-desc').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const char = S.characters.find(c => c.id === ui.charId);
      if (char) { char.description = $('char-short-desc').textContent.trim(); save(); }
    }, 300);
  });

  $('char-notes').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const char = S.characters.find(c => c.id === ui.charId);
      if (char) { char.notes = $('char-notes').textContent.trim(); save(); }
    }, 400);
  });

  $('add-attr-btn').addEventListener('click', () => {
    const char = S.characters.find(c => c.id === ui.charId);
    if (!char) return;
    showModal('속성 추가', `
      <div class="form-group">
        <label class="form-label">속성 이름</label>
        <input id="m-attr-key" class="form-input" placeholder="예: 나이, 직업, 출신지...">
        <span style="font-size:12px;color:var(--text-muted);margin-top:4px">모든 등장인물에 추가됩니다</span>
      </div>
    `, () => {
      const key = $('m-attr-key').value.trim();
      if (!key) return;
      if (!S.attrSchema.includes(key)) S.attrSchema.push(key);
      save();
      renderCharAttrs(char);
    });
    setTimeout(() => $('m-attr-key')?.focus(), 60);
  });

  $('add-rel-btn').addEventListener('click', () => {
    const char = S.characters.find(c => c.id === ui.charId);
    if (char) showAddRelModal(char);
  });

  $('add-section-btn').addEventListener('click', () => {
    const char = S.characters.find(c => c.id === ui.charId);
    if (!char) return;
    char.sections = char.sections || [];
    char.sections.push({ id: uid(), title: '새 섹션', content: '' });
    save();
    renderCharSections(char);
    renderCharToc(char);
  });

  // Graph zoom
  $('graph-zoom-in').addEventListener('click', () => {
    const s = 0.78;
    const mcx = graphVB.x + graphVB.w / 2, mcy = graphVB.y + graphVB.h / 2;
    graphVB.w *= s; graphVB.h *= s;
    graphVB.x = mcx - graphVB.w / 2; graphVB.y = mcy - graphVB.h / 2;
    $('char-graph').setAttribute('viewBox', `${graphVB.x} ${graphVB.y} ${graphVB.w} ${graphVB.h}`);
  });

  $('graph-zoom-out').addEventListener('click', () => {
    const s = 1 / 0.78;
    const mcx = graphVB.x + graphVB.w / 2, mcy = graphVB.y + graphVB.h / 2;
    graphVB.w *= s; graphVB.h *= s;
    graphVB.x = mcx - graphVB.w / 2; graphVB.y = mcy - graphVB.h / 2;
    $('char-graph').setAttribute('viewBox', `${graphVB.x} ${graphVB.y} ${graphVB.w} ${graphVB.h}`);
  });

  // Graph drag pan
  (function() {
    const svgEl = $('char-graph');
    let dragging = false, moved = false, start = null;
    let _dragged = false;
    svgEl.style.cursor = 'grab';
    svgEl.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragging = true; moved = false;
      start = { x: e.clientX, y: e.clientY, vbx: graphVB.x, vby: graphVB.y };
      svgEl.setPointerCapture(e.pointerId);
      svgEl.style.cursor = 'grabbing';
    });
    svgEl.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      const rect = svgEl.getBoundingClientRect();
      graphVB.x = start.vbx - dx * graphVB.w / rect.width;
      graphVB.y = start.vby - dy * graphVB.h / rect.height;
      svgEl.setAttribute('viewBox', `${graphVB.x} ${graphVB.y} ${graphVB.w} ${graphVB.h}`);
    });
    svgEl.addEventListener('pointerup', () => {
      _dragged = moved;
      dragging = false;
      svgEl.style.cursor = 'grab';
    });
    svgEl.addEventListener('pointercancel', () => { dragging = false; svgEl.style.cursor = 'grab'; });
    svgEl.addEventListener('click', e => { if (_dragged) { e.stopImmediatePropagation(); _dragged = false; } }, true);
  })();

  $('graph-fullview-btn').addEventListener('click', () => {
    const char = S.characters.find(c => c.id === ui.charId);
    if (!char) return;
    const overlay = $('graph-fullview-overlay');
    const fullSvg = $('char-graph-full');
    overlay.classList.remove('hidden');
    // Render graph into the full SVG with wider viewBox
    const savedSvg = $('char-graph');
    const origId = savedSvg.id;
    savedSvg.id = '_graph_tmp';
    fullSvg.innerHTML = '';
    fullSvg.setAttribute('viewBox', '0 0 600 500');
    const W = 600, H = 500, cx = W / 2, cy = H / 2;
    const ns = 'http://www.w3.org/2000/svg';
    const rels = (char.relationships || []).filter(r => r.targetId);
    if (rels.length === 0) {
      addGraphNodeTo(fullSvg, cx, cy, char.color, char.name, 28, true, null, char.photo, W, H);
    } else {
      const r = Math.min(W, H) * 0.5;
      const _fdprobe = document.createElementNS(ns, 'text');
      _fdprobe.setAttribute('font-size', '11'); _fdprobe.textContent = '─';
      fullSvg.appendChild(_fdprobe);
      const _fdw = _fdprobe.getComputedTextLength() || 7;
      fullSvg.removeChild(_fdprobe);
      rels.forEach((rel, i) => {
        const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
        const cosA = Math.cos(angle), sinA = Math.sin(angle);
        const x = cx + r * cosA, y = cy + r * sinA;
        const sx = cx + 30 * cosA, sy = cy + 30 * sinA;
        let fdeg = angle * 180 / Math.PI;
        if (cosA < 0) fdeg += 180;
        const favailW = r - 52;
        let fcontent;
        if (rel.label) {
          const fpp = document.createElementNS(ns, 'text');
          fpp.setAttribute('font-size', '11'); fpp.textContent = `─ ${rel.label} ─`;
          fullSvg.appendChild(fpp); const fpw = fpp.getComputedTextLength(); fullSvg.removeChild(fpp);
          const fnRight = Math.max(1, Math.floor((favailW - fpw) / _fdw));
          fcontent = `─ ${rel.label} ${'─'.repeat(fnRight)}`;
        } else {
          fcontent = '─'.repeat(Math.max(1, Math.floor(favailW / _fdw)));
        }
        const flt = document.createElementNS(ns, 'text');
        flt.setAttribute('x', sx); flt.setAttribute('y', sy);
        flt.setAttribute('text-anchor', 'start'); flt.setAttribute('dominant-baseline', 'middle');
        flt.setAttribute('font-size', '11'); flt.setAttribute('fill', '#9b9a97');
        flt.setAttribute('transform', `rotate(${fdeg}, ${sx}, ${sy})`);
        flt.textContent = fcontent;
        fullSvg.appendChild(flt);
      });
      addGraphNodeTo(fullSvg, cx, cy, char.color, char.name, 28, true, null, char.photo, W, H);
      rels.forEach((rel, i) => {
        const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
        const x = cx + r * Math.cos(angle), y = cy + r * Math.sin(angle);
        const target = S.characters.find(c => c.id === rel.targetId);
        addGraphNodeTo(fullSvg, x, y, target ? target.color : '#ccc', target ? target.name : '?', 20, false,
          target ? () => { overlay.classList.add('hidden'); openCharDetail(target.id); } : null, target?.photo, W, H);
      });
    }
    savedSvg.id = origId;

    // Fullview drag pan
    let fvDragging = false, fvMoved = false, fvStart = null, fvDragged = false;
    let fvVB = { x: 0, y: 0, w: W, h: H };
    fullSvg.style.cursor = 'grab';
    fullSvg.onpointerdown = e => {
      if (e.button !== 0) return;
      fvDragging = true; fvMoved = false;
      fvStart = { x: e.clientX, y: e.clientY, vbx: fvVB.x, vby: fvVB.y };
      fullSvg.setPointerCapture(e.pointerId);
      fullSvg.style.cursor = 'grabbing';
    };
    fullSvg.onpointermove = e => {
      if (!fvDragging) return;
      const dx = e.clientX - fvStart.x, dy = e.clientY - fvStart.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) fvMoved = true;
      if (!fvMoved) return;
      const rect = fullSvg.getBoundingClientRect();
      fvVB.x = fvStart.vbx - dx * fvVB.w / rect.width;
      fvVB.y = fvStart.vby - dy * fvVB.h / rect.height;
      fullSvg.setAttribute('viewBox', `${fvVB.x} ${fvVB.y} ${fvVB.w} ${fvVB.h}`);
    };
    fullSvg.onpointerup = () => { fvDragged = fvMoved; fvDragging = false; fullSvg.style.cursor = 'grab'; };
    fullSvg.onpointercancel = () => { fvDragging = false; fullSvg.style.cursor = 'grab'; };
    fullSvg.addEventListener('click', e => { if (fvDragged) { e.stopImmediatePropagation(); fvDragged = false; } }, true);
  });

  $('graph-fullview-close').addEventListener('click', () => $('graph-fullview-overlay').classList.add('hidden'));
  $('graph-fullview-overlay').addEventListener('click', e => { if (e.target === $('graph-fullview-overlay')) $('graph-fullview-overlay').classList.add('hidden'); });
}

function addGraphNodeTo(svg, x, y, color, name, r, isCenter, onClick, photo, W, H) {
  const ns = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(ns, 'g');
  if (onClick) { g.style.cursor = 'pointer'; g.addEventListener('click', onClick); }
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', x); circle.setAttribute('cy', y);
  circle.setAttribute('r', r); circle.setAttribute('fill', color);
  if (isCenter) { circle.setAttribute('stroke', 'white'); circle.setAttribute('stroke-width', '2'); }
  g.appendChild(circle);
  if (photo) {
    const clipId = `gf-${Math.random().toString(36).slice(2, 7)}`;
    const defs = document.createElementNS(ns, 'defs');
    const clip = document.createElementNS(ns, 'clipPath');
    clip.setAttribute('id', clipId);
    const cc = document.createElementNS(ns, 'circle');
    cc.setAttribute('cx', x); cc.setAttribute('cy', y); cc.setAttribute('r', r);
    clip.appendChild(cc); defs.appendChild(clip); svg.appendChild(defs);
    const img = document.createElementNS(ns, 'image');
    img.setAttribute('href', photo);
    img.setAttribute('x', x - r); img.setAttribute('y', y - r);
    img.setAttribute('width', r * 2); img.setAttribute('height', r * 2);
    img.setAttribute('clip-path', `url(#${clipId})`);
    img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    img.setAttribute('pointer-events', 'none');
    g.appendChild(img);
  } else {
    const initial = document.createElementNS(ns, 'text');
    initial.setAttribute('x', x); initial.setAttribute('y', y + 5);
    initial.setAttribute('text-anchor', 'middle');
    initial.setAttribute('font-size', isCenter ? '16' : '13');
    initial.setAttribute('font-weight', '700'); initial.setAttribute('fill', 'white');
    initial.setAttribute('pointer-events', 'none');
    initial.textContent = (name || '?')[0];
    g.appendChild(initial);
  }
  const label = document.createElementNS(ns, 'text');
  label.setAttribute('x', x); label.setAttribute('y', y + r + 16);
  label.setAttribute('text-anchor', 'middle'); label.setAttribute('dominant-baseline', 'middle');
  label.setAttribute('font-size', '12'); label.setAttribute('fill', '#6b6b6b');
  label.setAttribute('pointer-events', 'none');
  label.textContent = name || '';
  svg.appendChild(label);
  const lw = label.getComputedTextLength();
  svg.removeChild(label);
  const lbg = document.createElementNS(ns, 'rect');
  lbg.setAttribute('x', x - lw / 2 - 3); lbg.setAttribute('y', y + r + 7);
  lbg.setAttribute('width', lw + 6); lbg.setAttribute('height', '16');
  lbg.setAttribute('fill', 'white'); lbg.setAttribute('rx', '2');
  lbg.setAttribute('pointer-events', 'none');
  g.appendChild(lbg);
  g.appendChild(label);
  svg.appendChild(g);
}

// ---- Firebase Sync ----

function setSyncStatus(status) {
  const dot = $('sync-dot');
  const label = $('sync-label');
  dot.className = 'sync-dot';
  const nowBtn = $('sync-now-btn');
  if (status === 'ok') {
    dot.classList.add('sync-ok');
    label.textContent = '동기화됨';
    nowBtn.classList.remove('hidden');
  } else if (status === 'syncing') {
    dot.classList.add('sync-syncing');
    label.textContent = '동기화 중...';
    nowBtn.classList.remove('hidden');
  } else if (status === 'error') {
    dot.classList.add('sync-error');
    label.textContent = '동기화 오류';
    nowBtn.classList.remove('hidden');
  } else {
    dot.classList.add('sync-none');
    label.textContent = '동기화 미설정';
    nowBtn.classList.add('hidden');
  }
}

// ---- Realtime Database REST helpers ----

function _fbCfg() {
  return JSON.parse(localStorage.getItem('fb-config') || 'null');
}

function _rtdbUrl(path) {
  const cfg = _fbCfg();
  return `https://${cfg.projectId}-default-rtdb.firebaseio.com/${path}.json`;
}

async function _fbGet(path) {
  const res = await fetch(_rtdbUrl(path));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json(); // null if not exists
}

async function _fbSet(path, data) {
  const res = await fetch(_rtdbUrl(path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function _fbDelete(path) {
  const res = await fetch(_rtdbUrl(path), { method: 'DELETE' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function _fbList(path) {
  const res = await fetch(_rtdbUrl(path));
  if (!res.ok) return {};
  return (await res.json()) || {};
}

// ---- Sync ----

function initFirebase() {
  const cfg = _fbCfg();
  if (!cfg || !cfg.projectId) return;
  _fbKey = cfg.syncKey;

  syncFromCloud();

  if (!_visibilityListenerAdded) {
    _visibilityListenerAdded = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncFromCloud();
    });
  }

  if (_pollId) clearInterval(_pollId);
  _pollId = setInterval(() => syncFromCloud(), 60000);
}

async function syncToCloud() {
  if (!_fbKey) return;
  setSyncStatus('syncing');
  try {
    await _fbSet(`writer/${_fbKey}`, {
      data: JSON.stringify(S),
      savedAt: S._savedAt || Date.now(),
    });
    setSyncStatus('ok');
  } catch (e) {
    console.error('Sync to cloud failed', e);
    setSyncStatus('error');
  }
}

function hasLocalContent() {
  return !!(S.documents?.length || S.scenes?.length || S.characters?.length);
}

function _showSyncConflict(remoteDate, localDate, onCloud, onLocal) {
  const fmt = ms => ms ? new Date(ms).toLocaleString('ko-KR') : '알 수 없음';
  showModal('동기화 충돌',
    `<p style="font-size:14px;line-height:1.7;margin:0 0 12px">클라우드와 로컬 양쪽에 데이터가 있습니다.<br>어느 데이터를 사용할까요?</p>
     <div style="font-size:12px;color:var(--text-muted);line-height:1.8">
       <div>☁️ 클라우드: ${fmt(remoteDate)}</div>
       <div>💻 로컬: ${fmt(localDate)}</div>
     </div>`,
    onCloud
  );
  $('modal-confirm').textContent = '클라우드 사용';
  $('modal-cancel').textContent = '로컬 유지';
  $('modal-cancel').onclick = () => { hideModal(); onLocal(); };
}

async function syncFromCloud() {
  if (!_fbKey) return;
  setSyncStatus('syncing');
  try {
    const remote = await _fbGet(`writer/${_fbKey}`);
    const remoteSavedAt = remote ? Number(remote.savedAt) : 0;
    const localSavedAt = S._savedAt || 0;
    const remoteHasData = !!(remote?.data);
    const localHasContent = hasLocalContent();
    const pairedKey = 'synced-' + _fbKey;
    const alreadyPaired = !!localStorage.getItem(pairedKey);

    // 이 기기에서 이 키로 처음 동기화하는데 양쪽 다 데이터 있음 → 선택 요청
    if (!alreadyPaired && remoteHasData && localHasContent) {
      setSyncStatus('ok');
      _showSyncConflict(remoteSavedAt, localSavedAt,
        async () => {
          S = JSON.parse(remote.data);
          try { localStorage.setItem('novel-data-' + ui.novelId, JSON.stringify(S)); } catch {}
          localStorage.setItem(pairedKey, '1');
          renderAll();
        },
        async () => {
          localStorage.setItem(pairedKey, '1');
          await syncToCloud();
        }
      );
      return;
    }

    if (remoteSavedAt > localSavedAt || (remoteHasData && !localHasContent)) {
      S = JSON.parse(remote.data);
      try { localStorage.setItem('novel-data-' + ui.novelId, JSON.stringify(S)); } catch {}
      localStorage.setItem(pairedKey, '1');
      renderAll();
      setSyncStatus('ok');
    } else if (localSavedAt > remoteSavedAt && localHasContent) {
      localStorage.setItem(pairedKey, '1');
      await syncToCloud();
      return;
    } else {
      setSyncStatus('ok');
    }
  } catch (e) {
    console.error('Sync from cloud failed', e);
    setSyncStatus('error');
  }
}

function showSyncSettingsModal() {
  const cfg = _fbCfg() || {};
  const defaultKey = cfg.syncKey || (crypto.randomUUID ? crypto.randomUUID() : uid() + uid() + uid() + uid());

  showModal('설정', `
    <div class="form-group">
      <label class="form-label">사이드바 상단 문구</label>
      <input id="m-phrase" class="form-input" type="text" value="${escAttr(S.project.phrase || '')}" placeholder="나만의 한 마디...">
    </div>
    <div style="border-top:1px solid var(--border);margin:12px 0 8px;padding-top:8px;font-size:12px;font-weight:600;color:var(--text-secondary)">동기화 설정</div>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;line-height:1.5">
      Firebase Console → 프로젝트 설정 → 일반 탭에서 <b>프로젝트 ID</b>를 복사하세요.
    </div>
    <div class="form-group">
      <label class="form-label">프로젝트 ID</label>
      <input id="m-fb-proj" class="form-input" type="text" value="${escAttr(cfg.projectId || '')}" placeholder="my-novel-12345">
    </div>
    <div class="form-group">
      <label class="form-label">동기화 키 — 모든 기기에 동일하게 입력</label>
      <input id="m-fb-key" class="form-input" type="text" value="${escAttr(defaultKey)}" style="font-family:monospace;font-size:12px;width:100%;box-sizing:border-box">
      <div style="display:flex;gap:6px;margin-top:6px">
        <button type="button" class="btn-secondary" style="flex:1" onclick="navigator.clipboard?.writeText(document.getElementById('m-fb-key').value)">복사</button>
        <button type="button" class="btn-secondary" style="flex:1" onclick="document.getElementById('m-fb-key').value='';document.getElementById('m-fb-key').focus()">지우기</button>
      </div>
    </div>
    ${_fbKey ? `<button type="button" id="disconnect-sync-btn" class="btn-secondary" style="color:var(--danger);border-color:var(--danger);margin-top:4px">동기화 연결 끊기</button>` : ''}
    <div style="border-top:1px solid var(--border);margin:16px 0 10px;padding-top:12px;font-size:12px;font-weight:600;color:var(--text-secondary)">백업 / 복원</div>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">클라우드에 현재 소설 상태를 저장하거나 이전 백업으로 복원합니다.</div>
    <button type="button" id="open-backup-btn" class="btn-secondary">백업 / 복원 열기</button>
    <div style="border-top:1px solid var(--border);margin:20px 0 10px;padding-top:12px;font-size:12px;font-weight:600;color:var(--danger)">데이터 초기화</div>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">모든 소설, 메모, 통계, 휴지통 데이터를 삭제합니다. <b>되돌릴 수 없습니다.</b></div>
    <button type="button" id="reset-all-btn" class="btn-secondary" style="color:var(--danger);border-color:var(--danger)">전체 초기화</button>
  `, () => {
    S.project.phrase = $('m-phrase').value.trim();
    renderProjectMeta();
    const projectId = $('m-fb-proj').value.trim();
    const syncKey = $('m-fb-key').value.trim();
    if (projectId) {
      localStorage.setItem('fb-config', JSON.stringify({ projectId, syncKey }));
      _fbKey = null;
      initFirebase();
    }
    save();
  });
  $('open-backup-btn').addEventListener('click', () => { hideModal(); showBackupModal(); });
  $('disconnect-sync-btn')?.addEventListener('click', () => {
    hideModal();
    showConfirm('동기화 연결을 끊을까요?\n\n로컬 데이터는 유지되며 클라우드와의 자동 동기화가 중단됩니다.', () => {
      const oldKey = _fbKey;
      localStorage.removeItem('fb-config');
      if (oldKey) localStorage.removeItem('synced-' + oldKey);
      _fbKey = null;
      if (_pollId) { clearInterval(_pollId); _pollId = null; }
      setSyncStatus('none');
    }, '연결 끊기');
  });
  $('reset-all-btn').addEventListener('click', () => {
    hideModal();
    showConfirm(
      '모든 소설과 데이터를 완전히 삭제합니다.\n\n• 모든 소설 (문서, 플롯, 인물, 상태창)\n• 메모 전체\n• 집필 통계\n• 휴지통\n\n이 작업은 되돌릴 수 없습니다. 계속할까요?',
      () => {
        const registry = JSON.parse(localStorage.getItem('novels-registry') || '[]');
        registry.forEach(n => localStorage.removeItem('novel-data-' + n.id));
        ['novels-registry','global-memos','global-memo-tabs','global-trash','w-stats','ui-state','current-novel-id','global-memos-migrated'].forEach(k => localStorage.removeItem(k));
        location.reload();
      },
      '전체 초기화'
    );
  });
}

// ---- Trash ----

function showTrashModal() {
  const items = [...GT].sort((a, b) => b.deletedAt - a.deletedAt);
  let bodyHtml;
  if (!items.length) {
    bodyHtml = '<div style="text-align:center;padding:20px;color:var(--text-muted)">휴지통이 비어 있습니다.</div>';
  } else {
    bodyHtml = `<div style="display:flex;justify-content:flex-end;margin-bottom:10px">
      <button id="empty-trash-btn" class="btn-secondary" style="color:var(--danger);font-size:12px">휴지통 비우기</button>
    </div>` + items.map(item => {
      const date = new Date(item.deletedAt).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const badge = item.type === 'memo' ? '메모' : '문서';
      return `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-light)">
        <div>
          <span style="font-size:10px;padding:1px 5px;border-radius:3px;background:var(--border);color:var(--text-secondary);margin-right:6px">${badge}</span>
          <span style="font-size:13px">${escHtml(item.title)}</span>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${date}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="btn-secondary restore-trash-btn" data-id="${item.id}" style="font-size:12px;padding:3px 8px">복원</button>
          <button class="btn-icon delete-trash-btn" data-id="${item.id}" title="영구 삭제" style="color:var(--text-muted)">×</button>
        </div>
      </div>`;
    }).join('');
  }

  showModal('휴지통', bodyHtml, null);
  $('modal-confirm').style.display = 'none';
  $('modal-cancel').style.display = 'none';
  document.querySelector('.modal-footer').style.display = 'none';

  if (items.length) {
    document.querySelectorAll('.restore-trash-btn').forEach(btn =>
      btn.addEventListener('click', () => restoreFromTrash(btn.dataset.id)));
    document.querySelectorAll('.delete-trash-btn').forEach(btn =>
      btn.addEventListener('click', () => permanentDeleteFromTrash(btn.dataset.id)));
    $('empty-trash-btn').addEventListener('click', () => {
      showConfirm('휴지통을 비울까요? 복원할 수 없습니다.', () => {
        GT = []; saveGT();
      }, '비우기');
    });
  }
}

function restoreFromTrash(trashId) {
  const item = GT.find(t => t.id === trashId);
  if (!item) return;
  if (item.type === 'memo') {
    GM.push(item.data);
    saveGM();
  } else if (item.type === 'doc') {
    if (item.novelId === ui.novelId) {
      S.documents.push(item.data);
      save();
    } else {
      try {
        const raw = localStorage.getItem('novel-data-' + item.novelId);
        if (raw) {
          const data = JSON.parse(raw);
          data.documents = data.documents || [];
          data.documents.push(item.data);
          localStorage.setItem('novel-data-' + item.novelId, JSON.stringify(data));
        }
      } catch {}
    }
  }
  GT = GT.filter(t => t.id !== trashId);
  saveGT();
  renderAll();
  hideModal();
}

function permanentDeleteFromTrash(trashId) {
  GT = GT.filter(t => t.id !== trashId);
  saveGT();
  showTrashModal();
}

// ---- Backup / Restore ----

async function showBackupModal() {
  if (!_fbKey) {
    alert('동기화 설정 후 사용할 수 있습니다.');
    return;
  }

  showModal('백업 / 복원', '<div style="text-align:center;padding:20px;color:var(--text-muted)">불러오는 중...</div>', createBackup);
  $('modal-confirm').textContent = '+ 지금 백업';

  try {
    const data = await _fbList(`snaps/${_fbKey}`);
    const docs = Object.entries(data)
      .map(([id, val]) => ({ id, ...val }))
      .sort((a, b) => Number(b.savedAt) - Number(a.savedAt))
      .slice(0, 10);

    const body = $('modal-body');
    if (!docs.length) {
      body.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted)">저장된 백업이 없습니다.</div>';
      return;
    }

    body.innerHTML = '';
    docs.forEach(doc => {
      const date = new Date(Number(doc.savedAt)).toLocaleString('ko-KR');
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)';
      row.innerHTML = `
        <span style="font-size:13px">${date}</span>
        <div style="display:flex;gap:6px">
          <button class="btn-secondary restore-btn" data-id="${doc.id}">복원</button>
          <button class="btn-icon delete-snap-btn" data-id="${doc.id}" title="삭제">×</button>
        </div>
      `;
      body.appendChild(row);
    });

    body.querySelectorAll('.restore-btn').forEach(btn =>
      btn.addEventListener('click', () => restoreBackup(btn.dataset.id)));
    body.querySelectorAll('.delete-snap-btn').forEach(btn =>
      btn.addEventListener('click', () => deleteBackup(btn.dataset.id)));
  } catch(e) {
    $('modal-body').innerHTML = '<div style="color:var(--danger);padding:12px">불러오기 실패</div>';
  }
}

async function createBackup() {
  if (!_fbKey) return;
  try {
    const now = Date.now();
    await _fbSet(`snaps/${_fbKey}/${now}`, {
      data: JSON.stringify(S),
      savedAt: now,
    });
  } catch(e) {
    alert('백업 실패');
  }
}

async function restoreBackup(snapId) {
  showConfirm('이 백업으로 복원할까요? 현재 내용이 덮어쓰여집니다.', async () => {
    try {
      const remote = await _fbGet(`snaps/${_fbKey}/${snapId}`);
      if (!remote) return;
      S = JSON.parse(remote.data);
      save();
      await syncToCloud();
      renderAll();
    } catch(e) {
      alert('복원 실패');
    }
  }, '복원');
}

async function deleteBackup(snapId) {
  showConfirm('이 백업을 삭제할까요?', async () => {
    try {
      await _fbDelete(`snaps/${_fbKey}/${snapId}`);
      showBackupModal();
    } catch(e) {
      alert('삭제 실패');
    }
  }, '삭제');
}

// ---- Memo ----

let _memoId = null;

let _memoSidebarCollapsed = false;

function renderMemoTabs() {
  const bar = $('memo-tab-bar');
  bar.innerHTML = '';

  const all = document.createElement('button');
  all.className = 'memo-tab' + (_memoTabId === null ? ' active' : '');
  all.textContent = '전체';
  all.addEventListener('click', () => { _memoTabId = null; renderMemoTabs(); renderMemoList(); });
  bar.appendChild(all);

  GMTabs.forEach(tab => {
    const btn = document.createElement('button');
    btn.className = 'memo-tab' + (_memoTabId === tab.id ? ' active' : '');
    btn.textContent = tab.name;
    btn.addEventListener('click', () => { _memoTabId = tab.id; renderMemoTabs(); renderMemoList(); });

    let pressTimer, _px, _py;
    btn.addEventListener('mousedown', e => {
      _px = e.clientX; _py = e.clientY;
      pressTimer = setTimeout(() => openMemoTabDropdown(tab.id, e), 500);
    });
    btn.addEventListener('mousemove', e => {
      if (Math.abs(e.clientX - _px) > 5 || Math.abs(e.clientY - _py) > 5) clearTimeout(pressTimer);
    });
    btn.addEventListener('mouseup', () => clearTimeout(pressTimer));
    btn.addEventListener('touchstart', e => {
      _px = e.touches[0].clientX; _py = e.touches[0].clientY;
      pressTimer = setTimeout(() => openMemoTabDropdown(tab.id, e.touches[0]), 500);
    }, { passive: true });
    btn.addEventListener('touchmove', e => {
      if (Math.abs(e.touches[0].clientX - _px) > 5 || Math.abs(e.touches[0].clientY - _py) > 5) clearTimeout(pressTimer);
    }, { passive: true });
    btn.addEventListener('touchend', () => clearTimeout(pressTimer));

    bar.appendChild(btn);
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'memo-tab-add';
  addBtn.title = '새 탭';
  addBtn.textContent = '+';
  addBtn.addEventListener('click', addMemoTab);
  bar.appendChild(addBtn);

  const spacer = document.createElement('div');
  spacer.style.flex = '1';
  bar.appendChild(spacer);

  const collapseBtn = document.createElement('button');
  collapseBtn.className = 'memo-sidebar-collapse-btn' + (_memoSidebarCollapsed ? ' is-collapsed' : '');
  collapseBtn.title = _memoSidebarCollapsed ? '펼치기' : '접기';
  collapseBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="10,3 5,8 10,13"/></svg>`;
  collapseBtn.addEventListener('click', () => {
    _memoSidebarCollapsed = !_memoSidebarCollapsed;
    $('memo-sidebar').classList.toggle('collapsed', _memoSidebarCollapsed);
    renderMemoTabs();
  });
  bar.appendChild(collapseBtn);
}

let _memoTabDropdownId = null;
let _memoDropdownJustOpened = false;

function openMemoTabDropdown(tabId, e) {
  _memoTabDropdownId = tabId;
  const dd = $('memo-tab-dropdown');
  dd.classList.remove('hidden');
  dd.style.left = e.clientX + 'px';
  dd.style.top = e.clientY + 'px';
  _memoDropdownJustOpened = true;
}

function closeMemoTabDropdown() {
  $('memo-tab-dropdown').classList.add('hidden');
  _memoTabDropdownId = null;
}

function setupMemoBlockInsert() {
  const btn = $('memo-block-btn');
  const menu = $('memo-block-menu');
  let savedRange = null;

  btn.addEventListener('click', e => {
    e.stopPropagation();
    // 커서 위치 저장
    const sel = window.getSelection();
    if (sel.rangeCount) savedRange = sel.getRangeAt(0).cloneRange();
    menu.classList.toggle('hidden');
  });

  menu.querySelectorAll('[data-block]').forEach(item => {
    item.addEventListener('click', () => {
      menu.classList.add('hidden');
      const type = item.dataset.block;
      const content = $('memo-content');
      content.focus();

      // 블록 엘리먼트 생성
      const block = document.createElement('div');
      block.className = type === 'quote' ? 'memo-quote' : 'memo-callout';

      if (type === 'callout') {
        block.contentEditable = 'false';
        const icon = document.createElement('span');
        icon.className = 'memo-callout-icon';
        const text = document.createElement('span');
        text.className = 'memo-callout-text';
        text.contentEditable = 'true';
        text.innerHTML = '<br>';
        block.append(icon, text);
      }

      // 현재 커서 위치에 삽입
      if (savedRange) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
      const sel = window.getSelection();
      if (sel.rangeCount) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(block);
        // 블록 뒤에 빈 p 추가
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        block.after(p);
        // 커서 위치 조정
        const newRange = document.createRange();
        if (type === 'callout') {
          const textSpan = block.querySelector('.memo-callout-text');
          newRange.setStart(textSpan, 0);
        } else {
          newRange.setStart(block, 0);
        }
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);
      } else {
        content.appendChild(block);
        const p = document.createElement('p'); p.innerHTML = '<br>';
        content.appendChild(p);
      }
      savedRange = null;
    });
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.memo-block-wrap')) menu.classList.add('hidden');
  });

  // 백스페이스로 빈 블록 삭제
  $('memo-content').addEventListener('keydown', e => {
    if (e.key !== 'Backspace') return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.getRangeAt(0).collapsed) return;

    const node = sel.getRangeAt(0).startContainer;
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;

    // 인용 블록: 내용 비었을 때 삭제
    const quote = el.closest('.memo-quote');
    if (quote) {
      const isEmpty = quote.textContent.trim() === '' || quote.innerHTML === '<br>';
      if (isEmpty) { e.preventDefault(); quote.remove(); }
      return;
    }

    // 콜아웃 블록: 텍스트 span 비었을 때 전체 삭제
    const calloutText = el.closest('.memo-callout-text');
    if (calloutText) {
      const isEmpty = calloutText.textContent.trim() === '' || calloutText.innerHTML === '<br>';
      if (isEmpty) {
        e.preventDefault();
        calloutText.closest('.memo-callout')?.remove();
      }
    }
  });
}

function setupMemoTabDropdown() {
  $('memo-tab-rename-btn').addEventListener('click', () => {
    const id = _memoTabDropdownId;
    closeMemoTabDropdown();
    renameMemoTab(id);
  });
  $('memo-tab-delete-btn').addEventListener('click', () => {
    const id = _memoTabDropdownId;
    closeMemoTabDropdown();
    deleteMemoTab(id);
  });
  document.addEventListener('click', e => {
    if (_memoDropdownJustOpened) { _memoDropdownJustOpened = false; return; }
    if (!e.target.closest('#memo-tab-dropdown')) closeMemoTabDropdown();
  });
}

function addMemoTab() {
  showModal('새 탭', '<input id="m-tab-name" class="form-input" placeholder="탭 이름" style="width:100%">', () => {
    const name = $('m-tab-name').value.trim();
    if (!name) return;
    const tab = { id: uid(), name };
    GMTabs.push(tab);
    saveGMTabs();
    _memoTabId = tab.id;
    renderMemoTabs();
    renderMemoList();
  });
  setTimeout(() => $('m-tab-name')?.focus(), 50);
}

function deleteMemoTab(id) {
  const tab = GMTabs.find(t => t.id === id);
  showModal('탭 삭제', `<p style="font-size:14px;color:var(--text)">"${escHtml(tab?.name)}" 탭을 삭제할까요?<br><span style="font-size:12px;color:var(--text-muted)">해당 탭의 메모는 전체로 이동합니다.</span></p>`, () => {
    GMTabs = GMTabs.filter(t => t.id !== id);
    GM.forEach(m => { if (m.tabId === id) m.tabId = null; });
    saveGMTabs();
    saveGM();
    if (_memoTabId === id) _memoTabId = null;
    renderMemoTabs();
    renderMemoList();
  });
}

function renameMemoTab(id) {
  const tab = GMTabs.find(t => t.id === id);
  if (!tab) return;
  showModal('탭 이름 수정', `<input id="m-tab-rename" class="form-input" value="${escAttr(tab.name)}" style="width:100%">`, () => {
    const name = $('m-tab-rename').value.trim();
    if (!name) return;
    tab.name = name;
    saveGMTabs();
    renderMemoTabs();
  });
  setTimeout(() => { const el = $('m-tab-rename'); if (el) { el.focus(); el.select(); } }, 50);
}

function renderMemoView() {
  renderMemoTabs();
  renderMemoList();
  if (_memoId && GM.find(m => m.id === _memoId)) {
    openMemo(_memoId);
  } else {
    _memoId = null;
    $('memo-empty-state').classList.remove('hidden');
    $('memo-editor-area').classList.add('hidden');
  }
}

function renderMemoList() {
  const list = $('memo-list');
  list.innerHTML = '';
  const sorted = [...GM]
    .filter(m => _memoTabId === null ? true : m.tabId === _memoTabId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  sorted.forEach(memo => {
    const plain = memo.content
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(div|p|li|h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    const lines = plain.split('\n').map(l => l.trim()).filter(Boolean);
    const title = lines[0]?.slice(0, 30) || '제목 없음';
    const preview = lines[1]?.slice(0, 40) || '';
    const date = new Date(memo.updatedAt).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
    const item = document.createElement('div');
    item.className = 'memo-item' + (memo.id === _memoId ? ' active' : '');
    item.innerHTML = `
      <div class="memo-item-body">
        <div class="memo-item-title">${escHtml(title)}</div>
        ${preview ? `<div class="memo-item-preview">${escHtml(preview)}</div>` : ''}
        <div class="memo-item-date">${date}</div>
      </div>
      <div class="memo-item-actions">
        <button class="memo-item-btn" title="수정" data-action="edit">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5a2.12 2.12 0 0 1 3 3L5 15l-4 1 1-4Z"/></svg>
        </button>
        <button class="memo-item-btn memo-item-btn-delete" title="삭제" data-action="delete">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3,4 13,4"/><path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="M6 7v5M10 7v5"/><rect x="3" y="4" width="10" height="10" rx="1"/></svg>
        </button>
      </div>
    `;
    item.querySelector('[data-action="edit"]').addEventListener('click', e => {
      e.stopPropagation();
      const opts = [{ id: null, name: '전체 (미분류)' }, ...GMTabs]
        .map(t => `<label class="folder-select-opt"><input type="radio" name="memo-tab" value="${t.id ?? ''}" ${memo.tabId === t.id ? 'checked' : ''}> ${escHtml(t.name)}</label>`)
        .join('');
      showModal('카테고리 변경', `<div class="folder-select-list">${opts}</div>`, () => {
        const sel = document.querySelector('input[name="memo-tab"]:checked');
        if (!sel) return;
        memo.tabId = sel.value === '' ? null : sel.value;
        saveGM();
        renderMemoList();
        if (_memoId === memo.id) openMemo(memo.id);
      });
    });
    item.querySelector('[data-action="delete"]').addEventListener('click', e => {
      e.stopPropagation();
      showConfirm('메모를 삭제할까요?', () => {
        trashMemo(memo);
        GM = GM.filter(m => m.id !== memo.id);
        if (_memoId === memo.id) {
          _memoId = null;
          $('memo-empty-state').classList.remove('hidden');
          $('memo-editor-area').classList.add('hidden');
        }
        saveGM();
        renderMemoList();
      }, '삭제');
    });
    item.addEventListener('click', () => openMemo(memo.id));
    list.appendChild(item);
  });

  const footer = document.createElement('div');
  footer.className = 'memo-list-count';
  footer.textContent = `${sorted.length}건`;
  list.appendChild(footer);
}

function openMemo(memoId) {
  _memoId = memoId;
  const memo = GM.find(m => m.id === memoId);
  if (!memo) return;
  renderMemoList();
  $('memo-empty-state').classList.add('hidden');
  $('memo-editor-area').classList.remove('hidden');
  const date = new Date(memo.updatedAt).toLocaleString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const tab = GMTabs.find(t => t.id === memo.tabId);
  const catLabel = tab ? escHtml(tab.name) + ' · ' : '';
  $('memo-editor-date').innerHTML = catLabel + escHtml(date);
  const content = $('memo-content');
  if (document.activeElement !== content) {
    content.innerHTML = memo.content || '';
    // 구버전 콜아웃 마이그레이션
    content.querySelectorAll('.memo-callout').forEach(callout => {
      // 이모지/텍스트 아이콘 제거
      const icon = callout.querySelector('.memo-callout-icon');
      if (icon) icon.childNodes.forEach(n => { if (n.nodeType === Node.TEXT_NODE) n.remove(); });
      // contenteditable 고정
      callout.contentEditable = 'false';
      const textSpan = callout.querySelector('.memo-callout-text');
      if (textSpan) textSpan.contentEditable = 'true';
    });
  }
}

function addMemo() {
  const memo = { id: uid(), content: '', createdAt: Date.now(), updatedAt: Date.now(), tabId: _memoTabId };
  GM.unshift(memo);
  saveGM();
  if (ui.view === 'memo') {
    renderMemoList();
    openMemo(memo.id);
  }
  return memo;
}
