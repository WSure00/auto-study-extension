// ==UserScript==
// @name         智学云 MOOC 自动连续学习（mooc.ctt.cn）
// @namespace    auto-learn
// @version      0.4.0
// @description  真实播放、单会话：定时模拟鼠标移动防“防挂机”暂停，自动点弹窗，按时间段暂停/继续，一门课学完自动打开下一门。不倍速、不多开、不伪造进度。
// @match        https://mooc.ctt.cn/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/WSure00/auto-study-extension/main/userscript/auto-learn.user.js
// @downloadURL  https://raw.githubusercontent.com/WSure00/auto-study-extension/main/userscript/auto-learn.user.js
// ==/UserScript==

(function () {
  'use strict';
  if (window.__autoLearnCtl) { console.log('%c[auto-learn]', 'color:#0a0', '已经在运行中'); return; }

  // ======== 可按需修改的选项（一般不用改） ========
  const OPT = {
    // 每天只在这些时间段学习（24 小时制，可跨午夜如 '22:00-02:00'）。[] = 全天
    windows: ['08:30-12:00', '13:30-18:00'],
    // 每周哪几天学习（1=周一 … 7=周日）。[] = 每天
    days: [1, 2, 3, 4, 5],
    // 每天最多学习小时数，达到后暂停，次日继续
    maxHoursPerDay: 8,
    // 连续学习 N 分钟后休息 M 分钟（0 = 不休息）
    breakEveryMin: 50,
    breakMin: 10,
    // 每隔多少分钟模拟一次鼠标移动。平台规则：30 分钟无鼠标移动会暂停并弹窗
    mouseEveryMin: 5,
    // 一门课学完后，打开下一门前随机停留的秒数 [最小, 最大]
    gapSeconds: [5, 20],
    // 一门课学完后自动打开培训班里的下一门未完成课程（培训班编号自动从当前网址识别）
    autoNextCourse: true,
    // 尽量阻止屏幕休眠/锁屏（需要本标签页保持可见，不要最小化）
    keepAwake: true,
    // 浏览器通知：换课 / 被顶掉 / 需要人工处理时提醒
    notify: true,
  };
  // ======== 选项结束 ========
  // 改设置：在 Console 里改 __autoLearnCtl.OPT 再调 __autoLearnCtl.save()，设置会存在页面 localStorage 里，
  // 油猴自动更新脚本后也不会丢。直接改上面的 OPT 也能生效，但脚本更新后会被新版本覆盖。
  try { Object.assign(OPT, JSON.parse(localStorage.getItem('autoLearnOpt') || '{}')); } catch (e) { /* ignore */ }
  if (!Array.isArray(OPT.windows)) OPT.windows = [];
  if (!Array.isArray(OPT.days)) OPT.days = [];
  if (!Array.isArray(OPT.gapSeconds) || OPT.gapSeconds.length !== 2) OPT.gapSeconds = [5, 20];

  const PENDING = /开始学习|学习中/;
  const TICK_MS = 5000;
  const state = {
    ticks: 0, lastMouse: 0, continuous: 0, breakUntil: 0, pausedAt: 0,
    doneSince: 0, jumping: false, humanNotified: '', notPending: 0, lastLog: '',
    conflictNotified: false, nextTryAt: 0,
  };
  const log = (...a) => { state.lastLog = a.join(' '); console.log('%c[auto-learn]', 'color:#0a0', ...a); };
  const video = () => document.querySelector('video');
  const onCoursePage = () => location.hash.indexOf('#/study/course/detail/') === 0;
  // 课程页地址有两种：#/study/course/detail/11&<课程>/5/0/<培训班> 和 #/study/course/detail/<课程>
  const currentCourseId = () => (/course\/detail\/(?:\d+&)?([0-9a-f-]{36})/.exec(location.hash) || [])[1] || '';
  // 培训班编号：长地址在最后一段；短地址里没有，取课程页上「所属培训班」的链接；都没有就不自动换课
  function classId() {
    const m = /course\/detail\/[^\s/]+\/\d+\/\d+\/([0-9a-f-]{36})/.exec(location.hash);
    if (m) return m[1];
    const a = document.querySelector('a[href*="class-detail/"]');
    const m2 = a && /class-detail\/([0-9a-f-]{36})/.exec(a.getAttribute('href') || '');
    return (m2 && m2[1]) || '';
  }
  // 被顶掉：平台把本页跳到 #/study/errors/<课程>，页面文字是「您已打开新的课程详情页」
  function onConflictPage() {
    if (location.hash.indexOf('#/study/errors/') !== 0) return false;
    return /已打开新的课程详情页|同时学习多门/.test((document.body && document.body.innerText) || '');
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
  function toMin(w) {
    const [a, b] = w.split('-');
    const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number);
    const s = h1 * 60 + m1;
    let e = h2 * 60 + m2;
    if (e <= s) e += 1440;
    return [s, e];
  }
  function pauseReason() {
    const now = new Date();
    if (OPT.days.length && OPT.days.indexOf(now.getDay() || 7) < 0) return '今天不是学习日';
    if (OPT.windows.length) {
      const cur = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
      const ok = OPT.windows.some((w) => { const [s, e] = toMin(w); return (s <= cur && cur < e) || (s <= cur + 1440 && cur + 1440 < e); });
      if (!ok) return '不在学习时间段';
    }
    if (today().seconds >= OPT.maxHoursPerDay * 3600) return '今日已学满 ' + OPT.maxHoursPerDay + ' 小时';
    if (state.breakUntil && Date.now() < state.breakUntil) return '休息中';
    return '';
  }

  // ---------- 模拟鼠标移动：重置平台“30 分钟无操作”的计时器 ----------
  function moveMouse() {
    if (Date.now() - state.lastMouse < OPT.mouseEveryMin * 60000) return;
    state.lastMouse = Date.now();
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100 + Math.random() * 600, clientY: 100 + Math.random() * 400 }));
    if (window.jQuery) window.jQuery(document).trigger('mousemove');
  }

  // ---------- 弹窗 ----------
  function handleAlerts() {
    document.querySelectorAll('.page-alert').forEach((el) => {
      if (el.offsetParent === null || !el.innerText.trim()) return;
      const text = el.innerText.replace(/\s+/g, ' ');
      if (/新的课程详情页|同时学习多门/.test(text)) {
        // 这个弹窗的按钮会直接关闭窗口：说明你在别处也打开了课程，本页已被顶掉
        if (state.humanNotified !== 'conflict') {
          state.humanNotified = 'conflict';
          notify('课程被顶掉', '你在其它窗口或设备也打开了课程，本页无法继续记录进度。请只保留这一个学习页面，然后刷新本页并重新粘贴脚本。');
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
  const resume = () => { const v = video(); if (v && v.paused && !v.ended) v.play().catch(() => {}); };

  // ---------- 换课 ----------
  function fetchCourses() {
    return new Promise((resolve) => {
      if (!window.jQuery || !classId()) return resolve([]);
      window.jQuery.ajax({
        url: '../api/v1/training/student/class-course/activity-list', type: 'get',
        data: { classId: classId(), required: '', page: 1, pageSize: 500 },
        success: (r) => resolve((r && r.items) || null), // 没有 items（登录过期等）按失败处理，别误报「全部完成」
        error: () => resolve(null),
      });
    });
  }
  async function gotoNextCourse(currentId) {
    const list = await fetchCourses();
    if (list === null) { state.jumping = false; state.nextTryAt = Date.now() + 60000; log('读取课程列表失败，1 分钟后重试'); return false; }
    const next = list.find((c) => c.courseFinishStatus !== 1 && c.courseId !== currentId);
    if (!next) { notify('全部完成', '培训班里的课程都学完了。'); log('没有待学的课程了'); return false; }
    const gap = OPT.gapSeconds[0] + Math.random() * (OPT.gapSeconds[1] - OPT.gapSeconds[0]);
    log('下一门课:', next.courseName || next.courseId, '，' + Math.round(gap) + ' 秒后打开');
    await new Promise((r) => setTimeout(r, gap * 1000));
    pause();
    // 只改地址栏（不刷新页面），脚本得以继续运行
    location.hash = '#/study/course/detail/11&' + next.courseId + '/5/0/' + classId();
    return true;
  }
  window.addEventListener('hashchange', () => {
    state.doneSince = 0; state.jumping = false; state.notPending = 0; state.conflictNotified = false; state.nextTryAt = 0;
    if (onCoursePage()) log('已切换到课程', currentCourseId() || '…');
  });

  // ---------- 通知 ----------
  function notify(title, body) {
    log(title, body);
    if (!OPT.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    try { new Notification(title, { body }); } catch (e) { /* ignore */ }
  }

  // ---------- 尽量阻止息屏 ----------
  async function keepAwake() {
    if (!OPT.keepAwake || !('wakeLock' in navigator) || document.hidden) return;
    try { await navigator.wakeLock.request('screen'); } catch (e) { /* 页面不可见时会失败 */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

  // ---------- 主循环（每 5 秒） ----------
  async function tick() {
    state.ticks += 1;
    if (onConflictPage()) {                      // 本页被其它窗口 / 设备顶掉了：只提示一次，不自动点「继续学习」（会和对方来回抢）
      if (!state.conflictNotified) {
        state.conflictNotified = true;
        log('课程被顶掉：请关闭其它学习页面，然后点「继续学习」');
        notify('课程被顶掉', '你在其它窗口或设备也打开了课程。请只保留这一个学习页面，然后点页面上的「继续学习」。');
      }
      return;
    }
    if (!onCoursePage() || !window.jQuery || state.jumping) return;
    handleAlerts();
    moveMouse();
    const reason = pauseReason();
    const v = video();
    if (reason) {
      pause();
      if (state.pausedAt && Date.now() - state.pausedAt > 2 * 60000) state.continuous = 0;
      if (!state.pausedAt) { state.pausedAt = Date.now(); log('暂停:', reason); }
      if (state.breakUntil && Date.now() >= state.breakUntil) { state.breakUntil = 0; state.pausedAt = 0; log('休息结束，继续学习'); }
      return;
    }
    state.pausedAt = 0;
    if (state.breakUntil) { state.breakUntil = 0; log('休息结束，继续学习'); }
    const list = sections();
    if (!list.length) return;
    const pending = list.filter(isPending);
    const pendingMedia = pending.filter(isPending).filter(isMedia);
    const focused = list.find((s) => s.focus) || {};
    if (!pending.length) {                       // 本课程全部学完
      if (!state.doneSince) state.doneSince = Date.now();
      else if (Date.now() - state.doneSince > 8000 && OPT.autoNextCourse && classId() && Date.now() >= state.nextTryAt) {
        state.jumping = true;
        pause();
        notify('课程完成', '已学完一门课，正在打开下一门');
        gotoNextCourse(currentCourseId()).then((ok) => { if (!ok) state.jumping = false; })
          .catch((e) => { state.jumping = false; log('打开下一门课失败：' + (e && e.message ? e.message : e)); });
      } else if (!OPT.autoNextCourse) log('本课程已学完（未开启自动换课）');
      return;
    }
    state.doneSince = 0;
    if (!pendingMedia.length) {                  // 只剩文档/试题等非视频小节
      if (state.humanNotified !== 'novideo') { state.humanNotified = 'novideo'; notify('需要人工处理', '剩下 ' + pending.length + ' 个小节不是视频（文档/试题等），请在页面上手动完成。'); }
      pause();
      return;
    }
    if (focused.id && !isPending(focused)) {     // 页面停在已学完的小节上：切到待学小节
      state.notPending += 1;
      if (state.notPending >= 2) { state.notPending = 0; log('切到待学小节:', pendingMedia[0].text.slice(0, 40)); clickSection(pendingMedia[0].id); }
      return;
    }
    state.notPending = 0;
    if (focused.id && !isMedia(focused)) { clickSection(pendingMedia[0].id); return; }
    if (!v) return;
    if (v.ended) {                               // 页面会自动跳下一节；没跳就手动切
      await new Promise((r) => setTimeout(r, 4000));
      const f2 = sections().find((s) => s.focus) || {};
      if (f2.id === focused.id && isPending(f2)) {
        const nxt = sections().find((s) => isPending(s) && isMedia(s) && s.id !== focused.id);
        if (nxt) { log('视频结束，切到下一节'); clickSection(nxt.id); }
      }
      return;
    }
    resume();
    if (v.paused) { state.continuous = 0; return; }
    state.continuous += TICK_MS / 1000;
    addSeconds(TICK_MS / 1000);
    if (OPT.breakEveryMin > 0 && state.continuous >= OPT.breakEveryMin * 60) {
      state.breakUntil = Date.now() + OPT.breakMin * 60000;
      state.continuous = 0;
      log('已连续学习 ' + OPT.breakEveryMin + ' 分钟，休息 ' + OPT.breakMin + ' 分钟');
      pause();
      return;
    }
    if (state.ticks % 36 === 0) {
      const t = today().seconds;
      log('学习中', Math.floor(v.currentTime) + '/' + Math.floor(v.duration || 0) + ' 秒', '待学小节 ' + pending.length, '今日已学 ' + Math.floor(t / 60) + ' 分钟');
    }
  }

  // ---------- 启动 ----------
  const timer = setInterval(tick, TICK_MS);
  keepAwake();
  if (OPT.notify && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  log('已启动。在 Console 输入 __autoLearnCtl.OPT 可查看/修改设置，__autoLearnCtl.save() 保存，__autoLearnCtl.stop() 停止。');
  window.__autoLearnCtl = { OPT, state, tick, gotoNextCourse, fetchCourses, classId, currentCourseId,
    save: () => { localStorage.setItem('autoLearnOpt', JSON.stringify(OPT)); log('设置已保存'); },
    stop: () => { clearInterval(timer); delete window.__autoLearnCtl; log('已停止'); } };
})();
