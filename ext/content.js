/* 课程自动连续学习助手 —— 内容脚本（运行在 mooc.ctt.cn 页面）
 * 真实播放、单会话：不倍速、不多开、不伪造进度。
 * 只做四件事：定时模拟鼠标移动（平台 30 分钟无鼠标移动会暂停并弹窗）、自动关闭弹窗、
 * 按时间段暂停/继续、一门课学完后自动打开下一门（先把培训班学完，再挨个学「网络自学」专题里的课，
 * 直到网络自学学时达到目标）。
 */
(function () {
  'use strict';
  if (window.__autoLearnExt) return;
  window.__autoLearnExt = true;

  const DEFAULTS = {
    enabled: true,
    windows: '08:30-12:00, 13:30-18:00', // 每天学习时间段，空 = 全天
    days: [1, 2, 3, 4, 5],               // 周几学习，空 = 每天
    maxHoursPerDay: 8,                   // 每天最多学几小时
    breakEveryMin: 50,                   // 连续学习 N 分钟后休息
    breakMin: 10,                        // 休息 M 分钟
    mouseEveryMin: 5,                    // 每隔几分钟模拟一次鼠标移动
    gapSeconds: [5, 20],                 // 换课前随机停留秒数
    autoNextCourse: true,                // 学完自动打开下一门
    studySubjects: true,                 // 培训班学完后继续学专题（网络自学）
    subjectTargetHours: 50,              // 网络自学目标学时（不含培训班），0 = 不限
    subjectElective: true,               // 专题里的选修课也学
    keepAwake: true,                     // 尽量保持屏幕常亮
    notify: true,                        // 浏览器通知
  };

  const PENDING = /开始学习|学习中/;
  const HUMAN_ONLY = /作业|考试|调研|评估|面授|直播/;   // 必须人来做的小节（文档 / 图文 / 电子书等平台会按阅读时长自动计时）
  const TICK_MS = 5000;
  let opt = Object.assign({}, DEFAULTS);
  const st = {
    ticks: 0, lastMouse: 0, continuous: 0, breakUntil: 0, pausedAt: 0,
    doneSince: 0, jumping: false, humanNotified: '', notPending: 0, humanSince: 0,
    conflictNotified: false, nextTryAt: 0,
    allDone: false, jumpAt: 0, stuckUntil: 0, playError: '',
    lastVT: -1, stuckAt: 0, stuckReloads: 0, loadSince: 0, loadReloads: 0,   // 视频 / 目录卡住时的自愈
    hiddenSince: 0, hiddenNotified: false,                                    // 窗口被最小化 / 遮住
    classTotal: 0, classPending: -1, classStatsFor: '', classStatsAt: 0, classStatsFailAt: 0, classStatsBusy: false,
    phase: 'idle', reason: '', logs: [],
    // 专题（网络自学）：queue = 专题列表（按平台顺序），done = 本次运行学过的课程 id → 学时
    subj: { queue: [], idx: 0, page: 0, exhausted: false, cur: null, done: {}, hourOf: {}, base: null, baseAt: 0, warned: {}, initFor: '' },
  };

  // 把面板存进来的设置收拾干净：数值给下限，避免 0 / 负数 / 反序把插件弄成永久暂停
  function sanitize(o) {
    const r = Object.assign({}, DEFAULTS, o || {});
    const num = (v, def, min) => { const n = parseFloat(v); return isFinite(n) && n >= min ? n : def; };
    r.days = Array.isArray(r.days) ? r.days.map(Number).filter((d) => d >= 1 && d <= 7) : DEFAULTS.days;
    r.windows = typeof r.windows === 'string' ? r.windows : DEFAULTS.windows;
    r.maxHoursPerDay = num(r.maxHoursPerDay, DEFAULTS.maxHoursPerDay, 0.5);
    r.breakEveryMin = num(r.breakEveryMin, DEFAULTS.breakEveryMin, 0);
    r.breakMin = num(r.breakMin, DEFAULTS.breakMin, 1);
    r.mouseEveryMin = num(r.mouseEveryMin, DEFAULTS.mouseEveryMin, 1);
    const g0 = num(Array.isArray(r.gapSeconds) ? r.gapSeconds[0] : NaN, DEFAULTS.gapSeconds[0], 0);
    const g1 = num(Array.isArray(r.gapSeconds) ? r.gapSeconds[1] : NaN, DEFAULTS.gapSeconds[1], 0);
    r.gapSeconds = [g0, Math.max(g0, g1)];
    r.subjectTargetHours = num(r.subjectTargetHours, DEFAULTS.subjectTargetHours, 0);
    r.enabled = !!r.enabled; r.autoNextCourse = !!r.autoNextCourse; r.keepAwake = !!r.keepAwake; r.notify = !!r.notify;
    r.studySubjects = !!r.studySubjects; r.subjectElective = !!r.subjectElective;
    return r;
  }

  const $ = (sel) => document.querySelector(sel);
  const video = () => $('video');
  const onCoursePage = () => location.hash.indexOf('#/study/course/detail/') === 0;
  // 课程页地址有三种：
  //   培训班：#/study/course/detail/11&<课程>/5/<必修>/<培训班>
  //   专题：  #/study/course/detail/10&<课程>/6/<必修>/<专题>
  //   短地址：#/study/course/detail/<课程>（从「今日任务」「继续学习」等入口进来）
  // type：5 = 培训班，6 = 专题。网址最后一段在专题里是专题编号，别当成培训班用
  function route() {
    const m = /^\/study\/course\/detail\/(?:(\d+)&)?([0-9a-f-]{36})(?:\/(\d+)\/(\d+)(?:\/([0-9a-f-]{36}))?)?/.exec(location.hash.slice(1));
    if (!m) return null;
    return { courseId: m[2], type: m[3] ? +m[3] : 0, required: m[4] ? +m[4] : 0, businessId: m[5] || '' };
  }
  const currentCourseId = () => { const c = route(); return c ? c.courseId : ''; };
  function classId() {
    const c = route();
    if (!c || c.type === 6) return '';            // 专题里的课程不属于培训班
    if (c.type === 5 && c.businessId) return c.businessId;
    // 短地址里没有培训班编号：页面顶部「班级」列表的链接里有
    const a = document.querySelector('a[href*="class-detail/"]');
    const m2 = a && /class-detail\/([0-9a-f-]{36})/.exec(a.getAttribute('href') || '');
    return (m2 && m2[1]) || '';
  }
  const subjectId = () => { const c = route(); return c && c.type === 6 ? c.businessId : ''; };
  // 被顶掉：平台把本页跳到 #/study/errors/<课程>，页面文字是「您已打开新的课程详情页」
  function onConflictPage() {
    if (location.hash.indexOf('#/study/errors/') !== 0) return false;
    return /已打开新的课程详情页|同时学习多门/.test((document.body && document.body.innerText) || '');
  }

  // ---------- 日志 / 状态（给插件弹窗看） ----------
  function log(...a) {
    const line = new Date().toTimeString().slice(0, 8) + ' ' + a.join(' ');
    st.logs.push(line);
    if (st.logs.length > 60) st.logs.shift();
    console.log('[auto-learn]', ...a);
  }
  function publish() {
    try {
      const v = video();
      const list = sections();
      const focused = list.find((s) => s.focus);
      chrome.storage.local.set({
        status: {
          phase: st.phase, reason: st.reason, course: currentCourseId(), section: (focused ? focused.text.slice(0, 200) : ''),   // 整行文字：面板悬停时显示
          sectionName: focused ? focused.name : '', sectionMeta: focused ? [focused.status, focused.left].filter(Boolean).join(' ') : '',
          videoTime: v ? Math.floor(v.currentTime) + '/' + Math.floor(v.duration || 0) + ' 秒' : '',
          secTotal: list.length, secPending: list.filter(isPending).length,       // 本课程小节进度
          classTotal: st.classTotal, classPending: st.classPending,                // 培训班还剩几门
          mode: subjectId() ? 'subject' : (classId() ? 'class' : ''),
          subject: st.subj.cur,                                                    // 当前专题 {id,name,total,pending}
          selfHours: selfHours(), selfTarget: +opt.subjectTargetHours || 0,        // 网络自学学时（不含培训班）
          studySubjects: opt.studySubjects,
          todayMinutes: Math.floor(today().seconds / 60), updated: Date.now(), logs: st.logs.slice(-15), enabled: opt.enabled,
          notifyPerm: ('Notification' in window) ? Notification.permission : 'unsupported',
        },
      });
    } catch (e) { /* ignore */ }
  }

  // ---------- 每日累计（存在浏览器本地） ----------
  function today() {
    const n = new Date(); // 用本地日期：UTC 日期会在早上 8 点才翻篇
    const d = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    let s = {};
    try { s = JSON.parse(localStorage.getItem('autoLearnDay') || '{}'); } catch (e) { /* ignore */ }
    if (s.date !== d) s = { date: d, seconds: 0 };
    return s;
  }
  function addSeconds(sec) {
    const s = today(); s.seconds += sec;
    localStorage.setItem('autoLearnDay', JSON.stringify(s));
  }

  // ---------- 时间计划 ----------
  function parseWindows(text) {
    return String(text || '').split(/[,，;；\n]/).map((w) => w.trim()).filter(Boolean).map((w) => {
      const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(w);
      if (!m) return null;
      let s = (+m[1]) * 60 + (+m[2]), e = (+m[3]) * 60 + (+m[4]);
      if (e <= s) e += 1440;
      return [s, e];
    }).filter(Boolean);
  }
  function pauseReason() {
    const now = new Date();
    if (opt.days.length && opt.days.indexOf(now.getDay() || 7) < 0) return '今天不是学习日';
    const wins = parseWindows(opt.windows);
    if (wins.length) {
      const cur = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
      if (!wins.some(([s, e]) => (s <= cur && cur < e) || (s <= cur + 1440 && cur + 1440 < e))) return '不在学习时间段';
    }
    if (today().seconds >= opt.maxHoursPerDay * 3600) return '今日已学满 ' + opt.maxHoursPerDay + ' 小时';
    if (st.breakUntil && Date.now() < st.breakUntil) return '休息中，到 ' + new Date(st.breakUntil).toTimeString().slice(0, 5);
    return '';
  }

  // ---------- 模拟鼠标移动：重置平台“30 分钟无操作”的计时器 ----------
  function moveMouse() {
    if (Date.now() - st.lastMouse < opt.mouseEveryMin * 60000) return;
    st.lastMouse = Date.now();
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100 + Math.random() * 600, clientY: 100 + Math.random() * 400 }));
  }

  // ---------- 弹窗 ----------
  function handleAlerts() {
    document.querySelectorAll('.page-alert').forEach((el) => {
      if (el.offsetParent === null || !el.innerText.trim()) return;
      const text = el.innerText.replace(/\s+/g, ' ');
      if (/新的课程详情页|同时学习多门/.test(text)) {
        // 这个弹窗的按钮会直接关闭窗口：说明在别处也打开了课程，本页已被顶掉
        if (st.humanNotified !== 'conflict') {
          st.humanNotified = 'conflict';
          notify('课程被顶掉', '你在其它窗口或设备也打开了课程，本页无法继续记录进度。请只保留这一个学习页面，然后刷新本页。');
          log('课程被顶掉：请关闭其它学习页面后刷新');
        }
        return;
      }
      const btn = el.querySelector('.btn-ok, .btn, button');
      if (btn) { log('关闭弹窗:', text.slice(0, 50)); btn.click(); }
    });
  }

  // ---------- 小节 ----------
  const textOf = (el, attr) => {
    if (!el) return '';
    const v = el.innerText || (attr && el.getAttribute(attr)) || '';
    return v.replace(/\s+/g, ' ').trim();
  };
  function sections() {
    return Array.from(document.querySelectorAll('dl.chapter-list-box')).map((dl) => {
      const id = (dl.id || '').replace(/^D\d+show-sections/, '');
      return {
        id: id,
        text: dl.innerText.replace(/\s+/g, ' '),
        // 小节名 / 状态 / 剩余时间拆开给面板：名字太长只显示一行，状态和剩余时间固定在右边
        name: textOf(dl.querySelector('.chapter-item .text-overflow'), 'title'),
        status: textOf(dl.querySelector('[id$="finishStatus-' + id + '"]')),
        left: textOf(dl.querySelector('[id$="time-' + id + '"]')),
        type: ((dl.querySelector('.item.sub-text') || {}).innerText || ''),
        focus: dl.className.indexOf('focus') > -1,
      };
    });
  }
  const isPending = (s) => PENDING.test(s.text);
  const isMedia = (s) => /视频|音频/.test(s.type);
  function clickSection(id) {
    const el = document.querySelector('dl[id$="show-sections' + id + '"] .section-item') || document.querySelector('dl[id$="show-sections' + id + '"]');
    if (el) el.click();
  }
  const pause = () => { const v = video(); if (v && !v.paused) v.pause(); };
  const resume = () => {
    const v = video();
    if (!v || !v.paused || v.ended) return;
    v.play().catch((e) => {                        // 失败原因写进状态，面板直接告诉人该怎么办
      st.playError = (e && e.name === 'NotAllowedError')
        ? '浏览器拦截了自动播放，请点一下视频的播放按钮'
        : '视频没能自动播放（' + ((e && e.name) || '未知原因') + '），请点一下播放按钮';
      log('播放失败：' + st.playError);
    });
  };

  // ---------- 换课：读取培训班 / 专题的课程列表（用页面自己的登录凭证） ----------
  function authHeaders() {
    const h = { 'X-Requested-With': 'XMLHttpRequest' };
    try {
      const t = JSON.parse(localStorage.getItem('token') || 'null');
      const tok = t && (t.access_token ? t : t.token);
      if (tok && tok.access_token) h.Authorization = (t.tokenType || 'Bearer') + '__' + tok.access_token;
    } catch (e) { /* ignore */ }
    return h;
  }
  // 统一取 JSON：登录过期时平台会返回登录页 HTML，按失败处理
  async function readJson(r) {
    if (!r || !r.ok) return null;
    const t = await r.text();
    if (!t || t.charAt(0) === '<') return null;
    try { return JSON.parse(t); } catch (e) { return null; }
  }
  const API = '../api/v1/';
  async function apiGet(path) {
    try { return await readJson(await fetch(API + path, { headers: authHeaders(), credentials: 'same-origin' })); } catch (e) { return null; }
  }
  async function apiPost(path, params) {
    try {
      const body = Object.keys(params).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k])).join('&');
      const r = await fetch(API + path, {
        method: 'POST', credentials: 'same-origin', body: body,
        headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, authHeaders()),
      });
      return await readJson(r);
    } catch (e) { return null; }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isDone = (fs) => fs === 2 || fs === 4;     // 平台：2 = 已完成，4 也算完成

  // 培训班课程列表；null = 读取失败（登录过期等），别误报「全部完成」
  async function fetchCourses(cls) {
    cls = cls || classId();
    if (!cls) return [];
    const j = await apiGet('training/student/class-course/activity-list?classId=' + cls + '&required=&page=1&pageSize=500');
    return j && j.items ? j.items : null;
  }
  function setClassStats(list) {
    st.classStatsFailAt = 0; st.classStatsAt = Date.now();
    st.classTotal = list.length;
    st.classPending = list.filter((c) => c.courseFinishStatus !== 1).length;
  }
  // 培训班进度：进课程页 / 换课后拉一次列表给面板显示「还剩几门」；失败 5 分钟后再试，不每 5 秒打接口
  async function refreshClassStats(force) {
    const cur = currentCourseId();
    const cls = classId();
    if (st.classStatsBusy || !cur || !cls) return;
    const now = Date.now();
    if (!force && st.classStatsFor === cur && now - st.classStatsAt < 10 * 60000) return;
    if (!force && st.classStatsFailAt && now - st.classStatsFailAt < 5 * 60000) return;
    st.classStatsBusy = true;
    try {
      const list = await fetchCourses(cls);
      if (list === null) { st.classStatsFailAt = Date.now(); return; }
      st.classStatsFor = cur; setClassStats(list);
    } finally { st.classStatsBusy = false; }
  }

  // ---------- 专题（网络自学）：培训班学完后挨个专题学 ----------
  // 平台接口的 recordCount 不可信（永远返回 pageSize+1），所以翻到空页为止
  async function fetchSubjectPage(page) {
    const j = await apiPost('course-study/subject/student', { page: page, pageSize: 100, type: 2, publishClient: 1, subjectLabelIds: '', year: '', orderBy: 0, subjectClassify: 0 });
    return j && Array.isArray(j.items) ? j.items : null;
  }
  // 专题自己的完成状态（只返回有学习记录的；没记录 = 没学过）
  async function fetchSubjectFinished(ids) {
    const out = {};
    for (let k = 0; k < ids.length; k += 12) {       // 一次最多 12 个，太多平台会报 400
      const j = await apiGet('course-study/course-front/course-info-progress?ids=' + ids.slice(k, k + 12).join(','));
      if (!j || !Array.isArray(j)) return null;
      j.forEach((p) => { out[p.courseId] = p.finishStatus; });
      await sleep(80);
    }
    return out;
  }
  // 专题里的课程：chapter-progress 返回章节数组，每个小节是一门课（sectionType 10 = 课程）
  async function fetchSubjectCourses(id) {
    const ch = await apiGet('course-study/subject/chapter-progress?courseId=' + id + '&versionId=' + id + '&isRegister=false');
    if (!ch || !Array.isArray(ch)) return null;
    const out = [];
    ch.forEach((c) => (c.courseChapterSections || []).forEach((s) => {
      out.push({ id: s.resourceId, name: s.name, required: s.required === 1, type: s.sectionType, fs: s.progress ? s.progress.finishStatus : 0 });
    }));
    return out;
  }
  // 课程学时
  async function fetchCourseHours(ids) {
    const out = {};
    for (let k = 0; k < ids.length; k += 50) {
      const j = await apiPost('course-study/course-info/front/find-by-ids', { ids: ids.slice(k, k + 50).join(','), selectSource: 2 });
      if (!j || !Array.isArray(j)) return null;
      j.forEach((c) => { out[c.id] = +c.courseHour || 0; });
    }
    return out;
  }
  // 专题里还没学的课：必修在前、选修在后；平台已学完的、本次运行学过的都不再刷（不重复）
  function pendingCourses(secs) {
    const S = st.subj;
    let list = secs.filter((c) => c.type === 10 && !isDone(c.fs) && !(c.id in S.done));
    if (!opt.subjectElective) list = list.filter((c) => c.required);
    return list.sort((a, b) => (a.required === b.required ? 0 : a.required ? -1 : 1));
  }
  // 专题的课都学完了，但还有外部链接 / 考试没点：提醒一次，然后继续下一个专题
  function noteLeftovers(s, secs) {
    const left = secs.filter((x) => x.type !== 10 && x.required && !isDone(x.fs));
    if (!left.length || st.subj.warned[s.id]) return;
    st.subj.warned[s.id] = 1;
    const msg = '专题《' + (s.name || '') + '》还有 ' + left.length + ' 个外部链接 / 考试需要你在页面上手动完成，插件继续学下一个专题';
    log(msg); notify('专题需要手动处理', msg);
  }
  async function subjectName(id) {
    const hit = st.subj.queue.find((s) => s.id === id);
    if (hit) return hit.name;
    const j = await apiPost('course-study/course-front/subject-detail', { courseId: id });
    return (j && j.name) || '';
  }
  async function loadSubjectPage() {
    const S = st.subj;
    S.page += 1;
    const items = await fetchSubjectPage(S.page);
    if (items === null) { S.page -= 1; return false; }   // 失败就退回，下一次重试同一页
    if (!items.length) { S.exhausted = true; return true; }
    const fin = await fetchSubjectFinished(items.map((s) => s.id));
    items.forEach((s) => S.queue.push({ id: s.id, name: s.name, hour: +s.courseHour || 0, fs: fin ? fin[s.id] : null }));
    return true;
  }
  // 从专题列表里找下一个还有课没学的专题
  async function nextSubject() {
    const S = st.subj;
    for (;;) {
      if (S.idx >= S.queue.length) {
        if (S.exhausted) return null;
        if (!(await loadSubjectPage())) return { error: true };
        continue;
      }
      const s = S.queue[S.idx];
      if (!(s.hour > 0)) { S.idx += 1; continue; } // 只有外部链接 / 论文，没有课程学时
      if (isDone(s.fs)) { S.idx += 1; continue; }  // 平台已标记学完的专题不重复刷
      const secs = await fetchSubjectCourses(s.id);
      if (!secs) return { error: true };           // 接口失败：不推进，下次还从这个专题开始
      await sleep(100);                            // 连续打接口太猛会失败
      const courses = pendingCourses(secs);
      if (!courses.length) { noteLeftovers(s, secs); S.idx += 1; continue; }
      const hours = await fetchCourseHours(courses.map((c) => c.id));
      if (!hours) return { error: true };
      S.idx += 1;
      courses.forEach((c) => { c.hour = hours[c.id] || 0; S.hourOf[c.id] = c.hour; });
      return { subject: s, courses: courses, all: secs };
    }
  }

  // 网络自学已学学时（不含培训班）：平台已学完的课程 − 我参加过的培训班课程。
  // 培训班结业后，班里课程的学时会统一转入「集中培训」，所以这里要把它们排除掉
  async function fetchMyCourses() {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const j = await apiGet('course-study/course-study-progress/personCourse-list?businessType=0&findStudy=0&studyTimeOrder=desc&page=' + page + '&pageSize=200');
      if (!j || !Array.isArray(j.items)) return null;
      out.push(...j.items);
      if (j.items.length < 200) break;
    }
    return out;
  }
  async function fetchClassCourseIds() {
    const ids = new Set();
    for (let page = 1; page <= 10; page++) {
      const j = await apiGet('training/student/class-student/front/center-page?page=' + page + '&pageSize=50');
      if (!j || !Array.isArray(j.items)) return null;
      for (const c of j.items) {
        const list = await fetchCourses(c.classId);
        if (list === null) return null;
        list.forEach((x) => ids.add(x.courseId));
      }
      if (j.items.length < 50) break;
    }
    return ids;
  }
  async function refreshSelfBase() {
    const [mine, classIds] = await Promise.all([fetchMyCourses(), fetchClassCourseIds()]);
    if (!mine || !classIds) return null;
    const done = mine.filter((c) => isDone(c.finishStatus) && !classIds.has(c.courseId)).map((c) => c.courseId);
    const hours = await fetchCourseHours(done);
    if (!hours) return null;
    let sum = 0;
    done.forEach((id) => { sum += hours[id] || 0; st.subj.hourOf[id] = hours[id] || 0; });
    st.subj.base = { hours: Math.round(sum * 10) / 10, ids: new Set(done) };
    st.subj.baseAt = Date.now();
    return st.subj.base;
  }
  function selfHours() {
    const b = st.subj.base;
    if (!b) return null;
    let h = b.hours;
    Object.keys(st.subj.done).forEach((id) => { if (!b.ids.has(id)) h += st.subj.done[id] || 0; });
    return Math.round(h * 10) / 10;
  }
  function targetReached() {
    const t = +opt.subjectTargetHours;
    const h = selfHours();
    return t > 0 && h != null && h >= t;
  }
  const targetReason = () => '网络自学已达到目标 ' + opt.subjectTargetHours + ' 学时（不含培训班，目前约 ' + selfHours() + ' 学时）';
  const subjectCourseUrl = (c, sid) => '#/study/course/detail/10&' + c.id + '/6/' + (c.required ? 1 : 0) + '/' + sid;

  // 学完一门课后的去向：
  //   { kind: 'class', url }            培训班里的下一门
  //   { kind: 'subject', url, name }    专题里的下一门（先学完当前专题，再去下一个专题）
  //   { kind: 'done', reason }          全部学完 / 达到目标学时
  //   { kind: 'retry', waitMs, reason } 接口没读到，稍后再试
  async function planNext(currentId) {
    const S = st.subj;
    if (currentId && !(currentId in S.done)) {     // 当前这门记进「本次已学」，之后不再重复打开
      if (S.hourOf[currentId] == null) {
        const h = await fetchCourseHours([currentId]);
        if (h) S.hourOf[currentId] = h[currentId] || 0;
      }
      S.done[currentId] = S.hourOf[currentId] || 0;
    }
    const sid = subjectId();
    if (sid) {                                     // 正在专题里：先把这个专题学完
      const secs = await fetchSubjectCourses(sid);
      if (!secs) return { kind: 'retry', waitMs: 60000, reason: '读取专题课程列表失败，1 分钟后重试' };
      const courses = pendingCourses(secs);
      S.cur = { id: sid, name: await subjectName(sid), total: secs.filter((x) => x.type === 10).length, pending: courses.length };
      if (courses.length) {
        if (!S.base) await refreshSelfBase();     // 直接从专题页开始的：先拿到已学学时，才能判断够不够
        if (targetReached()) return { kind: 'done', reason: targetReason() };
        return { kind: 'subject', url: subjectCourseUrl(courses[0], sid), name: courses[0].name };
      }
      noteLeftovers(S.cur, secs);
    } else {
      S.cur = null;
      const cls = classId();
      if (!cls) {
        if (!opt.studySubjects) return { kind: 'done', reason: '本课程已学完，但识别不到培训班编号，未自动换课，请手动打开下一门' };
      } else {
        const list = await fetchCourses(cls);
        if (list === null) return { kind: 'retry', waitMs: 60000, reason: '读取课程列表失败，1 分钟后重试' };
        st.classStatsFor = currentId; setClassStats(list);
        const next = list.find((x) => x.courseFinishStatus !== 1 && x.courseId !== currentId);
        if (next) return { kind: 'class', url: '#/study/course/detail/11&' + next.courseId + '/5/0/' + cls };
        // 列表里还有未完成的课（多半是当前这门，平台状态还没刷新）：别误报「全部完成」，5 分钟后再看
        if (list.some((x) => x.courseFinishStatus !== 1)) return { kind: 'retry', waitMs: 5 * 60000, reason: '课程列表里还有未完成的课，5 分钟后再试' };
        if (!opt.studySubjects) return { kind: 'done', reason: '培训班里的课程都学完了' };
      }
    }
    if (!opt.studySubjects) return { kind: 'done', reason: '当前专题的课程都学完了' };
    // 培训班学完了（或本来就在专题里）：去专题里找课
    if (!S.base || Date.now() - S.baseAt > 30 * 60000) {
      if (!(await refreshSelfBase())) return { kind: 'retry', waitMs: 60000, reason: '读取网络自学学时失败，1 分钟后重试' };
    }
    if (targetReached()) return { kind: 'done', reason: targetReason() };
    const r = await nextSubject();
    if (!r) return { kind: 'done', reason: '专题列表里的课程都学完了' };
    if (r.error) return { kind: 'retry', waitMs: 60000, reason: '读取专题列表失败，1 分钟后重试' };
    S.cur = { id: r.subject.id, name: r.subject.name, total: r.all.filter((x) => x.type === 10).length, pending: r.courses.length };
    return { kind: 'subject', url: subjectCourseUrl(r.courses[0], r.subject.id), name: r.courses[0].name };
  }
  async function gotoNextCourse(currentId) {
    const plan = await planNext(currentId);
    if (!plan || plan.kind === 'retry') {
      st.jumping = false; st.nextTryAt = Date.now() + ((plan && plan.waitMs) || 60000);
      if (plan && plan.reason) log(plan.reason);
      return false;
    }
    if (plan.kind === 'done') {
      st.jumping = false;
      if (!st.allDone) {                           // 只提示一次，之后不再查列表、不再打接口
        st.allDone = true;
        st.phase = 'all_done'; st.reason = plan.reason;
        notify('全部完成', plan.reason);
        log(plan.reason);
      }
      return false;
    }
    const gap = opt.gapSeconds[0] + Math.random() * (opt.gapSeconds[1] - opt.gapSeconds[0]);
    log('下一门课 ' + Math.round(gap) + ' 秒后打开' + (plan.name ? '：' + plan.name.slice(0, 30) : ''));
    await sleep(gap * 1000);
    pause();
    st.jumpAt = Date.now(); // 兜底：改了地址后页面没跳转，30 秒后复位，别让主循环一直卡着
    location.hash = plan.url;
    return true;
  }
  window.addEventListener('hashchange', () => {
    st.doneSince = 0; st.jumping = false; st.notPending = 0; st.humanNotified = ''; st.humanSince = 0;
    st.conflictNotified = false; st.nextTryAt = 0;
    st.allDone = false; st.jumpAt = 0; st.stuckUntil = 0; st.classStatsFor = '';
    st.lastVT = -1; st.stuckAt = 0; st.stuckReloads = 0; st.loadSince = 0; st.loadReloads = 0;
    if (onCoursePage()) log('已切换到课程 ' + (currentCourseId().slice(0, 8) || '…'));
  });

  // ---------- 通知 ----------
  function notify(title, body) {
    if (!opt.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    try { new Notification(title, { body }); } catch (e) { /* ignore */ }
  }
  // 通知权限要用户手势：启动时申请会被浏览器忽略，所以在页面上点一下鼠标时再申请一次
  function askNotify() {
    if (!opt.notify || !('Notification' in window) || Notification.permission !== 'default') return;
    try { const p = Notification.requestPermission(); if (p && p.then) p.then(() => publish()).catch(() => {}); } catch (e) { /* ignore */ }
  }
  document.addEventListener('click', askNotify, true);

  // ---------- 尽量阻止息屏（需要标签页保持可见） ----------
  async function keepAwake() {
    if (!opt.keepAwake || !('wakeLock' in navigator) || document.hidden) return;
    try { await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

  // ---------- 主循环（每 5 秒） ----------
  async function tick() {
    st.ticks += 1;
    if (onConflictPage()) {                      // 本页被其它窗口 / 设备顶掉了：只提示一次，不自动点「继续学习」（会和对方来回抢）
      if (!st.conflictNotified) {
        st.conflictNotified = true;
        st.phase = 'conflict'; st.reason = '你在其它窗口或设备也打开了课程，请只保留一个，然后点页面上的「继续学习」';
        log('课程被顶掉：请关闭其它学习页面，然后点「继续学习」');
        notify('课程被顶掉', '你在其它窗口或设备也打开了课程。请只保留这一个学习页面，然后点页面上的「继续学习」。');
        publish();
      }
      return;
    }
    if (!onCoursePage()) return; // 非课程页面不发布状态，避免覆盖课程页的状态
    // 标签页被最小化 / 完全遮住：平台会停止记录学习进度（视频还在播也不算数），提醒一次后等窗口恢复
    if (document.hidden) {
      if (!st.hiddenSince) st.hiddenSince = Date.now();
      if (!st.hiddenNotified && Date.now() - st.hiddenSince > 60000) {
        st.hiddenNotified = true;
        st.phase = 'hidden';
        st.reason = '课程页被最小化或完全遮住了，平台不记学习进度，请把窗口恢复出来';
        log(st.reason); notify('需要你处理', st.reason + '。'); publish();
      }
      return;
    }
    if (st.hiddenSince) { st.hiddenSince = 0; st.hiddenNotified = false; if (st.phase === 'hidden') { st.phase = 'loading'; st.reason = ''; } }
    // 刚打开课程页：后台补一次「网络自学学时」和当前专题，面板立刻有数（不阻塞主循环）
    const pageCourse = currentCourseId();
    if (pageCourse && st.subj.initFor !== pageCourse) {
      st.subj.initFor = pageCourse;
      (async () => {
        try {
          if (!st.subj.base) await refreshSelfBase();
          const sid = subjectId();
          if (sid && (!st.subj.cur || st.subj.cur.id !== sid)) {
            const secs = await fetchSubjectCourses(sid);
            if (secs) st.subj.cur = { id: sid, name: await subjectName(sid), total: secs.filter((x) => x.type === 10).length, pending: pendingCourses(secs).length };
          }
        } catch (e) { /* ignore */ }
      })();
    }
    refreshClassStats(false);    // 培训班还剩几门：进课程页 / 换课后拉一次，不阻塞主循环
    if (!opt.enabled) { pause(); st.phase = 'disabled'; st.reason = '已在插件里暂停，点「开始」继续'; publish(); return; }
    if (st.jumping) {
      if (st.jumpAt && Date.now() - st.jumpAt > 60000) {   // 改了地址但页面没跳转：别一直卡着
        st.jumping = false; st.jumpAt = 0;
        st.stuckUntil = Date.now() + 10 * 60000; st.nextTryAt = st.stuckUntil;   // 10 分钟后再试，期间面板一直显示这条提示
        st.phase = 'stuck'; st.reason = '打开下一门课后页面没有跳转，请刷新课程页';
        log('换课超时：页面没有跳转，已停止换课，请刷新页面');
        notify('需要你处理', '打开下一门课后页面没有跳转，请刷新课程页。');
      }
      publish(); return;
    }
    handleAlerts();
    moveMouse();
    const reason = pauseReason();
    const v = video();
    if (!v || v.paused) st.stuckAt = Date.now();   // 暂停（时间段 / 休息 / 人工处理）不算视频卡住
    if (reason) {
      pause();
      st.phase = 'waiting'; st.reason = reason;
      if (st.pausedAt && Date.now() - st.pausedAt > 2 * 60000) st.continuous = 0;
      if (!st.pausedAt) { st.pausedAt = Date.now(); log('暂停：' + reason); }
      if (st.breakUntil && Date.now() >= st.breakUntil) { st.breakUntil = 0; st.pausedAt = 0; log('休息结束，继续学习'); }
      publish();
      return;
    }
    st.pausedAt = 0;
    if (st.breakUntil) { st.breakUntil = 0; log('休息结束，继续学习'); }
    const list = sections();
    if (!list.length) {                          // 课程目录还没渲染出来
      st.phase = 'loading'; publish();
      // 一直出不来：5 分钟后刷新页面（最多 3 次），没人看着也不能卡一整天
      if (!st.loadSince) st.loadSince = Date.now();
      else if (Date.now() - st.loadSince > 5 * 60000 && st.loadReloads < 3) {
        st.loadSince = Date.now(); st.loadReloads += 1;
        log('课程目录 5 分钟没出来，刷新页面重试（第 ' + st.loadReloads + ' 次）');
        location.reload();
      }
      return;
    }
    st.loadSince = 0;
    const pending = list.filter(isPending);
    const pendingMedia = pending.filter(isMedia);
    const focused = list.find((s) => s.focus) || {};
    if (!pending.length) {                       // 本课程全部学完
      if (st.allDone) { st.phase = 'all_done'; publish(); return; }
      if (st.stuckUntil && Date.now() < st.stuckUntil) { st.phase = 'stuck'; st.reason = '打开下一门课后页面没有跳转，请刷新课程页'; publish(); return; }
      st.phase = 'course_done';
      st.reason = opt.autoNextCourse ? '本课程已学完' : '本课程已学完（未开启自动换课），请手动打开下一门';
      if (!st.doneSince) st.doneSince = Date.now();
      else if (Date.now() - st.doneSince > 8000 && opt.autoNextCourse && !st.allDone && Date.now() >= st.nextTryAt) {
        const cur = currentCourseId();
        if (!cur) {                               // 识别不到课程编号：别乱跳，直接告诉人怎么办
          st.reason = '本课程已学完，但识别不到课程编号，未自动换课，请手动打开下一门';
          if (st.humanNotified !== 'noid') { st.humanNotified = 'noid'; log(st.reason); notify('需要你处理', st.reason); }
        } else {
          st.jumping = true; st.jumpAt = Date.now();
          pause();
          log('课程完成，准备打开下一门');          // 换课不再发通知：只有需要人动手时才打扰
          gotoNextCourse(cur).then((ok) => { if (!ok) st.jumping = false; })
            .catch((e) => { st.jumping = false; log('打开下一门课失败：' + (e && e.message ? e.message : e)); });
        }
      }
      publish();
      return;
    }
    st.doneSince = 0;
    if (!pendingMedia.length) {                  // 只剩文档/试题等非视频小节
      const human = pending.some((s) => HUMAN_ONLY.test(s.type));
      st.phase = human ? 'needs_human' : 'doc_wait';
      st.reason = human ? '这门课剩下的是作业 / 考试，需要你在页面上手动完成' : '这门课剩下的是文档小节，平台按阅读时长自己计时，等它读完即可';
      if (st.humanNotified !== 'novideo') {
        st.humanNotified = 'novideo';
        notify('需要人工处理', '剩下 ' + pending.length + ' 个小节不是视频（' + (human ? '作业/考试' : '文档') + '），' + (human ? '请在页面上手动完成。' : '平台会按阅读时长自动计时，不用管。'));
        log(st.reason);
      }
      pause();
      if (!st.humanSince) st.humanSince = Date.now();
      // 专题里不能被一门课卡死：作业 / 考试等 3 分钟、文档等 60 分钟后跳过，先去学下一门
      const limit = (human ? 3 : 60) * 60000;
      const cur = currentCourseId();
      if (subjectId() && cur && opt.autoNextCourse && !st.jumping && !st.allDone && Date.now() - st.humanSince > limit && Date.now() >= st.nextTryAt) {
        st.jumping = true; st.jumpAt = Date.now();
        st.subj.done[cur] = 0;                   // 记成「本次已处理」，不再回来；学时按 0 算
        const msg = '跳过需要人工处理的课（' + (human ? '作业/考试' : '文档') + '）：' + (focused.text || cur).slice(0, 30);
        log(msg); notify('已跳过一门课', msg + '。你可以稍后自己回来处理。');
        gotoNextCourse(cur).then((ok) => { if (!ok) st.jumping = false; })
          .catch((e) => { st.jumping = false; log('打开下一门课失败：' + (e && e.message ? e.message : e)); });
      }
      publish();
      return;
    }
    st.humanSince = 0;
    if (focused.id && !isPending(focused)) {     // 页面停在已学完的小节上：切到待学小节
      st.notPending += 1;
      if (st.notPending >= 2) { st.notPending = 0; log('切到待学小节：' + pendingMedia[0].text.slice(0, 40)); clickSection(pendingMedia[0].id); }
      publish();
      return;
    }
    st.notPending = 0;
    if (focused.id && !isMedia(focused)) { clickSection(pendingMedia[0].id); publish(); return; }
    if (!v) { st.phase = 'loading'; publish(); return; }
    if (v.ended) {                               // 页面会自动跳下一节；没跳就手动切
      await new Promise((r) => setTimeout(r, 4000));
      const f2 = sections().find((s) => s.focus) || {};
      if (f2.id === focused.id && isPending(f2)) {
        const nxt = sections().find((s) => isPending(s) && isMedia(s) && s.id !== focused.id);
        if (nxt) { log('视频结束，切到下一节'); clickSection(nxt.id); }
      }
      publish();
      return;
    }
    resume();
    if (v.paused) { st.continuous = 0; st.phase = 'paused'; st.reason = st.playError || '视频没有在播放，请点一下视频的播放按钮'; publish(); return; }
    st.playError = '';
    // 视频卡住（在播、没报错，但进度不动）：5 分钟后刷新页面，平台会从上次的位置接着播；最多 3 次
    const vt = Math.floor(v.currentTime);
    if (vt !== st.lastVT) {
      if (vt - st.lastVT >= 5) st.stuckReloads = 0;   // 正常推进了，清空重试次数
      st.lastVT = vt; st.stuckAt = Date.now();
    } else if (Date.now() - st.stuckAt > 5 * 60000) {
      st.stuckAt = Date.now(); st.stuckReloads += 1;
      if (st.stuckReloads <= 3) {
        log('视频 5 分钟没动，刷新页面重试（第 ' + st.stuckReloads + ' 次）');
        location.reload(); return;
      }
      if (st.humanNotified !== 'vstuck') {
        st.humanNotified = 'vstuck';
        const msg = '视频一直播不动，插件已停止自动刷新，请手动刷新课程页';
        log(msg); notify('需要你处理', msg + '。');
      }
    }
    st.phase = 'studying'; st.reason = '';
    st.continuous += TICK_MS / 1000;
    addSeconds(TICK_MS / 1000);
    if (opt.breakEveryMin > 0 && st.continuous >= opt.breakEveryMin * 60) {
      st.breakUntil = Date.now() + opt.breakMin * 60000;
      st.continuous = 0;
      log('已连续学习 ' + opt.breakEveryMin + ' 分钟，休息 ' + opt.breakMin + ' 分钟');
      pause();
    }
    publish();
  }

  // ---------- 启动 ----------
  chrome.storage.local.get({ options: DEFAULTS }, (o) => {
    opt = sanitize(o.options);
    setInterval(tick, TICK_MS);
    tick();
    keepAwake();
    askNotify();
    log('已启动（' + (opt.enabled ? '运行中' : '已暂停') + '）');
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.options) return;
    opt = sanitize(changes.options.newValue);
    log('设置已更新（' + (opt.enabled ? '运行中' : '已暂停') + '）');
    st.pausedAt = 0;
    st.allDone = false;   // 改了目标学时 / 开关后允许重新判断，不然会一直停在「全部学完」
    st.nextTryAt = 0;
    setTimeout(tick, 500); // 立即按新设置动作，弹窗状态尽快刷新
  });
  window.__autoLearnExt = {
    get opt() { return opt; }, st, tick, sections, fetchCourses, refreshClassStats, gotoNextCourse, classId, currentCourseId, DEFAULTS,
    route, subjectId, planNext, nextSubject, pendingCourses, refreshSelfBase, selfHours, fetchSubjectCourses, fetchSubjectPage, fetchCourseHours,
  };
})();
