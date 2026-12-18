/* 插件弹窗：状态显示 + 选项设置，数据保存在 chrome.storage.local */
const DEFAULTS = {
  enabled: true, windows: '08:30-12:00, 13:30-18:00', days: [1, 2, 3, 4, 5], maxHoursPerDay: 8,
  breakEveryMin: 50, breakMin: 10, mouseEveryMin: 5, gapSeconds: [5, 20], autoNextCourse: true, keepAwake: true, notify: true,
  studySubjects: true, subjectTargetHours: 50, subjectElective: true,
};
const DAY_NAMES = ['一', '二', '三', '四', '五', '六', '日'];
const WIN_RE = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;
const WIN_SPLIT = /[,，;；\n]/;
const $ = (id) => document.getElementById(id);
let current = Object.assign({}, DEFAULTS);
let filledKey = '';   // 上次填进表单的设置：只有设置真的变了才重填，否则每 2 秒刷新会把正在勾的选项冲掉
let hintTimer = 0;
let winRows = [];     // 每天学习时间段：[{ start: '08:30', end: '12:00' }]，空 = 全天

// ---------- 每天学习时间段：用时间选择器一行一行选，不再手写「08:30-12:00, 13:30-18:00」 ----------
// 存取格式没变（还是 'HH:MM-HH:MM' 用逗号分隔），所以内容脚本和以前存下来的设置都照常能用
const pad2 = (h) => String(h).padStart(2, '0');
function parseWindows(text) {
  const rows = []; let bad = 0;
  String(text || '').split(WIN_SPLIT).map((w) => w.trim()).filter(Boolean).forEach((w) => {
    const m = WIN_RE.exec(w);
    if (m) rows.push({ start: pad2(m[1]) + ':' + m[2], end: pad2(m[3]) + ':' + m[4] });
    else bad += 1;
  });
  return { rows, bad };
}
function windowsText() { return winRows.map((r) => r.start + '-' + r.end).join(', '); }
function rowCrossesMidnight(r) { return !!(r.start && r.end && r.end <= r.start); }
function renderWindows() {
  const box = $('winList');
  box.innerHTML = '';
  if (!winRows.length) {
    const e = document.createElement('div');
    e.className = 'win-empty';
    e.textContent = '不限时间段，从早到晚都学。只想在固定时间学，就点下面的「＋ 添加时间段」。';
    box.appendChild(e);
  }
  winRows.forEach((r, i) => {
    const row = document.createElement('div'); row.className = 'win-row';
    const time = (k, label) => {
      const el = document.createElement('input');
      el.type = 'time'; el.step = '60'; el.value = r[k]; el.dataset.i = i; el.dataset.k = k;
      el.setAttribute('aria-label', '第 ' + (i + 1) + ' 段' + label);
      return el;
    };
    const dash = document.createElement('span'); dash.className = 'dash'; dash.textContent = '至';
    const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = '到次日'; badge.hidden = !rowCrossesMidnight(r);
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'rm'; rm.textContent = '✕'; rm.title = '删除这一段'; rm.dataset.i = i;
    rm.setAttribute('aria-label', '删除第 ' + (i + 1) + ' 段');
    row.append(time('start', '开始时间'), dash, time('end', '结束时间'), badge, rm);
    box.appendChild(row);
  });
  $('allDay').checked = !winRows.length;
  $('addWin').hidden = winRows.length >= 6;   // 一天分太多段没意义，也防止误点出一堆空行
  updateWinSummary();
}
function updateWinSummary() {
  const mins = (h) => { const p = h.split(':'); return (+p[0]) * 60 + (+p[1]); };
  let total = 0;
  winRows.forEach((r) => { if (!r.start || !r.end) return; let d = mins(r.end) - mins(r.start); if (d <= 0) d += 1440; total += d; });
  const hours = Math.round(total / 6) / 10;
  const cap = parseFloat($('maxHours').value);
  let s = '';
  if (!winRows.length) s = '「每天最多学习」仍然生效' + (cap > 0 ? '（' + cap + ' 小时）' : '') + '。';
  else if (!total) s = '把开始和结束时间选上。';
  else s = '时间段加起来每天 ' + hours + ' 小时' + (cap > 0 && hours > cap ? '，但「每天最多学习」是 ' + cap + ' 小时，学满就停' : '') + '。';
  $('winSum').textContent = s;
}
$('winList').addEventListener('input', (ev) => {
  const t = ev.target;
  if (!t.dataset || t.dataset.i == null || !t.dataset.k) return;
  const r = winRows[+t.dataset.i];
  r[t.dataset.k] = t.value;
  t.closest('.win-row').querySelector('.badge').hidden = !rowCrossesMidnight(r);
  updateWinSummary();
});
$('winList').addEventListener('click', (ev) => {
  const b = ev.target.closest('button.rm');
  if (!b) return;
  winRows.splice(+b.dataset.i, 1);
  renderWindows();
});
$('addWin').onclick = () => { winRows.push({ start: '08:30', end: '18:00' }); renderWindows(); };
$('allDay').onchange = () => {
  if ($('allDay').checked) winRows = [];
  else if (!winRows.length) winRows = [{ start: '08:30', end: '18:00' }];   // 取消「全天」时先给一段，照着改就行
  renderWindows();
};
$('maxHours').addEventListener('input', updateWinSummary);

// ---------- 每周学习日：勾「每天」= 每天都学；取消后自己挑星期 ----------
function buildDays(selected) {
  $('days').innerHTML = '';
  for (let d = 1; d <= 7; d++) {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox'; c.value = d; c.checked = selected.includes(d);
    l.appendChild(c); l.appendChild(document.createTextNode('周' + DAY_NAMES[d - 1]));
    $('days').appendChild(l);
  }
  syncDays();
}
function syncDays() {
  const n = $('days').querySelectorAll('input:checked').length;
  $('everyDay').checked = n === 0;
  $('days').classList.toggle('off', n === 0);
}
$('days').addEventListener('change', syncDays);
$('everyDay').onchange = () => {
  if ($('everyDay').checked) $('days').querySelectorAll('input').forEach((c) => { c.checked = false; });
  else { const first = $('days').querySelector('input'); if (first) first.checked = true; }   // 取消「每天」时至少先选周一
  syncDays();
};
function fill(o) {
  const w = parseWindows(o.windows);
  winRows = w.rows;
  for (let k = 0; k < w.bad; k++) winRows.push({ start: '', end: '' });   // 以前存了格式不对的：留空行让人重选
  renderWindows();
  if (w.bad) hint('有 ' + w.bad + ' 段时间格式不对，已清空，请重新选择或删掉', true);
  $('maxHours').value = o.maxHoursPerDay;
  $('breakEvery').value = o.breakEveryMin;
  $('breakMin').value = o.breakMin;
  $('mouseEvery').value = o.mouseEveryMin;
  $('gapMin').value = o.gapSeconds[0]; $('gapMax').value = o.gapSeconds[1];
  $('autoNext').checked = !!o.autoNextCourse;
  $('studySubjects').checked = !!o.studySubjects;
  $('subjectTarget').value = o.subjectTargetHours;
  $('subjectElective').checked = !!o.subjectElective;
  $('keepAwake').checked = !!o.keepAwake;
  $('notify').checked = !!o.notify;
  buildDays(o.days);
  $('toggle').textContent = o.enabled ? '暂停' : '开始';
  $('toggle').classList.toggle('primary', !o.enabled);
}
function collect() {
  const num = (id) => { const v = parseFloat($(id).value); return isFinite(v) ? v : NaN; }; // 填错就留 NaN，交给 problems() 报出来
  return {
    enabled: current.enabled,
    windows: windowsText(),
    days: Array.from($('days').querySelectorAll('input:checked')).map((c) => +c.value),
    maxHoursPerDay: num('maxHours'),
    breakEveryMin: num('breakEvery'),
    breakMin: num('breakMin'),
    mouseEveryMin: num('mouseEvery'),
    gapSeconds: [num('gapMin'), num('gapMax')],
    autoNextCourse: $('autoNext').checked, keepAwake: $('keepAwake').checked, notify: $('notify').checked,
    studySubjects: $('studySubjects').checked, subjectTargetHours: num('subjectTarget'), subjectElective: $('subjectElective').checked,
  };
}
// 填错的东西当场报出来，不静默丢弃——时间段没选完整就保存，等于把「全天学」悄悄写进去了
function problems(o) {
  const p = [];
  winRows.forEach((r, i) => { if (!r.start || !r.end) p.push('第 ' + (i + 1) + ' 段时间没选完整（开始和结束都要选）'); });
  if (!(o.maxHoursPerDay > 0)) p.push('每天最多学习要大于 0');
  if (!(o.breakEveryMin >= 0)) p.push('连续学习分钟数要填 0 或更大的数');
  if (!(o.breakMin >= 1)) p.push('每次休息至少 1 分钟');
  if (!(o.mouseEveryMin >= 1)) p.push('鼠标移动间隔至少 1 分钟');
  if (!(o.gapSeconds[0] >= 0) || !(o.gapSeconds[1] >= o.gapSeconds[0])) p.push('换课前停留的秒数要填对（最大不能小于最小）');
  if (!(o.subjectTargetHours >= 0)) p.push('网络自学目标学时要填 0 或更大的数（0 = 不限）');
  return p;
}
function hint(msg, isErr) {
  const el = $('saved');
  el.textContent = msg; el.className = isErr ? 'hint err' : 'hint';
  clearTimeout(hintTimer);
  if (!isErr) hintTimer = setTimeout(() => { el.textContent = ''; }, 2500);
}
function save(o, msg) {
  chrome.storage.local.set({ options: o }, () => { current = o; filledKey = JSON.stringify(o); hint(msg || '已保存'); });
}
function trySave(o, msg) {
  const bad = problems(o);
  if (bad.length) { hint(bad.join('；'), true); return false; }
  save(o, (msg || '已保存') + (o.mouseEveryMin >= 30 ? '（注意：鼠标间隔 ≥ 30 分钟会触发平台防挂机）' : ''));
  return true;
}

const PHASES = {
  studying: ['运行中，正在学习', 'ok'], waiting: ['等待中', 'warn'], course_done: ['课程已学完', 'ok'], needs_human: ['需要人工处理', 'warn'],
  conflict: ['课程被顶掉', 'warn'], all_done: ['全部学完', 'ok'], stuck: ['换课未跳转', 'warn'],
  doc_wait: ['等文档读完', 'warn'], hidden: ['窗口被遮住', 'warn'],
  disabled: ['已暂停', 'off'], idle: ['未打开课程页面', 'warn'], loading: ['页面加载中…', 'warn'], paused: ['视频未播放', 'warn'],
};
function notifyText(perm) {
  if (current.notify === false) return '已在设置里关闭';
  if (perm === 'granted') return '已开启';
  if (perm === 'denied') return '被浏览器拒绝：点地址栏左侧的站点设置 → 通知 → 允许';
  if (perm === 'default') return '未开启：在课程页面点一下鼠标即可开启';
  if (perm === 'unsupported') return '当前环境不支持';
  return '—';
}
function renderStatus(s) {
  const ph = $('phase');
  if (!s) { ph.textContent = '在 mooc.ctt.cn 打开课程页面后开始工作'; ph.className = 'phase warn'; $('reasonRow').style.display = 'none'; return; }
  // 「被顶掉」只提示一次、之后不再更新，所以给它 10 分钟；其它状态 30 秒没更新就当作没在课程页
  if (s.updated && Date.now() - s.updated > (s.phase === 'conflict' ? 10 * 60000 : 30000)) {
    s = Object.assign({}, s, { phase: 'idle', reason: '插件最近没有活动，请在 mooc.ctt.cn 打开课程页面' });
  }
  const [txt, cls] = PHASES[s.phase] || [s.phase, 'warn'];
  ph.textContent = txt + (s.updated ? '（更新于 ' + new Date(s.updated).toTimeString().slice(0, 8) + '）' : '');
  ph.className = 'phase ' + cls;
  // 专题名 / 小节名：只占一行，太长省略；鼠标移上去（title）看全文。右边固定放「还剩几门」「状态 + 剩余时间」
  const sub = s.subject && s.subject.name ? s.subject : null;
  $('subject').textContent = sub ? '《' + sub.name + '》' : '—';
  $('subject').title = sub ? sub.name : '';
  $('subjectMeta').textContent = sub ? (sub.pending > 0 ? '还剩 ' + sub.pending + '/' + sub.total + ' 门' : '课程都学完了') : '';
  const secName = s.sectionName || s.section || '';
  $('section').textContent = secName || '—';
  $('section').title = secName ? (s.section || secName) : '';   // 悬停显示完整的一行（必修 · 名称 · 类型 · 状态 · 剩余）
  $('sectionMeta').textContent = s.sectionMeta || '';
  $('videoTime').textContent = s.videoTime || '—';
  $('course').textContent = s.secTotal
    ? (s.secTotal - s.secPending) + ' / ' + s.secTotal + ' 小节已学' + (s.secPending ? '，还剩 ' + s.secPending + ' 节' : '')
    : '—';
  $('klass').textContent = s.classPending >= 0
    ? (s.classPending ? '还剩 ' + s.classPending + ' / ' + s.classTotal + ' 门未完成' : '全部 ' + s.classTotal + ' 门已学完')
    : '—';
  $('self').textContent = s.selfHours != null
    ? s.selfHours + ' / ' + (s.selfTarget > 0 ? s.selfTarget + ' 学时' : '不限') + '（不含培训班）'
    : (s.studySubjects ? '学完培训班后开始统计' : '未开启专题学习');
  $('subject').textContent = sub ? '《' + sub.name + '》' : '—';
  $('today').textContent = s.todayMinutes != null ? s.todayMinutes + ' 分钟' : '—';
  $('reason').textContent = s.reason || '—';
  $('reasonRow').style.display = s.reason ? '' : 'none';
  $('notifyState').textContent = notifyText(s.notifyPerm);
  $('logs').textContent = (s.logs || []).join('\n') || '—';
}
function refresh() {
  chrome.storage.local.get({ options: DEFAULTS, status: null }, (r) => {
    const o = Object.assign({}, DEFAULTS, r.options || {});
    current = o;
    const key = JSON.stringify(o);
    const typing = document.activeElement && /INPUT/.test(document.activeElement.tagName);
    if (key !== filledKey && !typing) { fill(o); filledKey = key; }
    renderStatus(r.status);
  });
}

$('toggle').onclick = () => {
  const o = collect(); o.enabled = !current.enabled;
  if (trySave(o, o.enabled ? '已开始' : '已暂停')) fill(o);
};
$('save').onclick = () => { trySave(collect(), '已保存'); };
$('reset').onclick = () => { const o = Object.assign({}, DEFAULTS); save(o, '已恢复默认'); fill(o); };
refresh();
setInterval(refresh, 2000);
