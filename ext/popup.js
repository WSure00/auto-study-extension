/* 插件弹窗：状态显示 + 选项设置，数据保存在 chrome.storage.local */
const DEFAULTS = {
  enabled: true, windows: '08:30-12:00, 13:30-18:00', days: [1, 2, 3, 4, 5], maxHoursPerDay: 8,
  breakEveryMin: 50, breakMin: 10, mouseEveryMin: 5, gapSeconds: [5, 20], autoNextCourse: true, keepAwake: true, notify: true,
  studySubjects: true, subjectTargetHours: 50, subjectElective: true,
};
const DAY_NAMES = ['一', '二', '三', '四', '五', '六', '日'];
const WIN_RE = /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/;
const $ = (id) => document.getElementById(id);
let current = Object.assign({}, DEFAULTS);
let filledKey = '';   // 上次填进表单的设置：只有设置真的变了才重填，否则每 2 秒刷新会把正在勾的选项冲掉
let hintTimer = 0;

function buildDays(selected) {
  $('days').innerHTML = '';
  for (let d = 1; d <= 7; d++) {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox'; c.value = d; c.checked = selected.includes(d);
    l.appendChild(c); l.appendChild(document.createTextNode('周' + DAY_NAMES[d - 1]));
    $('days').appendChild(l);
  }
}
function fill(o) {
  $('windows').value = o.windows;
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
    windows: $('windows').value.trim(),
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
// 填错的东西当场报出来，不静默丢弃——时间段写错会被内容脚本忽略成「全天学」，那是最坑人的一种失败
function problems(o) {
  const p = [];
  const bad = String(o.windows || '').split(/[,，;；\n]/).map((w) => w.trim()).filter(Boolean).filter((w) => !WIN_RE.test(w));
  if (bad.length) p.push('时间段格式不对：' + bad.join('、') + '（应写成 08:30-12:00）');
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
  doc_wait: ['等文档读完', 'warn'],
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
  if (!s) { ph.textContent = '在 mooc.ctt.cn 打开课程页面后开始工作'; ph.className = 'phase warn'; return; }
  // 「被顶掉」只提示一次、之后不再更新，所以给它 10 分钟；其它状态 30 秒没更新就当作没在课程页
  if (s.updated && Date.now() - s.updated > (s.phase === 'conflict' ? 10 * 60000 : 30000)) {
    s = Object.assign({}, s, { phase: 'idle', reason: '插件最近没有活动，请在 mooc.ctt.cn 打开课程页面' });
  }
  const [txt, cls] = PHASES[s.phase] || [s.phase, 'warn'];
  ph.textContent = txt + (s.updated ? '（更新于 ' + new Date(s.updated).toTimeString().slice(0, 8) + '）' : '');
  ph.className = 'phase ' + cls;
  $('section').textContent = s.section || '—';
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
  $('subject').textContent = s.subject && s.subject.name
    ? '《' + s.subject.name + '》' + (s.subject.pending > 0 ? '还剩 ' + s.subject.pending + ' / ' + s.subject.total + ' 门' : '课程都学完了')
    : '—';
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
