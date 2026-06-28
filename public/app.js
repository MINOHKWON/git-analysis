const PALETTE = [
  '#58a6ff', '#bc8cff', '#3fb950', '#f0883e',
  '#f85149', '#79c0ff', '#d2a8ff', '#56d364',
  '#ffa657', '#ff7b72', '#39d353', '#a5d6ff'
];

let commitChart = null;
let linesChart = null;
let _allContributors = [];

// ──────────────────────────────────────────────
// 체크리스트 관리
// ──────────────────────────────────────────────

const PRESETS = [
  { id: 'p-empty-catch', name: '빈 catch 블록 — 예외 묵살', severity: 'medium',
    pattern: 'catch\\s*\\([^)]*\\)\\s*\\{\\s*\\}', langs: ['js','jsx','ts','tsx','java','cs'] },
  { id: 'p-bare-except', name: 'bare except — 모든 예외 무시', severity: 'medium',
    pattern: '^\\s*except\\s*:', langs: ['py'] },
  { id: 'p-async-no-catch', name: 'Promise .then 없이 .catch 누락', severity: 'medium',
    pattern: '\\.then\\s*\\([^)]+\\)\\s*;', langs: ['js','jsx','ts','tsx'] },
  { id: 'p-null-deref', name: 'null 반환값 미체크 접근', severity: 'medium',
    pattern: 'getOrDefault\\(|orElse\\(null\\)|\\?\\s*\\.', langs: null },
  { id: 'p-magic-number', name: '하드코딩 매직 넘버', severity: 'low',
    pattern: '(?<![a-zA-Z0-9_\'"`])[2-9]\\d{3,}(?![a-zA-Z0-9_\'"`.])', langs: null },
  { id: 'p-global-var', name: '전역 변수 직접 할당', severity: 'low',
    pattern: '(?:window|global)\\s*\\.\\s*\\w+\\s*=', langs: ['js','jsx','ts','tsx'] },
  { id: 'p-infinite-loop', name: '무한루프 위험 (while true)', severity: 'medium',
    pattern: 'while\\s*\\(\\s*(?:true|1)\\s*\\)', langs: null },
  { id: 'p-sensitive-log', name: '민감 정보 로그 출력 가능성', severity: 'high',
    pattern: '(?:log|print|puts).*(?:password|token|secret|key)', langs: null },
  { id: 'p-todo', name: 'TODO/FIXME 미처리 항목', severity: 'low',
    pattern: '\\b(?:TODO|FIXME|HACK|XXX)\\b', langs: null },
  { id: 'p-long-param', name: '파라미터 과다 함수 (5개 초과)', severity: 'low',
    pattern: 'function\\s+\\w+\\s*\\([^)]{60,}\\)', langs: ['js','jsx','ts','tsx','java','php'] },
  { id: 'p-deprecated', name: 'deprecated 표시 코드 사용', severity: 'medium',
    pattern: '@[Dd]eprecated|#\\s*deprecated|//\\s*deprecated', langs: null },
  { id: 'p-hardcoded-ip', name: '하드코딩 IP 주소', severity: 'medium',
    pattern: '[\'"]\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}[\'"]', langs: null },
  { id: 'p-sleep', name: '코드 내 sleep/delay 하드코딩', severity: 'low',
    pattern: '(?:sleep|delay|setTimeout)\\s*\\(\\s*\\d{4,}', langs: null },
  { id: 'p-raw-sql', name: 'ORM 없이 raw SQL 직접 작성', severity: 'medium',
    pattern: 'execute\\s*\\([\'"]\\s*(?:SELECT|INSERT|UPDATE|DELETE)', langs: null },
];

const CL_STORAGE_KEY = 'git-analysis-checklist';
const CL_PROFILES_KEY = 'git-analysis-profiles';

function loadChecklist() {
  try { return JSON.parse(localStorage.getItem(CL_STORAGE_KEY)) || []; } catch { return []; }
}
function saveChecklist(items) {
  localStorage.setItem(CL_STORAGE_KEY, JSON.stringify(items));
}
function loadProfiles() {
  try { return JSON.parse(localStorage.getItem(CL_PROFILES_KEY)) || {}; } catch { return {}; }
}
function saveProfiles(profiles) {
  localStorage.setItem(CL_PROFILES_KEY, JSON.stringify(profiles));
}

function renderChecklist() {
  const items = loadChecklist();
  const container = document.getElementById('checklistItems');

  if (!items.length) {
    container.innerHTML = '<p class="cl-empty">항목이 없습니다. 프리셋을 추가하거나 직접 만들어보세요.</p>';
  } else {
    container.innerHTML = items.map((item, i) => `
      <div class="cl-item ${item.enabled ? '' : 'disabled'}" id="cli-${i}">
        <button class="cl-item-toggle ${item.enabled ? 'on' : ''}"
          onclick="toggleItem(${i})" title="${item.enabled ? '비활성화' : '활성화'}"></button>
        <span class="cl-item-name">${esc(item.name)}</span>
        ${item.pattern ? `<span class="cl-item-meta">${esc(item.pattern.slice(0, 28))}…</span>` : ''}
        <span class="cl-item-sev ${item.severity}">${{high:'위험',medium:'경고',low:'낮음'}[item.severity]||item.severity}</span>
        <div class="cl-item-actions">
          <button class="cl-icon-btn" onclick="openEditModal(${i})">편집</button>
          <button class="cl-icon-btn del" onclick="deleteItem(${i})">삭제</button>
        </div>
      </div>
    `).join('');
  }

  // 프리셋 칩
  const addedIds = new Set(items.map(i => i.id));
  document.getElementById('presetChips').innerHTML = PRESETS.map(p => `
    <span class="preset-chip ${addedIds.has(p.id) ? 'added' : ''}"
      onclick="${addedIds.has(p.id) ? '' : `addPreset('${p.id}')`}">
      ${esc(p.name)}
    </span>
  `).join('');

  // 프로필 셀렉트
  const profiles = loadProfiles();
  const sel = document.getElementById('profileSelect');
  sel.innerHTML = '<option value="">프로필 불러오기...</option>' +
    Object.keys(profiles).map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
}

function toggleChecklistPanel() {
  const panel = document.getElementById('checklistPanel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) renderChecklist();
}

function toggleItem(i) {
  const items = loadChecklist();
  items[i].enabled = !items[i].enabled;
  saveChecklist(items);
  renderChecklist();
}

function deleteItem(i) {
  const items = loadChecklist();
  items.splice(i, 1);
  saveChecklist(items);
  renderChecklist();
}

function addPreset(id) {
  const preset = PRESETS.find(p => p.id === id);
  if (!preset) return;
  const items = loadChecklist();
  if (items.find(i => i.id === id)) return;
  items.push({ ...preset, enabled: true });
  saveChecklist(items);
  renderChecklist();
}

function openAddModal() {
  document.getElementById('modalTitle').textContent = '체크리스트 항목 추가';
  document.getElementById('editingId').value = '';
  document.getElementById('clName').value = '';
  document.getElementById('clPattern').value = '';
  document.getElementById('clLangs').value = '';
  document.getElementById('clSeverity').value = 'medium';
  document.getElementById('addModal').classList.remove('hidden');
  document.getElementById('clName').focus();
}

function openEditModal(i) {
  const item = loadChecklist()[i];
  document.getElementById('modalTitle').textContent = '항목 편집';
  document.getElementById('editingId').value = String(i);
  document.getElementById('clName').value = item.name;
  document.getElementById('clPattern').value = item.pattern || '';
  document.getElementById('clLangs').value = item.langs ? item.langs.join(',') : '';
  document.getElementById('clSeverity').value = item.severity || 'medium';
  document.getElementById('addModal').classList.remove('hidden');
}

function closeModal() { document.getElementById('addModal').classList.add('hidden'); }
function closeModalOutside(e) { if (e.target.id === 'addModal') closeModal(); }

function saveItem() {
  const name = document.getElementById('clName').value.trim();
  if (!name) { alert('이름을 입력해주세요'); return; }

  const pattern = document.getElementById('clPattern').value.trim();
  const langsRaw = document.getElementById('clLangs').value.trim();
  const langs = langsRaw ? langsRaw.split(',').map(s => s.trim()).filter(Boolean) : null;
  const severity = document.getElementById('clSeverity').value;

  const items = loadChecklist();
  const editIdx = document.getElementById('editingId').value;

  const item = {
    id: editIdx !== '' ? items[+editIdx].id : ('custom-' + Date.now()),
    name, pattern, langs, severity, enabled: true
  };

  if (editIdx !== '') {
    items[+editIdx] = { ...items[+editIdx], ...item };
  } else {
    items.push(item);
  }

  saveChecklist(items);
  closeModal();
  renderChecklist();
}

function saveProfile() { document.getElementById('saveModal').classList.remove('hidden'); }
function closeSaveModal() { document.getElementById('saveModal').classList.add('hidden'); }
function closeSaveModalOutside(e) { if (e.target.id === 'saveModal') closeSaveModal(); }

function confirmSaveProfile() {
  const name = document.getElementById('profileName').value.trim();
  if (!name) { alert('프로필 이름을 입력해주세요'); return; }
  const profiles = loadProfiles();
  profiles[name] = loadChecklist();
  saveProfiles(profiles);
  closeSaveModal();
  renderChecklist();
  alert(`"${name}" 프로필이 저장되었습니다.`);
}

function loadProfile(name) {
  if (!name) return;
  const profiles = loadProfiles();
  if (profiles[name]) {
    saveChecklist(profiles[name]);
    renderChecklist();
  }
  document.getElementById('profileSelect').value = '';
}

// 초기화
document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('checklistPanel').classList.contains('hidden')) {
    renderChecklist();
  }
});

function setRange(days, btn) {
  document.querySelectorAll('.quick-range-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  const dateFrom = document.getElementById('dateFrom');
  const dateTo = document.getElementById('dateTo');
  if (days === 0) {
    dateFrom.value = '';
    dateTo.value = '';
    return;
  }
  const today = new Date();
  const from = new Date(today.getTime() - days * 86400000);
  dateFrom.value = from.toISOString().slice(0, 10);
  dateTo.value = today.toISOString().slice(0, 10);
}

function clearActiveRange() {
  document.querySelectorAll('.quick-range-btn').forEach(b => b.classList.remove('active'));
}

let _lastIncludeMerges = false;

async function analyze() {
  const repoPath = document.getElementById('repoPath').value.trim();
  if (!repoPath) { showError('저장소 경로를 입력해주세요'); return; }
  _lastRepoPath = repoPath;
  _lastIncludeMerges = document.getElementById('includeMerges').checked;
  await fetchAndRender();
}

async function applyDateRange() {
  if (!_lastRepoPath) return;
  await fetchAndRender();
}

async function fetchAndRender() {
  const since = document.getElementById('dateFrom') ? (document.getElementById('dateFrom').value || undefined) : undefined;
  const until = document.getElementById('dateTo') ? (document.getElementById('dateTo').value || undefined) : undefined;
  const errorEl = document.getElementById('error');
  const loadingEl = document.getElementById('loading');
  const resultsEl = document.getElementById('results');
  const btn = document.getElementById('analyzeBtn');

  errorEl.classList.add('hidden');
  resultsEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');
  btn.disabled = true;

  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath: _lastRepoPath, includeMerges: _lastIncludeMerges, since, until })
    });
    const data = await res.json();

    if (!res.ok) { showError(data.error || '분석 실패'); return; }
    if (!data.contributors.length) { showError('커밋 이력이 없는 저장소입니다'); return; }

    renderResults(data);
    resultsEl.classList.remove('hidden');
    resultsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });

  } catch (err) {
    showError('서버 연결 실패. 서버가 실행 중인지 확인하세요.');
  } finally {
    loadingEl.classList.add('hidden');
    btn.disabled = false;
  }
}

function showError(msg) {
  const el = document.getElementById('error');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function renderResults({ contributors, totalCommits }) {
  _allContributors = contributors;
  const totalLines = contributors.reduce((s, c) => s + c.linesAdded, 0);
  const allDates = contributors.flatMap(c => c.commitDates).sort();

  document.getElementById('totalCommits').textContent = totalCommits.toLocaleString();
  document.getElementById('totalContributors').textContent = contributors.length;
  document.getElementById('totalLines').textContent = totalLines.toLocaleString();

  if (allDates.length) {
    const first = allDates[0];
    const last = allDates[allDates.length - 1];
    document.getElementById('dateRange').textContent =
      first === last ? first : `${first.slice(2)} ~ ${last.slice(2)}`;
  }

  renderCommitChart(contributors);
  renderLinesChart(contributors);
  renderContributors(contributors);
}

function renderCommitChart(contributors) {
  if (commitChart) commitChart.destroy();
  const ctx = document.getElementById('commitChart').getContext('2d');
  const colors = contributors.map((_, i) => PALETTE[i % PALETTE.length]);

  commitChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: contributors.map(c => c.name),
      datasets: [{
        label: '커밋 수',
        data: contributors.map(c => c.commitCount),
        backgroundColor: colors.map(c => c + '99'),
        borderColor: colors,
        borderWidth: 1.5,
        borderRadius: 5,
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ` ${ctx.parsed.y.toLocaleString()} 커밋`
          }
        }
      },
      scales: {
        x: { ticks: { color: '#8b949e', font: { size: 11 } }, grid: { color: '#21262d' } },
        y: { ticks: { color: '#8b949e', font: { size: 11 } }, grid: { color: '#21262d' } }
      }
    }
  });
}

function renderLinesChart(contributors) {
  if (linesChart) linesChart.destroy();
  const visible = contributors.filter(c => c.linesAdded > 0);
  if (!visible.length) return;

  const ctx = document.getElementById('linesChart').getContext('2d');
  const colors = visible.map((_, i) => PALETTE[i % PALETTE.length]);

  linesChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: visible.map(c => c.name),
      datasets: [{
        data: visible.map(c => c.linesAdded),
        backgroundColor: colors.map(c => c + '99'),
        borderColor: colors,
        borderWidth: 1.5,
        hoverOffset: 6,
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: '#8b949e', font: { size: 11 }, padding: 14, boxWidth: 12 }
        },
        tooltip: {
          callbacks: {
            label: ctx => ` +${ctx.parsed.toLocaleString()} 줄 (${Math.round(ctx.parsed / ctx.dataset.data.reduce((a, b) => a + b, 0) * 100)}%)`
          }
        }
      }
    }
  });
}

function renderContributors(contributors) {
  const grid = document.getElementById('contributorsGrid');
  grid.innerHTML = '';

  contributors.forEach((c, i) => {
    const color = PALETTE[i % PALETTE.length];
    const initial = c.name.charAt(0).toUpperCase();
    const rankLabel = i === 0 ? '1st' : i === 1 ? '2nd' : i === 2 ? '3rd' : `${i + 1}th`;
    const rankColor = i === 0 ? '#f0883e' : i === 1 ? '#8b949e' : i === 2 ? '#bc8cff' : '#484f58';

    const card = document.createElement('div');
    card.className = 'contributor-card';
    card.innerHTML = `
      <div class="card-header">
        <div class="avatar" style="background:${color}18;color:${color};border:2px solid ${color}44">
          ${initial}
        </div>
        <div style="min-width:0;flex:1">
          <div class="card-name">${esc(c.name)}</div>
          <div class="card-email">${esc(c.email)}</div>
        </div>
        <span class="rank-badge" style="background:${rankColor}22;color:${rankColor};border:1px solid ${rankColor}44">
          ${rankLabel}
        </span>
      </div>

      <div class="card-stats">
        <div class="card-stat">
          <span class="val">${c.commitCount.toLocaleString()}</span>
          <span class="lbl">커밋</span>
        </div>
        <div class="card-stat">
          <span class="val" style="color:#3fb950">+${fmt(c.linesAdded)}</span>
          <span class="lbl">추가</span>
        </div>
        <div class="card-stat">
          <span class="val" style="color:#f85149">-${fmt(c.linesDeleted)}</span>
          <span class="lbl">삭제</span>
        </div>
      </div>

      <div class="card-stats">
        <div class="card-stat">
          <span class="val">${c.filesCount.toLocaleString()}</span>
          <span class="lbl">파일 수</span>
        </div>
        <div class="card-stat">
          <span class="val">${c.avgMsgLen}자</span>
          <span class="lbl">평균 메시지</span>
        </div>
        <div class="card-stat">
          <span class="val">${c.avgLinesPerCommit}</span>
          <span class="lbl">줄/커밋</span>
        </div>
      </div>

      ${c.patterns.length ? `
        <div class="patterns">
          ${c.patterns.map(p => `
            <div class="pattern-item ${p.level}">
              <span class="icon">${p.level === 'warn' ? '⚠' : p.level === 'good' ? '✓' : 'ℹ'}</span>
              <span>${esc(p.text)}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${c.firstCommit ? `
        <div class="card-dates">
          ${c.firstCommit} ~ ${c.lastCommit}
        </div>
      ` : ''}
    `;
    card.addEventListener('click', () => openCommitModal(i));
    grid.appendChild(card);
  });
}

function fmt(n) {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return n.toLocaleString();
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

document.getElementById('repoPath').addEventListener('keydown', e => {
  if (e.key === 'Enter') analyze();
});

// ──────────────────────────────────────────────
// 커밋 이력 모달
// ──────────────────────────────────────────────

let _lastRepoPath = '';
let _selectedContributorIdx = null;

function openCommitModal(idx) {
  _selectedContributorIdx = idx;
  const c = _allContributors[idx];
  if (!c) return;

  const commits = c.commits || [];
  document.getElementById('commitModalTitle').textContent = `${c.name} 커밋 이력`;
  document.getElementById('commitBackBtn').classList.add('hidden');

  const body = document.getElementById('commitModalBody');
  if (!commits.length) {
    body.innerHTML = '<p style="color:var(--faint);padding:20px 0">커밋 이력이 없습니다.</p>';
  } else {
    body.innerHTML = `
      <p class="commit-count-hint">총 ${commits.length.toLocaleString()}개${commits.length >= 500 ? ' (최신 500개)' : ''} · 최신 순</p>
      ${commits.map(cm => `
        <div class="commit-list-item" data-hash="${esc(cm.hash)}" data-subject="${esc(cm.subject || '')}" data-date="${esc(cm.date)}">
          <span class="commit-hash-badge">${esc(cm.hash.slice(0, 7))}</span>
          <div class="commit-list-meta">
            <div class="commit-list-subject">${esc(cm.subject || '(메시지 없음)')}</div>
            <div class="commit-list-date">${esc(cm.date)}</div>
          </div>
        </div>
      `).join('')}
    `;
    body.querySelectorAll('.commit-list-item').forEach(el => {
      el.addEventListener('click', () => loadCommitDetail(
        el.dataset.hash, el.dataset.subject, el.dataset.date
      ));
    });
  }

  document.getElementById('commitModal').classList.remove('hidden');
}

function showCommitList() {
  openCommitModal(_selectedContributorIdx);
}

function closeCommitModal(e) {
  if (e && e.target.id !== 'commitModal') return;
  document.getElementById('commitModal').classList.add('hidden');
}

function closeCommitModalBtn() {
  document.getElementById('commitModal').classList.add('hidden');
}

async function loadCommitDetail(hash, subject, date) {
  document.getElementById('commitBackBtn').classList.remove('hidden');
  document.getElementById('commitModalTitle').textContent = '변경 파일';

  const body = document.getElementById('commitModalBody');
  body.innerHTML = '<div style="color:var(--muted);padding:30px 0;text-align:center">파일 목록 불러오는 중...</div>';

  const STATUS_LABEL = { A: '추가', M: '수정', D: '삭제', R: '이름변경', C: '복사' };

  try {
    const res = await fetch(
      `/api/commit-detail?repoPath=${encodeURIComponent(_lastRepoPath)}&hash=${encodeURIComponent(hash)}`
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '조회 실패');

    body.innerHTML = `
      <div class="commit-detail-info">
        <div class="commit-detail-subject">${esc(subject || '(메시지 없음)')}</div>
        <div class="commit-detail-meta">${hash.slice(0, 7)} · ${esc(date)}</div>
      </div>
      ${data.note ? `<div class="commit-note">${esc(data.note)}</div>` : ''}
      <div class="commit-files-count">${data.files.length}개 파일 변경</div>
      ${data.files.map(f => {
        const s = f.status[0];
        return `
          <div class="file-change-item">
            <span class="file-status-badge file-status-${s}">${STATUS_LABEL[s] || f.status}</span>
            <span class="file-path">${esc(f.path)}</span>
          </div>
        `;
      }).join('')}
    `;
  } catch (err) {
    body.innerHTML = `<p style="color:var(--red);padding:20px 0">${esc(err.message)}</p>`;
  }
}

// ──────────────────────────────────────────────
// 코드 품질 분석
// ──────────────────────────────────────────────

async function analyzeCode() {
  const repoPath = _lastRepoPath || document.getElementById('repoPath').value.trim();
  if (!repoPath) return;

  const btn = document.getElementById('codeAnalysisBtn');
  const loadingEl = document.getElementById('codeLoading');
  const resultsEl = document.getElementById('codeResults');

  btn.disabled = true;
  resultsEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');

  try {
    const customRules = loadChecklist().filter(r => r.enabled && r.pattern);

    const res = await fetch('/api/code-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath, customRules })
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || '분석 실패'); return; }
    renderCodeAnalysis(data);
    resultsEl.classList.remove('hidden');
    resultsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    alert('서버 오류: ' + err.message);
  } finally {
    loadingEl.classList.add('hidden');
    btn.disabled = false;
  }
}

const SEV_LABEL = { high: '위험', medium: '경고', low: '낮음', info: '정보' };
const CAT_LABEL = { security: '보안', debug: '디버그', style: '스타일', checklist: '체크리스트', info: '기타' };

function renderCodeAnalysis({ languages, authors, totalFiles, scannedFiles, totalIssues }) {
  // 메타 정보
  document.getElementById('caMetaBar').innerHTML = [
    `전체 파일 ${totalFiles.toLocaleString()}개`,
    `이슈 발견 파일 ${scannedFiles.toLocaleString()}개`,
    `총 이슈 ${totalIssues.toLocaleString()}건`
  ].map(t => `<span>${t}</span>`).join('');

  // 언어 바
  const langBar = document.getElementById('langBar');
  langBar.innerHTML = languages.slice(0, 12).map(({ lang, count }) =>
    `<span class="lang-chip">${esc(lang)} ${count}</span>`
  ).join('');

  // 작성자별 카드
  const grid = document.getElementById('codeAuthorsGrid');
  grid.innerHTML = '';

  if (!authors.length) {
    grid.innerHTML = '<p style="color:var(--muted);padding:20px">이슈가 발견되지 않았습니다.</p>';
    return;
  }

  authors.forEach((a, i) => {
    const color = PALETTE[i % PALETTE.length];
    const initial = a.name.charAt(0).toUpperCase();
    const { security = 0, debug = 0, style = 0, checklist = 0, info = 0 } = a.summary;
    const hasIssues = security + debug + style + checklist + info > 0;

    const PREVIEW = 5;
    const preview = a.issues.slice(0, PREVIEW);
    const rest = a.issues.slice(PREVIEW);

    const card = document.createElement('div');
    card.className = 'ca-card';
    card.innerHTML = `
      <div class="card-header">
        <div class="avatar" style="background:${color}18;color:${color};border:2px solid ${color}44">
          ${initial}
        </div>
        <div style="min-width:0;flex:1">
          <div class="card-name">${esc(a.name)}</div>
          <div class="card-email">${esc(a.email)}</div>
        </div>
      </div>

      <div class="ca-score-bar">
        ${security  ? `<span class="ca-badge security">🔴 보안 ${security}</span>` : ''}
        ${debug     ? `<span class="ca-badge debug">🟠 디버그 ${debug}</span>` : ''}
        ${style     ? `<span class="ca-badge style">🔵 스타일 ${style}</span>` : ''}
        ${checklist ? `<span class="ca-badge checklist">📋 체크리스트 ${checklist}</span>` : ''}
        ${info      ? `<span class="ca-badge info">⬜ 기타 ${info}</span>` : ''}
        ${!hasIssues ? `<span class="ca-badge clean">✅ 이슈 없음</span>` : ''}
      </div>

      <div class="issue-list" id="issues-${i}">
        ${preview.map(renderIssue).join('')}
      </div>

      ${rest.length ? `
        <button class="show-more-btn" onclick="toggleIssues(${i}, this, ${JSON.stringify(rest).replace(/"/g, '&quot;')})">
          + ${rest.length}건 더 보기
        </button>
      ` : ''}
    `;
    grid.appendChild(card);
  });
}

function renderIssue(issue) {
  const catColor = { security: 'var(--red)', debug: 'var(--orange)', style: 'var(--blue)', info: 'var(--faint)' };
  return `
    <div class="issue-item">
      <div class="issue-top">
        <span class="sev-dot ${issue.severity}"></span>
        <span class="issue-msg" style="color:${catColor[issue.category]||'var(--muted)'}">[${CAT_LABEL[issue.category]||issue.category}] ${esc(issue.message)}</span>
      </div>
      <span class="issue-loc">${esc(issue.file)}:${issue.line}</span>
      ${issue.code ? `<div class="issue-code">${esc(issue.code)}</div>` : ''}
    </div>
  `;
}

function toggleIssues(idx, btn, rest) {
  const list = document.getElementById(`issues-${idx}`);
  list.insertAdjacentHTML('beforeend', rest.map(renderIssue).join(''));
  btn.remove();
}
