/* 课程自动连续学习助手 —— 内容脚本（运行在 mooc.ctt.cn 页面）
 * 真实播放、单会话：不倍速、不多开、不伪造进度。
 * 只做四件事：定时模拟鼠标移动（平台 30 分钟无鼠标移动会暂停并弹窗）、自动关闭弹窗、
 * 按时间段暂停/继续、一门课学完后自动打开培训班里的下一门。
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
    keepAwake: true,                     // 尽量保持屏幕常亮
    notify: true,                        // 浏览器通知
  };

  const PENDING = /开始学习|学习中/;
  const TICK_MS = 5000;
  let opt = Object.assign({}, DEFAULTS);
  const st = {
    ticks: 0, lastMouse: 0, continuous: 0, breakUntil: 0, pausedAt: 0,
    doneSince: 0, jumping: false, humanNotified: '', notPending: 0,
    conflictNotified: false, nextTryAt: 0,
    allDone: false, jumpAt: 0, stuckUntil: 0, playError: '',
    classTotal: 0, classPending: -1, classStatsFor: '', classStatsAt: 0, classStatsFailAt: 0, classStatsBusy: false,
    phase: 'idle', reason: '', logs: [],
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
    r.enabled = !!r.enabled; r.autoNextCourse = !!r.autoNextCourse; r.keepAwake = !!r.keepAwake; r.notify = !!r.notify;
    return r;
  }

  const $ = (sel) => document.querySelector(sel);
  const video = () => $('video');
  const onCoursePage = () => location.hash.indexOf('#/study/course/detail/') === 0;
  // 课程页地址有两种：#/study/course/detail/11&<课程>/5/0/<培训班> 和 #/study/course/detail/<课程>
  const currentCourseId = () => (/course\/detail\/(?:\d+&)?([0-9a-f-]{36})/.exec(location.hash) || [])[1] || '';
  function classId() {
    const m = /course\/detail\/[^\s/]+\/\d+\/\d+\/([0-9a-f-]{36})/.exec(location.hash);
    if (m) return m[1];
    // 短地址里没有培训班编号：课程页上「所属培训班」的链接里有
    const a = document.querySelector('a[href*="class-detail/"]');
    const m2 = a && /class-detail\/([0-9a-f-]{36})/.exec(a.getAttribute('href') || '');
    return (m2 && m2[1]) || '';
  }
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
          phase: st.phase, reason: st.reason, course: currentCourseId(), section: (focused ? focused.text.slice(0, 60) : ''),
          videoTime: v ? Math.floor(v.currentTime) + '/' + Math.floor(v.duration || 0) + ' 秒' : '',
          secTotal: list.length, secPending: list.filter(isPending).length,       // 本课程小节进度
          classTotal: st.classTotal, classPending: st.classPending,                // 培训班还剩几门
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
  function sections() {
    return Array.from(document.querySelectorAll('dl.chapter-list-box')).map((dl) => ({
      id: (dl.id || '').replace(/^D\d+show-sections/, ''),
      text: dl.innerText.replace(/\s+/g, ' '),
      type: ((dl.querySelector('.item.sub-text') || {}).innerText || ''),
      focus: dl.className.indexOf('focus') > -1,
    }));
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

  // ---------- 换课：读取培训班课程列表（用页面自己的登录凭证） ----------
  function authHeaders() {
    const h = { 'X-Requested-With': 'XMLHttpRequest' };
    try {
      const t = JSON.parse(localStorage.getItem('token') || 'null');
      const tok = t && (t.access_token ? t : t.token);
      if (tok && tok.access_token) h.Authorization = (t.tokenType || 'Bearer') + '__' + tok.access_token;
    } catch (e) { /* ignore */ }
    return h;
  }
  async function fetchCourses() {
    const cls = classId();
    if (!cls) return [];
    try {
      const r = await fetch('../api/v1/training/student/class-course/activity-list?classId=' + cls + '&required=&page=1&pageSize=500', { headers: authHeaders(), credentials: 'same-origin' });
      if (!r.ok) return null;
      const j = await r.json();
      return (j && j.items) || null; // 没有 items（登录过期等）按失败处理，别误报「全部完成」
    } catch (e) { return null; }
  }
  // 培训班进度：进课程页 / 换课后拉一次列表给面板显示「还剩几门」；失败 5 分钟后再试，不每 5 秒打接口
  async function refreshClassStats(force) {
    const cur = currentCourseId();
    if (st.classStatsBusy || !cur || !classId()) return;
    const now = Date.now();
    if (!force && st.classStatsFor === cur && now - st.classStatsAt < 10 * 60000) return;
    if (!force && st.classStatsFailAt && now - st.classStatsFailAt < 5 * 60000) return;
    st.classStatsBusy = true;
    try {
      const list = await fetchCourses();
      if (list === null) { st.classStatsFailAt = Date.now(); return; }
      st.classStatsFailAt = 0; st.classStatsFor = cur; st.classStatsAt = Date.now();
      st.classTotal = list.length;
      st.classPending = list.filter((c) => c.courseFinishStatus !== 1).length;
    } finally { st.classStatsBusy = false; }
  }
  async function gotoNextCourse(currentId) {
    const cls = classId(); // 培训班编号：跳下一门课时地址栏要用（没有它 fetchCourses 会返回空列表）
    const list = await fetchCourses();
    if (list === null) { st.jumping = false; st.nextTryAt = Date.now() + 60000; log('读取课程列表失败，1 分钟后重试'); return false; }
    st.classStatsFailAt = 0; st.classStatsFor = currentId; st.classStatsAt = Date.now();
    st.classTotal = list.length;
    st.classPending = list.filter((c) => c.courseFinishStatus !== 1).length;
    const next = list.find((c) => c.courseFinishStatus !== 1 && c.courseId !== currentId);
    if (!next) {
      // 列表里还有未完成的课（多半是当前这门，平台状态还没刷新）：别误报「全部完成」，5 分钟后再看
      if (list.some((c) => c.courseFinishStatus !== 1)) {
        st.jumping = false; st.nextTryAt = Date.now() + 5 * 60000;
        log('课程列表里还有未完成的课，5 分钟后再试');
        return false;
      }
      if (!st.allDone) {                           // 只提示一次，之后不再查列表、不再打接口
        st.allDone = true;
        st.phase = 'all_done'; st.reason = '培训班里的课程都学完了';
        notify('全部完成', '培训班里的课程都学完了。');
        log('没有待学的课程了');
      }
      st.jumping = false;
      return false;
    }
    const gap = opt.gapSeconds[0] + Math.random() * (opt.gapSeconds[1] - opt.gapSeconds[0]);
    log('下一门课 ' + Math.round(gap) + ' 秒后打开');
    await new Promise((r) => setTimeout(r, gap * 1000));
    pause();
    st.jumpAt = Date.now(); // 兜底：改了地址后页面没跳转，30 秒后复位，别让主循环一直卡着
    location.hash = '#/study/course/detail/11&' + next.courseId + '/5/0/' + cls;
    return true;
  }
  window.addEventListener('hashchange', () => {
    st.doneSince = 0; st.jumping = false; st.notPending = 0; st.humanNotified = '';
    st.conflictNotified = false; st.nextTryAt = 0;
    st.allDone = false; st.jumpAt = 0; st.stuckUntil = 0; st.classStatsFor = '';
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
    refreshClassStats(false);    // 培训班还剩几门：进课程页 / 换课后拉一次，不阻塞主循环
    if (!opt.enabled) { pause(); st.phase = 'disabled'; st.reason = '已在插件里暂停，点「开始」继续'; publish(); return; }
    if (st.jumping) {
      if (st.jumpAt && Date.now() - st.jumpAt > 30000) {   // 改了地址但页面没跳转：别一直卡着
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
    if (!list.length) { st.phase = 'loading'; publish(); return; }
    const pending = list.filter(isPending);
    const pendingMedia = pending.filter(isMedia);
    const focused = list.find((s) => s.focus) || {};
    if (!pending.length) {                       // 本课程全部学完
      if (st.allDone) { st.phase = 'all_done'; st.reason = '培训班里的课程都学完了'; publish(); return; }
      if (st.stuckUntil && Date.now() < st.stuckUntil) { st.phase = 'stuck'; st.reason = '打开下一门课后页面没有跳转，请刷新课程页'; publish(); return; }
      st.phase = 'course_done';
      st.reason = opt.autoNextCourse ? '本课程已学完' : '本课程已学完（未开启自动换课），请手动打开下一门';
      if (!st.doneSince) st.doneSince = Date.now();
      else if (Date.now() - st.doneSince > 8000 && opt.autoNextCourse && !st.allDone && Date.now() >= st.nextTryAt) {
        const cur = currentCourseId();
        if (!cur || !classId()) {                // 识别不到课程 / 培训班编号：别乱跳，直接告诉人怎么办
          st.reason = '本课程已学完，但识别不到课程或培训班编号，未自动换课，请手动打开下一门';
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
      st.phase = 'needs_human'; st.reason = '请在页面上手动完成剩下的文档 / 试题小节';
      if (st.humanNotified !== 'novideo') { st.humanNotified = 'novideo'; notify('需要人工处理', '剩下 ' + pending.length + ' 个小节不是视频（文档/试题等），请在页面上手动完成。'); log(st.reason); }
      pause();
      publish();
      return;
    }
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
    setTimeout(tick, 500); // 立即按新设置动作，弹窗状态尽快刷新
  });
  window.__autoLearnExt = {
    get opt() { return opt; }, st, tick, sections, fetchCourses, refreshClassStats, gotoNextCourse, classId, currentCourseId, DEFAULTS,
  };
})();
