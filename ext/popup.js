/* 插件弹窗：状态显示 + 选项设置，数据保存在 chrome.storage.local */
const DEFAULTS = {
  enabled: true, windows: '08:30-12:00, 13:30-18:00', days: [1, 2, 3, 4, 5], maxHoursPerDay: 8,
  breakEveryMin: 50, breakMin: 10, mouseEveryMin: 5, gapSeconds: [5, 20], autoNextCourse: true, keepAwake: true, notify: true,
};
const DAY_NAMES = ['一', '二', '三', '四', '五', '六', '日'];
const $ = (id) => document.getElementById(id);
let current = Object.assign({}, DEFAULTS);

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
  $('keepAwake').checked = !!o.keepAwake;
  $('notify').checked = !!o.notify;
  buildDays(o.days);
  $('toggle').textContent = o.enabled ? '暂停' : '开始';
  $('toggle').classList.toggle('primary', !o.enabled);
}
function collect() {
  const num = (id, def) => { const v = parseFloat($(id).value); return isNaN(v) ? def : v; };
  return {
    enabled: current.enabled,
    windows: $('windows').value.trim(),
    days: Array.from($('days').querySelectorAll('input:checked')).map((c) => +c.value),
    maxHoursPerDay: num('maxHours', DEFAULTS.maxHoursPerDay),
    breakEveryMin: num('breakEvery', DEFAULTS.breakEveryMin),
    breakMin: num('breakMin', DEFAULTS.breakMin),
    mouseEveryMin: Math.max(1, num('mouseEvery', DEFAULTS.mouseEveryMin)),
    gapSeconds: [num('gapMin', 5), Math.max(num('gapMin', 5), num('gapMax', 20))],
    autoNextCourse: $('autoNext').checked, keepAwake: $('keepAwake').checked, notify: $('notify').checked,
  };
}
function save(o, msg) {
  chrome.storage.local.set({ options: o }, () => { current = o; $('saved').textContent = msg || '已保存'; setTimeout(() => { $('saved').textContent = ''; }, 1500); });
}

const PHASES = {
  studying: ['运行中，正在学习', 'ok'], waiting: ['等待中', 'warn'], course_done: ['课程已学完', 'ok'], needs_human: ['需要人工处理', 'warn'],
  conflict: ['课程被顶掉', 'warn'],
  disabled: ['已暂停', 'off'], idle: ['未打开课程页面', 'warn'], loading: ['页面加载中…', 'warn'], paused: ['视频未播放', 'warn'],
};
function renderStatus(s) {
  const ph = $('phase');
  if (!s) { ph.textContent = '在 mooc.ctt.cn 打开课程页面后开始工作'; ph.className = 'phase warn'; return; }
  // 「被顶掉」只提示一次，之后不再更新，所以超过 30 秒也保留这个状态；其它状态过期就当作没在课程页
  if (s.updated && Date.now() - s.updated > 30000 && s.phase !== 'conflict') s = Object.assign({}, s, { phase: 'idle', reason: '插件最近 30 秒没有活动，请在 mooc.ctt.cn 打开课程页面' });
  const [txt, cls] = PHASES[s.phase] || [s.phase, 'warn'];
  ph.textContent = txt + (s.updated ? '（更新于 ' + new Date(s.updated).toTimeString().slice(0, 8) + '）' : '');
  ph.className = 'phase ' + cls;
  $('section').textContent = s.section || '—';
  $('videoTime').textContent = s.videoTime || '—';
  $('today').textContent = s.todayMinutes != null ? s.todayMinutes + ' 分钟' : '—';
  $('reason').textContent = s.reason || '—';
  $('reasonRow').style.display = s.reason ? '' : 'none';
  $('logs').textContent = (s.logs || []).join('\n') || '—';
}
function refresh() {
  chrome.storage.local.get({ options: DEFAULTS, status: null }, (r) => {
    if (!document.activeElement || !/INPUT/.test(document.activeElement.tagName)) fill(Object.assign({}, DEFAULTS, r.options || {}));
    renderStatus(r.status);
  });
}

$('toggle').onclick = () => { current.enabled = !current.enabled; save(collect(), current.enabled ? '已开始' : '已暂停'); fill(current); };
$('save').onclick = () => { const o = collect(); if (o.windows && /:/.test(o.windows)) { /* ok */ } save(o, '已保存'); };
$('reset').onclick = () => { save(Object.assign({}, DEFAULTS), '已恢复默认'); fill(Object.assign({}, DEFAULTS)); };
refresh();
setInterval(refresh, 2000);
