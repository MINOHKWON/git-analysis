const express = require('express');
const { spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// GitHub URL 분석 후 커밋 상세 조회를 위해 클론 임시 보관 (30분 후 자동 삭제)
const cloneCache = new Map();
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [url, entry] of cloneCache.entries()) {
    if (entry.at < cutoff) { removeDir(entry.localPath); cloneCache.delete(url); }
  }
}, 10 * 60 * 1000);

function git(repoPath, args) {
  const result = spawnSync('git', ['-C', repoPath, ...args], {
    encoding: 'utf8',
    maxBuffer: 500 * 1024 * 1024
  });
  if (result.error) throw new Error(result.error.message);
  if (result.status !== 0) throw new Error(result.stderr || 'git 명령 실패');
  return result.stdout;
}

function isGitHubUrl(input) {
  return /^https?:\/\/github\.com\//i.test(input) || /^git@github\.com:/i.test(input);
}

function cloneRepo(url) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-analysis-'));
  const result = spawnSync('git', ['clone', '--depth=500', url, tmpDir], {
    encoding: 'utf8',
    timeout: 120000
  });
  if (result.error) throw new Error(result.error.message);
  if (result.status !== 0) throw new Error(result.stderr || 'clone 실패');
  return tmpDir;
}

function removeDir(dirPath) {
  try { spawnSync('rm', ['-rf', dirPath]); } catch (_) {}
}

// ──────────────────────────────────────────────
// 코드 품질 분석 엔진
// ──────────────────────────────────────────────

const EXT_TO_LANG = {
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  ts: 'TypeScript', tsx: 'TypeScript',
  py: 'Python', pyw: 'Python',
  java: 'Java',
  php: 'PHP',
  rb: 'Ruby',
  go: 'Go',
  cs: 'C#',
  cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++',
  c: 'C', h: 'C/C++',
  rs: 'Rust',
  swift: 'Swift',
  kt: 'Kotlin', kts: 'Kotlin',
  scala: 'Scala',
  sh: 'Shell', bash: 'Shell', zsh: 'Shell',
  sql: 'SQL',
  vue: 'Vue', svelte: 'Svelte',
};

const SKIP_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', '.git', '__pycache__',
  '.next', '.nuxt', 'target', 'out', 'coverage', '.cache',
  'venv', 'env', '.venv', 'bower_components', 'public'
]);

const SKIP_EXT = /\.(min\.|bundle\.|map$|lock$|svg$|png$|jpg$|jpeg$|gif$|ico$|woff|ttf|eot$|pdf$|zip$|gz$|jar$|class$)/;

const RULES = [
  // ── 보안 ──
  { id: 'hardcoded-secret', category: 'security', severity: 'high',
    pattern: /(?:password|passwd|pwd|secret|api_key|apikey|api_secret|access_token|auth_token|private_key)\s*[:=]\s*['"`][^'"`\s]{4,}['"`]/i,
    message: '하드코딩된 비밀값 (패스워드/키/토큰)', langs: null },

  { id: 'eval-usage', category: 'security', severity: 'high',
    pattern: /\beval\s*\(/,
    message: 'eval() 사용 — 코드 인젝션 위험',
    langs: ['js','jsx','ts','tsx','py','rb','php'] },

  { id: 'inner-html', category: 'security', severity: 'high',
    pattern: /\.innerHTML\s*=/,
    message: 'innerHTML 직접 할당 — XSS 위험',
    langs: ['js','jsx','ts','tsx','vue','svelte'] },

  { id: 'document-write', category: 'security', severity: 'high',
    pattern: /document\.write\s*\(/,
    message: 'document.write() — XSS 위험',
    langs: ['js','jsx','ts','tsx'] },

  { id: 'sql-concat', category: 'security', severity: 'high',
    pattern: /(?:SELECT|INSERT|UPDATE|DELETE)\b.{0,80}[+]\s*[\w$'"]/i,
    message: 'SQL 문자열 직접 연결 — 인젝션 취약 가능성', langs: null },

  { id: 'raw-request', category: 'security', severity: 'high',
    pattern: /\$_(?:GET|POST|REQUEST|COOKIE)\s*\[/,
    message: '$_GET/$_POST 미검증 사용 — 인젝션 위험',
    langs: ['php'] },

  { id: 'pickle-loads', category: 'security', severity: 'high',
    pattern: /pickle\.loads?\s*\(/,
    message: 'pickle.load() — 역직렬화 보안 취약점',
    langs: ['py'] },

  { id: 'shell-concat', category: 'security', severity: 'high',
    pattern: /(?:exec|system|shell_exec|popen|os\.system|subprocess\.call|subprocess\.run)\s*\([^)]*[+]/,
    message: '셸 명령 문자열 연결 — OS 인젝션 위험',
    langs: ['py','rb','php'] },

  { id: 'http-url', category: 'security', severity: 'medium',
    pattern: /['"](http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|::1)[^'"]{4,})['"]/,
    message: 'HTTP(비암호화) 외부 URL 사용', langs: null },

  { id: 'mysql-deprecated', category: 'security', severity: 'high',
    pattern: /\bmysql_(?:query|connect|fetch_array|fetch_row)\s*\(/,
    message: 'mysql_*() deprecated — PDO/MySQLi 사용 권장',
    langs: ['php'] },

  // ── 디버그 코드 ──
  { id: 'console-log', category: 'debug', severity: 'low',
    pattern: /\bconsole\.(log|debug|info)\s*\(/,
    message: 'console.log 디버그 코드 방치',
    langs: ['js','jsx','ts','tsx','vue','svelte'] },

  { id: 'print-debug', category: 'debug', severity: 'low',
    pattern: /^\s*print\s*\(/,
    message: 'print() 디버그 코드 방치', langs: ['py'] },

  { id: 'system-out', category: 'debug', severity: 'low',
    pattern: /System\.out\.print/,
    message: 'System.out.print — Logger 사용 권장', langs: ['java'] },

  { id: 'var-dump', category: 'debug', severity: 'low',
    pattern: /\b(?:var_dump|print_r)\s*\(/,
    message: 'var_dump/print_r 디버그 코드', langs: ['php'] },

  { id: 'debugger', category: 'debug', severity: 'medium',
    pattern: /^\s*debugger\s*;?\s*$/,
    message: 'debugger 구문 방치',
    langs: ['js','jsx','ts','tsx'] },

  { id: 'binding-pry', category: 'debug', severity: 'medium',
    pattern: /\b(?:binding\.pry|byebug|raise\s+\w+\.inspect)\b/,
    message: '디버거 브레이크포인트 방치', langs: ['rb'] },

  { id: 'fmt-println', category: 'debug', severity: 'low',
    pattern: /\bfmt\.Print(?:ln|f)?\s*\(/,
    message: 'fmt.Println 디버그 코드', langs: ['go'] },

  // ── 코딩 스타일 ──
  { id: 'var-usage', category: 'style', severity: 'low',
    pattern: /^\s*var\s+\w/,
    message: 'var 사용 — const/let 권장',
    langs: ['js','jsx','ts','tsx'] },

  { id: 'double-equal', category: 'style', severity: 'medium',
    pattern: /(?<![=!<>])={2}(?!=)/,
    message: '== 사용 — === 권장 (타입 불일치 버그 위험)',
    langs: ['js','jsx','ts','tsx','php'] },

  { id: 'bare-except', category: 'style', severity: 'medium',
    pattern: /^\s*except\s*:/,
    message: 'bare except: — 모든 예외 무조건 무시',
    langs: ['py'] },

  { id: 'import-star', category: 'style', severity: 'low',
    pattern: /^\s*from\s+\S+\s+import\s+\*/,
    message: 'import * — 네임스페이스 오염 위험', langs: ['py'] },

  { id: 'broad-catch', category: 'style', severity: 'medium',
    pattern: /catch\s*\(\s*(?:Exception|Throwable|Error)\s+\w/,
    message: '광범위한 예외 catch — 구체적 예외 처리 권장',
    langs: ['java','cs','kt','scala'] },

  { id: 'empty-catch', category: 'style', severity: 'medium',
    pattern: /catch\s*\([^)]*\)\s*\{\s*\}/,
    message: '빈 catch 블록 — 예외 묵살됨',
    langs: ['js','jsx','ts','tsx','java','cs'] },

  { id: 'ignored-error', category: 'style', severity: 'medium',
    pattern: /,\s*_\s*:?=|:=.*_\b/,
    message: '에러 반환값 무시 (_)',
    langs: ['go'] },

  { id: 'todo-fixme', category: 'style', severity: 'info',
    pattern: /\b(?:TODO|FIXME|HACK|XXX|BUG)\b/,
    message: 'TODO/FIXME 미처리 항목', langs: null },
];

function shouldSkip(filePath) {
  const parts = filePath.split('/');
  if (parts.some(p => SKIP_DIRS.has(p))) return true;
  if (SKIP_EXT.test(filePath)) return true;
  return false;
}

function scanFile(content, ext, extraRules = []) {
  const lines = content.split('\n');
  const issues = [];
  const allRules = [...RULES, ...extraRules];
  const applicable = allRules.filter(r => !r.langs || r.langs.includes(ext));

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 500) continue;

    for (const rule of applicable) {
      if (rule.pattern.test(line)) {
        issues.push({
          line: i + 1,
          id: rule.id,
          category: rule.category,
          severity: rule.severity,
          message: rule.message,
          code: line.trim().slice(0, 120)
        });
      }
    }

    if (issues.length >= 40) break;
  }
  return issues;
}

function parseBlame(blameOutput) {
  const map = {};
  let currentLine = null;
  let currentAuthor = null;
  let currentEmail = null;

  for (const line of blameOutput.split('\n')) {
    const hashMatch = line.match(/^[0-9a-f]{40}\s+\d+\s+(\d+)/);
    if (hashMatch) {
      currentLine = parseInt(hashMatch[1]);
    } else if (line.startsWith('author ') && !line.startsWith('author-')) {
      currentAuthor = line.slice(7).trim();
    } else if (line.startsWith('author-mail ')) {
      currentEmail = line.slice(12).trim().replace(/[<>]/g, '');
    } else if (line.startsWith('\t') && currentLine !== null && currentAuthor) {
      map[currentLine] = { author: currentAuthor, email: currentEmail };
      currentLine = null;
    }
  }
  return map;
}

app.post('/api/code-analysis', (req, res) => {
  const { repoPath, customRules = [] } = req.body;
  if (!repoPath) return res.status(400).json({ error: '경로를 입력해주세요' });

  let localPath = repoPath;
  let cloned = false;

  try {
    if (isGitHubUrl(repoPath)) {
      localPath = cloneRepo(repoPath);
      cloned = true;
    }
    git(localPath, ['rev-parse', '--git-dir']);

    // 추적 중인 파일 목록 수집
    const allFiles = git(localPath, ['ls-files'])
      .trim().split('\n').filter(f => f && !shouldSkip(f));

    const langStats = {};
    const fileIssuesMap = {};
    let totalIssues = 0;

    for (const file of allFiles.slice(0, 1200)) {
      const ext = file.split('.').pop().toLowerCase();
      if (!EXT_TO_LANG[ext]) continue;

      langStats[EXT_TO_LANG[ext]] = (langStats[EXT_TO_LANG[ext]] || 0) + 1;

      try {
        const filePath = path.join(localPath, file);
        const stat = fs.statSync(filePath);
        if (stat.size > 800 * 1024) continue;

        const content = fs.readFileSync(filePath, 'utf8');
        // 커스텀 룰 파싱 (클라이언트에서 받은 regex 문자열 → RegExp 객체)
        const parsedCustomRules = customRules
          .filter(r => r.enabled && r.pattern)
          .map(r => {
            try {
              return {
                id: r.id,
                category: 'checklist',
                severity: r.severity || 'medium',
                pattern: new RegExp(r.pattern, 'i'),
                message: r.name,
                langs: r.langs && r.langs.length ? r.langs : null
              };
            } catch (_) { return null; }
          })
          .filter(Boolean);

        const issues = scanFile(content, ext, parsedCustomRules);
        if (issues.length > 0) {
          fileIssuesMap[file] = issues;
          totalIssues += issues.length;
        }
      } catch (_) {}

      if (totalIssues > 3000) break;
    }

    // git blame으로 이슈를 작성자에게 귀속
    const authorIssues = {};

    for (const [file, issues] of Object.entries(fileIssuesMap)) {
      let blameMap = {};
      try {
        const blameOut = git(localPath, ['blame', '--porcelain', '--', file]);
        blameMap = parseBlame(blameOut);
      } catch (_) {
        // blame 실패 시 파일 마지막 커밋 기준으로 귀속
        try {
          const last = git(localPath, ['log', '-1', '--pretty=format:%an|%ae', '--', file]).trim();
          const [name, email] = last.split('|');
          if (email) {
            if (!authorIssues[email]) authorIssues[email] = { name, email, issues: [] };
            issues.forEach(i => authorIssues[email].issues.push({ ...i, file }));
          }
        } catch (_) {}
        continue;
      }

      for (const issue of issues) {
        const blame = blameMap[issue.line];
        if (!blame || !blame.email) continue;
        const key = blame.email;
        if (!authorIssues[key]) authorIssues[key] = { name: blame.author, email: key, issues: [] };
        authorIssues[key].issues.push({ ...issue, file });
      }
    }

    // 작성자별 요약 + 점수화
    const SEVERITY_SCORE = { high: 10, medium: 3, low: 1, info: 0 };
    const authors = Object.values(authorIssues).map(a => {
      const summary = { security: 0, debug: 0, style: 0, info: 0 };
      let score = 0;
      a.issues.forEach(i => {
        summary[i.category] = (summary[i.category] || 0) + 1;
        score += SEVERITY_SCORE[i.severity] || 0;
      });
      return { ...a, summary, score, issues: a.issues.slice(0, 60) };
    }).sort((a, b) => b.score - a.score);

    const languages = Object.entries(langStats)
      .sort((a, b) => b[1] - a[1])
      .map(([lang, count]) => ({ lang, count }));

    res.json({ languages, authors, totalFiles: allFiles.length, scannedFiles: Object.keys(fileIssuesMap).length, totalIssues });

  } catch (err) {
    res.status(400).json({ error: err.message });
  } finally {
    if (cloned && localPath) removeDir(localPath);
  }
});

app.post('/api/analyze', (req, res) => {
  const { repoPath, includeMerges, since, until } = req.body;
  if (!repoPath) return res.status(400).json({ error: '경로를 입력해주세요' });

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  if (since && !DATE_RE.test(since)) return res.status(400).json({ error: '날짜 형식 오류 (YYYY-MM-DD)' });
  if (until && !DATE_RE.test(until)) return res.status(400).json({ error: '날짜 형식 오류 (YYYY-MM-DD)' });

  let localPath = repoPath;
  let cloned = false;
  let succeeded = false;

  try {
    if (isGitHubUrl(repoPath)) {
      localPath = cloneRepo(repoPath);
      cloned = true;
    }

    // 유효한 git 저장소인지 확인
    git(localPath, ['rev-parse', '--git-dir']);

    // 단일 명령으로 모든 커밋 + numstat 수집
    const args = [
      'log', '--all',
      '--pretty=tformat:GITCOMMIT\t%H\t%an\t%ae\t%ad\t%s',
      '--numstat', '--date=short'
    ];
    if (!includeMerges) args.push('--no-merges');
    if (since) args.push('--since=' + since);
    if (until) args.push('--until=' + until + 'T23:59:59');

    const logOutput = git(localPath, args);

    if (!logOutput.trim()) {
      return res.json({ contributors: [], totalCommits: 0 });
    }

    // 파싱: 한 번에 커밋 정보 + 파일 통계 처리
    const authorMap = {};
    let currentEmail = null;

    for (const line of logOutput.split('\n')) {
      if (line.startsWith('GITCOMMIT\t')) {
        const parts = line.split('\t');
        const hash = parts[1];
        const name = parts[2];
        const email = parts[3];
        const date = parts[4];
        const subject = parts.slice(5).join('\t');

        currentEmail = email;
        if (!authorMap[email]) {
          authorMap[email] = {
            name,
            email,
            commits: [],
            linesAdded: 0,
            linesDeleted: 0,
            files: new Set()
          };
        }
        authorMap[email].commits.push({ hash, date, subject });

      } else if (currentEmail && line.trim()) {
        const parts = line.split('\t');
        if (parts.length === 3 && parts[0] !== '-') {
          authorMap[currentEmail].linesAdded += parseInt(parts[0]) || 0;
          authorMap[currentEmail].linesDeleted += parseInt(parts[1]) || 0;
          if (parts[2]) authorMap[currentEmail].files.add(parts[2]);
        }
      }
    }

    // 기여자별 통계 및 패턴 분석
    const contributors = Object.values(authorMap).map(a => {
      const commitCount = a.commits.length;
      const subjects = a.commits.map(c => c.subject || '');
      const avgMsgLen = subjects.reduce((s, m) => s + m.length, 0) / Math.max(commitCount, 1);
      const avgLinesPerCommit = (a.linesAdded + a.linesDeleted) / Math.max(commitCount, 1);
      const dates = a.commits.map(c => c.date).sort();

      // 날짜 기반 커밋 빈도 계산
      const uniqueDays = new Set(dates).size;
      const avgCommitsPerDay = commitCount / Math.max(uniqueDays, 1);

      // 패턴 분석 (코딩 미비 탐지)
      const patterns = [];

      if (avgMsgLen < 15) {
        patterns.push({ level: 'warn', text: `커밋 메시지 너무 짧음 (평균 ${Math.round(avgMsgLen)}자) — 변경 의도 파악 어려움` });
      }
      if (avgLinesPerCommit > 300) {
        patterns.push({ level: 'warn', text: `커밋 단위가 너무 큼 (평균 ${Math.round(avgLinesPerCommit)}줄) — 작은 단위로 나눌 것` });
      }
      if (a.linesAdded > 0 && a.linesDeleted / a.linesAdded < 0.05 && commitCount > 10) {
        patterns.push({ level: 'warn', text: '코드 삭제 비율이 매우 낮음 — 불필요한 코드 누적 가능성' });
      }
      if (commitCount < 5 && a.linesAdded > 500) {
        patterns.push({ level: 'warn', text: '대량의 코드를 소수 커밋으로 처리 — 진행 상황 추적 어려움' });
      }
      if (avgMsgLen >= 20 && avgLinesPerCommit <= 150 && commitCount >= 5) {
        patterns.push({ level: 'good', text: '적절한 커밋 단위와 메시지 품질' });
      }
      if (uniqueDays >= 3 && commitCount >= 10) {
        patterns.push({ level: 'good', text: `꾸준한 기여 (${uniqueDays}일 활동)` });
      }
      if (a.files.size > 0 && commitCount > 0 && a.files.size / commitCount > 5) {
        patterns.push({ level: 'info', text: `넓은 파일 범위 — 다양한 영역 작업 (커밋당 평균 ${Math.round(a.files.size / commitCount)}파일)` });
      }

      return {
        name: a.name,
        email: a.email,
        commitCount,
        linesAdded: a.linesAdded,
        linesDeleted: a.linesDeleted,
        filesCount: a.files.size,
        avgMsgLen: Math.round(avgMsgLen),
        avgLinesPerCommit: Math.round(avgLinesPerCommit),
        patterns,
        commits: a.commits.slice(0, 500),
        firstCommit: dates[0] || null,
        lastCommit: dates[dates.length - 1] || null,
        commitDates: dates
      };
    });

    contributors.sort((a, b) => b.commitCount - a.commitCount);

    res.json({
      contributors,
      totalCommits: Object.values(authorMap).reduce((s, a) => s + a.commits.length, 0)
    });
    succeeded = true;

  } catch (err) {
    res.status(400).json({ error: err.message });
  } finally {
    if (cloned && localPath) {
      if (succeeded) {
        // 성공 시: 커밋 상세 조회를 위해 30분 보관
        const prev = cloneCache.get(repoPath);
        if (prev && prev.localPath !== localPath) removeDir(prev.localPath);
        cloneCache.set(repoPath, { localPath, at: Date.now() });
      } else {
        removeDir(localPath);
      }
    }
  }
});

app.get('/api/commit-detail', (req, res) => {
  const { repoPath: rawPath, hash } = req.query;
  if (!rawPath || !hash) return res.status(400).json({ error: '잘못된 요청' });
  if (!/^[0-9a-f]{40}$/i.test(hash)) return res.status(400).json({ error: '잘못된 해시' });

  let repoPath = rawPath;
  if (isGitHubUrl(rawPath)) {
    const cached = cloneCache.get(rawPath);
    if (!cached) {
      return res.json({ files: [], note: '분석 결과가 만료됐습니다. 재분석해주세요 (30분 보관).' });
    }
    repoPath = cached.localPath;
    cached.at = Date.now(); // 접근 시마다 TTL 갱신
  }

  try {
    const out = git(repoPath, ['show', '--name-status', '--pretty=tformat:', hash]);
    const files = out.split('\n').filter(l => l.includes('\t')).map(line => {
      const parts = line.split('\t');
      const status = parts[0].trim();
      const path = parts.length > 2 ? parts.slice(1).join(' → ') : (parts[1] || '');
      return { status, path };
    });
    res.json({ files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Git Analyzer → http://localhost:${PORT}`));
