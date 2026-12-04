'use strict';

// ---- Constants ----

const COLORS = ['#E57373','#81C784','#64B5F6','#FFD54F','#BA68C8','#4DB6AC','#FF8A65','#A1887F','#90A4AE','#F06292'];

const DEFAULT_STATE = () => ({
  project: { title: '새 소설', subtitle: '' },
  attrSchema: [],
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
});

// ---- State ----

let S = {};
let ui = { view: 'plot', sceneId: null, docId: null, charId: null, charViewMode: 'grid' };
let graphVB = { x: 0, y: 0, w: 300, h: 260 };
let _charSort = null;
let _db = null;
let _fbKey = null;
let _unsubSnap = null;
let _syncTimer = null;
let _keepaliveId = null;
let _visibilityListenerAdded = false;

const $ = id => document.getElementById(id);

function uid() { return Math.random().toString(36).slice(2, 9); }

function save() {
  S._savedAt = Date.now();
  try { localStorage.setItem('novel-writer-v1', JSON.stringify(S)); } catch {}
  if (_db && _fbKey) {
    clearTimeout(_syncTimer);
    _syncTimer = setTimeout(() => syncToCloud(), 3000);
  }
}

function load() {
  try {
    const raw = localStorage.getItem('novel-writer-v1');
    S = raw ? JSON.parse(raw) : DEFAULT_STATE();
    // Migrate: ensure all required fields exist
    S.project = S.project || { title: '새 소설', subtitle: '' };
    S.stages = S.stages || DEFAULT_STATE().stages;
    S.characters = S.characters || [];
    S.scenes = S.scenes || [];
    S.folders = S.folders || DEFAULT_STATE().folders;
    S.documents = S.documents || [];
    S.folders.forEach(f => { if (f.open === undefined) f.open = true; });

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
  renderDocTree();
  renderActiveView();
}

function renderProjectMeta() {
  const titleEl = $('project-title');
  if (document.activeElement !== titleEl) titleEl.textContent = S.project.title;

  $('plot-title').textContent = S.project.title;
  $('plot-tab-title').textContent = S.project.title;

  const subEl = $('plot-subtitle');
  if (document.activeElement !== subEl) subEl.textContent = S.project.subtitle || '';
}

// ---- Doc Tree ----

function renderDocTree() {
  const tree = $('document-tree');
  tree.innerHTML = '';

  S.folders.forEach(folder => {
    const wrap = document.createElement('div');
    wrap.className = 'folder-item';

    const header = document.createElement('div');
    header.className = 'folder-header';
    header.innerHTML = `
      <span class="folder-toggle ${folder.open ? 'open' : ''}">▶</span>
      <span style="font-size:13px">📁</span>
      <span class="folder-name">${escHtml(folder.name)}</span>
      <span class="folder-actions">
        <button class="btn-icon" data-action="add-doc" data-folder="${folder.id}" title="문서 추가" style="font-size:14px">+</button>
        <button class="btn-icon" data-action="rename-folder" data-folder="${folder.id}" title="이름 변경" style="font-size:12px">✎</button>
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

    S.documents.filter(d => d.folderId === folder.id).forEach(doc => {
      const item = document.createElement('div');
      item.className = `doc-item ${ui.docId === doc.id ? 'active' : ''}`;
      item.innerHTML = `<span class="doc-item-icon" style="font-size:12px">📄</span>${escHtml(doc.title || '제목 없음')}`;
      item.title = doc.title || '제목 없음';
      item.addEventListener('click', () => openDoc(doc.id));
      children.appendChild(item);
    });

    wrap.appendChild(header);
    wrap.appendChild(children);
    tree.appendChild(wrap);
  });

  // Event delegation for folder actions
  tree.querySelectorAll('[data-action="add-doc"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showAddDocModal(btn.dataset.folder); });
  });
  tree.querySelectorAll('[data-action="rename-folder"]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); showRenameFolderModal(btn.dataset.folder); });
  });
}

// ---- Views ----

function renderActiveView() {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));

  if (ui.view === 'plot') {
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
    $('view-document').classList.add('active');
    renderDocEditor();
  }
}

function switchView(view) {
  ui.view = view;
  renderActiveView();
  if (view !== 'document') renderDocTree(); // update active state
}

// ---- Kanban Board ----

function renderBoard() {
  const board = $('kanban-board');
  board.innerHTML = '';

  S.stages.forEach(stage => {
    const scenes = S.scenes
      .filter(s => s.stageId === stage.id)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const col = document.createElement('div');
    col.className = 'kanban-column';
    col.dataset.stageId = stage.id;

    col.innerHTML = `
      <div class="column-header">
        <span class="column-title">${escHtml(stage.name)}</span>
        <span class="column-count">${scenes.length}</span>
        <div class="column-actions">
          <button class="btn-icon" data-action="rename-stage" data-id="${stage.id}" title="이름 변경" style="font-size:13px">✎</button>
          <button class="btn-icon" data-action="delete-stage" data-id="${stage.id}" title="삭제">×</button>
        </div>
      </div>
      <div class="column-cards" data-stage-id="${stage.id}"></div>
      <button class="add-card-btn" data-action="add-scene" data-stage="${stage.id}">+ 장면 추가</button>
    `;

    const cardsEl = col.querySelector('.column-cards');
    scenes.forEach(scene => cardsEl.appendChild(makeSceneCard(scene)));

    board.appendChild(col);

    Sortable.create(cardsEl, {
      group: 'scenes',
      animation: 150,
      ghostClass: 'sortable-ghost',
      dragClass: 'sortable-drag',
      onEnd(evt) {
        const newStageId = evt.to.dataset.stageId;
        // Update all scenes in destination column
        [...evt.to.querySelectorAll('.scene-card')].forEach((el, idx) => {
          const sc = S.scenes.find(s => s.id === el.dataset.sceneId);
          if (sc) { sc.stageId = newStageId; sc.order = idx; }
        });
        // Update order in source column if different
        if (evt.from !== evt.to) {
          const fromStageId = evt.from.dataset.stageId;
          [...evt.from.querySelectorAll('.scene-card')].forEach((el, idx) => {
            const sc = S.scenes.find(s => s.id === el.dataset.sceneId);
            if (sc) sc.order = idx;
          });
          // Update column counts
          evt.from.closest('.kanban-column').querySelector('.column-count').textContent =
            S.scenes.filter(s => s.stageId === fromStageId).length;
        }
        evt.to.closest('.kanban-column').querySelector('.column-count').textContent =
          S.scenes.filter(s => s.stageId === newStageId).length;
        // Update detail stage label if open scene moved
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
  });

  // Add stage button
  const addBtn = document.createElement('button');
  addBtn.className = 'add-column-btn';
  addBtn.textContent = '+ 단계 추가';
  addBtn.addEventListener('click', showAddStageModal);
  board.appendChild(addBtn);

  // Event delegation for column actions and add-scene
  board.querySelectorAll('[data-action="add-scene"]').forEach(btn => {
    btn.addEventListener('click', () => showAddSceneModal(btn.dataset.stage));
  });
  board.querySelectorAll('[data-action="rename-stage"]').forEach(btn => {
    btn.addEventListener('click', () => showRenameStageModal(btn.dataset.id));
  });
  board.querySelectorAll('[data-action="delete-stage"]').forEach(btn => {
    btn.addEventListener('click', () => deleteStage(btn.dataset.id));
  });
}

function makeSceneCard(scene) {
  const card = document.createElement('div');
  card.className = `scene-card${ui.sceneId === scene.id ? ' selected' : ''}`;
  card.dataset.sceneId = scene.id;

  const chars = (scene.characterIds || [])
    .map(cid => S.characters.find(c => c.id === cid))
    .filter(Boolean);

  const doc = scene.docId ? S.documents.find(d => d.id === scene.docId) : null;

  card.innerHTML = `
    <div class="scene-card-title">${escHtml(scene.title || '제목 없음')}</div>
    ${scene.content ? `<div class="scene-card-preview">${escHtml(scene.content)}</div>` : ''}
    <div class="scene-card-footer">
      <div class="scene-card-avatars">
        ${chars.map(c => `<div class="avatar" style="background:${c.color}" title="${escHtml(c.name)}">${c.name[0]}</div>`).join('')}
      </div>
      ${doc ? `<div class="scene-card-doc">📄 ${escHtml(doc.title || '제목 없음')}</div>` : ''}
    </div>
  `;

  card.addEventListener('click', () => openDetail(scene.id));
  return card;
}

function refreshCard(sceneId) {
  const scene = S.scenes.find(s => s.id === sceneId);
  const old = document.querySelector(`.scene-card[data-scene-id="${sceneId}"]`);
  if (scene && old) old.replaceWith(makeSceneCard(scene));
}

// ---- Characters ----

function renderCharacters() {
  const grid = $('characters-grid');
  grid.innerHTML = '';

  // Destroy previous sortable before rebuilding
  if (_charSort) { try { _charSort.destroy(); } catch(e) {} _charSort = null; }

  // Sync toggle button active state
  $('toggle-grid').classList.toggle('active', ui.charViewMode === 'grid');
  $('toggle-table').classList.toggle('active', ui.charViewMode === 'table');

  if (ui.charViewMode === 'table') {
    grid.classList.add('table-mode');
    renderCharTable(grid);
    return;
  }

  grid.classList.remove('table-mode');
  S.characters.forEach(char => {
    const card = document.createElement('div');
    card.className = 'character-card';
    card.dataset.charId = char.id;
    const cardTags = (char.tags || []).map(t => {
      const tc = tagColor(t);
      return `<span class="char-tag" style="background:${tc.bg};color:${tc.text}">${escHtml(t)}</span>`;
    }).join('');
    card.innerHTML = `
      <div class="avatar lg" style="background:${char.color}">${char.name[0]}</div>
      <div class="char-name">${escHtml(char.name)}</div>
      ${cardTags ? `<div class="char-card-tags">${cardTags}</div>` : ''}
      <div class="char-desc">${escHtml(char.description || '')}</div>
    `;
    card.addEventListener('click', () => openCharDetail(char.id));
    grid.appendChild(card);
  });

  const addCard = document.createElement('button');
  addCard.className = 'add-char-card';
  addCard.innerHTML = '<span>+</span><span>등장인물 추가</span>';
  addCard.addEventListener('click', showAddCharModal);
  grid.appendChild(addCard);

  _charSort = Sortable.create(grid, {
    delay: 400,
    delayOnTouchOnly: false,
    animation: 150,
    filter: '.add-char-card',
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    onEnd() {
      const ids = [...grid.querySelectorAll('.character-card')].map(el => el.dataset.charId);
      S.characters.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      save();
    },
  });
}

function renderCharTable(container) {
  const wrap = document.createElement('div');
  wrap.className = 'char-table-wrap';
  const table = document.createElement('table');
  table.className = 'char-table';

  // Header
  const thead = document.createElement('thead');
  const hRow = document.createElement('tr');
  ['이름', '태그', ...S.attrSchema].forEach(col => {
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
    tdName.innerHTML = `<span class="avatar" style="background:${char.color}">${char.name[0]}</span><span>${escHtml(char.name)}</span>`;
    tr.appendChild(tdName);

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

  _charSort = Sortable.create(tbody, {
    delay: 400,
    delayOnTouchOnly: false,
    animation: 150,
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    onEnd() {
      const ids = [...tbody.querySelectorAll('tr')].map(el => el.dataset.charId);
      S.characters.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      save();
    },
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'char-table-add';
  addBtn.textContent = '+ 등장인물 추가';
  addBtn.addEventListener('click', showAddCharModal);
  wrap.appendChild(addBtn);

  container.appendChild(wrap);
}

// ---- Doc Editor ----

function openDoc(docId) {
  ui.docId = docId;
  ui.view = 'document';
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
  if (document.activeElement !== bodyEl) bodyEl.innerHTML = doc.content || '';
}

// ---- Detail Panel ----

function openDetail(sceneId) {
  const scene = S.scenes.find(s => s.id === sceneId);
  if (!scene) return;
  ui.sceneId = sceneId;

  $('detail-panel').classList.remove('closed');

  const stage = S.stages.find(st => st.id === scene.stageId);
  $('detail-stage-label').textContent = stage ? `t. ${stage.name}` : '';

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
      btn.innerHTML = `<div class="avatar" style="background:${char.color}">${char.name[0]}</div>${escHtml(char.name)}`;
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
    if (!confirm('이 장면을 삭제할까요?')) return;
    S.scenes = S.scenes.filter(s => s.id !== ui.sceneId);
    save();
    closeDetail();
    renderBoard();
  });
}

// ---- Auto-save: doc editor ----

function setupDocAutoSave() {
  let timer;

  $('doc-title').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const doc = S.documents.find(d => d.id === ui.docId);
      if (!doc) return;
      doc.title = $('doc-title').textContent.trim() || '제목 없음';
      save();
      renderDocTree();
    }, 400);
  });

  $('doc-body').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const doc = S.documents.find(d => d.id === ui.docId);
      if (!doc) return;
      doc.content = $('doc-body').innerHTML;
      save();
    }, 400);
  });
}

// ---- Auto-save: project meta ----

function setupProjectAutoSave() {
  $('project-title').addEventListener('input', () => {
    S.project.title = $('project-title').textContent.trim() || '새 소설';
    $('plot-title').textContent = S.project.title;
    $('plot-tab-title').textContent = S.project.title;
    save();
  });

  $('plot-subtitle').addEventListener('input', () => {
    S.project.subtitle = $('plot-subtitle').textContent.trim();
    save();
  });
}

// ---- Search ----

function setupSearch() {
  const input = $('search-input');
  const resultsEl = $('search-results');

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { resultsEl.classList.add('hidden'); return; }

    const hits = [
      ...S.scenes.filter(s => (s.title + s.content).toLowerCase().includes(q))
        .map(s => ({ kind: 'scene', id: s.id, title: s.title || '제목 없음', type: '장면' })),
      ...S.documents.filter(d => (d.title + (d.content || '')).toLowerCase().includes(q))
        .map(d => ({ kind: 'doc', id: d.id, title: d.title || '제목 없음', type: '문서' })),
      ...S.characters.filter(c => c.name.toLowerCase().includes(q))
        .map(c => ({ kind: 'char', id: c.id, title: c.name, type: '등장인물' })),
    ];

    if (hits.length === 0) {
      resultsEl.innerHTML = '<div class="search-empty">결과 없음</div>';
    } else {
      resultsEl.innerHTML = hits.map(h => `
        <div class="search-result-item" data-kind="${h.kind}" data-id="${h.id}">
          <div class="search-result-title">${escHtml(h.title)}</div>
          <div class="search-result-type">${h.type}</div>
        </div>
      `).join('');
      resultsEl.querySelectorAll('.search-result-item').forEach(el => {
        el.addEventListener('click', () => {
          const { kind, id } = el.dataset;
          if (kind === 'scene') {
            switchView('plot');
            setTimeout(() => openDetail(id), 60);
          } else if (kind === 'doc') {
            openDoc(id);
          } else if (kind === 'char') {
            switchView('characters');
          }
          input.value = '';
          resultsEl.classList.add('hidden');
        });
      });
    }
    resultsEl.classList.remove('hidden');
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.sidebar-search')) resultsEl.classList.add('hidden');
  });
}

// ---- Modals ----

let onConfirmCb = null;

function showModal(title, bodyHtml, onConfirm) {
  $('modal-title').textContent = title;
  $('modal-body').innerHTML = bodyHtml;
  $('modal-confirm').textContent = '확인';
  onConfirmCb = onConfirm;
  $('modal-overlay').classList.remove('hidden');
  // Remove any leftover delete button from previous modal
  const existingDel = $('modal-footer-delete');
  if (existingDel) existingDel.remove();
}

function hideModal() {
  $('modal-overlay').classList.add('hidden');
  $('modal-body').innerHTML = '';
  onConfirmCb = null;
  const existingDel = $('modal-footer-delete');
  if (existingDel) existingDel.remove();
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
function showAddStageModal() {
  showModal('단계 추가', `
    <div class="form-group">
      <label class="form-label">단계 이름</label>
      <input id="m-stage-name" class="form-input" type="text" placeholder="예: 발단, 전개, 절정...">
    </div>
  `, () => {
    const name = $('m-stage-name').value.trim();
    if (!name) return;
    S.stages.push({ id: uid(), name });
    save();
    renderBoard();
  });
  setTimeout(() => $('m-stage-name')?.focus(), 60);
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
  if (!confirm(`"${stage.name}" 단계를 삭제할까요?\n이 단계의 장면도 모두 삭제됩니다.`)) return;
  S.stages = S.stages.filter(s => s.id !== stageId);
  S.scenes = S.scenes.filter(s => s.stageId !== stageId);
  if (ui.sceneId && !S.scenes.find(s => s.id === ui.sceneId)) closeDetail();
  save();
  renderBoard();
}

// Character modals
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

function showAddCharModal() {
  showModal('등장인물 추가', `
    <div class="form-group">
      <label class="form-label">이름</label>
      <input id="m-char-name" class="form-input" type="text" placeholder="등장인물 이름">
    </div>
    <div class="form-group">
      <label class="form-label">색상</label>
      <div class="color-picker">${colorPickerHtml(null)}</div>
    </div>
  `, () => {
    const name = $('m-char-name').value.trim();
    if (!name) return;
    const newChar = {
      id: uid(), name, color: getSelectedColor(),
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
  setTimeout(() => { $('m-char-name')?.focus(); activateColorPicker(); }, 60);
}

function showChangeColorModal(charId) {
  const char = S.characters.find(c => c.id === charId);
  if (!char) return;
  showModal('색상 변경', `
    <div class="form-group">
      <label class="form-label">색상 선택</label>
      <div class="color-picker">${colorPickerHtml(char.color)}</div>
    </div>
  `, () => {
    char.color = getSelectedColor();
    save();
    // Update avatar in detail view
    const av = $('char-detail-avatar');
    if (av) { av.style.background = char.color; }
    renderBoard();
    if (ui.sceneId) openDetail(ui.sceneId);
  });
  setTimeout(activateColorPicker, 60);
}

// Folder modals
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
    $('sidebar').classList.add('collapsed');
    $('sidebar-open-btn').classList.remove('hidden');
  });
  $('sidebar-open-btn').addEventListener('click', () => {
    $('sidebar').classList.remove('collapsed');
    $('sidebar-open-btn').classList.add('hidden');
  });
}

// ---- Nav ----

function setupNav() {
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  $('add-character-btn').addEventListener('click', showAddCharModal);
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
  $('sync-now-btn').addEventListener('click', () => syncToCloud());
  $('backup-btn').addEventListener('click', showBackupModal);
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

function init() {
  load();
  renderAll();
  setupDetailAutoSave();
  setupDocAutoSave();
  setupProjectAutoSave();
  setupSearch();
  setupSidebarToggle();
  setupNav();
  setupModalEvents();
  setupCharDetailEvents();
  initFirebase();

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

function renderCharDetail(charId) {
  const char = S.characters.find(c => c.id === charId);
  if (!char) { switchView('characters'); return; }

  // Backlinks: scenes that include this character
  const blCount = S.scenes.filter(s => (s.characterIds || []).includes(charId)).length;
  $('char-backlinks').textContent = blCount > 0 ? `🔗 ${blCount}개의 백링크` : '';

  // Avatar
  const av = $('char-detail-avatar');
  av.textContent = char.name[0] || '?';
  av.style.background = char.color;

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

    // Deletes key from ALL characters
    const del = document.createElement('button');
    del.className = 'btn-icon char-prop-del';
    del.textContent = '×';
    del.title = `"${key}" 속성을 모든 인물에서 삭제`;
    del.addEventListener('click', () => {
      if (!confirm(`"${key}" 속성을 모든 등장인물에서 삭제할까요?`)) return;
      S.attrSchema = S.attrSchema.filter(k => k !== key);
      S.characters.forEach(c => { if (c.attributes) delete c.attributes[key]; });
      save();
      renderCharAttrs(char);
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
    dot.style.background = target ? target.color : '#ccc';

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
    addGraphNode(svg, cx, cy, char.color, char.name, 20, true, null);
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', cx); t.setAttribute('y', cy + 36);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '10');
    t.setAttribute('fill', '#ccc');
    t.textContent = '관계를 추가하세요';
    svg.appendChild(t);
    return;
  }

  const r = Math.min(W, H) * 0.33;

  // Edges first (render below nodes)
  rels.forEach((rel, i) => {
    const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);

    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', cx); line.setAttribute('y1', cy);
    line.setAttribute('x2', x); line.setAttribute('y2', y);
    line.setAttribute('stroke', '#d1d5db'); line.setAttribute('stroke-width', '1.5');
    svg.appendChild(line);

    const mx = (cx + x) / 2, my = (cy + y) / 2;
    const lt = document.createElementNS(ns, 'text');
    lt.setAttribute('x', mx); lt.setAttribute('y', my - 4);
    lt.setAttribute('text-anchor', 'middle');
    lt.setAttribute('font-size', '9'); lt.setAttribute('fill', '#9b9a97');
    lt.textContent = rel.label || '';
    svg.appendChild(lt);
  });

  // Center node
  addGraphNode(svg, cx, cy, char.color, char.name, 20, true, null);

  // Target nodes
  rels.forEach((rel, i) => {
    const angle = (i / rels.length) * 2 * Math.PI - Math.PI / 2;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    const target = S.characters.find(c => c.id === rel.targetId);
    addGraphNode(svg, x, y, target ? target.color : '#ccc', target ? target.name : '?', 14, false,
      target ? () => openCharDetail(target.id) : null);
  });
}

function addGraphNode(svg, x, y, color, name, r, isCenter, onClick) {
  const ns = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(ns, 'g');
  if (onClick) { g.style.cursor = 'pointer'; g.addEventListener('click', onClick); }

  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', x); circle.setAttribute('cy', y);
  circle.setAttribute('r', r); circle.setAttribute('fill', color);
  if (isCenter) { circle.setAttribute('stroke', 'white'); circle.setAttribute('stroke-width', '2'); }
  g.appendChild(circle);

  const initial = document.createElementNS(ns, 'text');
  initial.setAttribute('x', x); initial.setAttribute('y', y + 4);
  initial.setAttribute('text-anchor', 'middle');
  initial.setAttribute('font-size', isCenter ? '12' : '10');
  initial.setAttribute('font-weight', '700'); initial.setAttribute('fill', 'white');
  initial.setAttribute('pointer-events', 'none');
  initial.textContent = (name || '?')[0];
  g.appendChild(initial);

  const label = document.createElementNS(ns, 'text');
  label.setAttribute('x', x); label.setAttribute('y', y + r + 13);
  label.setAttribute('text-anchor', 'middle');
  label.setAttribute('font-size', '10'); label.setAttribute('fill', '#374151');
  label.setAttribute('pointer-events', 'none');
  label.textContent = name && name.length > 7 ? name.slice(0, 6) + '…' : (name || '?');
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
      if (!confirm(`"${section.title}" 섹션을 삭제할까요?`)) return;
      char.sections.splice(i, 1);
      save();
      renderCharSections(char);
      renderCharToc(char);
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
  toc.innerHTML = '';
  (char.sections || []).forEach(section => {
    const a = document.createElement('a');
    a.className = 'char-toc-item';
    a.textContent = section.title;
    a.href = '#';
    a.addEventListener('click', e => {
      e.preventDefault();
      $(`section-${section.id}`)?.scrollIntoView({ behavior: 'smooth' });
    });
    toc.appendChild(a);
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
    if (!char || !confirm(`"${char.name}"을(를) 삭제할까요?`)) return;
    S.characters = S.characters.filter(c => c.id !== ui.charId);
    S.scenes.forEach(s => { s.characterIds = (s.characterIds || []).filter(id => id !== ui.charId); });
    save();
    switchView('characters');
  });

  $('char-detail-avatar').addEventListener('click', () => showChangeColorModal(ui.charId));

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

function initFirebase() {
  try {
    const cfg = JSON.parse(localStorage.getItem('fb-config') || 'null');
    if (!cfg || !cfg.apiKey || !cfg.projectId) return;
    if (!firebase.apps.length) {
      firebase.initializeApp({ apiKey: cfg.apiKey, projectId: cfg.projectId, appId: cfg.appId });
    }
    _db = firebase.firestore();
    _fbKey = cfg.syncKey;

    // Keepalive: re-enable network every 30s to prevent idle disconnect
    if (_keepaliveId) clearInterval(_keepaliveId);
    _keepaliveId = setInterval(() => { if (_db) _db.enableNetwork().catch(() => {}); }, 30000);

    // Reconnect when tab becomes visible (mobile browser background kill)
    if (!_visibilityListenerAdded) {
      _visibilityListenerAdded = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && _db) {
          _db.enableNetwork().then(() => startRealtimeSync()).catch(() => {});
        }
      });
    }

    setSyncStatus('syncing');
    _db.enableNetwork()
      .then(() => startRealtimeSync())
      .catch(() => setSyncStatus('error'));

  } catch (e) {
    console.error('Firebase init error', e);
    setSyncStatus('error');
  }
}

function startRealtimeSync() {
  if (_unsubSnap) { _unsubSnap(); _unsubSnap = null; }
  _unsubSnap = _db.collection('writer').doc(_fbKey).onSnapshot(
    { includeMetadataChanges: true },
    doc => {
      if (doc.metadata.fromCache) return; // 캐시 데이터 무시, 서버 응답만 처리
      if (doc.exists) {
        const remote = doc.data();
        if ((remote.savedAt || 0) > (S._savedAt || 0)) {
          S = JSON.parse(remote.data);
          try { localStorage.setItem('novel-writer-v1', JSON.stringify(S)); } catch {}
          renderAll();
        }
      }
      setSyncStatus('ok');
    },
    err => {
      console.error('Realtime sync error', err);
      setSyncStatus('error');
      if (err.code !== 'permission-denied') {
        setTimeout(() => _db.enableNetwork().then(() => startRealtimeSync()).catch(() => {}), 15000);
      }
    }
  );
}

async function syncToCloud() {
  if (!_db || !_fbKey) return;
  setSyncStatus('syncing');
  try {
    await _db.enableNetwork();
    await _db.collection('writer').doc(_fbKey).set({
      data: JSON.stringify(S),
      savedAt: S._savedAt || Date.now(),
    });
    setSyncStatus('ok');
  } catch (e) {
    console.error('Sync to cloud failed', e);
    setSyncStatus('error');
  }
}

function showSyncSettingsModal() {
  const cfg = JSON.parse(localStorage.getItem('fb-config') || '{}');
  const defaultKey = cfg.syncKey || (typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : uid() + uid() + uid() + uid());

  showModal('동기화 설정 (Firebase)', `
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;line-height:1.5">
      Firebase Console → 프로젝트 설정 → 웹 앱 SDK 구성에서 아래 값을 복사하세요.
    </div>
    <div class="form-group">
      <label class="form-label">apiKey</label>
      <input id="m-fb-api" class="form-input" type="text" value="${escAttr(cfg.apiKey || '')}" placeholder="AIzaSy...">
    </div>
    <div class="form-group">
      <label class="form-label">projectId</label>
      <input id="m-fb-proj" class="form-input" type="text" value="${escAttr(cfg.projectId || '')}" placeholder="my-novel-12345">
    </div>
    <div class="form-group">
      <label class="form-label">appId</label>
      <input id="m-fb-app" class="form-input" type="text" value="${escAttr(cfg.appId || '')}" placeholder="1:123456:web:abc...">
    </div>
    <div class="form-group">
      <label class="form-label">동기화 키 — PC와 iPad에 동일하게 입력</label>
      <div style="display:flex;gap:6px;align-items:center">
        <input id="m-fb-key" class="form-input" type="text" value="${escAttr(defaultKey)}" style="flex:1;font-family:monospace;font-size:11px">
        <button type="button" class="btn-secondary" style="white-space:nowrap" onclick="navigator.clipboard?.writeText($('m-fb-key').value)">복사</button>
      </div>
    </div>
    <div style="font-size:11px;color:var(--text-muted);line-height:1.5;margin-top:4px">
      Firestore 보안 규칙은 테스트 모드(30일 허용) 또는 아래 규칙으로 설정하세요:<br>
      <code style="font-size:10px">allow read, write: if true;</code>
    </div>
  `, () => {
    const apiKey = $('m-fb-api').value.trim();
    const projectId = $('m-fb-proj').value.trim();
    const appId = $('m-fb-app').value.trim();
    const syncKey = $('m-fb-key').value.trim();
    if (!apiKey || !projectId) return;
    localStorage.setItem('fb-config', JSON.stringify({ apiKey, projectId, appId, syncKey }));
    if (_unsubSnap) { _unsubSnap(); _unsubSnap = null; }
    _db = null;
    _fbKey = null;
    initFirebase();
  });
}

// ---- Backup / Restore ----

async function showBackupModal() {
  if (!_db || !_fbKey) {
    alert('동기화 설정 후 사용할 수 있습니다.');
    return;
  }

  showModal('백업 / 복원', '<div style="text-align:center;padding:20px;color:var(--text-muted)">불러오는 중...</div>', createBackup);
  $('modal-confirm').textContent = '+ 지금 백업';

  try {
    await _db.enableNetwork();
    const result = await _db.collection('writer').doc(_fbKey).collection('snaps')
      .orderBy('savedAt', 'desc').limit(10).get();

    const body = $('modal-body');
    if (result.empty) {
      body.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted)">저장된 백업이 없습니다.</div>';
      return;
    }

    body.innerHTML = '';
    result.docs.forEach(doc => {
      const date = new Date(doc.data().savedAt).toLocaleString('ko-KR');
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
  if (!_db || !_fbKey) return;
  try {
    await _db.enableNetwork();
    const now = Date.now();
    await _db.collection('writer').doc(_fbKey).collection('snaps').doc(String(now)).set({
      data: JSON.stringify(S),
      savedAt: now,
    });
  } catch(e) {
    alert('백업 실패');
  }
}

async function restoreBackup(snapId) {
  if (!confirm('이 백업으로 복원할까요? 현재 내용이 덮어쓰여집니다.')) return;
  hideModal();
  try {
    await _db.enableNetwork();
    const doc = await _db.collection('writer').doc(_fbKey).collection('snaps').doc(snapId).get();
    if (!doc.exists) return;
    S = JSON.parse(doc.data().data);
    save();
    await syncToCloud();
    renderAll();
  } catch(e) {
    alert('복원 실패');
  }
}

async function deleteBackup(snapId) {
  if (!confirm('이 백업을 삭제할까요?')) return;
  try {
    await _db.collection('writer').doc(_fbKey).collection('snaps').doc(snapId).delete();
    showBackupModal();
  } catch(e) {
    alert('삭제 실패');
  }
}
