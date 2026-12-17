/* 4orth Space — staff portal (staff tools, front desk, manager tools) */
(function () {
  'use strict';
  var F = window.Forth, $ = F.$, $$ = F.$$, esc = F.esc, sb = F.sb;

  var TIERS = ['Resident', 'Signature', 'Founding 40'];
  var S = { tab: 'today', staff: [], memberId: null, bookingFilter: 'upcoming', foundingFilter: 'New', msgFilter: 'open', memberQuery: '', memberView: 'members', memberTier: 'all' };
  var liveIv = null;

  function isMgr() { return !!S.me && (S.me.role === 'manager' || S.me.role === 'director'); }
  function isDir() { return !!S.me && S.me.role === 'director'; }
  // Directors oversee everyone; managers oversee regular staff only.
  function canOversee(st) { return !!st && st.id !== S.me.id && st.approved && st.role !== 'station' && (isDir() || (isMgr() && st.role === 'staff')); }
  function roleLabel(r) { return { staff: 'Staff', manager: 'Manager', director: 'Director', station: 'Clock-in station' }[r] || r; }
  function staffName(id) { var s = S.staff.find(function (x) { return x.id === id; }); return s ? s.name || s.email : '—'; }
  function opts(list, cur) {
    return list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  }
  function staffOpts(cur, blank, onlyOverseen) {
    return (blank ? '<option value="">' + esc(blank) + '</option>' : '') +
      opts(S.staff.filter(function (s) { return s.approved && s.role !== 'station' && (!onlyOverseen || canOversee(s)); }).map(function (s) { return [s.id, s.name || s.email]; }), cur);
  }
  function waLink(phone, text) {
    var p = String(phone || '').replace(/[^\d]/g, '');
    if (p.startsWith('0')) p = '234' + p.slice(1);
    return p ? 'https://wa.me/' + p + (text ? '?text=' + encodeURIComponent(text) : '') : '';
  }
  function dur(from) {
    var s = Math.floor((Date.now() - new Date(from).getTime()) / 1000);
    return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  }
  function q(table) { return sb.from(table); }

  /* ── header & badges ─────────────────────────────────── */
  async function loadMine() {
    var t = F.todayISO(), id = S.me.id;
    var r = await Promise.all([
      q('attendance').select('*').eq('staff_id', id).is('out_at', null).gte('in_at', new Date(Date.now() - 16 * 36e5).toISOString()).order('in_at', { ascending: false }).limit(1),
      q('attendance').select('*').eq('staff_id', id).eq('date', t).not('out_at', 'is', null).order('out_at', { ascending: false }).limit(1),
      q('daily_reports').select('*').eq('staff_id', id).eq('date', t).maybeSingle(),
      q('tasks').select('*').eq('owner_id', id).order('due', { ascending: true, nullsFirst: false }),
      q('queries').select('*, query_replies(*)').eq('staff_id', id).order('created_at', { ascending: false }),
      q('notices').select('*').eq('staff_id', id).order('created_at', { ascending: false }).limit(50),
      q('staff_tools').select('*').eq('staff_id', id).maybeSingle(),
      isMgr() ? q('queries').select('*, query_replies(*)').eq('issued_by', id).order('created_at', { ascending: false }).limit(200) : null,
      isMgr() ? q('notices').select('*').eq('by_id', id).order('created_at', { ascending: false }).limit(1000) : null
    ]);
    S.shift = (F.must(r[0]) || [])[0] || null;
    S.doneToday = (F.must(r[1]) || [])[0] || null;
    S.report = F.must(r[2]);
    S.myTasks = F.must(r[3]) || [];
    S.myQueries = F.must(r[4]) || [];
    S.notices = F.must(r[5]) || [];
    S.tools = F.must(r[6]) || { staff_id: id, daily: {} };
    if (!S.tools.daily) S.tools.daily = {};
    S.sentQueries = F.must(r[7]) || [];
    S.sentNotices = F.must(r[8]) || [];
  }

  /* Personal daily checklist (shared code: portal-checklist.js) */
  async function saveTools() {
    S.tools.updated_at = new Date().toISOString();
    F.must(await q('staff_tools').upsert({ staff_id: S.me.id, daily: S.tools.daily, updated_at: S.tools.updated_at }));
  }
  var cl = F.checklist({
    daily: function () { return S.tools.daily || (S.tools.daily = {}); },
    save: saveTools,
    render: function () { render(); },
    run: function (fn, msg) { return run(fn, msg, false); },
    place: 'at work'
  });

  async function loadDeskCounts() {
    var r = await Promise.all([
      q('bookings').select('id', { count: 'exact', head: true }).eq('status', 'Requested'),
      q('member_requests').select('id', { count: 'exact', head: true }).eq('status', 'Open'),
      q('founding_applications').select('id', { count: 'exact', head: true }).eq('status', 'New'),
      q('contact_messages').select('id', { count: 'exact', head: true }).eq('status', 'New'),
      q('members').select('id', { count: 'exact', head: true }).eq('status', 'Pending')
    ]);
    S.counts = { bookings: r[0].count || 0, requests: r[1].count || 0, founding: r[2].count || 0, messages: r[3].count || 0, pending: (!r[4].error && r[4].count) || 0 };
  }

  function badge(id, n) { var b = $('#' + id); b.textContent = n; b.hidden = !n; }
  function updateBadges() {
    badge('bTasks', S.myTasks.filter(function (t) { return t.status !== 'Done' && t.created_by !== S.me.id; }).length);
    // Directors: count staff replies waiting for them. Everyone else: open queries to answer.
    badge('bQueries', S.myQueries.filter(function (x) { return x.status === 'Open'; }).length);
    badge('bTeam', isMgr() ? (S.sentQueries || []).filter(function (x) { return x.status === 'Replied'; }).length : 0);
    // The director is rarely sent anything: show Queries / Notices only when there's something in them.
    var qb = $('#tabs [data-tab="queries"]'), nb = $('#tabs [data-tab="notices"]');
    if (qb) qb.hidden = isDir() && !S.myQueries.length && S.tab !== 'queries';
    if (nb) nb.hidden = isDir() && !S.notices.length && S.tab !== 'notices';
    badge('bNotices', S.notices.filter(function (n) { return !n.read; }).length);
    if (S.counts) { badge('bBookings', S.counts.bookings); badge('bRequests', S.counts.requests); badge('bFounding', S.counts.founding + S.counts.pending); badge('bMessages', S.counts.messages); }
  }

  function renderHead() {
    var unread = S.notices.filter(function (n) { return !n.read; }).length;
    $('#head').innerHTML = '<div class="p-head"><div>' +
      '<div class="tier">' + esc(S.me.title) + ' · ' + esc(S.me.dept) + (S.me.role !== 'staff' ? ' · ' + roleLabel(S.me.role) : '') + '</div>' +
      '<h1>Hi, ' + esc((S.me.name || 'there').split(' ')[0]) + '</h1>' +
      (isDir() ? '' : '<div class="meta">' + (S.shift ? 'On the clock since ' + F.fmtTime(S.shift.in_at) : 'Not clocked in') + '</div>') + '</div>' +
      '<div class="pts" style="min-width:200px"><div class="big" style="font-size:1.3rem">' + new Date().toLocaleDateString('en-GB', { weekday: 'long' }) + '</div>' +
      '<div class="sub">' + F.fmtDate(F.todayISO()) + '</div></div></div>' +
      (unread ? '<div class="notice-box" style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span><b>' + unread + ' new notice' + (unread > 1 ? 's' : '') + '</b> from your manager</span><button class="btn small ghost" data-goto="notices">View</button></div>' : '');
  }

  /* ── renderers (async: each loads what it needs) ─────── */
  var R = {};


  R.today = async function () {
    var sh = S.shift, done = S.doneToday, r = S.report || {};
    var t = F.todayISO();
    var desk = await Promise.all([
      q('bookings').select('ref, space, status, desk_id, start_time, end_time, member_id, guest_name, members(name)').eq('date', t).in('status', ['Requested', 'Confirmed', 'Completed']).order('created_at'),
      q('events').select('title, time').eq('date', t),
      q('desks').select('*').eq('active', true).order('sort').order('id'),
      isDir() ? q('attendance').select('staff_id, in_at, out_at, date').eq('date', t).order('in_at') : q('attendance').select('*').eq('staff_id', S.me.id).gte('date', tsRange('week').from),
      Promise.resolve({ data: null, error: null }),
      q('checkins').select('member_id, at, members(name, member_no)').eq('date', t).order('at')
    ]);
    var ins = (desk[5] && !desk[5].error && desk[5].data) || [];
    S.inToday = {}; ins.forEach(function (c) { S.inToday[c.member_id] = c.at; });
    var wk = F.must(desk[3]) || [];
    var wkLine = '<p class="muted" style="margin-top:14px;font-size:13px"><a href="#" data-idcard="' + S.me.id + '">My ID card</a> · This week: <b>' + wk.length + ' shift' + (wk.length === 1 ? '' : 's') + ' · ' + fmtH(wk.reduce(function (n, x) { return n + shiftHours(x); }, 0)) + '</b> <button class="btn ghost small" data-goto="timesheet" style="margin-left:6px">Timesheet</button></p>';
    var todays = F.must(desk[0]) || [], evs = F.must(desk[1]) || [], places = F.must(desk[2]) || [];
    var clock = sh
      ? '<div class="face on">On the clock</div><p class="muted">Since ' + F.fmtTime(sh.in_at) + ' · <span id="liveDur">' + dur(sh.in_at) + '</span> so far</p><p class="muted" style="font-size:13px;margin-top:8px">Scan your ID card at the clock-in station when you leave.</p>'
      : '<div class="face">Off the clock</div><p class="muted">' + (done ? 'You logged ' + done.hours + 'h today' : 'Scan your ID card at the clock-in station when you arrive.') + '</p>';
    if (isDir()) {
      var onNow = wk.filter(function (x) { return !x.out_at; }), doneToday = wk.filter(function (x) { return x.out_at; });
      var nm = function (x) { return esc((staffName(x.staff_id) || '').split(' ')[0]); };
      var shiftPanel = '<div class="panel"><h2>Team on shift</h2><div class="ph">Clocked in at the station today</div><ul class="feed">' +
        (onNow.length ? onNow.map(function (x) { return '<li><time style="color:var(--ok)">In</time><span>' + nm(x) + ' <span class="muted">since ' + F.fmtTime(x.in_at) + '</span></span></li>'; }).join('') : '<li><span class="muted" style="grid-column:1/-1">No one is clocked in right now.</span></li>') +
        (doneToday.length ? '<li><time>Done</time><span>' + doneToday.map(nm).join(', ') + '</span></li>' : '') +
        '</ul><p style="margin-top:12px"><button class="btn ghost small" data-goto="timesheet">Team timesheet</button></p></div>';
    }
    return '<div class="split">' + (isDir() ? shiftPanel : '<div class="panel"><h2>Shift</h2><div class="clock">' + clock + wkLine + '</div></div>') +
      '<div class="panel"><h2>At 4orth today</h2><ul class="feed">' +
        '<li><time>Bookings</time><span>' + (todays.length ? todays.map(function (b) { return esc(b.space) + ' · ' + esc(bookerName(b)) + (isGuest(b) ? ' <span class="muted">(guest)</span>' : '') + ' ' + F.pill(b.status); }).join('<br>') : 'None today') + '</span></li>' +
        '<li><time>Checked in</time><span>' + (ins.length ? ins.map(function (c) { return esc(c.members ? c.members.name : '—') + ' <span class="muted">' + F.fmtTime(c.at) + '</span>'; }).join('<br>') : '<span class="muted">No members yet today</span>') + '</span></li>' +
        '<li><time>Events</time><span>' + (evs.length ? evs.map(function (e) { return esc(e.title) + (e.time ? ' · ' + esc(e.time) : ''); }).join('<br>') : 'None today') + '</span></li>' +
        '<li><time>My list</time><span>' + esc(cl.summary()) + ' <button class="btn ghost small" data-goto="work">Open</button></span></li>' +
        '<li><time>Waiting</time><span>' + S.counts.bookings + ' booking request' + (S.counts.bookings === 1 ? '' : 's') + ' · ' + S.counts.requests + ' member request' + (S.counts.requests === 1 ? '' : 's') + ' · ' + (S.counts.pending || 0) + ' new member' + (S.counts.pending === 1 ? '' : 's') + ' to approve' + ' · ' + S.counts.founding + ' new Founding 40 application' + (S.counts.founding === 1 ? '' : 's') + ' · ' + (S.counts.messages || 0) + ' new message' + (S.counts.messages === 1 ? '' : 's') + '</span></li>' +
      '</ul></div></div>' +
      glanceHtml(places, todays) +
      '<div class="panel" style="margin-top:20px"><h2>Daily report</h2><div class="ph">' + (S.report ? 'Submitted · you can update it until the end of the day' : 'Send this before you leave') + '</div>' +
      '<form class="f" id="reportForm">' +
        '<div><label for="rDone">What did you get done today?</label><textarea id="rDone" rows="3" required>' + esc(r.done || '') + '</textarea></div>' +
        '<div class="grid2"><div><label for="rTomorrow">Plan for tomorrow</label><textarea id="rTomorrow" rows="2">' + esc(r.tomorrow || '') + '</textarea></div>' +
        '<div><label for="rBlockers">Blockers</label><textarea id="rBlockers" rows="2" placeholder="Anything in your way? Write None if clear.">' + esc(r.blockers || '') + '</textarea></div></div>' +
        (r.manager_note ? '<div class="notice-box"><b>Manager:</b> ' + esc(r.manager_note) + '</div>' : '') +
        '<div><button class="btn">' + (S.report ? 'Update report' : 'Submit report') + '</button></div>' +
      '</form></div>';
  };

  /* Bar sale: a paid receipt for a member, which earns them 1 point per ₦100. */
  function barSaleHtml() {
    var list = S.barMembers.map(function (m) { return '<option value="' + esc((m.member_no || '') + ' · ' + (m.name || '')) + '"></option>'; }).join('');
    return '<div class="panel" style="margin-bottom:20px"><h2>Bar sale</h2><div class="ph">For members paying at the bar or café. They earn 1 point for every ₦100. Guests don\'t need recording here.</div>' +
      '<form class="f" id="barForm"><datalist id="barMemberList">' + list + '</datalist>' +
        '<div class="grid2"><div><label for="barMember">Member number or name</label><input id="barMember" list="barMemberList" required autocomplete="off" placeholder="e.g. 4S-1001 or F4-07" value="' + esc(S.scanned ? S.scanned.member_no + ' · ' + S.scanned.name : '') + '" /></div>' +
        '<div><label for="barAmt">Amount (₦)</label><input type="number" id="barAmt" min="100" step="1" required placeholder="e.g. 3500" /></div></div>' +
        '<div class="grid2"><div><label for="barMethod">Paid by</label><select id="barMethod">' + opts(['POS', 'Transfer', 'Cash'], 'POS') + '</select></div>' +
        '<div><label for="barNote">What (optional)</label><input id="barNote" maxlength="80" placeholder="e.g. 2 lattes, croissant" /></div></div>' +
        '<div id="barPts" class="muted" style="font-size:13px"></div>' +
        '<div><button class="btn">Record sale</button></div></form></div>';
  }
  /* Staff ID cards: credit-card size, with the person's clock-in QR code. */
  async function printIdCards(which, replace) {
    var people = which === 'all'
      ? S.staff.filter(function (s) { return s.approved && s.role !== 'station' && s.role !== 'director' && (s.id === S.me.id || canOversee(s)); })
      : S.staff.filter(function (s) { return s.id === which; });
    if (!people.length) { F.toast('No one to print a card for.', true); return; }
    var w = window.open('', '_blank');                      // open first, so pop-up blockers allow it
    if (!w) { F.toast('Please allow pop-ups to print ID cards.', true); return; }
    w.document.write('<p style="font-family:sans-serif;padding:20px">Preparing ID cards…</p>');
    try {
      if (replace) { F.must(await sb.rpc('reset_badge', { p_staff: which })); F.toast('Card replaced. The old one no longer works.'); }
      var toks = await Promise.all(people.map(function (s) { return sb.rpc('badge_token', { p_staff: s.id }); }));
      var logo = F.pageUrl('images/logo.png');
      var cards = people.map(function (s, i) {
        var t = F.must(toks[i]);
        return '<div class="card"><div class="l"><img class="logo" src="' + logo + '" alt="4orth Space"><div class="nm">' + esc(s.name || s.email) + '</div>' +
          '<div class="tt">' + esc(s.title || roleLabel(s.role)) + '</div><div class="ft">Staff ID · scan to clock in &amp; out</div></div>' +
          '<div class="qr">' + F.qrSvg('4S-STAFF:' + t) + '</div></div>';
      }).join('');
      w.document.open();
      w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Staff ID cards — 4orth Space</title><style>' +
        '@page{size:A4;margin:12mm}body{font-family:Inter,system-ui,sans-serif;margin:0;padding:20px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        '.grid{display:grid;grid-template-columns:repeat(2,85.6mm);gap:6mm}' +
        '.card{width:85.6mm;height:54mm;box-sizing:border-box;border:0.3mm dashed #C9C5B4;border-radius:3mm;background:#F9F7F5;display:flex;align-items:center;justify-content:space-between;padding:5mm;break-inside:avoid;color:#0E3F47}' +
        '.l{display:flex;flex-direction:column;height:100%;min-width:0}.logo{height:9mm;width:auto;align-self:flex-start;filter:brightness(0)}' +
        '.nm{font-family:Georgia,serif;font-size:13pt;margin-top:auto;line-height:1.15}.tt{font-size:8pt;color:#5E7E82;margin-top:1mm}.ft{font-size:6.5pt;color:#A7A284;margin-top:3mm;letter-spacing:.06em;text-transform:uppercase}' +
        '.qr{width:34mm;height:34mm;background:#fff;padding:1.5mm;border-radius:2mm;flex:none}.qr svg{width:100%;height:100%;display:block}' +
        'button{margin:0 0 16px;padding:10px 18px;border:0;border-radius:999px;background:#0E3F47;color:#fff;cursor:pointer}@media print{button{display:none}body{padding:0}}</style></head>' +
        '<body><button onclick="print()">Print ID cards</button><div class="grid">' + cards + '</div></body></html>');
      w.document.close();
    } catch (e) { w.close(); F.toast(F.errMsg(e), true); }
  }

  /* ── Clock-in station: the 4orth phone behind the bar ── */
  var JSQR_SRC = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', JSQR_SRI = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx';
  function loadJsQR() {
    if (window.jsQR) return Promise.resolve();
    return new Promise(function (ok, bad) {
      var sc = document.createElement('script'); sc.src = JSQR_SRC; sc.integrity = JSQR_SRI; sc.crossOrigin = 'anonymous';
      sc.onload = ok; sc.onerror = function () { bad(new Error('Couldn\'t load the scanner. Check the internet connection.')); };
      document.head.appendChild(sc);
    });
  }
  function beep(ok) {
    try {
      var ac = beep.ac || (beep.ac = new (window.AudioContext || window.webkitAudioContext)());
      var o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = ok ? 880 : 220; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + (ok ? 0.15 : 0.4));
    } catch (e) { /* no sound available */ }
  }
  function startStation() {
    $('#stationView').hidden = false;
    var clock = function () { $('#stClock').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
    clock(); setInterval(clock, 10000);
    var video = $('#stVideo'), canvas = $('#stCanvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    var detector = ('BarcodeDetector' in window) ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
    var busy = false, lastTok = '', lastAt = 0, resetT = null;
    var show = function (cls, big, small) {
      var r = $('#stResult'); r.className = 'st-result ' + cls;
      r.innerHTML = '<div class="st-big">' + big + '</div><div class="st-small">' + (small || '') + '</div>';
      clearTimeout(resetT);
      resetT = setTimeout(function () { r.className = 'st-result'; r.innerHTML = '<div class="st-big">Hold your staff ID card up to the camera</div><div class="st-small">Scan when you arrive and again when you leave.</div>'; }, 6000);
    };
    var log = function (txt) {
      var li = document.createElement('li'); li.innerHTML = txt;
      var ul = $('#stLog'); ul.insertBefore(li, ul.firstChild); while (ul.children.length > 8) ul.removeChild(ul.lastChild);
    };
    async function handle(text) {
      var m = /^4S-STAFF:([a-f0-9]{32})$/.exec(text || '');
      if (!m) return;
      if (m[1] === lastTok && Date.now() - lastAt < 8000) return;   // same card still in front of the camera
      lastTok = m[1]; lastAt = Date.now(); busy = true;
      try {
        var res = F.must(await sb.rpc('station_scan', { p_token: m[1] }));
        var first = esc(String(res.name || '').split(' ')[0]), at = F.fmtTime(res.at);
        if (res.action === 'in') { beep(true); show('in', 'Good ' + (new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening') + ', ' + first + '!', 'Clocked in at ' + at + '. Have a good shift.'); log('<span><b>' + first + '</b> in</span><span>' + at + '</span>'); }
        else if (res.action === 'out') { beep(true); var h = Number(res.hours || 0); show('out', 'See you, ' + first + '!', 'Clocked out at ' + at + ' · ' + Math.floor(h) + 'h ' + String(Math.round((h % 1) * 60)).padStart(2, '0') + 'm this shift.'); log('<span><b>' + first + '</b> out</span><span>' + at + '</span>'); }
        else { show('', 'Already done, ' + first, 'Your scan at ' + at + ' was recorded. Scan again when you leave.'); }
      } catch (e) { beep(false); show('err', 'Card not accepted', esc(F.errMsg(e))); }
      finally { busy = false; }
    }
    async function tick() {
      if (!busy && video.readyState >= 2) {
        try {
          if (detector) {
            var codes = await detector.detect(video);
            if (codes[0]) await handle(codes[0].rawValue);
          } else if (window.jsQR) {
            var vw = video.videoWidth, vh = video.videoHeight, sc = Math.min(1, 640 / vw);
            canvas.width = Math.round(vw * sc); canvas.height = Math.round(vh * sc);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            var code = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (code) await handle(code.data);
          }
        } catch (e) { /* keep scanning */ }
      }
      setTimeout(tick, 250);
    }
    $('#stStart').addEventListener('click', async function () {
      var btn = this; btn.disabled = true; btn.textContent = 'Starting…';
      try {
        if (!detector) await loadJsQR();
        var stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        video.srcObject = stream; await video.play();
        btn.hidden = true; beep(true);
        if (navigator.wakeLock) { try { await navigator.wakeLock.request('screen'); } catch (e) { /* screen may sleep */ } }
        document.addEventListener('visibilitychange', function () { if (!document.hidden && navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); });
        tick();
      } catch (e) {
        btn.disabled = false; btn.textContent = 'Start camera';
        show('err', 'Camera not available', 'Allow camera access for this page in the browser settings, then tap Start camera.');
      }
    });
  }

  /* A member card was scanned: staff.html#scan=4S-1001 */
  function scannedHtml() {
    var m = S.scanned; if (!m) return '';
    return '<div class="panel" style="margin-bottom:20px;border-color:var(--brand)"><div class="cal-head" style="flex-wrap:wrap;gap:10px">' +
      '<div><div class="muted" style="font-size:12px;text-transform:uppercase;letter-spacing:.08em">Member card scanned</div><h2 style="margin:2px 0 0">' + esc(m.name) + '</h2>' +
      '<div class="meta">' + esc(m.member_no) + ' · ' + esc(m.tier) + ' · ' + Number(m.points || 0).toLocaleString() + ' points (' + F.NGN(Number(m.points || 0) * POINT_VALUE) + ')' + (S.inToday && S.inToday[m.id] ? ' · ✓ checked in ' + F.fmtTime(S.inToday[m.id]) : '') + '</div>' +
      (m.owed && m.owed.length ? '<div style="margin-top:6px;font-size:14px"><b>To give them:</b> ' + m.owed.map(function (o) { return esc(String(o.body || '').replace(/^Redeemed:\s*/, '')); }).join(', ') + '</div>' : '') +
      '<div class="muted" style="margin-top:4px;font-size:13px">Can redeem: ' + (m.afford && m.afford.length ? m.afford.map(function (w) { return esc(w.name); }).join(', ') : 'nothing yet') + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-scanbar="1">Bar sale</button><button class="btn ghost small" data-member="' + m.id + '" data-jump="1">Open member</button><button class="btn ghost small" data-scanclear="1">Done</button></div></div></div>';
  }
  async function handleScan() {
    var hm2 = /^#scan=(.+)$/.exec(F.startHash || '');
    if (!hm2 || S.scanDone) return;
    S.scanDone = true;
    history.replaceState(null, '', location.pathname);
    var no = decodeURIComponent(hm2[1]);
    var m = F.must(await q('members').select('id, name, member_no, tier, points').eq('member_no', no).maybeSingle());
    if (!m) { F.toast('No member found with number ' + no + '.', true); return; }
    var extra = await Promise.all([
      q('rewards').select('id, name, cost').eq('active', true).order('cost'),
      q('member_requests').select('id, body').eq('member_id', m.id).eq('kind', 'Reward').neq('status', 'Done')
    ]);
    m.afford = canAfford(m.points, (!extra[0].error && extra[0].data) || []);
    m.owed = (!extra[1].error && extra[1].data) || [];
    S.scanned = m; S.memberId = null; S.tab = 'members'; F.setTab($('#tabs'), 'members'); await render();
    var a = $('#barAmt'); if (a) { a.scrollIntoView({ block: 'center' }); }
  }

  /* Check-in poster for the entrance. */
  async function posterPanelHtml() {
    var r = await q('checkin_poster').select('code').maybeSingle();
    S.posterCode = r && !r.error && r.data ? r.data.code : null;
    return '<div class="panel" style="margin-top:20px"><h2>Check-in poster</h2><div class="ph">Put this up at the entrance. Members scan it with their phone camera to check in; staff see who\'s in on Today.</div>' +
      (S.posterCode ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-printposter="1">Print poster</button>' +
        (isMgr() ? '<button class="btn ghost small" data-newposter="1">Make a new poster</button>' : '') + '</div>'
        : '<div class="empty">Run the latest database update to create the poster.</div>') + '</div>';
  }
  function printPoster() {
    if (!S.posterCode) return;
    var qr = F.qrSvg(F.pageUrl('member.html') + '#checkin=' + S.posterCode);
    var logo = F.pageUrl('images/logo.png');
    var w = window.open('', '_blank');
    if (!w) { F.toast('Please allow pop-ups to print the poster.', true); return; }
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Check in here — 4orth Space</title>' +
      '<style>@page{size:A4;margin:0}body{margin:0;font-family:Georgia,serif;color:#0E3F47;background:#F9F7F5;text-align:center}' +
      '.p{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px;box-sizing:border-box}' +
      '.logo{height:48px;margin-bottom:36px;filter:brightness(0)}' +
      'h1{font-weight:400;font-size:54px;margin:0 0 8px}h1 em{color:#17707A}p{font-family:Inter,system-ui,sans-serif;font-size:18px;color:#5E7E82;margin:0 0 36px}' +
      '.qr{width:360px;height:360px;background:#fff;padding:18px;border-radius:24px;border:2px solid #E3DFD3}' +
      '.s{font-family:Inter,system-ui,sans-serif;font-size:15px;color:#5E7E82;margin-top:32px;line-height:1.6}button{margin-top:28px;padding:12px 22px;border:0;border-radius:999px;background:#0E3F47;color:#fff;font-size:15px;cursor:pointer}@media print{button{display:none}}</style></head>' +
      '<body><div class="p"><img class="logo" src="' + logo + '" alt="4orth Space" /><h1>Check in <em>here.</em></h1><p>Members: scan with your phone camera</p>' +
      '<div class="qr">' + qr + '</div><div class="s">Open your phone camera and point it at the code.<br>You\'ll be asked to sign in to the Members Portal the first time.</div>' +
      '<button onclick="print()">Print poster</button></div></body></html>');
    w.document.close();
  }

  function barFindMember(v) {
    v = String(v || '').trim().toLowerCase(); if (!v) return null;
    var no = v.split(' · ')[0];
    var hit = S.barMembers.filter(function (m) { return String(m.member_no || '').toLowerCase() === no; });
    if (!hit.length) hit = S.barMembers.filter(function (m) { return String(m.name || '').toLowerCase() === v || String(m.name || '').toLowerCase() === (v.split(' · ')[1] || ''); });
    return hit.length === 1 ? hit[0] : null;
  }

  /* Tables and rooms today, at a glance (full detail: Bookings → Day view). */
  function glanceHtml(places, bks) {
    useHours(F.todayISO());
    var tables = places.filter(function (d) { return d.kind === 'table'; }), rooms = places.filter(function (d) { return d.kind === 'room'; });
    if (!tables.length && !rooms.length) return '';
    var first = function (b) { return esc(bookerName(b).split(' ')[0]) + (b.member_id && S.inToday && S.inToday[b.member_id] ? ' ✓' : ''); };
    var deskBks = bks.filter(function (b) { return isDeskSpace(b.space); });
    var seats = tables.reduce(function (a, d) { return a + d.seats; }, 0);
    var tiles = tables.map(function (d) {
      var here = deskBks.filter(function (b) { return b.desk_id === d.id; }), left = d.seats - here.length;
      var col = left <= 0 ? 'var(--bad)' : here.length ? 'var(--wait)' : 'var(--ok)';
      return '<div style="border:1px solid var(--border);border-left:4px solid ' + col + ';border-radius:10px;padding:10px 12px;background:var(--cream)">' +
        '<div style="display:flex;justify-content:space-between;gap:6px"><b style="font-size:14px">' + esc(d.name) + '</b><span style="font-size:12px;color:' + col + '">' + (left <= 0 ? 'Full' : left + ' free') + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin-top:2px;min-height:16px">' + (here.length ? here.map(first).join(', ') : 'Vacant') + '</div></div>';
    }).join('');
    var unseated = deskBks.filter(function (b) { return !b.desk_id; }).length;
    var now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
    var roomRows = rooms.map(function (rm) {
      var list = bks.filter(function (b) { return b.desk_id === rm.id && b.start_time; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
      var cur = list.find(function (b) { return mins(b.start_time) <= nowM && nowM < mins(b.end_time); });
      var next = list.find(function (b) { return mins(b.start_time) > nowM; });
      var state = nowM < OPEN_HOUR * 60 || nowM >= CLOSE_HOUR * 60 ? '<span class="muted">Closed now</span>'
        : cur ? '<span style="color:var(--bad)">Booked now</span> until ' + hm(cur.end_time) + ' · ' + first(cur)
        : '<span style="color:var(--ok)">Free now</span>' + (next ? ' until ' + hm(next.start_time) : ' for the rest of the day');
      var span = (CLOSE_HOUR - OPEN_HOUR) * 60, blocks = '';
      list.forEach(function (b) {
        var a = Math.max(mins(b.start_time), OPEN_HOUR * 60), z = Math.min(mins(b.end_time), CLOSE_HOUR * 60);
        if (z > a) blocks += '<span style="position:absolute;top:0;bottom:0;left:' + ((a - OPEN_HOUR * 60) / span * 100) + '%;width:' + ((z - a) / span * 100) + '%;background:' + (b.status === 'Requested' ? 'var(--wait)' : 'var(--bad)') + ';border-radius:3px"></span>';
      });
      var nowMark = nowM > OPEN_HOUR * 60 && nowM < CLOSE_HOUR * 60 ? '<span title="Now" style="position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--text);left:' + ((nowM - OPEN_HOUR * 60) / span * 100) + '%"></span>' : '';
      return '<li><time>' + esc(rm.name) + '</time><span style="display:block;width:100%">' + state + ' · ' + list.length + ' booking' + (list.length === 1 ? '' : 's') + ' today' +
        '<span style="display:block;position:relative;height:10px;background:#E6EEDD;border-radius:3px;margin-top:6px">' + blocks + nowMark + '</span>' +
        '<span style="display:flex;justify-content:space-between;font-size:10px;color:var(--muted);margin-top:2px"><span>' + String(OPEN_HOUR).padStart(2, '0') + ':00</span><span>' + String(CLOSE_HOUR).padStart(2, '0') + ':00</span></span></span></li>';
    }).join('');
    return '<div class="panel" style="margin-top:20px"><div class="cal-head" style="flex-wrap:wrap;gap:8px;margin-bottom:6px"><h2 style="margin:0">Spaces today</h2>' +
        '<button class="btn ghost small" data-goday="1">Full day view</button></div>' +
      '<div class="ph">' + deskBks.length + ' of ' + seats + ' seats booked · ✓ = checked in' + (unseated ? ' · <b>' + unseated + ' not at a table yet</b>' : '') + '</div>' +
      (tables.length ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-bottom:16px">' + tiles + '</div>' : '') +
      (rooms.length ? '<ul class="feed">' + roomRows + '</ul>' : '') + '</div>';
  }

  /* ── Timesheet ───────────────────────────────────────── */
  function isoDay(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function tsRange(p) {
    var now = new Date(), d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (p === 'week') return { from: isoDay(mon), to: isoDay(d), label: 'This week' };
    if (p === 'lastweek') { var a = new Date(mon); a.setDate(mon.getDate() - 7); var z = new Date(mon); z.setDate(mon.getDate() - 1); return { from: isoDay(a), to: isoDay(z), label: 'Last week' }; }
    if (p === 'lastmonth') return { from: isoDay(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: isoDay(new Date(d.getFullYear(), d.getMonth(), 0)), label: 'Last month' };
    return { from: isoDay(new Date(d.getFullYear(), d.getMonth(), 1)), to: isoDay(d), label: 'This month' };
  }
  // A shift left open from an earlier day (forgot to clock out) counts 0 hours until it's corrected.
  function shiftHours(x) { return x.out_at ? Number(x.hours || 0) : x.date < F.todayISO() ? 0 : (Date.now() - new Date(x.in_at).getTime()) / 36e5; }
  function fmtH(h) { var m = Math.round(h * 60); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; }
  // Managers correct their staff's shifts; the director corrects anyone's, including their own.
  function canFix(staffId) {
    if (staffId === S.me.id) return isDir();
    return canOversee(S.staff.find(function (s) { return s.id === staffId; }));
  }
  function clockHM(v) { var d = new Date(v); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function shiftForm(x, staffId) {
    var isNew = !x;
    x = x || { date: F.todayISO() };
    return '<form class="f" id="tsForm" data-id="' + (isNew ? '' : x.id) + '" data-staff="' + staffId + '" style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:14px;background:var(--cream)">' +
      '<b>' + (isNew ? 'Add a shift' : 'Correct this shift') + '</b>' +
      '<div class="grid2"><div><label for="tsDate">Date</label><input type="date" id="tsDate" required value="' + esc(x.date) + '" max="' + F.todayISO() + '" /></div>' +
      '<div><label for="tsIn">Clock in</label><input type="time" id="tsIn" required value="' + (x.in_at ? clockHM(x.in_at) : '') + '" /></div>' +
      '<div><label for="tsOut">Clock out</label><input type="time" id="tsOut"' + (isNew ? ' required' : '') + ' value="' + (x.out_at ? clockHM(x.out_at) : '') + '" /></div>' +
      '<div><label for="tsNote">Reason (shown to them)</label><input id="tsNote" maxlength="200" placeholder="e.g. Forgot to clock out" value="' + esc(x.note || '') + '" /></div></div>' +
      '<p class="muted" style="font-size:12px;margin:0">A clock-out earlier than the clock-in counts as the next morning.</p>' +
      '<div style="display:flex;gap:8px"><button class="btn small">' + (isNew ? 'Add shift' : 'Save') + '</button><button type="button" class="btn ghost small" data-tsedit="">Cancel</button></div></form>';
  }
  function sheetHtml(rows, person, staffId) {
    var fix = staffId && canFix(staffId);
    var t = F.todayISO(), total = rows.reduce(function (n, x) { return n + shiftHours(x); }, 0);
    var days = {}; rows.forEach(function (x) { days[x.date] = 1; });
    var cards = '<div class="cards" style="margin-bottom:16px"><div class="card"><div class="k">Shifts</div><div class="v">' + rows.length + '</div></div>' +
      '<div class="card"><div class="k">Hours</div><div class="v">' + fmtH(total) + '</div></div>' +
      '<div class="card"><div class="k">Days worked</div><div class="v">' + Object.keys(days).length + '</div></div>' +
      '<div class="card"><div class="k">Average shift</div><div class="v">' + (rows.length ? fmtH(total / rows.length) : '—') + '</div></div></div>';
    var trs = rows.map(function (x) {
      var forgot = !x.out_at && x.date < t;
      var edited = x.edited_at ? '<div class="muted" style="font-size:12px">Edited by ' + esc(x.edited_by === S.me.id ? 'you' : staffName(x.edited_by)) + ' · ' + F.fmtDate(x.edited_at) + (x.note ? ' · ' + esc(x.note) : '') + '</div>' : '';
      return '<tr><td>' + F.fmtDate(x.date) + edited + '</td><td>' + F.fmtTime(x.in_at) + '</td><td>' +
        (x.out_at ? F.fmtTime(x.out_at) : forgot ? '<b style="color:var(--bad)">Not clocked out</b>' : '<span style="color:var(--ok)">On the clock</span>') + '</td>' +
        '<td>' + (forgot ? '<span class="muted">Not counted</span>' : fmtH(shiftHours(x)) + (x.out_at ? '' : ' <span class="muted" style="font-size:12px">so far</span>')) + '</td>' +
        (fix ? '<td style="white-space:nowrap"><button class="btn ghost small" data-tsedit="' + x.id + '">' + (forgot ? 'Fix' : 'Edit') + '</button> <button class="icon-x" data-tsdel="' + x.id + '" title="Remove shift" aria-label="Remove shift">✕</button></td>' : '') + '</tr>';
    });
    var editing = fix && S.tsEdit ? (S.tsEdit === 'new' ? shiftForm(null, staffId) : (function () { var x = rows.find(function (r) { return String(r.id) === String(S.tsEdit); }); return x ? shiftForm(x, staffId) : ''; })()) : '';
    var addBtn = fix && S.tsEdit !== 'new' ? '<div style="margin-bottom:12px"><button class="btn ghost small" data-tsedit="new">+ Add a missed shift</button></div>' : '';
    var missed = rows.filter(function (x) { return !x.out_at && x.date < t; }).length;
    return cards + (missed ? '<div class="notice-box" style="margin-bottom:12px">' + missed + ' shift' + (missed === 1 ? ' wasn\'t' : 's weren\'t') + ' clocked out, so ' + (missed === 1 ? 'its hours aren\'t' : 'their hours aren\'t') + ' counted.</div>' : '') +
      addBtn + editing + F.table(['Date', 'Clock in', 'Clock out', 'Hours'].concat(fix ? [''] : []), trs, (person ? 'No shifts' : 'You have no shifts') + ' in this period.');
  }
  function csvDownload(name, rows) {
    var cell = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var body = [['Name', 'Role', 'Date', 'Clock in', 'Clock out', 'Hours']].concat(rows.map(function (x) {
      var st = S.staff.find(function (s) { return s.id === x.staff_id; }) || {};
      return [st.name || st.email || '', roleLabel(st.role), x.date, F.fmtTime(x.in_at), x.out_at ? F.fmtTime(x.out_at) : '', x.out_at ? Number(x.hours || 0).toFixed(2) : ''];
    })).map(function (r) { return r.map(cell).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  R.timesheet = async function () {
    var per = S.tsPeriod || 'week', rg = tsRange(per);
    var all = F.must(await q('attendance').select('*').gte('date', rg.from).lte('date', rg.to).order('in_at', { ascending: false })) || [];
    S.tsRows = all;
    var head = '<div class="cal-head" style="flex-wrap:wrap;gap:10px;margin-bottom:16px"><select class="inline" id="tsPeriod" aria-label="Period">' +
      opts([['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month']], per) + '</select>' +
      '<span class="muted" style="font-size:13px">' + F.fmtDate(rg.from) + ' – ' + F.fmtDate(rg.to) + '</span>' +
      '<button class="btn ghost small" data-tscsv="1" style="margin-left:auto">Download CSV</button></div>';
    var person = S.tsPerson && S.staff.find(function (s) { return s.id === S.tsPerson; });
    if (person) {
      return head + '<p style="margin-bottom:14px"><a href="#" data-tsperson="">← Team timesheet</a></p><div class="panel"><h2>' + esc(person.name || person.email) + '</h2>' +
        '<div class="ph">' + roleLabel(person.role) + (person.title ? ' · ' + esc(person.title) : '') + ' · ' + rg.label.toLowerCase() + '</div>' +
        sheetHtml(all.filter(function (x) { return x.staff_id === person.id; }), true, person.id) + '</div>';
    }
    var mine = isDir() ? '' : '<div class="panel"><h2>My timesheet</h2><div class="ph">' + rg.label + '</div>' + sheetHtml(all.filter(function (x) { return x.staff_id === S.me.id; }), false, S.me.id) + '</div>';
    if (!isMgr()) return head + mine;
    var team = S.staff.filter(canOversee).sort(function (a, b) { return (a.role === 'staff') - (b.role === 'staff') || String(a.name).localeCompare(String(b.name)); });
    var t = F.todayISO(), totH = 0, totS = 0;
    var trs = team.map(function (st) {
      var a = all.filter(function (x) { return x.staff_id === st.id; });
      var h = a.reduce(function (n, x) { return n + shiftHours(x); }, 0); totH += h; totS += a.length;
      var open = a.find(function (x) { return !x.out_at && x.date === t; }), forgot = a.some(function (x) { return !x.out_at && x.date < t; });
      return '<tr><td><a href="#" data-tsperson="' + st.id + '">' + esc(st.name || st.email) + '</a>' + (st.title ? '<div class="muted" style="font-size:12px">' + esc(st.title) + '</div>' : '') + '</td>' +
        '<td>' + roleLabel(st.role) + '</td><td>' + a.length + '</td><td><b>' + fmtH(h) + '</b></td><td>' + (a.length ? fmtH(h / a.length) : '—') + '</td>' +
        '<td>' + (open ? '<span style="color:var(--ok)">On the clock</span>' : forgot ? '<b style="color:var(--bad)">Missed clock-out</b>' : a.length ? 'Last in ' + F.fmtDate(a[0].date) : '<span class="muted">No shifts</span>') + '</td></tr>';
    });
    var teamHtml = '<div class="panel"' + (mine ? ' style="margin-top:20px"' : '') + '><h2>Team timesheet</h2><div class="ph">' + rg.label + ' · ' + totS + ' shifts · ' + fmtH(totH) + ' in total' +
      (isDir() ? ' · managers and staff' : ' · your staff') + ' · click a name for their shifts</div>' +
      F.table(['Name', 'Role', 'Shifts', 'Hours', 'Average shift', 'Status'], trs, isDir() ? 'No team members yet.' : 'No staff to oversee yet.') + '</div>';
    return head + mine + teamHtml;
  };

  /* My work: tasks from a manager, today's checklist, and your own tasks. */
  function taskEditForm(k) {
    return '<form class="f" id="taskEditForm" data-task="' + k.id + '" style="margin-top:10px">' +
      '<div><label for="teTitle">Task</label><input id="teTitle" required maxlength="200" value="' + esc(k.title) + '" /></div>' +
      '<div class="grid2"><div><label for="teDue">Due</label><input type="date" id="teDue" value="' + esc(k.due || '') + '" /></div>' +
      '<div><label for="tePri">Priority</label><select id="tePri">' + opts(['Low', 'Medium', 'High'], k.priority) + '</select></div></div>' +
      '<div style="display:flex;gap:8px"><button class="btn small">Save</button><button type="button" class="btn ghost small" data-edittask="">Cancel</button></div></form>';
  }
  function canEditTask(k) { return k.created_by === S.me.id || canOversee(S.staff.find(function (s) { return s.id === k.owner_id; })); }
  function taskItem(k, t) {
    var late = k.due && k.due < t && k.status !== 'Done', own = k.created_by === S.me.id, ed = canEditTask(k);
    return '<div class="item"><header><div><h3' + (k.status === 'Done' ? ' style="text-decoration:line-through;color:var(--muted)"' : '') + '>' + esc(k.title) + '</h3><div class="meta">' +
      (own ? 'Added ' + F.fmtDate(k.created_at) : 'Assigned by ' + esc(staffName(k.created_by)) + ' on ' + F.fmtDate(k.created_at)) + ' · ' +
      (k.due ? 'Due ' + F.fmtDate(k.due) : 'No due date') + ' · ' + esc(k.priority) + ' priority' + (late ? ' · <b style="color:var(--bad)">overdue</b>' : '') + '</div></div>' +
      '<div style="display:flex;gap:6px;align-items:center"><select class="inline" data-taskstatus="' + k.id + '" aria-label="Status">' + opts(['To do', 'In progress', 'Done'], k.status) + '</select>' +
      (ed && String(S.taskEdit) !== String(k.id) ? '<button class="btn ghost small" data-edittask="' + k.id + '">Edit</button>' : '') +
      (own ? '<button class="icon-x" data-delowntask="' + k.id + '" title="Delete task" aria-label="Delete task">✕</button>' : '') + '</div></header>' +
      (String(S.taskEdit) === String(k.id) ? taskEditForm(k) : '') + '</div>';
  }
  R.work = async function () {
    var t = F.todayISO();
    var sorted = S.myTasks.slice().sort(function (a, b) { return (a.status === 'Done') - (b.status === 'Done') || String(a.due || '9999').localeCompare(String(b.due || '9999')); });
    var assigned = sorted.filter(function (k) { return k.created_by !== S.me.id; });
    var own = sorted.filter(function (k) { return k.created_by === S.me.id; });
    var openAssigned = assigned.filter(function (k) { return k.status !== 'Done'; }).length;
    var assignedHtml = assigned.length || !isDir()
      ? '<div class="panel" style="margin-bottom:20px"><h2>Assigned to me</h2><div class="ph">' + (openAssigned ? openAssigned + ' open · ' : '') + 'Update the status as you go. Whoever assigned it sees it straight away.</div>' +
        (assigned.length ? assigned.map(function (k) { return taskItem(k, t); }).join('') : '<div class="empty">Nothing assigned to you right now.</div>') + '</div>'
      : '';
    var ownHtml = '<div class="panel" style="margin-top:20px"><h2>My own tasks</h2><div class="ph">Longer to-dos with a due date. For today\'s quick list, use the checklist above.</div>' +
      '<form class="f" id="selfTaskForm" style="margin-bottom:14px"><div class="grid2"><div><label for="stTitle">Task</label><input id="stTitle" required maxlength="200" placeholder="e.g. Review Q1 budget" /></div>' +
      '<div class="grid2"><div><label for="stDue">Due</label><input type="date" id="stDue" /></div><div><label for="stPri">Priority</label><select id="stPri">' + opts(['Low', 'Medium', 'High'], 'Medium') + '</select></div></div></div>' +
      '<div><button class="btn small">Add task</button></div></form>' +
      (own.length ? own.map(function (k) { return taskItem(k, t); }).join('') : '<div class="empty">No tasks of your own yet.</div>') + '</div>';
    return assignedHtml + cl.html() + ownHtml;
  };

  function threadHtml(qr) {
    var reps = (qr.query_replies || []).slice().sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; });
    return reps.length ? '<ul class="feed" style="margin-top:8px">' + reps.map(function (x) {
      return '<li><time>' + esc(x.by_id === S.me.id ? 'You' : staffName(x.by_id)) + '</time><span>' + esc(x.body) + ' <span class="muted">· ' + F.fmtDate(x.created_at) + '</span></span></li>';
    }).join('') + '</ul>' : '';
  }

  /* Directors: the queries they've sent, with replies, newest first. */
  function sentQueriesHtml() {
    var f = S.sentFilter || 'open';
    var counts = { open: 0, replied: 0, closed: 0, all: S.sentQueries.length };
    S.sentQueries.forEach(function (x) { if (x.status === 'Closed') counts.closed++; else { counts.open++; if (x.status === 'Replied') counts.replied++; } });
    var list = S.sentQueries.filter(function (x) {
      return f === 'all' || (f === 'closed' ? x.status === 'Closed' : f === 'replied' ? x.status === 'Replied' : x.status !== 'Closed');
    });
    var t = F.todayISO();
    var filters = [['open', 'Open'], ['replied', 'Replied'], ['closed', 'Closed'], ['all', 'All']].map(function (o) {
      return '<button type="button" class="btn small' + (f === o[0] ? '' : ' ghost') + '" data-sentf="' + o[0] + '">' + o[1] + ' (' + counts[o[0]] + ')</button>';
    }).join(' ');
    var items = list.length ? list.map(function (x) {
      var late = x.deadline && x.deadline < t && x.status === 'Open';
      return '<div class="item"><header><div><h3>' + esc(x.subject) + '</h3><div class="meta">To ' + esc(staffName(x.staff_id)) + ' · sent ' + F.fmtDate(x.created_at) +
          (x.deadline ? ' · reply by ' + F.fmtDate(x.deadline) : '') + (late ? ' · <b style="color:var(--bad)">overdue</b>' : '') + '</div></div>' + F.pill(x.status) + '</header>' +
        '<p>' + esc(x.body) + '</p>' + threadHtml(x) +
        (x.status !== 'Closed'
          ? '<form class="f" data-qreply="' + x.id + '" data-mgr="1" style="margin-top:10px"><textarea rows="2" placeholder="Reply…" maxlength="2000" required></textarea><div class="row-actions" style="justify-content:flex-start;margin:0"><button class="btn small">Reply</button><button type="button" class="btn small ghost" data-closeq="' + x.id + '">Close query</button></div></form>'
          : '') + '</div>';
    }).join('') : '<div class="empty">' + (S.sentQueries.length ? 'Nothing here.' : 'You haven\'t sent any queries yet.') + '</div>';
    return '<div class="panel"><h2>Queries you\'ve sent</h2><div class="ph">Follow up on replies and close a query once it\'s resolved.</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">' + filters + '</div>' + items + '</div>';
  }

  // Queries and Notices tabs show what's sent to you. What you send is in Team.
  R.queries = async function () { return receivedQueriesHtml(); };

  function receivedQueriesHtml() {
    if (!S.myQueries.length) return '<div class="panel"><div class="empty">No queries. You\'re all clear.</div></div>';
    return S.myQueries.map(function (x) {
      return '<div class="panel"><div class="item" style="border:0;padding:0;margin:0"><header><div><h3>' + esc(x.subject) + '</h3><div class="meta">From ' + esc(staffName(x.issued_by)) + (x.deadline ? ' · reply by ' + F.fmtDate(x.deadline) : '') + '</div></div>' + F.pill(x.status) + '</header>' +
        '<p>' + esc(x.body) + '</p></div>' + threadHtml(x) +
        (x.status !== 'Closed' ? '<form class="f" data-qreply="' + x.id + '" style="margin-top:12px"><textarea rows="2" placeholder="Write your reply…" required maxlength="2000"></textarea><div><button class="btn small">Send reply</button></div></form>' : '') +
        '</div>';
    }).join('');
  };

  /* Directors: notices they've sent. One notice to several people is stored as
     one row per person (all with the same time), so group them back together. */
  function sentNoticesHtml() {
    var groups = [], byKey = {};
    S.sentNotices.forEach(function (n) {
      var k = n.created_at + '|' + n.message;
      if (!byKey[k]) { byKey[k] = { message: n.message, at: n.created_at, rows: [] }; groups.push(byKey[k]); }
      byKey[k].rows.push(n);
    });
    var items = groups.slice(0, 50).map(function (g) {
      var read = g.rows.filter(function (n) { return n.read; }), unread = g.rows.filter(function (n) { return !n.read; });
      var names = function (l) { return l.map(function (n) { return esc(staffName(n.staff_id)); }).join(', '); };
      var all = read.length === g.rows.length;
      return '<div class="item"><header><div><div class="meta">' + F.fmtDate(g.at) + ' · ' + F.fmtTime(g.at) + ' · to ' + (g.rows.length === 1 ? names(g.rows) : g.rows.length + ' people') + '</div></div>' +
          '<span class="pill ' + (all ? 'ok' : 'wait') + '">' + read.length + ' of ' + g.rows.length + ' read</span></header>' +
        '<p style="white-space:pre-wrap">' + esc(g.message) + '</p>' +
        (g.rows.length > 1 || unread.length
          ? '<div class="meta" style="margin-top:6px">' + (read.length ? '<b>Read:</b> ' + names(read) : '') + (read.length && unread.length ? '<br>' : '') + (unread.length ? '<b style="color:var(--bad)">Not read yet:</b> ' + names(unread) : '') + '</div>'
          : '') + '</div>';
    }).join('') || '<div class="empty">You haven\'t sent any notices yet.</div>';
    return '<div class="panel"><h2>Notices you\'ve sent</h2><div class="ph">A notice counts as read once the person opens their Notices tab.</div>' + items + '</div>';
  }

  R.notices = async function () { return receivedNoticesHtml(); };

  async function receivedNoticesHtml() {
    var html = '<div class="panel"><h2>Notices ' + (isDir() ? 'to you' : 'from your manager') + '</h2><ul class="feed">' + (S.notices.map(function (n) {
      return '<li class="' + (n.read ? '' : 'unread') + '"><time>' + F.fmtDate(n.created_at) + '</time><span>' + esc(n.message) + ' <span class="muted">· ' + esc(staffName(n.by_id)) + '</span></span></li>';
    }).join('') || '<li><span class="muted" style="grid-column:1/-1">No notices right now.</span></li>') + '</ul></div>';
    var unread = S.notices.filter(function (n) { return !n.read; });
    if (unread.length) {
      q('notices').update({ read: true }).in('id', unread.map(function (n) { return n.id; })).then(function (res) {
        if (!res.error) { unread.forEach(function (n) { n.read = true; }); updateBadges(); renderHead(); }
      });
    }
    return html;
  };

  R.bookings = async function () {
    var v = S.bookingView || 'day';
    var waiting = (S.counts && S.counts.bookings) || 0;
    var views = '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px">' +
      '<button type="button" class="btn small' + (v === 'day' ? '' : ' ghost') + '" data-bview="day">Day view</button>' +
      '<button type="button" class="btn small' + (v === 'requests' ? '' : ' ghost') + '" data-bview="requests">List' + (waiting ? ' (' + waiting + ' to confirm)' : '') + '</button>' +
      (S.bkNew ? '' : '<button type="button" class="btn small ghost" data-bknew="1" style="margin-left:auto">+ New guest booking</button>') + '</div>';
    return views + (S.bkNew ? await guestFormHtml() : '') + (v === 'day' ? await dayViewHtml() : await bookingsListHtml());
  };

  /* Payments by transfer, POS or cash: one cell used for bookings ('bk') and invoices ('inv'). */
  function noCharge(b) { return /included|^free$/i.test(String(b.value || '').trim()); }
  function payCell(kind, row) {
    var key = kind + ':' + row.id;
    var isPaid = kind === 'bk' ? row.paid : row.status === 'Paid';
    if (isPaid) {
      return '<span style="color:var(--ok);font-weight:600">Paid ✓</span><div class="muted" style="font-size:12px">' +
        esc([row.paid_method, row.paid_at ? F.fmtDate(row.paid_at) : '', row.payment_ref ? 'ref ' + row.payment_ref : '', row.paid_by ? 'by ' + staffName(row.paid_by).split(' ')[0] : ''].filter(Boolean).join(' · ')) +
        (kind === 'bk' || isMgr() ? ' <a href="#" data-unpay="' + key + '" style="color:var(--muted)">Undo</a>' : '') + '</div>';
    }
    if (kind === 'bk' && ['Declined', 'Cancelled'].indexOf(row.status) >= 0) return '<span class="muted">—</span>';
    if (kind === 'bk' && noCharge(row)) return '<span class="muted">No charge</span>';
    if (kind === 'inv' && row.status === 'Void') return '<span class="muted">Void</span>' + (isMgr() ? ' <a href="#" data-unvoid="' + row.id + '" style="font-size:12px;color:var(--muted)">Restore</a>' : '');
    if (S.payFor === key) {
      return '<form data-payform="' + key + '" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:220px">' +
        '<select class="inline" name="method" aria-label="Paid by">' + opts(['Transfer', 'POS', 'Cash'], 'Transfer') + '</select>' +
        '<input name="ref" maxlength="80" placeholder="Reference (optional)" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;width:150px" />' +
        '<button class="btn small">Save</button><button type="button" class="btn ghost small" data-pay="">Cancel</button></form>';
    }
    return '<button class="btn ghost small" data-pay="' + key + '">Mark paid</button>' +
      (kind === 'inv' && isMgr() ? ' <a href="#" data-void="' + row.id + '" style="font-size:12px;color:var(--muted)">Void</a>' : '');
  }

  /* Staff book a space for a non-member (WhatsApp, phone or walk-in). */
  async function guestFormHtml() {
    S.gbRooms = (F.must(await q('desks').select('*').eq('kind', 'room').eq('active', true).order('sort').order('id')) || []);
    OPEN_HOUR = 9; CLOSE_HOUR = 21; // widest range; each day's own hours are checked below
    var times = []; for (var m = OPEN_HOUR * 60; m <= CLOSE_HOUR * 60; m += 30) times.push(hhmm(m));
    var tOpts = function (sel, from, to) { return times.filter(function (x) { return x >= from && x <= to; }).map(function (x) { return '<option' + (x === sel ? ' selected' : '') + '>' + x + '</option>'; }).join(''); };
    var spaces = S.gbRooms.map(function (r) { return ['r' + r.id, r.name + (r.hour_price ? ' · ' + F.NGN(r.hour_price) + '/hour' + (r.min_hours > 1 ? ', ' + r.min_hours + 'h min' : '') : '')]; })
      .concat([['venue', 'Whole venue · full day (closes 4orth to the public)']]);
    var open = hhmm(OPEN_HOUR * 60), close = hhmm(CLOSE_HOUR * 60);
    return '<div class="panel" style="margin-bottom:20px"><div class="cal-head" style="margin-bottom:4px"><h2 style="margin:0">New guest booking</h2><button type="button" class="btn ghost small" data-bknew="">Close</button></div>' +
      '<div class="ph">For non-members booking by WhatsApp, phone or in person. Members book in their own portal.</div>' +
      '<form class="f" id="guestBkForm">' +
        '<div class="grid2"><div><label for="gbName">Guest name</label><input id="gbName" required maxlength="100" autocomplete="off" /></div>' +
        '<div><label for="gbPhone">Phone (WhatsApp)</label><input id="gbPhone" type="tel" required maxlength="30" autocomplete="off" placeholder="e.g. 0803 123 4567" /></div></div>' +
        '<div class="grid2"><div><label for="gbEmail">Email (optional)</label><input id="gbEmail" type="email" maxlength="120" autocomplete="off" /></div>' +
        '<div><label for="gbSpace">Space</label><select id="gbSpace">' + opts(spaces, spaces[0][0]) + '</select></div></div>' +
        '<div class="grid2"><div><label for="gbDate">Date</label><input type="date" id="gbDate" min="' + F.todayISO() + '" value="' + F.todayISO() + '" required /></div>' +
        '<div id="gbTimes" style="display:flex;gap:10px"><div style="flex:1"><label for="gbStart">From</label><select id="gbStart">' + tOpts('10:00', open, hhmm(CLOSE_HOUR * 60 - 30)) + '</select></div>' +
        '<div style="flex:1"><label for="gbEnd">To</label><select id="gbEnd">' + tOpts('12:00', hhmm(OPEN_HOUR * 60 + 30), close) + '</select></div></div></div>' +
        '<div id="gbBusy" class="muted" style="font-size:13px"></div>' +
        '<div class="grid2"><div><label for="gbValue">Price</label><input id="gbValue" maxlength="60" placeholder="e.g. ₦50,000" /></div>' +
        '<div><label for="gbStatus">Status</label><select id="gbStatus">' + opts([['Confirmed', 'Confirmed'], ['Requested', 'Waiting to confirm']], 'Confirmed') + '</select></div></div>' +
        '<div><label for="gbNote">Note (optional)</label><input id="gbNote" maxlength="300" placeholder="e.g. Paid deposit by transfer, needs projector" /></div>' +
        '<div><button class="btn">Add booking</button></div></form></div>';
  }
  async function refreshGuestForm(priceToo) {
    var sp = $('#gbSpace'); if (!sp) return;
    var venue = sp.value === 'venue', rm = venue ? null : S.gbRooms.find(function (r) { return 'r' + r.id === sp.value; });
    $('#gbTimes').style.display = venue ? 'none' : 'flex';
    var busy = $('#gbBusy'), date = $('#gbDate').value, st = $('#gbStart').value, en = $('#gbEnd').value;
    var h = (mins(en) - mins(st)) / 60;
    if (priceToo && rm) $('#gbValue').value = rm.hour_price && h > 0 ? F.NGN(roomPrice(rm, h)) + (h === 4 && rm.half_price ? ' (half day)' : h === 8 && rm.full_price ? ' (full day)' : '') : '';
    if (priceToo && venue) $('#gbValue').value = '';
    if (!date) { busy.textContent = ''; return; }
    var qq = q('bookings').select('space, start_time, end_time, desk_id').eq('date', date).in('status', ['Requested', 'Confirmed']);
    var list = F.must(await (venue ? qq : qq.eq('desk_id', rm.id))) || [];
    if (venue) { busy.innerHTML = list.length ? '<b style="color:var(--bad)">' + list.length + ' other booking' + (list.length === 1 ? '' : 's') + ' already on this day.</b> Check them before closing the venue.' : 'No other bookings on this day.'; return; }
    var times = list.filter(function (b) { return b.start_time; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
    var clash = h > 0 && times.some(function (b) { return hm(b.start_time) < en && hm(b.end_time) > st; });
    var dh = F.hoursFor(date), oo = hhmm(dh[0] * 60), cc = hhmm(dh[1] * 60);
    if (st < oo || en > cc) { busy.innerHTML = '<b style="color:var(--bad)">Open ' + oo + '–' + cc + ' that day' + (dh[0] === 10 ? ' (Sunday)' : '') + '.</b> Please choose times inside opening hours.'; return; }
    busy.innerHTML = (h <= 0 ? '<b style="color:var(--bad)">The end time must be after the start time.</b> ' : rm.min_hours > h ? '<b style="color:var(--bad)">' + esc(rm.name) + ' has a ' + rm.min_hours + '-hour minimum.</b> ' : clash ? '<b style="color:var(--bad)">That overlaps another booking.</b> ' : '') +
      (times.length ? 'Already booked that day: ' + times.map(function (b) { return hm(b.start_time) + '–' + hm(b.end_time); }).join(', ') : esc(rm.name) + ' is free all day.');
  }

  async function bookingsListHtml() {
    var t = F.todayISO(), f = S.bookingFilter;
    var qq = q('bookings').select('*, members(name, member_no, phone), desks(name)');
    if (f === 'requested') qq = qq.eq('status', 'Requested').order('date');
    else if (f === 'upcoming') qq = qq.gte('date', t).order('date');
    else if (f === 'unpaid') qq = qq.eq('paid', false).in('status', ['Requested', 'Confirmed', 'Completed']).order('date');
    else qq = qq.order('date', { ascending: false }).limit(200);
    var got = F.must(await qq) || [];
    if (f === 'unpaid') got = got.filter(function (b) { return !noCharge(b); });
    S.bkRows = got;
    var rows = got.map(function (b) {
      var m = b.members || {}, g = isGuest(b);
      var wa = waLink(m.phone || b.guest_phone, 'Hi ' + bookerName(b).split(' ')[0] + ', this is 4orth Space about your booking ' + b.ref + '.');
      return '<tr><td class="ref">' + esc(b.ref) + '</td><td>' + esc(bookerName(b)) + '<div class="muted" style="font-size:12px">' + (g ? 'Guest' + (b.guest_phone ? ' · ' + esc(b.guest_phone) : '') : esc(m.member_no || '')) + '</div></td>' +
        '<td>' + esc(b.space) + (function () { var w = [b.desks && b.desks.name !== b.space ? b.desks.name : '', b.start_time ? hm(b.start_time) + '–' + hm(b.end_time) : ''].filter(Boolean).join(' · '); return w ? '<div style="font-size:12px">' + esc(w) + '</div>' : ''; })() + (b.note ? '<div class="muted" style="font-size:12px">' + esc(b.note) + '</div>' : '') + '</td><td>' + F.fmtDate(b.date) + '</td><td>' + esc(b.value) + '</td>' +
        '<td><select class="inline" data-bkstatus="' + b.id + '" aria-label="Status">' + opts(['Requested', 'Confirmed', 'Declined', 'Cancelled', 'Completed'], b.status) + '</select></td>' +
        '<td>' + payCell('bk', b) + '</td>' +
        '<td style="white-space:nowrap">' + (wa ? '<a class="btn ghost small" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') +
          (g && !noCharge(b) && ['Declined', 'Cancelled'].indexOf(b.status) < 0 ? ' <button class="btn ghost small" data-invfrom="' + b.id + '">Invoice</button>' : '') + '</td></tr>';
    });
    return '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><h2 style="margin:0">Bookings</h2>' +
      '<select class="inline" id="bkFilter" aria-label="Show">' + opts([['requested', 'Waiting to confirm'], ['upcoming', 'Upcoming'], ['unpaid', 'Not paid yet'], ['all', 'All']], f) + '</select></div>' +
      F.table(['Ref', 'Booked for', 'Space', 'Date', 'Value', 'Status', 'Payment', ''], rows, 'No bookings to show.') + '</div>';
  }

  /* ── Planner: who's at which table, and when rooms are booked or free ── */
  var OPEN_HOUR = 9, CLOSE_HOUR = 21;   // set per date from F.hoursFor (Sundays are shorter)
  function useHours(iso) { var h = F.hoursFor(iso); OPEN_HOUR = h[0]; CLOSE_HOUR = h[1]; }
  function hm(t) { return String(t || '').slice(0, 5); }
  // Who a booking is for: a member, or a guest (non-member) booked by staff.
  function bookerName(b) { return (b.members && b.members.name) || b.guest_name || '—'; }
  function isGuest(b) { return !b.member_id && !!b.guest_name; }
  function roomPrice(rm, h) {
    var hr = rm.hour_price || 0, half = rm.half_price, full = rm.full_price;
    if (h > 8 && full) return full + roomPrice(rm, h - 8);
    var best = h * hr;
    if (half) best = h <= 4 ? Math.min(best, half) : Math.min(best, half + (h - 4) * hr);
    if (full && h <= 8) best = Math.min(best, full);
    return best;
  }
  function mins(t) { var p = String(t).split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function isDeskSpace(sp) { return /desk/i.test(sp || ''); }
  function shiftISO(ds, n) { var d = new Date(ds + 'T12:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* Day view: shown inside the Bookings tab */
  async function dayViewHtml() {
    var t = F.todayISO(), ds = S.planDate || (S.planDate = t);
    useHours(ds);
    var r = await Promise.all([
      q('desks').select('*').order('sort').order('id'),
      q('bookings').select('*, members(name, member_no)').eq('date', ds).in('status', ['Requested', 'Confirmed', 'Completed']).order('created_at')
    ]);
    var desks = F.must(r[0]) || [], bks = F.must(r[1]) || [];
    var tables = desks.filter(function (d) { return d.kind === 'table' && d.active; });
    var rooms = desks.filter(function (d) { return d.kind === 'room' && d.active; });
    var deskBks = bks.filter(function (b) { return isDeskSpace(b.space); });
    var roomBks = bks.filter(function (b) { return b.start_time && rooms.some(function (x) { return x.id === b.desk_id; }); });
    var other = bks.filter(function (b) { return deskBks.indexOf(b) < 0 && roomBks.indexOf(b) < 0; });
    var totalSeats = tables.reduce(function (a, d) { return a + d.seats; }, 0);
    var who = function (b) { return esc(bookerName(b)) + (isGuest(b) ? ' <span class="muted">(guest)</span>' : ''); };
    var seatsLeft = function (d) { return d.seats - deskBks.filter(function (b) { return b.desk_id === d.id; }).length; };

    var head = '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:8px">' +
      '<button class="btn ghost small" data-plshift="-1" aria-label="Previous day">‹</button>' +
      '<div style="text-align:center"><h2 style="margin:0">' + (ds === t ? 'Today' : new Date(ds + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long' })) + '</h2>' +
        '<input type="date" id="plDate" value="' + ds + '" style="margin-top:4px;padding:4px 8px;border:1px solid var(--border);border-radius:6px" aria-label="Choose a date" /></div>' +
      '<button class="btn ghost small" data-plshift="1" aria-label="Next day">›</button></div>' +
      (ds !== t ? '<p style="text-align:center;margin:6px 0 0"><a href="#" data-plday="' + t + '">Back to today</a></p>' : '') + '</div>';

    var roomMins = roomBks.reduce(function (a, b) { return a + mins(b.end_time) - mins(b.start_time); }, 0);
    var stats = '<div class="cards stats" style="grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 20px">' +
      '<div class="card"><div class="k">Seats booked</div><div class="v">' + deskBks.length + ' of ' + totalSeats + '</div></div>' +
      '<div class="card"><div class="k">To confirm</div><div class="v">' + bks.filter(function (b) { return b.status === 'Requested'; }).length + '</div></div>' +
      '<div class="card"><div class="k">' + (rooms.length === 1 ? esc(rooms[0].name) : 'Rooms') + '</div><div class="v">' + (roomMins ? (roomMins / 60) + ' h booked' : 'Free all day') + '</div></div></div>';

    var tableCards = tables.map(function (d) {
      var here = deskBks.filter(function (b) { return b.desk_id === d.id; }), left = d.seats - here.length;
      return '<div class="card" style="text-align:left;padding:14px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><h3 style="margin:0">' + esc(d.name) + '</h3>' +
          '<span class="pill ' + (left <= 0 ? 'bad' : here.length ? 'wait' : 'ok') + '">' + (left <= 0 ? 'Full' : left + ' free') + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin-bottom:8px">' + (d.area ? esc(d.area) + ' · ' : '') + here.length + ' of ' + d.seats + ' seats</div>' +
        (here.length ? '<ul style="list-style:none;margin:0;padding:0;font-size:13px">' + here.map(function (b) {
          return '<li style="display:flex;justify-content:space-between;gap:6px;padding:4px 0;border-top:1px solid var(--border)"><span>' + who(b) + ' ' + F.pill(b.status) + '</span>' +
            '<button class="icon-x" data-unseat="' + b.id + '" title="Take off this table" aria-label="Take off this table">✕</button></li>';
        }).join('') + '</ul>' : '<div class="muted" style="font-size:13px">Vacant</div>') + '</div>';
    }).join('');
    var free = tables.filter(function (d) { return seatsLeft(d) > 0; });
    var unseated = deskBks.filter(function (b) { return !b.desk_id || !tables.some(function (d) { return d.id === b.desk_id; }); });
    var unseatedHtml = unseated.length ? '<div class="notice-box" style="margin-top:16px"><b>' + unseated.length + ' not at a table yet.</b> Choose a table for each:' +
      '<ul style="list-style:none;padding:0;margin:8px 0 0">' + unseated.map(function (b) {
        return '<li style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:6px 0">' +
          '<span>' + who(b) + ' · ' + esc(b.space) + ' ' + F.pill(b.status) + '</span>' +
          (free.length ? '<select class="inline" data-seatbk="' + b.id + '" aria-label="Choose a table"><option value="">Choose a table…</option>' + free.map(function (d) { return '<option value="' + d.id + '">' + esc(d.name) + ' (' + seatsLeft(d) + ' free)</option>'; }).join('') + '</select>' : '<span class="muted">No free seats</span>') + '</li>';
      }).join('') + '</ul></div>' : '';
    var tablesPanel = '<div class="panel"><h2>Tables</h2><div class="ph">' + (deskBks.length >= totalSeats && totalSeats ? 'Fully booked. Members can\'t book more seats this day.' : (totalSeats - deskBks.length) + ' seats free') + '</div>' +
      (tables.length ? '<div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px">' + tableCards + '</div>' : '<div class="empty">No tables set up yet.</div>') + unseatedHtml + '</div>';

    var span = (CLOSE_HOUR - OPEN_HOUR) * 60;
    var roomsPanel = rooms.map(function (rm) {
      var list = roomBks.filter(function (b) { return b.desk_id === rm.id; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
      var ticks = '', blocks = '';
      for (var h = OPEN_HOUR; h <= CLOSE_HOUR; h += 2) ticks += '<span style="position:absolute;left:' + ((h - OPEN_HOUR) * 60 / span * 100) + '%;transform:translateX(' + (h === OPEN_HOUR ? '0' : h + 2 > CLOSE_HOUR ? '-100%' : '-50%') + ');font-size:11px;color:var(--muted)">' + String(h).padStart(2, '0') + ':00</span>';
      list.forEach(function (b) {
        var a = Math.max(mins(b.start_time), OPEN_HOUR * 60), z = Math.min(mins(b.end_time), CLOSE_HOUR * 60);
        if (z <= a) return;
        blocks += '<div title="' + esc(hm(b.start_time) + '–' + hm(b.end_time) + ' · ' + bookerName(b)) + '" style="position:absolute;top:0;bottom:0;left:' + ((a - OPEN_HOUR * 60) / span * 100) + '%;width:' + ((z - a) / span * 100) + '%;background:' + (b.status === 'Requested' ? 'var(--wait)' : 'var(--bad)') + ';border-radius:4px;color:#fff;font-size:11px;padding:4px 6px;overflow:hidden;white-space:nowrap;border:1px solid #fff">' + who(b) + '</div>';
      });
      // booked and vacant periods, in order
      var rows = [], cur = OPEN_HOUR * 60;
      list.forEach(function (b) {
        var a = mins(b.start_time), z = mins(b.end_time);
        if (a > cur) rows.push('<li><time>' + hhmm(cur) + '–' + hhmm(a) + '</time><span style="color:var(--ok)">Vacant</span></li>');
        rows.push('<li><time>' + hm(b.start_time) + '–' + hm(b.end_time) + '</time><span>' + who(b) + ' · <span class="ref">' + esc(b.ref) + '</span> ' + F.pill(b.status) + '</span></li>');
        cur = Math.max(cur, z);
      });
      if (cur < CLOSE_HOUR * 60) rows.push('<li><time>' + hhmm(cur) + '–' + hhmm(CLOSE_HOUR * 60) + '</time><span style="color:var(--ok)">Vacant</span></li>');
      return '<div class="panel"><h2>' + esc(rm.name) + '</h2><div class="ph">' + (list.length ? 'Booked ' + list.length + ' time' + (list.length > 1 ? 's' : '') + ' · <span style="color:var(--bad)">■</span> confirmed <span style="color:var(--wait)">■</span> waiting to confirm' : 'Vacant all day') + '</div>' +
        '<div style="position:relative;height:34px;background:#E6EEDD;border-radius:6px;margin:6px 0 4px">' + blocks + '</div>' +
        '<div style="position:relative;height:16px;margin:0 0 14px">' + ticks + '</div>' +
        '<ul class="feed">' + rows.join('') + '</ul></div>';
    }).join('');

    var otherPanel = other.length ? '<div class="panel"><h2>Other bookings</h2>' + F.table(['Ref', 'Member', 'What', 'Status'], other.map(function (b) {
      return '<tr><td class="ref">' + esc(b.ref) + '</td><td>' + who(b) + '</td><td>' + esc(b.space) + '</td><td>' + F.pill(b.status) + '</td></tr>';
    })) + '</div>' : '';

    var manage = '';
    if (isMgr()) {
      manage = '<div class="panel"><h2>Manage tables and rooms</h2><div class="ph">Changes apply to new bookings straight away. Switch something off rather than deleting it, so past bookings keep their name.</div>' +
        F.table(['Type', 'Name', 'Area', 'Seats', 'Room prices (₦)', 'Status', ''], desks.map(function (d) {
          var inp = function (f, w, type, ph) { return '<input class="inline" data-df="' + f + '" data-did="' + d.id + '" value="' + esc(d[f] == null ? '' : d[f]) + '"' + (type ? ' type="' + type + '" min="' + (f === 'seats' || f === 'min_hours' ? 1 : 0) + '"' + (f === 'seats' ? ' max="50"' : '') : '') + (ph ? ' placeholder="' + ph + '" title="' + ph + '"' : '') + ' style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;width:' + w + 'px" />'; };
          var prices = d.kind !== 'room' ? '<span class="muted">—</span>' :
            '<div style="display:grid;grid-template-columns:repeat(2,auto);gap:4px 6px;align-items:center;font-size:12px">' +
              '<span>Hour</span>' + inp('hour_price', 90, 'number', 'Per hour') + '<span>Half day</span>' + inp('half_price', 90, 'number', 'Up to 4 hours') +
              '<span>Full day</span>' + inp('full_price', 90, 'number', 'Up to 8 hours') + '<span>Min hours</span>' + inp('min_hours', 90, 'number', 'Minimum hours') + '</div>';
          return '<tr><td>' + (d.kind === 'room' ? 'Room' : 'Table') + '</td><td>' + inp('name', 140) + '</td><td>' + inp('area', 120) + '</td><td>' + inp('seats', 60, 'number') + '</td><td>' + prices + '</td>' +
            '<td><select class="inline" data-df="active" data-did="' + d.id + '">' + opts([['true', 'Bookable'], ['false', 'Off']], String(d.active)) + '</select></td>' +
            '<td><button class="btn small" data-savedesk="' + d.id + '">Save</button></td></tr>';
        })) +
        '<form class="f" id="deskForm" style="margin-top:16px"><div class="grid2"><div><label for="dkKind">Add a</label><select id="dkKind">' + opts([['table', 'Table'], ['room', 'Room']], 'table') + '</select></div>' +
        '<div><label for="dkName">Name</label><input id="dkName" required maxlength="60" placeholder="e.g. Table 7 or Window bench" /></div></div>' +
        '<div class="grid2"><div><label for="dkArea">Area (optional)</label><input id="dkArea" maxlength="60" placeholder="e.g. By the window" /></div>' +
        '<div><label for="dkSeats">Seats</label><input type="number" id="dkSeats" min="1" max="50" value="2" required /></div></div>' +
        '<div class="grid2" id="dkPrices"><div><label for="dkHour">Price per hour, ₦ (rooms)</label><input type="number" id="dkHour" min="0" placeholder="e.g. 20000" /></div>' +
        '<div><label for="dkMin">Minimum hours (rooms)</label><input type="number" id="dkMin" min="1" value="1" /></div>' +
        '<div><label for="dkHalf">Half day up to 4 h, ₦ (optional)</label><input type="number" id="dkHalf" min="0" /></div>' +
        '<div><label for="dkFull">Full day up to 8 h, ₦ (optional)</label><input type="number" id="dkFull" min="0" /></div></div>' +
        '<div><button class="btn">Add</button></div></form></div>';
    }
    if (isMgr()) {
      var disc = F.must(await q('tier_discounts').select('*')) || [];
      var order = ['Founding 40', 'Resident', 'Signature'];
      disc.sort(function (a, b) { return order.indexOf(a.tier) - order.indexOf(b.tier); });
      manage += '<div class="panel"><h2>Member discounts</h2><div class="ph">Percentage off room bookings (Conference room, Flexible Space…) for each membership tier. Members see it when booking in the Members Portal. Guests pay full price.</div>' +
        (disc.length ? '<form class="f" id="discForm"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px">' + disc.map(function (x) {
          var id = 'disc' + x.tier.replace(/[^A-Za-z0-9]/g, '');
          return '<div><label for="' + id + '">' + esc(x.tier) + '</label><div style="display:flex;align-items:center;gap:6px"><input type="number" min="0" max="100" step="1" data-disc="' + esc(x.tier) + '" id="' + id + '" value="' + x.percent + '" style="width:90px" /><span>% off</span></div></div>';
        }).join('') + '</div><div><button class="btn">Save discounts</button></div></form>' : '<div class="empty">Run the latest database update to set member discounts.</div>') + '</div>';
    }
    return head + stats + tablesPanel + roomsPanel + otherPanel + manage;
  }

  R.requests = async function () {
    var list = F.must(await q('member_requests').select('*, members(name, phone, member_no)').order('status', { ascending: false }).order('created_at', { ascending: false }).limit(150)) || [];
    if (!list.length) return '<div class="panel"><div class="empty">No member requests yet.</div></div>';
    return '<div class="panel"><h2>Member requests</h2><div class="ph">Facilities requests, messages to relationship managers and reward redemptions</div>' + list.map(function (x) {
      var m = x.members || {}, wa = waLink(m.phone);
      return '<div class="item"><header><div><h3>' + esc(x.kind) + ' · ' + esc(m.name || '') + '</h3><div class="meta">' + esc(m.member_no || '') + ' · ' + F.fmtDate(x.created_at) + '</div></div>' + F.pill(x.status) + '</header>' +
        '<p>' + esc(x.body) + '</p><div class="row-actions" style="justify-content:flex-start">' +
        (wa ? '<a class="btn ghost small" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp ' + esc((m.name || '').split(' ')[0]) + '</a>' : '') +
        '<button class="btn small' + (x.status === 'Done' ? ' ghost' : '') + '" data-reqtoggle="' + x.id + '" data-to="' + (x.status === 'Done' ? 'Open' : 'Done') + '">' + (x.status === 'Done' ? 'Reopen' : 'Mark done') + '</button></div></div>';
    }).join('') + '</div>';
  };

  /* Website messages: from the homepage contact form */
  R.messages = async function () {
    var f = S.msgFilter;
    var qq = q('contact_messages').select('*').order('created_at', { ascending: false }).limit(200);
    if (f === 'open') qq = qq.neq('status', 'Done'); else if (f !== 'all') qq = qq.eq('status', f);
    var list = F.must(await qq) || [];
    return '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><div><h2 style="margin:0">Website messages</h2><div class="ph" style="margin:4px 0 0">From the contact form on the homepage. The form also opens WhatsApp for them, so the same message may be in your WhatsApp chats.</div></div>' +
      '<select class="inline" id="msgFilter" aria-label="Show">' + opts([['open', 'New and replied'], ['New', 'New'], ['Replied', 'Replied'], ['Done', 'Done'], ['all', 'All']], f) + '</select></div>' +
      (list.length ? list.map(function (x) {
        var first = String(x.name || '').split(' ')[0];
        var wa = waLink(x.phone, 'Hi ' + first + ', thanks for getting in touch with 4orth Space!');
        return '<div class="item"><header><div><h3>' + esc(x.name) + (x.interest ? ' · <span style="font-weight:400">' + esc(x.interest) + '</span>' : '') + '</h3>' +
          '<div class="meta">' + F.fmtDate(x.created_at) + ' ' + F.fmtTime(x.created_at) + (x.email ? ' · <a href="mailto:' + esc(x.email) + '">' + esc(x.email) + '</a>' : '') + (x.phone ? ' · ' + esc(x.phone) : '') + '</div></div>' +
          '<select class="inline" data-msgstatus="' + x.id + '" aria-label="Status">' + opts(['New', 'Replied', 'Done'], x.status) + '</select></header>' +
          (x.message ? '<p style="white-space:pre-wrap">' + esc(x.message) + '</p>' : '<p class="muted">No message, just the topic above.</p>') +
          (wa ? '<div class="row-actions" style="justify-content:flex-start"><a class="btn ghost small" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp ' + esc(first) + '</a></div>' : '') + '</div>';
      }).join('') : '<div class="empty">No messages here.</div>') + '</div>';
  };

  /* Founding 40 applications: shown inside the Members tab */
  async function applicationsHtml() {
    var f = S.foundingFilter;
    var qq = q('founding_applications').select('*, members(member_no, name, tier)').order('created_at', { ascending: false });
    if (f !== 'all') qq = qq.eq('status', f);
    var r = await Promise.all([qq, sb.rpc('founding_claimed')]);
    var list = F.must(r[0]) || [], claimed = r[1].data || 0;
    return '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><div><h2 style="margin:0">Founding 40 applications</h2><div class="ph" style="margin:4px 0 0">' + claimed + ' of 40 charter seats accepted</div></div>' +
      '<select class="inline" id="f40Filter" aria-label="Show">' + opts([['New', 'New'], ['Accepted', 'Accepted'], ['Waitlist', 'Waitlist'], ['Declined', 'Declined'], ['all', 'All']], f) + '</select></div>' +
      '<div class="prog" style="background:var(--cream-mid);margin-bottom:20px"><i style="width:' + Math.min(100, claimed / 40 * 100) + '%;background:var(--brand)"></i></div>' +
      (list.length ? list.map(function (a) {
        var wa = waLink(a.phone, a.status === 'Accepted' && !a.members
          ? 'Hi ' + a.name.split(' ')[0] + ', great news: you\'re one of the 4orth Founding 40! To claim your key, create your account here using ' + a.email + ': https://www.4orthspace.com/member.html#signup'
          : 'Hi ' + a.name.split(' ')[0] + ', thanks for applying to the 4orth Founding 40!');
        return '<div class="item"><header><div><h3>' + esc(a.name) + '</h3><div class="meta">' + esc(a.work) + ' · applied ' + F.fmtDate(a.created_at) + '</div></div>' +
          '<select class="inline" data-f40status="' + a.id + '" aria-label="Status">' + opts(['New', 'Accepted', 'Waitlist', 'Declined'], a.status) + '</select></header>' +
          '<ul class="feed" style="margin-top:8px">' +
          (a.status === 'Accepted' ? '<li><time>Account</time><span>' + (a.members
            ? '<span style="color:var(--ok)">Joined ✓</span> ' + esc(a.members.member_no) + ' · ' + esc(a.members.tier) + ' <button class="btn ghost small" data-member="' + a.member_id + '" data-jump="1">Open</button>'
            : '<span class="muted">Not signed up yet. We\'ve emailed them an invite: they become a Founding 40 member as soon as they create an account with ' + esc(a.email) + '.</span> <button class="btn ghost small" data-f40invite="' + a.id + '">Email invite again</button>') + '</span></li>' : '') +
          '<li><time>Contact</time><span><a href="mailto:' + esc(a.email) + '">' + esc(a.email) + '</a> · ' + esc(a.phone) + '</span></li>' +
          '<li><time>Coming</time><span>' + esc(a.days) + ' · start: ' + esc(a.start_pref) + '</span></li>' +
          '<li><time>First visit</time><span>' + (a.visit_date ? F.fmtDate(a.visit_date) + ' at ' + esc(a.visit_time) : '—') + '</span></li>' +
          (a.why ? '<li><time>Working on</time><span>' + esc(a.why) + '</span></li>' : '') +
          '<li><time>Agreed</time><span>' + (a.consent ? 'Contact ✓' : '') + (a.media_policy ? ' · Picture &amp; video policy ✓' : '') + '</span></li></ul>' +
          (wa ? '<div class="row-actions" style="justify-content:flex-start"><a class="btn ghost small" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a></div>' : '') +
          '</div>';
      }).join('') : '<div class="empty">No applications here.</div>') +
      '<p class="muted" style="font-size:13px;margin-top:8px">When you accept an application, the applicant is emailed an invite to create their account. As soon as they sign up with the same email they\'re an active Founding 40 member with their F4 number: no second approval needed. Only 40 can be accepted.</p></div>';
  }

  R.members = async function () {
    if (S.memberId) return memberDetail(S.memberId);
    var t0 = F.todayISO(), pre = await Promise.all([
      q('members').select('id, name, member_no').eq('status', 'Active').order('name').limit(2000),
      q('checkins').select('member_id, at').eq('date', t0)
    ]);
    S.barMembers = F.must(pre[0]) || [];
    S.inToday = {}; ((!pre[1].error && pre[1].data) || []).forEach(function (c) { S.inToday[c.member_id] = c.at; });
    var all = F.must(await q('members').select('id, member_no, name, email, phone, tier, space, points, since, status, created_at').order('created_at', { ascending: false }).limit(1000)) || [];
    var waiting = all.filter(function (m) { return m.status === 'Pending'; }), declined = all.filter(function (m) { return m.status === 'Declined'; });
    var list = all.filter(function (m) { return !m.status || m.status === 'Active'; });
    var counts = {};
    list.forEach(function (m) { counts[m.tier] = (counts[m.tier] || 0) + 1; });
    if (S.memberTier !== 'all') list = list.filter(function (m) { return m.tier === S.memberTier; });
    var qs = S.memberQuery.toLowerCase();
    if (qs) list = list.filter(function (m) { return [m.name, m.email, m.member_no, m.phone].join(' ').toLowerCase().indexOf(qs) >= 0; });
    var rows = list.map(function (m) {
      return '<tr><td class="ref">' + esc(m.member_no) + '</td><td><a href="#" data-member="' + m.id + '">' + esc(m.name || '(no name)') + '</a><div class="muted" style="font-size:12px">' + esc(m.email) + '</div></td>' +
        '<td>' + esc(m.tier) + '</td><td>' + esc(m.space) + '</td><td>' + m.points.toLocaleString() + '</td><td>' + F.fmtDate(m.since) + '</td></tr>';
    });
    var total = Object.keys(counts).reduce(function (a, k) { return a + counts[k]; }, 0);
    var tierSel = '<select class="inline" id="memTier" aria-label="Tier">' + opts([['all', 'All tiers (' + total + ')']].concat(['Founding 40', 'Resident', 'Signature'].map(function (t) { return [t, t + ' (' + (counts[t] || 0) + ')']; })), S.memberTier) + '</select>';
    var apps = '<div style="margin-top:20px">' + await applicationsHtml() + '</div>';
    return scannedHtml() + approvalsHtml(waiting, declined) + barSaleHtml() + '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><h2 style="margin:0">Members</h2><div style="display:flex;gap:8px;flex-wrap:wrap">' + tierSel +
      '<input type="search" id="memSearch" class="inline" placeholder="Search name, email, number…" value="' + esc(S.memberQuery) + '" style="padding:8px 12px;border:1px solid var(--border);border-radius:8px;font:inherit;font-size:14px;min-width:220px" /></div></div>' +
      F.table(['No.', 'Name', 'Tier', 'Space', 'Points', 'Since'], rows, 'No members yet.') + '</div>' + apps + await posterPanelHtml();
  };

  /* New sign-ups waiting for approval (approve once the membership fee is paid). */
  function approvalsHtml(waiting, declined) {
    S.signups = {}; waiting.concat(declined).forEach(function (m) { S.signups[m.id] = m; });
    if (!waiting.length && !declined.length) return welcomeHtml();
    var row = function (m) {
      var tierSel = '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><select class="inline" data-aptier="' + m.id + '" aria-label="Membership">' + opts(['Resident', 'Signature', 'Founding 40'], m.tier || 'Resident') + '</select>' +
        '<span data-apfeebox="' + m.id + '" style="display:' + (m.tier === 'Founding 40' ? 'none' : 'contents') + '"><input type="number" class="inline" data-apfee="' + m.id + '" min="0" step="1" placeholder="Fee paid ₦" aria-label="Membership fee paid (₦)" style="width:120px;padding:8px 10px;border:1px solid var(--border);border-radius:8px" />' +
        '<select class="inline" data-apmethod="' + m.id + '" aria-label="Paid by">' + opts(['Transfer', 'POS', 'Cash'], 'Transfer') + '</select></span>' +
        '<span data-apfree="' + m.id + '" class="muted" style="font-size:12px' + (m.tier === 'Founding 40' ? '' : ';display:none') + '">Free · no fee</span></div>';
      return '<tr><td><b>' + esc(m.name || '(no name)') + '</b><div class="muted" style="font-size:12px">' + esc(m.email) + (m.phone ? ' · ' + esc(m.phone) : '') + '</div></td>' +
        '<td>' + F.fmtDate(m.created_at) + (m.tier === 'Founding 40' ? '<div style="font-size:12px;color:var(--ok)">Accepted Founding 40</div>' : '') + '</td>' +
        '<td>' + (isMgr() ? tierSel : esc(m.tier)) + '</td>' +
        '<td style="white-space:nowrap">' + (isMgr() ? '<button class="btn small" data-approve="' + m.id + '">Approve</button>' + (m.status === 'Pending' ? ' <button class="btn ghost small" data-decline="' + m.id + '">Decline</button>' : '') : '<span class="muted" style="font-size:12px">A manager approves</span>') + '</td></tr>';
    };
    return welcomeHtml() + '<div class="panel" style="margin-bottom:20px;border-color:var(--brand)"><h2>New members to approve</h2><div class="ph">People who signed up on the Members Portal. Approve them once they\'ve paid the membership fee (Founding 40 is free): that gives them their member number and full access.</div>' +
      F.table(['Name', 'Signed up', 'Membership & fee paid', ''], waiting.map(row), 'No one waiting.') +
      (declined.length ? '<details style="margin-top:12px"><summary class="muted" style="cursor:pointer;font-size:13px">Declined (' + declined.length + ')</summary>' + F.table(['Name', 'Signed up', 'Membership', ''], declined.map(row), '') + '</details>' : '') + '</div>';
  }

  /* After approving someone: a ready-written WhatsApp welcome for staff to send. */
  function welcomeText(w) {
    var first = String(w.name || '').split(' ')[0] || 'there';
    return 'Hi ' + first + ', welcome to 4orth Space! Your ' + w.tier + ' membership is now active. Your member number is ' + w.no + '.\n\n' +
      'Sign in to the Members Portal to book rooms, check in and collect points: https://4orthspace.com/member.html\n\nSee you soon!';
  }
  function welcomeHtml() {
    var w = S.welcome; if (!w) return '';
    var wa = waLink(w.phone, welcomeText(w));
    return '<div class="panel" style="margin-bottom:20px;border-color:var(--ok)"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><div><h2 style="margin:0">' + esc(w.name || 'New member') + ' is now a member</h2>' +
      '<div class="ph" style="margin:4px 0 0">' + esc(w.tier) + ' · ' + esc(w.no) + (wa ? '. Send them their welcome on WhatsApp: it opens with the message written, you just press send.' : '. There\'s no WhatsApp number on their profile, so let them know another way.') + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' + (wa ? '<a class="btn small" href="' + esc(wa) + '" target="_blank" rel="noopener" data-welcomesent>Send welcome on WhatsApp</a>' : (w.email ? '<a class="btn small" href="mailto:' + esc(w.email) + '?subject=' + encodeURIComponent('Welcome to 4orth Space') + '&body=' + encodeURIComponent(welcomeText(w)) + '">Email welcome</a>' : '')) +
      ' <button class="btn ghost small" data-welcomeclose>Done</button></div></div></div>';
  }

  var POINT_VALUE = 10; // ₦ per point, same as the Members Portal
  function canAfford(pts, rwds) { return (rwds || []).filter(function (w) { return w.cost <= (pts || 0); }); }

  function pointsPanelHtml(m, tx, rwds, owed) {
    var pts = Number(m.points || 0), afford = canAfford(pts, rwds);
    var next = (rwds || []).filter(function (w) { return w.cost > pts; })[0];
    var hist = tx.map(function (x) {
      return '<li><time style="color:' + (x.points > 0 ? 'var(--ok)' : 'var(--muted)') + '">' + (x.points > 0 ? '+' : '') + x.points.toLocaleString() + '</time><span>' + esc(x.note || '') + ' <span class="muted">· ' + F.fmtDate(x.created_at) + '</span></span></li>';
    }).join('') || '<li><span class="muted" style="grid-column:1/-1">No points yet. Members earn 1 point for every ₦100 they pay.</span></li>';
    return '<div class="split" style="margin-top:20px"><div class="panel"><h2>Points &amp; rewards</h2>' +
      '<div style="display:flex;align-items:baseline;gap:10px;margin:6px 0 14px"><span style="font-family:var(--serif);font-size:2rem">' + pts.toLocaleString() + '</span><span class="muted">points · worth ' + F.NGN(pts * POINT_VALUE) + '</span></div>' +
      (owed.length ? '<div style="background:var(--cream);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px"><div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#a86b00">To give them</div>' +
        owed.map(function (o) { return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px"><span>' + esc(String(o.body || '').replace(/^Redeemed:\s*/, '')) + ' <span class="muted" style="font-size:12px">· claimed ' + F.fmtDate(o.created_at) + '</span></span><button class="btn small" data-reqtoggle="' + o.id + '" data-to="Done">Mark given</button></div>'; }).join('') + '</div>' : '') +
      '<div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)">Can redeem now</div>' +
      '<div style="margin-top:6px">' + (afford.length ? afford.map(function (w) { return '<span class="pill" style="margin:0 6px 6px 0;display:inline-block">' + esc(w.name) + ' · ' + w.cost.toLocaleString() + '</span>'; }).join('') : '<span class="muted">Nothing yet</span>') + '</div>' +
      (next ? '<p class="muted" style="font-size:13px;margin-top:8px">' + (next.cost - pts).toLocaleString() + ' more points to ' + esc(next.name) + '.</p>' : '') +
      '<p class="muted" style="font-size:12px;margin-top:10px">Members redeem in their portal. The points come off straight away and the reward shows under "To give them" until you mark it given.</p></div>' +
      '<div class="panel"><h2>Points history</h2><ul class="feed">' + hist + '</ul></div></div>';
  }

  async function memberDetail(id) {
    var r = await Promise.all([
      q('members').select('*').eq('id', id).single(),
      q('bookings').select('*').eq('member_id', id).order('date', { ascending: false }).limit(20),
      q('invoices').select('*').eq('member_id', id).order('date', { ascending: false }),
      q('loyalty_tx').select('*').eq('member_id', id).order('created_at', { ascending: false }).limit(20),
      q('documents').select('*').eq('member_id', id).order('created_at', { ascending: false }),
      q('rewards').select('id, name, cost').eq('active', true).order('cost'),
      q('member_requests').select('id, body, created_at, status').eq('member_id', id).eq('kind', 'Reward').neq('status', 'Done').order('created_at')
    ]);
    var m = F.must(r[0]), bks = F.must(r[1]) || [], invs = F.must(r[2]) || [], tx = F.must(r[3]) || [], docs = F.must(r[4]) || [];
    var rwds = F.must(r[5]) || [], owed = F.must(r[6]) || [];
    var wa = waLink(m.phone);
    var html = '<p style="margin-bottom:14px"><a href="#" data-member="">← All members</a></p>' +
      '<div class="panel"><div class="item" style="border:0;padding:0;margin:0"><header><div><div class="tier" style="font-size:11px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:var(--brand)">' + esc(m.tier) + ' · ' + esc(m.member_no) + '</div>' +
      '<h2 style="margin-top:4px">' + esc(m.name) + '</h2><div class="meta"><a href="mailto:' + esc(m.email) + '">' + esc(m.email) + '</a>' + (m.phone ? ' · ' + esc(m.phone) : '') + (wa ? ' · <a href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a> · <a href="' + esc(waLink(m.phone, welcomeText({ name: m.name, tier: m.tier, no: m.member_no }))) + '" target="_blank" rel="noopener">Send welcome</a>' : '') + '</div></div>' +
      '<div style="text-align:right"><div style="font-family:var(--serif);font-size:1.6rem">' + m.points.toLocaleString() + '</div><div class="muted" style="font-size:12px">points</div></div></header></div>' +
      '<ul class="feed" style="margin-top:12px"><li><time>Space</time><span>' + esc(m.space) + '</span></li><li><time>Manager</time><span>' + esc(m.rep_id ? staffName(m.rep_id) : 'Not assigned') + '</span></li>' +
      '<li><time>Birthday</time><span>' + esc(m.birthday || '—') + '</span></li><li><time>Prefs</time><span>' + esc(m.prefs || '—') + '</span></li><li><time>Since</time><span>' + F.fmtDate(m.since) + '</span></li></ul></div>' +
      pointsPanelHtml(m, tx, rwds, owed);

    if (isMgr()) {
      html += '<div class="' + (isDir() ? 'split' : '') + '"><div class="panel"><h2>Membership</h2><form class="f" id="memEdit" data-id="' + m.id + '">' +
        '<div class="grid2"><div><label for="meTier">Tier</label><select id="meTier">' + opts(TIERS, m.tier) + '</select></div>' +
        '<div><label for="meSpace">Space</label><input id="meSpace" value="' + esc(m.space) + '" maxlength="60" /></div></div>' +
        '<div><label for="meRep">Relationship manager</label><select id="meRep">' + staffOpts(m.rep_id, 'Not assigned') + '</select></div>' +
        '<div><button class="btn">Save</button></div></form></div>' +
        (!isDir() ? '</div>' : '') +
        (!isDir() ? '' : '<div class="panel"><h2>Adjust points</h2><form class="f" id="ptsForm" data-id="' + m.id + '">' +
        '<div class="grid2"><div><label for="ptsAmt">Points (+ or −)</label><input type="number" id="ptsAmt" step="1" required /></div>' +
        '<div><label for="ptsNote">Reason</label><input id="ptsNote" required maxlength="120" placeholder="e.g. Workshop attendance" /></div></div>' +
        '<div><button class="btn">Add to ledger</button></div></form>' +
        '<p class="muted" style="font-size:13px;margin-top:10px">Only the director can add or remove points by hand. The history is under Points &amp; rewards above.</p></div></div>');
    }
    {
      html += '<div class="panel" style="margin-top:20px"><h2>Invoices</h2><form class="f" id="invForm" data-id="' + m.id + '" style="margin-bottom:16px">' +
        '<div class="grid2"><div><label for="invDesc">Description</label><input id="invDesc" required maxlength="160" placeholder="e.g. Dedicated desk, January" /></div>' +
        '<div><label for="invAmt">Amount (₦)</label><input type="number" id="invAmt" min="0" step="1" required /></div></div>' +
        '<div><button class="btn">Create invoice</button></div></form>' +
        F.table(['Invoice', 'Description', 'Date', 'Amount', 'Payment'], invs.map(function (i) {
          return '<tr><td class="ref">' + esc(i.ref) + '</td><td>' + esc(i.description) + '</td><td>' + F.fmtDate(i.date) + '</td><td>' + F.NGN(i.amount) + '</td><td>' + payCell('inv', i) + '</td></tr>';
        }), 'No invoices.') + '</div>';
    }

    html += '<div class="panel"><h2>Documents</h2><div class="ph">Shared privately with this member. They can open them in their portal.</div>' +
      '<form class="f" id="docForm" data-id="' + m.id + '" style="margin-bottom:16px"><div class="grid2">' +
      '<div><label for="docFile">File</label><input type="file" id="docFile" required /></div>' +
      '<div><label for="docKind">Type</label><select id="docKind">' + opts(['Agreement', 'Receipt', 'Welcome pack', 'Document']) + '</select></div></div>' +
      '<div><button class="btn">Upload</button></div></form>' +
      F.table(['Document', 'Type', 'Added', ''], docs.map(function (d) {
        return '<tr><td>' + esc(d.name) + '</td><td>' + esc(d.kind) + '</td><td>' + F.fmtDate(d.created_at) + '</td><td><button class="btn ghost small" data-opendoc="' + esc(d.path) + '">Open</button> <button class="btn ghost small" data-deldoc="' + d.id + '" data-path="' + esc(d.path) + '">Remove</button></td></tr>';
      }), 'No documents.') + '</div>' +
      '<div class="panel"><h2>Recent bookings</h2>' + F.table(['Ref', 'Space', 'Date', 'Status'], bks.map(function (b) {
        return '<tr><td class="ref">' + esc(b.ref) + '</td><td>' + esc(b.space) + '</td><td>' + F.fmtDate(b.date) + '</td><td>' + F.pill(b.status) + '</td></tr>';
      }), 'No bookings.') + '</div>';
    return html;
  }

  /* Self-defence classes: sessions, who's booked and paid, and class discounts. */
  async function classesPanelHtml() {
    var r = await Promise.all([
      q('classes').select('*, class_bookings(id, price, member_id, invoice_id, members(name, member_no), invoices(ref, status))').gte('date', F.todayISO()).eq('cancelled', false).order('date').order('start_time'),
      q('class_discounts').select('tier, percent'),
      q('class_guests').select('id, class_id, name, phone, email, created_at').order('created_at')
    ]);
    if (r[0].error) return '<div class="panel" style="margin-bottom:20px"><h2>Self-defence classes</h2><div class="empty">Run the latest database update to switch on classes.</div></div>';
    var list = r[0].data || [], disc = (!r[1].error && r[1].data) || [], guests = (!r[2].error && r[2].data) || [];
    var gOf = function (id) { return guests.filter(function (g) { return g.class_id === id; }); };
    var waitingG = guests.filter(function (g) { return !g.class_id; });
    var pc = function (t) { var x = disc.find(function (d) { return d.tier === t; }); return x ? Number(x.percent) : 0; };
    var t12 = function (t) { var h = Number(String(t).slice(0, 2)), m = String(t).slice(3, 5); return (h % 12 || 12) + (m !== '00' ? ':' + m : '') + (h < 12 ? 'am' : 'pm'); };
    var gLine = function (g, c) {
      var first = String(g.name).split(' ')[0];
      var msg = c ? 'Hi ' + first + ', this is 4orth Space. You\'re booked for your free self-defence class on ' + F.fmtDate(c.date) + ', ' + t12(c.start_time) + '–' + t12(c.end_time) + '. Wear comfortable clothes and bring water. See you then!'
                  : 'Hi ' + first + ', this is 4orth Space about your free self-defence class. The dates are out! Which of these works for you?';
      var wa = waLink(g.phone, msg);
      return '<span><b>' + esc(g.name) + '</b> <span class="muted">' + esc(g.phone) + (g.email ? ' · ' + esc(g.email) : '') + '</span>' + (wa ? ' · <a href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') + '</span>';
    };
    var upcoming = list.filter(function (c) { return (c.class_bookings || []).length + gOf(c.id).length < c.capacity; });
    var items = list.map(function (c) {
      var bk = c.class_bookings || [], gs = gOf(c.id);
      var who = bk.map(function (b) {
        var paid = b.invoices && b.invoices.status === 'Paid', free = !b.invoice_id;
        return '<li><span><b>' + esc(b.members ? b.members.name : '—') + '</b> <span class="muted">' + esc(b.members ? b.members.member_no || '' : '') + '</span></span><span>' +
          (free ? F.pill('Confirmed') : paid ? F.pill('Paid') : '<span class="pill wait">To pay ' + F.NGN(b.price) + (b.invoices ? ' · ' + esc(b.invoices.ref) : '') + '</span>') +
          ' <button class="icon-x" data-unbookclass="' + b.id + '" title="Remove from class" aria-label="Remove from class">✕</button></span></li>';
      }).join('') + gs.map(function (g) {
        return '<li>' + gLine(g, c) + '<span><span class="pill">Free class</span> <button class="icon-x" data-guestmove="' + g.id + '" data-to="" title="Take off this class (back to waiting)" aria-label="Take off this class">✕</button></span></li>';
      }).join('');
      return '<div class="item"><header><div><h3>' + esc(c.title) + '</h3><div class="meta">' + F.fmtDate(c.date) + ' · ' + t12(c.start_time) + '–' + t12(c.end_time) + ' · <b>' + (bk.length + gs.length) + ' of ' + c.capacity + ' booked</b> · ' + F.NGN(c.price) + '</div></div>' +
        '<button class="btn ghost small" data-cancelsession="' + c.id + '">Cancel class</button></header>' +
        (who ? '<ul class="feed" style="margin-top:6px">' + who + '</ul>' : '<p class="muted" style="font-size:13px">No bookings yet.</p>') + '</div>';
    }).join('');
    var waitHtml = waitingG.length ? '<div class="item" style="border-color:var(--brand)"><header><div><h3>Free class sign-ups waiting for a date (' + waitingG.length + ')</h3><div class="meta">They registered on the website before dates were set. Put each one on a class, then message them.</div></div></header><ul class="feed" style="margin-top:6px">' +
      waitingG.map(function (g) {
        return '<li>' + gLine(g, null) + '<span style="display:flex;gap:6px;align-items:center">' + (upcoming.length ? '<select class="inline" data-guestpick="' + g.id + '" aria-label="Class for ' + esc(g.name) + '"><option value="">Choose class…</option>' + upcoming.map(function (c) { return '<option value="' + c.id + '">' + F.fmtDate(c.date) + ' ' + t12(c.start_time) + '</option>'; }).join('') + '</select>' : '<span class="muted" style="font-size:12px">Add a class first</span>') +
          ' <button class="icon-x" data-guestdel="' + g.id + '" title="Remove sign-up" aria-label="Remove sign-up">✕</button></span></li>';
      }).join('') + '</ul></div>' : '';
    return '<div class="panel" style="margin-bottom:20px"><h2>Self-defence classes</h2><div class="ph">Members book and pay in their portal. Anyone can register on the website for one free class. Mark payments as received in Invoices, as usual. ' +
      'Prices for members: Resident ' + pc('Resident') + '% off · Signature ' + pc('Signature') + '% off · Founding 40 ' + (pc('Founding 40') ? pc('Founding 40') + '% off' : 'full price') + '.</div>' +
      '<details' + (list.length ? '' : ' open') + ' style="margin-bottom:14px"><summary class="btn ghost small" style="display:inline-block;list-style:none;cursor:pointer">+ Add classes</summary><form class="f" id="classForm" style="margin-top:12px"><div class="grid2"><div><label for="clDate">One date</label><input type="date" id="clDate" /><div class="muted" style="font-size:12px;margin-top:4px">Leave empty to add a run of Monday &amp; Thursday classes instead.</div></div><div><label for="clWeeks">Monday &amp; Thursday classes for</label><select id="clWeeks">' + opts([['1', 'The next week'], ['2', 'The next 2 weeks'], ['4', 'The next 4 weeks'], ['8', 'The next 8 weeks']], '4') + '</select></div>' +
      '<div class="grid2"><div><label for="clStart">Starts</label><input type="time" id="clStart" value="18:30" required /></div><div><label for="clEnd">Ends</label><input type="time" id="clEnd" value="19:30" required /></div></div></div>' +
      '<div class="grid2"><div><label for="clPrice">Price per class (₦)</label><input type="number" id="clPrice" min="0" step="500" value="15000" required /></div><div><label for="clCap">Places per class</label><input type="number" id="clCap" min="1" max="50" value="6" required /></div></div>' +
      '<div class="muted" style="font-size:13px">Days that already have a class are skipped.</div><div><button class="btn small">Add classes</button></div></form></details>' +
      (isDir() ? '<details style="margin-bottom:14px"><summary class="muted" style="cursor:pointer;font-size:13px">Class discounts (director)</summary><form class="f" id="classDiscForm" style="margin-top:10px"><div class="grid2">' +
        ['Resident', 'Signature', 'Founding 40'].map(function (t) { return '<div><label>' + t + ' (% off)</label><input type="number" min="0" max="100" step="1" data-cdisc="' + t + '" value="' + pc(t) + '" /></div>'; }).join('') +
        '</div><div><button class="btn small">Save class discounts</button></div></form></details>' : '') +
      waitHtml + (items || '<div class="empty">No upcoming classes. Add some above.</div>') + '</div>';
  }

  R.events = async function () {
    var list = F.must(await q('events').select('*, event_rsvps(member_id, members(name))').gte('date', F.todayISO()).order('date')) || [];
    return await classesPanelHtml() + '<div class="panel"><h2>New member event</h2><form class="f" id="evForm"><div class="grid2">' +
      '<div><label for="evTitle">Title</label><input id="evTitle" required maxlength="100" /></div>' +
      '<div><label for="evDate">Date</label><input type="date" id="evDate" min="' + F.todayISO() + '" required /></div>' +
      '<div><label for="evTime">Time</label><input id="evTime" placeholder="e.g. 7:00 PM" maxlength="30" /></div>' +
      '<div><label for="evCap">Capacity (optional)</label><input type="number" id="evCap" min="1" /></div></div>' +
      '<div><label for="evDesc">Description</label><textarea id="evDesc" rows="2" maxlength="600"></textarea></div>' +
      '<div><button class="btn">Add event</button></div></form></div>' +
      '<div class="panel"><h2>Upcoming events</h2>' + (list.length ? list.map(function (e) {
        var names = (e.event_rsvps || []).map(function (r) { return r.members ? r.members.name : ''; }).filter(Boolean);
        return '<div class="item"><header><div><h3>' + esc(e.title) + '</h3><div class="meta">' + F.fmtDate(e.date) + (e.time ? ' · ' + esc(e.time) : '') + ' · ' + names.length + ' going' + (e.capacity ? ' of ' + e.capacity : '') + '</div></div>' +
          '<button class="btn ghost small" data-delevent="' + e.id + '">Delete</button></header>' +
          (e.description ? '<p>' + esc(e.description) + '</p>' : '') + (names.length ? '<p class="muted" style="font-size:13px">' + esc(names.join(', ')) + '</p>' : '') + '</div>';
      }).join('') : '<div class="empty">No upcoming events.</div>') + '</div>';
  };

  /* New invoice: for a member or a guest; can be prefilled from a guest booking (S.invFrom). */
  function amountFrom(v) { var m = String(v || '').match(/[\d][\d,]*/); return m ? Number(m[0].replace(/,/g, '')) : ''; }
  async function invoiceFormHtml() {
    var b = S.invFrom || null;
    var mem = F.must(await q('members').select('id, name, member_no').eq('status', 'Active').order('name').limit(1000)) || [];
    var who = b ? 'guest' : (S.invWho || 'guest');
    var desc = b ? b.space + ' · ' + F.fmtDate(b.date) + (b.start_time ? ' · ' + hm(b.start_time) + '–' + hm(b.end_time) : '') + ' (' + b.ref + ')' : '';
    return '<div class="panel" style="margin-bottom:20px"><div class="cal-head" style="margin-bottom:4px"><h2 style="margin:0">New invoice</h2><button type="button" class="btn ghost small" data-invnew="">Close</button></div>' +
      '<div class="ph">' + (b ? 'For booking ' + esc(b.ref) + '. Check the details, then create it.' : 'Members see their invoices in their portal. Guests get theirs from the Print / PDF button.') + '</div>' +
      '<form class="f" id="newInvForm"' + (b ? ' data-booking="' + b.id + '"' : '') + '>' +
        '<div class="grid2"><div><label for="niWho">For</label><select id="niWho">' + opts([['guest', 'A guest (non-member)'], ['member', 'A member']], who) + '</select></div>' +
        '<div id="niMemberBox"' + (who === 'member' ? '' : ' hidden') + '><label for="niMember">Member</label><select id="niMember"><option value="">Choose…</option>' +
          mem.map(function (m) { return '<option value="' + m.id + '">' + esc((m.name || '(no name)') + ' · ' + (m.member_no || '')) + '</option>'; }).join('') + '</select></div></div>' +
        '<div id="niGuestBox"' + (who === 'guest' ? '' : ' hidden') + '><div class="grid2"><div><label for="niName">Guest name</label><input id="niName" maxlength="100" autocomplete="off" value="' + esc(b ? b.guest_name : '') + '" /></div>' +
          '<div><label for="niPhone">Phone</label><input id="niPhone" type="tel" maxlength="30" autocomplete="off" value="' + esc(b ? b.guest_phone || '' : '') + '" /></div></div>' +
          '<div class="grid2"><div><label for="niEmail">Email (optional)</label><input id="niEmail" type="email" maxlength="120" autocomplete="off" value="' + esc(b ? b.guest_email || '' : '') + '" /></div><div></div></div></div>' +
        '<div class="grid2"><div><label for="niDesc">Description</label><input id="niDesc" required maxlength="160" value="' + esc(desc) + '" placeholder="e.g. Conference room, half day" /></div>' +
        '<div><label for="niAmt">Amount (₦)</label><input type="number" id="niAmt" min="0" step="1" required value="' + esc(b ? amountFrom(b.value) : '') + '" /></div></div>' +
        '<div><button class="btn">Create invoice</button></div></form></div>';
  }
  function printInvoice(inv) {
    var w = window.open('', '_blank');
    if (!w) { F.toast('Please allow pop-ups to print the invoice.', true); return; }
    var m = inv.members, paid = inv.status === 'Paid';
    var who = m ? esc(m.name) + ' (' + esc(m.member_no) + ')' : esc(inv.guest_name) + [inv.guest_phone, inv.guest_email].filter(Boolean).map(function (x) { return '<br><span class="m">' + esc(x) + '</span>'; }).join('');
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(inv.ref) + ' — 4orth Space</title>' +
      '<style>body{font-family:Inter,system-ui,sans-serif;color:#0E3F47;max-width:560px;margin:48px auto;padding:0 20px}h1{font-family:Georgia,serif;font-weight:400}td{padding:8px 0;border-bottom:1px solid #E9E7E1;vertical-align:top}td:last-child{text-align:right}table{width:100%;border-collapse:collapse;margin:24px 0}.m{color:#8E8A6E;font-size:13px}button{margin-top:20px;padding:10px 18px;border:0;border-radius:8px;background:#0E3F47;color:#fff;cursor:pointer}@media print{button{display:none}}</style></head><body>' +
      '<p class="m">4orth Space · 1397 Walter Ofonagoro Cl, Guzape, Abuja · contact@4orthspace.com</p>' +
      '<h1>' + (paid ? 'Receipt' : 'Invoice') + ' ' + esc(inv.ref) + '</h1>' +
      '<table><tr><td>' + (m ? 'Member' : 'Billed to') + '</td><td>' + who + '</td></tr>' +
      '<tr><td>Description</td><td>' + esc(inv.description) + '</td></tr>' +
      '<tr><td>Date</td><td>' + F.fmtDate(inv.date) + '</td></tr>' +
      '<tr><td>Amount</td><td><b>' + F.NGN(inv.amount) + '</b></td></tr>' +
      '<tr><td>Status</td><td>' + esc(inv.status) + '</td></tr>' +
      (paid ? '<tr><td>Paid</td><td>' + esc([inv.paid_method, inv.paid_at ? F.fmtDate(inv.paid_at) : '', inv.payment_ref ? 'ref ' + inv.payment_ref : ''].filter(Boolean).join(' · ')) + '</td></tr>' : '') + '</table>' +
      (paid ? '' : F.payDetailsHtml(S.payDet, inv.ref, true) || '<p class="m">Pay by bank transfer or POS at the front desk, quoting ' + esc(inv.ref) + '.</p>') +
      '<button onclick="print()">Print or save as PDF</button></body></html>');
    w.document.close();
  }

  /* Bank details members pay into: the director fills them in. */
  function payDetailsPanel() {
    var pd = S.payDet;
    if (!pd) return isDir() ? '<div class="notice-box" style="margin-bottom:20px">Run the latest database update to add your bank transfer details.</div>' : '';
    if (!isDir()) return '';
    var inp = function (id, label, v, ph, max) { return '<div><label for="' + id + '">' + label + '</label><input id="' + id + '" value="' + esc(v || '') + '" placeholder="' + ph + '" maxlength="' + max + '" /></div>'; };
    return '<details class="panel" style="margin-bottom:20px"' + (pd.account_no ? '' : ' open') + '><summary style="cursor:pointer"><h2 style="display:inline">Payment details</h2> <span class="muted" style="font-size:13px">' + (pd.account_no ? '· ' + esc(pd.bank) + ' · ' + esc(pd.account_name) : '· not set up yet') + '</span></summary>' +
      '<div class="ph" style="margin-top:8px">Members see these on their Invoices tab, and they print on every unpaid invoice. Only you can change them.</div>' +
      '<form class="f" id="payDetForm"><div class="grid2">' + inp('pdBank', 'Bank', pd.bank, 'e.g. GTBank', 80) + inp('pdName', 'Account name', pd.account_name, 'e.g. 4orth Space Ltd', 120) + '</div>' +
      '<div class="grid2">' + inp('pdNo', 'Account number', pd.account_no, '10 digits', 30) + inp('pdNote', 'Note (optional)', pd.note, 'e.g. Send proof of payment on WhatsApp', 300) + '</div>' +
      '<div><button class="btn">Save payment details</button></div></form></details>';
  }

  R.invoices = async function () {
    var rr = await Promise.all([q('invoices').select('*, members(name, member_no)').order('date', { ascending: false }).limit(300), q('payment_details').select('*').maybeSingle()]);
    var list = F.must(rr[0]) || [];
    S.invList = list;
    S.payDet = rr[1] && !rr[1].error ? rr[1].data : null;
    var due = list.filter(function (i) { return i.status === 'Due'; }).reduce(function (a, b) { return a + Number(b.amount); }, 0);
    var paid = list.filter(function (i) { return i.status === 'Paid'; }).reduce(function (a, b) { return a + Number(b.amount); }, 0);
    return '<div class="cards" style="margin-bottom:20px"><div class="card"><div class="k">Outstanding</div><div class="v">' + F.NGN(due) + '</div></div>' +
      '<div class="card"><div class="k">Collected</div><div class="v">' + F.NGN(paid) + '</div></div></div>' +
      (S.invNew ? await invoiceFormHtml() : '') +
      payDetailsPanel() +
      '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><h2 style="margin:0">All invoices</h2>' + (S.invNew ? '' : '<button class="btn small" data-invnew="1">+ New invoice</button>') + '</div>' +
      F.table(['Invoice', 'Billed to', 'Description', 'Date', 'Amount', 'Payment', ''], list.map(function (i) {
        var m = i.members;
        var whoCell = m ? '<a href="#" data-member="' + i.member_id + '" data-jump="1">' + esc(m.name || '') + '</a><div class="muted" style="font-size:12px">' + esc(m.member_no || '') + '</div>'
          : esc(i.guest_name || '—') + '<div class="muted" style="font-size:12px">Guest' + (i.guest_phone ? ' · ' + esc(i.guest_phone) : '') + '</div>';
        var wa = !m && waLink(i.guest_phone, 'Hi ' + String(i.guest_name || '').split(' ')[0] + ', this is 4orth Space. Your invoice ' + i.ref + ' for ' + F.NGN(i.amount) + (i.status === 'Paid' ? ' is paid, thank you.' : ' is ready: ' + i.description + '.'));
        return '<tr><td class="ref">' + esc(i.ref) + '</td><td>' + whoCell + '</td><td>' + esc(i.description) + '</td><td>' + F.fmtDate(i.date) + '</td><td>' + F.NGN(i.amount) + '</td>' +
          '<td>' + payCell('inv', i) + '</td><td style="white-space:nowrap"><button class="btn ghost small" data-printinv="' + i.id + '">Print / PDF</button>' +
          (wa ? ' <a class="btn ghost small" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') + '</td></tr>';
      }), 'No invoices yet.') + '</div>';
  };

  R.team = async function () {
    var t = F.todayISO(), since = new Date(Date.now() - 13 * 864e5).toISOString().slice(0, 10);
    var r = await Promise.all([
      q('staff').select('*').order('created_at'),
      q('attendance').select('*').eq('date', t).order('in_at'),
      q('daily_reports').select('*').gte('date', since).order('date', { ascending: false }),
      q('tasks').select('*').neq('status', 'Done').order('due', { nullsFirst: false })
    ]);
    S.staff = F.must(r[0]) || [];
    var att = F.must(r[1]) || [], reps = F.must(r[2]) || [], tasks = F.must(r[3]) || [];
    var pending = S.staff.filter(function (s) { return !s.approved && (isDir() || s.role === 'staff'); });
    var roleChoices = isDir() ? [['staff', 'Staff'], ['manager', 'Manager'], ['director', 'Director'], ['station', 'Clock-in station']] : [['staff', 'Staff']];

    var people = S.staff.map(function (s) {
      var self = s.id === S.me.id;
      var editable = self || isDir() || s.role === 'staff';   // managers can't touch other managers or the director
      var accessLocked = self || !editable;
      var inp = function (f) { return '<input class="inline" data-sf="' + f + '" data-sid="' + s.id + '" value="' + esc(s[f]) + '"' + (editable ? '' : ' disabled') + ' style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;width:130px" />'; };
      return '<tr><td>' + esc(s.name || '—') + (self ? ' <span class="muted">(you)</span>' : '') + '<div class="muted" style="font-size:12px">' + esc(s.email) + '</div></td>' +
        '<td>' + inp('title') + '</td><td>' + inp('dept') + '</td>' +
        '<td>' + (accessLocked || roleChoices.length === 1
          ? roleLabel(s.role) + '<input type="hidden" data-sf="role" data-sid="' + s.id + '" value="' + esc(s.role) + '" />'
          : '<select class="inline" data-sf="role" data-sid="' + s.id + '">' + opts(roleChoices, s.role) + '</select>') + '</td>' +
        '<td>' + (accessLocked
          ? (s.approved ? 'Active' : 'No access') + '<input type="hidden" data-sf="approved" data-sid="' + s.id + '" value="' + s.approved + '" />'
          : '<select class="inline" data-sf="approved" data-sid="' + s.id + '">' + opts([['true', 'Active'], ['false', 'No access']], String(s.approved)) + '</select>') + '</td>' +
        '<td style="white-space:nowrap">' + (editable ? '<button class="btn small" data-savestaff="' + s.id + '">Save</button>' : '<span class="muted" style="font-size:12px">Director only</span>') +
        (s.approved && s.role !== 'station' && s.role !== 'director' && (self || canOversee(s)) ? ' <button class="btn ghost small" data-idcard="' + s.id + '">ID card</button>' : '') +
        (s.approved && s.role !== 'station' && s.role !== 'director' && canOversee(s) ? ' <a href="#" data-newcard="' + s.id + '" style="font-size:12px;color:var(--muted)">Replace card</a>' : '') + '</td></tr>';
    });

    var attRows = S.staff.filter(function (s) { return s.approved && s.role !== 'station' && s.role !== 'director' && (s.id === S.me.id || canOversee(s)); }).map(function (s) {
      var a = att.filter(function (x) { return x.staff_id === s.id; });
      var open = a.find(function (x) { return !x.out_at; });
      var hrs = a.reduce(function (n, x) { return n + Number(x.hours || 0); }, 0);
      return '<li><time>' + esc((s.name || s.email).split(' ')[0]) + '</time><span>' + (open ? F.pill('Confirmed').replace('Confirmed', 'In') + ' since ' + F.fmtTime(open.in_at) : a.length ? 'Out · ' + hrs.toFixed(2) + 'h logged' : '<span class="muted">Not in today</span>') + '</span></li>';
    }).join('');

    var repHtml = reps.length ? reps.map(function (x) {
      return '<div class="item"><header><div><h3>' + esc(staffName(x.staff_id)) + ' · ' + F.fmtDate(x.date) + '</h3></div></header>' +
        '<p><b>Done:</b> ' + esc(x.done) + '</p>' + (x.tomorrow ? '<p><b>Tomorrow:</b> ' + esc(x.tomorrow) + '</p>' : '') + (x.blockers ? '<p><b>Blockers:</b> ' + esc(x.blockers) + '</p>' : '') +
        '<form class="f" data-repnote="' + x.id + '" style="margin-top:10px;flex-direction:row;gap:8px"><input placeholder="Reply / note to ' + esc(staffName(x.staff_id).split(' ')[0]) + '" value="' + esc(x.manager_note) + '" maxlength="500" style="flex:1" /><button class="btn small ghost">Save</button></form></div>';
    }).join('') : '<div class="empty">No reports in the last two weeks.</div>';

    var taskHtml = tasks.length ? F.table(['Task', 'Owner', 'Assigned', 'Due', 'Priority', 'Status', ''], tasks.map(function (k) {
      if (String(S.taskEdit) === String(k.id)) return '<tr><td colspan="7">' + taskEditForm(k) + '</td></tr>';
      return '<tr><td>' + esc(k.title) + '</td><td>' + esc(staffName(k.owner_id)) + '</td><td>' + F.fmtDate(k.created_at) + (k.created_by && k.created_by !== S.me.id ? '<div class="muted" style="font-size:12px">' + (k.created_by === k.owner_id ? 'added themselves' : 'by ' + esc(staffName(k.created_by))) + '</div>' : '') + '</td><td>' + (k.due ? F.fmtDate(k.due) : '—') + '</td><td>' + esc(k.priority) + '</td><td>' + F.pill(k.status) + '</td>' +
        '<td style="white-space:nowrap"><button class="btn ghost small" data-edittask="' + k.id + '">Edit</button> <button class="icon-x" data-deltask="' + k.id + '" title="Delete task" aria-label="Delete task">✕</button></td></tr>';
    })) : '<div class="empty">No open tasks.</div>';

    return (pending.length ? '<div class="notice-box"><b>' + pending.length + ' account' + (pending.length > 1 ? 's' : '') + ' waiting for approval.</b> Set them to Active below.</div>' : '') +
      '<div class="panel"><div class="cal-head" style="flex-wrap:wrap;gap:10px"><h2 style="margin:0">People</h2><button class="btn ghost small" data-idcard="all">Print all ID cards</button></div><div class="ph">To set up the clock-in phone, sign it up as a new staff account, then set its role to <b>Clock-in station</b>' + (isDir() ? '' : ' (ask the director)') + '. ' + (isDir() ? 'Staff sign up on the staff portal, then appear here for you to approve. Only you can appoint managers.' : 'You can approve and look after regular staff. Only the director can appoint or change managers.') + '</div>' + F.table(['Name', 'Title', 'Department', 'Role', 'Access', ''], people) + '</div>' +
      '<div class="split"><div class="panel"><h2>Attendance today</h2><ul class="feed">' + (attRows || '<li><span class="muted">No active staff.</span></li>') + '</ul></div>' +
      '<div class="panel"><h2>Send a notice</h2><form class="f" id="noticeForm"><div><label for="ntTo">To</label><select id="ntTo"><option value="all">' + (isDir() ? 'Everyone' : 'All my staff') + '</option>' + staffOpts(null, null, true) + '</select></div>' +
      '<div><label for="ntMsg">Message</label><textarea id="ntMsg" rows="3" required maxlength="1000"></textarea></div><div><button class="btn">Send notice</button></div></form></div></div>' +
      '<div class="split" style="margin-top:20px"><div class="panel"><h2>Assign a task</h2><form class="f" id="taskForm">' +
      '<div><label for="tkTitle">Task</label><input id="tkTitle" required maxlength="200" /></div>' +
      '<div class="grid2"><div><label for="tkOwner">Owner</label><select id="tkOwner" required>' + staffOpts(null, null, true) + '</select></div>' +
      '<div><label for="tkDue">Due</label><input type="date" id="tkDue" /></div></div>' +
      '<div><label for="tkPri">Priority</label><select id="tkPri">' + opts(['Low', 'Medium', 'High'], 'Medium') + '</select></div>' +
      '<div><button class="btn">Assign</button></div></form></div>' +
      '<div class="panel"><h2>Issue a query</h2><div class="ph">A formal question a team member must reply to</div><form class="f" id="queryForm">' +
      '<div class="grid2"><div><label for="qyTo">To</label><select id="qyTo" required>' + staffOpts(null, null, true) + '</select></div>' +
      '<div><label for="qyDue">Reply by</label><input type="date" id="qyDue" /></div></div>' +
      '<div><label for="qySubj">Subject</label><input id="qySubj" required maxlength="150" /></div>' +
      '<div><label for="qyBody">Details</label><textarea id="qyBody" rows="3" required maxlength="2000"></textarea></div>' +
      '<div><button class="btn">Issue query</button></div></form></div></div>' +
      '<div class="panel" style="margin-top:20px"><h2>Open tasks</h2>' + taskHtml + '</div>' +
      '<div style="margin-top:20px">' + sentQueriesHtml() + '</div>' +
      sentNoticesHtml() +
      '<div class="panel"><h2>Daily reports</h2><div class="ph">Last 14 days' + (isDir() ? ', everyone' : ', your staff') + '</div>' + repHtml + '</div>' +
      (isDir() ? await notifyPanelHtml() : '');
  };

  /* Director: who gets an email when something new comes in. */
  var NOTIFY_KINDS = [['members', 'Member sign-ups'], ['founding', 'Founding 40 applications'], ['messages', 'Website messages'],
    ['classes', 'Free class registrations'], ['bookings', 'Booking requests'], ['requests', 'Member requests & rewards']];
  async function notifyPanelHtml() {
    var r = await q('notify_recipients').select('*').order('created_at');
    if (r.error) return '<div class="panel" id="notifyPanel"><h2>Email notifications</h2><div class="empty">Run the latest database update to switch on email notifications.</div></div>';
    var list = r.data || [];
    var rows = list.map(function (n) {
      return '<tr><td><b>' + esc(n.email) + '</b>' + (n.active ? '' : ' <span class="muted">(paused)</span>') + '</td><td><div style="display:flex;flex-wrap:wrap;gap:6px 14px">' +
        NOTIFY_KINDS.map(function (k) {
          return '<label style="display:flex;gap:6px;align-items:center;font-size:13px;white-space:nowrap"><input type="checkbox" data-nkind="' + k[0] + '" data-nemail="' + esc(n.email) + '"' + (n.kinds.indexOf(k[0]) >= 0 ? ' checked' : '') + ' />' + k[1] + '</label>';
        }).join('') + '</div></td><td style="white-space:nowrap"><button class="btn ghost small" data-ntest="' + esc(n.email) + '">Send test</button> ' +
        '<button class="btn ghost small" data-npause="' + esc(n.email) + '" data-on="' + (n.active ? '0' : '1') + '">' + (n.active ? 'Pause' : 'Resume') + '</button> ' +
        '<button class="icon-x" data-ndel="' + esc(n.email) + '" title="Remove" aria-label="Remove ' + esc(n.email) + '">✕</button></td></tr>';
    });
    return '<div class="panel" id="notifyPanel" style="margin-top:20px"><h2>Email notifications</h2><div class="ph">These addresses get an email the moment something new comes in, so nothing is missed. Tick what each person should get.</div>' +
      F.table(['Email', 'Sends', ''], rows, 'No one yet. Add an email address below.') +
      '<form class="f" id="notifyForm" style="flex-direction:row;gap:8px;flex-wrap:wrap;margin-top:12px"><input type="email" id="nfEmail" required maxlength="200" placeholder="name@4orthspace.com" style="flex:1;min-width:220px" /><button class="btn small">Add email</button></form></div>';
  }
  async function notifyTest(email) {
    F.toast('Sending a test email to ' + email + '…');
    var id = F.must(await sb.rpc('notify_test', { p_email: email }));
    for (var i = 0; i < 8; i++) {
      await new Promise(function (ok) { setTimeout(ok, 1500); });
      var res = F.must(await sb.rpc('notify_result', { p_id: id }));
      if (!res) continue;
      if (res.status >= 200 && res.status < 300) { F.toast('Test email sent to ' + email + '. Check the inbox (and spam, the first time).'); return; }
      var why = ''; try { why = JSON.parse(res.content || '{}').message || ''; } catch (e) { why = res.content || res.error || ''; }
      throw new Error('Resend didn\'t send it' + (why ? ': ' + why : '') + '.');
    }
    F.toast('The test email was sent. Check the inbox in a minute.');
  }

  async function render() {
    var tab = S.tab, panel = $('#tab-' + tab);
    renderHead(); updateBadges();
    if (!panel.innerHTML) panel.innerHTML = '<div class="loading">Loading…</div>';
    try {
      var html = await R[tab]();
      if (S.tab === tab) panel.innerHTML = html;
    } catch (e) {
      panel.innerHTML = '<div class="panel"><div class="err-box">' + esc(F.errMsg(e)) + '</div></div>';
    }
    clearInterval(liveIv);
    if (tab === 'today' && S.shift) liveIv = setInterval(function () { var el = $('#liveDur'); if (el && S.shift) el.textContent = dur(S.shift.in_at); }, 30000);
  }

  async function reloadMine() { await Promise.all([loadMine(), loadDeskCounts()]); }

  /* ── events ──────────────────────────────────────────── */
  async function run(fn, okMsg, rerender) {
    try { await fn(); if (okMsg) F.toast(okMsg); if (rerender !== false) await render(); }
    catch (e) { F.toast(F.errMsg(e), true); }
  }

  function wire() {
    F.wireTabs($('#tabs'), function (t) { S.tab = t; render(); });

    var app = $('#appView');
    app.addEventListener('click', function (e) {
      if (cl.click(e)) return;
      var pl = e.target.closest('[data-plshift],[data-plday]');
      if (pl) { e.preventDefault(); S.planDate = pl.dataset.plday || shiftISO(S.planDate || F.todayISO(), Number(pl.dataset.plshift)); render(); return; }
      var us = e.target.closest('[data-unseat]');
      if (us) return run(async function () { F.must(await q('bookings').update({ desk_id: null }).eq('id', us.dataset.unseat)); }, 'Taken off the table.');
      var sd = e.target.closest('[data-savedesk]');
      if (sd) {
        var did = sd.dataset.savedesk, dv = function (f) { return $('[data-df="' + f + '"][data-did="' + did + '"]').value; };
        return run(async function () {
          if (!dv('name').trim()) throw new Error('Please give it a name.');
          var upd = { name: dv('name').trim(), area: dv('area').trim(), seats: Number(dv('seats')) || 1, active: dv('active') === 'true' };
          if ($('[data-df="hour_price"][data-did="' + did + '"]')) {
            var num = function (f) { var v = dv(f).trim(); return v === '' ? null : Math.max(0, Math.round(Number(v))); };
            upd.hour_price = num('hour_price'); upd.half_price = num('half_price'); upd.full_price = num('full_price'); upd.min_hours = num('min_hours') || 1;
          }
          F.must(await q('desks').update(upd).eq('id', did));
        }, 'Saved.');
      }
      if (e.target.closest('[data-goday]')) { S.bookingView = 'day'; S.planDate = F.todayISO(); F.setTab($('#tabs'), 'bookings'); S.tab = 'bookings'; render(); window.scrollTo(0, 0); return; }
      var tsp = e.target.closest('[data-tsperson]');
      if (tsp) { e.preventDefault(); S.tsPerson = tsp.dataset.tsperson || null; S.tsEdit = null; render(); window.scrollTo(0, 0); return; }
      var tse = e.target.closest('[data-tsedit]');
      if (tse) { S.tsEdit = tse.dataset.tsedit || null; render(); return; }
      var tsd = e.target.closest('[data-tsdel]');
      if (tsd) {
        if (!window.confirm('Remove this shift from the timesheet? This can\'t be undone.')) return;
        return run(async function () { F.must(await q('attendance').delete().eq('id', tsd.dataset.tsdel)); S.tsEdit = null; await loadMine(); }, 'Shift removed.');
      }
      if (e.target.closest('[data-tscsv]')) {
        var rg = tsRange(S.tsPeriod || 'week'), rows = (S.tsRows || []).slice().reverse();
        if (S.tsPerson) rows = rows.filter(function (x) { return x.staff_id === S.tsPerson; });
        else if (!isMgr()) rows = rows.filter(function (x) { return x.staff_id === S.me.id; });
        csvDownload('4orth-timesheet-' + rg.from + '-to-' + rg.to + '.csv', rows); return;
      }
      var fiv = e.target.closest('[data-f40invite]');
      if (fiv) return run(async function () { F.must(await sb.rpc('founding_invite', { p_app: Number(fiv.dataset.f40invite) })); }, 'Invite emailed.', false);
      var gmv = e.target.closest('[data-guestmove]');
      if (gmv) {
        if (!window.confirm('Take this person off the class? They go back to the waiting list.')) return;
        return run(async function () { F.must(await sb.rpc('assign_free_class', { p_guest: Number(gmv.dataset.guestmove), p_class: null })); }, 'Moved back to waiting.');
      }
      var gdl = e.target.closest('[data-guestdel]');
      if (gdl) {
        if (!window.confirm('Remove this free class sign-up? They could then register again with the same number.')) return;
        return run(async function () { F.must(await q('class_guests').delete().eq('id', Number(gdl.dataset.guestdel))); }, 'Sign-up removed.');
      }
      var ubc = e.target.closest('[data-unbookclass]');
      if (ubc) {
        if (!window.confirm('Remove this member from the class? An unpaid invoice is removed too. If they\'ve paid, the invoice stays (a manager can void it if you refund).')) return;
        return run(async function () { F.must(await sb.rpc('cancel_class', { p_booking: Number(ubc.dataset.unbookclass) })); }, 'Removed from the class.');
      }
      var cxs = e.target.closest('[data-cancelsession]');
      if (cxs) {
        if (!window.confirm('Cancel this class? Members booked on it will see it disappear: let them know, and refund anyone who paid.')) return;
        return run(async function () { F.must(await q('classes').update({ cancelled: true }).eq('id', cxs.dataset.cancelsession)); }, 'Class cancelled.');
      }
      var apv = e.target.closest('[data-approve]');
      if (apv) {
        var mid = apv.dataset.approve, tsel = $('[data-aptier="' + mid + '"]'), tier = tsel ? tsel.value : 'Resident';
        var feeEl = $('[data-apfee="' + mid + '"]'), method = ($('[data-apmethod="' + mid + '"]') || {}).value || 'Transfer';
        if (tier === 'Founding 40' && feeEl) feeEl.value = '0';
        if (!feeEl || feeEl.value === '') { F.toast('Enter the membership fee they paid (0 if it was waived).', true); if (feeEl) feeEl.focus(); return; }
        var fee = Math.round(Number(feeEl.value) || 0);
        if (!window.confirm('Approve this person as a ' + tier + ' member?\n\n' + (tier === 'Founding 40' ? 'Founding 40 is free: no fee or invoice.' : fee > 0 ? 'A paid invoice for ' + F.NGN(fee) + ' (' + method + ') will be recorded as their membership fee.' : 'No fee: no invoice will be recorded.') + '\nThey\'ll get their member number straight away.')) return;
        return run(async function () {
          var res = F.must(await sb.rpc('approve_member', { p_id: mid, p_tier: tier, p_amount: fee, p_method: method }));
          var who = (S.signups || {})[mid] || {};
          S.welcome = { name: who.name, phone: who.phone, email: who.email, tier: tier, no: res.member_no };
          F.toast('Approved. Member number ' + res.member_no + (res.ref ? ' · fee receipt ' + res.ref : '') + '.');
          await loadDeskCounts();
        });
      }
      var nt = e.target.closest('[data-ntest]');
      if (nt) return run(function () { return notifyTest(nt.dataset.ntest); }, null, false);
      var np = e.target.closest('[data-npause]');
      if (np) return run(async function () { F.must(await q('notify_recipients').update({ active: np.dataset.on === '1' }).eq('email', np.dataset.npause)); }, np.dataset.on === '1' ? 'Emails resumed.' : 'Emails paused.');
      var nd = e.target.closest('[data-ndel]');
      if (nd) {
        if (!window.confirm('Stop sending notification emails to ' + nd.dataset.ndel + '?')) return;
        return run(async function () { F.must(await q('notify_recipients').delete().eq('email', nd.dataset.ndel)); }, 'Removed.');
      }
      if (e.target.closest('[data-welcomeclose]')) { S.welcome = null; render(); return; }
      var dcl = e.target.closest('[data-decline]');
      if (dcl) {
        if (!window.confirm('Decline this sign-up? They\'ll see that their membership wasn\'t approved. You can still approve them later.')) return;
        return run(async function () { F.must(await sb.rpc('decline_member', { p_id: dcl.dataset.decline })); await loadDeskCounts(); }, 'Sign-up declined.');
      }
      var idc = e.target.closest('[data-idcard]');
      if (idc) { e.preventDefault(); printIdCards(idc.dataset.idcard); return; }
      var nc = e.target.closest('[data-newcard]');
      if (nc) {
        e.preventDefault();
        if (!window.confirm('Replace ' + staffName(nc.dataset.newcard) + '\'s ID card? Their old card stops working straight away, so print the new one.')) return;
        printIdCards(nc.dataset.newcard, true); return;
      }
      if (e.target.closest('[data-scanclear]')) { S.scanned = null; render(); return; }
      if (e.target.closest('[data-scanbar]')) { var ba = $('#barAmt'); if (ba) { ba.scrollIntoView({ block: 'center' }); ba.focus(); } return; }
      if (e.target.closest('[data-newposter]')) {
        if (!window.confirm('Make a new check-in poster? The old poster will stop working, so print and put up the new one.')) return;
        return run(async function () { F.must(await sb.rpc('new_checkin_code')); }, 'New poster ready. Print it and replace the old one.');
      }
      if (e.target.closest('[data-printposter]')) { printPoster(); return; }
      var inn = e.target.closest('[data-invnew]');
      if (inn) { S.invNew = !!inn.dataset.invnew; if (!S.invNew) S.invFrom = null; render(); return; }
      var inf = e.target.closest('[data-invfrom]');
      if (inf) {
        S.invFrom = (S.bkRows || []).find(function (x) { return String(x.id) === inf.dataset.invfrom; }) || null;
        S.invNew = true; S.tab = 'invoices'; F.setTab($('#tabs'), 'invoices'); render(); window.scrollTo(0, 0); return;
      }
      var pri = e.target.closest('[data-printinv]');
      if (pri) { var iv = (S.invList || []).find(function (x) { return String(x.id) === pri.dataset.printinv; }); if (iv) printInvoice(iv); return; }
      var pay = e.target.closest('[data-pay]');
      if (pay) { e.preventDefault(); S.payFor = pay.dataset.pay || null; render().then(function () { var sel = S.payFor && $('[data-payform="' + S.payFor + '"] select'); if (sel) sel.focus(); }); return; }
      var unp = e.target.closest('[data-unpay]');
      if (unp) {
        e.preventDefault();
        if (!window.confirm('Mark this as not paid? The payment details will be removed.')) return;
        var k = unp.dataset.unpay.split(':');
        return run(async function () {
          if (k[0] === 'bk') F.must(await q('bookings').update({ paid: false }).eq('id', k[1]));
          else F.must(await q('invoices').update({ status: 'Due' }).eq('id', k[1]));
        }, 'Marked as not paid.');
      }
      var vd = e.target.closest('[data-void],[data-unvoid]');
      if (vd) {
        e.preventDefault();
        var voiding = !!vd.dataset.void;
        if (voiding && !window.confirm('Void this invoice? It will no longer count as owed.')) return;
        return run(async function () { F.must(await q('invoices').update({ status: voiding ? 'Void' : 'Due' }).eq('id', vd.dataset.void || vd.dataset.unvoid)); }, voiding ? 'Invoice voided.' : 'Invoice restored.');
      }
      var bn = e.target.closest('[data-bknew]');
      if (bn) { S.bkNew = !!bn.dataset.bknew; render().then(function () { if (S.bkNew) { refreshGuestForm(true); var n = $('#gbName'); if (n) n.focus(); } }); return; }
      var bv = e.target.closest('[data-bview]');
      if (bv) { S.bookingView = bv.dataset.bview; render(); return; }
      var mv = e.target.closest('[data-mview]');
      if (mv) { S.memberView = mv.dataset.mview; render(); return; }
      var sf = e.target.closest('[data-sentf]');
      if (sf) { S.sentFilter = sf.dataset.sentf; render(); return; }
      var el = e.target.closest('[data-goto],[data-act],[data-member],[data-reqtoggle],[data-savestaff],[data-deltask],[data-delowntask],[data-edittask],[data-closeq],[data-delevent],[data-opendoc],[data-deldoc]');
      if (!el) return;
      var d = el.dataset;
      if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();

      if (d.goto) { F.setTab($('#tabs'), d.goto); S.tab = d.goto; render(); return; }

      if (d.member !== undefined) {
        S.memberId = d.member || null;
        if (d.jump) { F.setTab($('#tabs'), 'members'); S.tab = 'members'; }
        $('#tab-members').innerHTML = ''; render(); window.scrollTo(0, 0); return;
      }
      if (d.reqtoggle) return run(async function () { F.must(await q('member_requests').update({ status: d.to }).eq('id', d.reqtoggle)); await loadDeskCounts(); });
      if (d.savestaff) {
        var id = d.savestaff, v = function (f) { return $('[data-sf="' + f + '"][data-sid="' + id + '"]').value; };
        return run(async function () {
          F.must(await sb.rpc('manager_update_staff', { p_id: id, p_approved: v('approved') === 'true', p_role: v('role'), p_title: v('title'), p_dept: v('dept') }));
        }, 'Saved.');
      }
      if (d.edittask !== undefined) { S.taskEdit = d.edittask || null; render(); return; }
      if (d.deltask) { if (!confirm('Delete this task?')) return; return run(async function () { F.must(await q('tasks').delete().eq('id', d.deltask)); }, 'Task deleted.'); }
      if (d.delowntask) { if (!confirm('Delete this task?')) return; return run(async function () { F.must(await q('tasks').delete().eq('id', d.delowntask)); await loadMine(); }, 'Task deleted.'); }
      if (d.closeq) return run(async function () { F.must(await q('queries').update({ status: 'Closed' }).eq('id', d.closeq)); await loadMine(); }, 'Query closed.');
      if (d.delevent) { if (!confirm('Delete this event? Members who RSVP\'d will no longer see it.')) return; return run(async function () { F.must(await q('events').delete().eq('id', d.delevent)); }, 'Event deleted.'); }
      if (d.opendoc) return run(async function () { var u = F.must(await sb.storage.from('member-docs').createSignedUrl(d.opendoc, 120)); window.open(u.signedUrl, '_blank', 'noopener'); }, null, false);
      if (d.deldoc) {
        if (!confirm('Remove this document? The member will no longer be able to open it.')) return;
        return run(async function () {
          F.must(await sb.storage.from('member-docs').remove([d.path]));
          F.must(await q('documents').delete().eq('id', d.deldoc));
        }, 'Document removed.');
      }
    });

    app.addEventListener('change', function (e) {
      if (cl.change(e)) return;
      var el = e.target, d = el.dataset;
      if (d.nkind) {
        var boxes = document.querySelectorAll('[data-nemail="' + CSS.escape(d.nemail) + '"]');
        var kinds = Array.prototype.filter.call(boxes, function (b) { return b.checked; }).map(function (b) { return b.dataset.nkind; });
        return run(async function () { F.must(await q('notify_recipients').update({ kinds: kinds }).eq('email', d.nemail)); }, 'Saved.', false);
      }
      if (d.guestpick && el.value) return run(async function () {
        F.must(await sb.rpc('assign_free_class', { p_guest: Number(d.guestpick), p_class: Number(el.value) }));
      }, 'Added to the class. Use the WhatsApp link to let them know.');
      if (d.taskstatus) return run(async function () {
        F.must(await q('tasks').update({ status: el.value }).eq('id', d.taskstatus));
        var k = S.myTasks.find(function (x) { return String(x.id) === d.taskstatus; }); if (k) k.status = el.value;
        updateBadges();
      }, 'Task updated.', false);
      if (d.bkstatus) return run(async function () { F.must(await q('bookings').update({ status: el.value }).eq('id', d.bkstatus)); await loadDeskCounts(); updateBadges(); }, 'Booking ' + el.value.toLowerCase() + '.', false);
      if (d.f40status) return run(async function () { F.must(await q('founding_applications').update({ status: el.value }).eq('id', d.f40status)); await loadDeskCounts(); }, el.value === 'Accepted' ? 'Accepted. They\'ve been emailed an invite to create their account.' : 'Application ' + el.value.toLowerCase() + '.');
      if (d.invstatus) return run(async function () { F.must(await q('invoices').update({ status: el.value }).eq('id', d.invstatus)); }, 'Invoice marked ' + el.value.toLowerCase() + '.', S.tab === 'invoices');
      if (el.id === 'bkFilter') { S.bookingFilter = el.value; render(); }
      if (el.dataset.aptier) {
        var free = el.value === 'Founding 40', fb = $('[data-apfeebox="' + el.dataset.aptier + '"]'), fr = $('[data-apfree="' + el.dataset.aptier + '"]');
        if (fb) fb.style.display = free ? 'none' : 'contents'; if (fr) fr.style.display = free ? '' : 'none';
        return;
      }
      if (el.id === 'barMember') { var bm = barFindMember(el.value); if (bm) el.value = bm.member_no + ' · ' + bm.name; }
      if (el.id === 'niWho') { S.invWho = el.value; $('#niMemberBox').hidden = el.value !== 'member'; $('#niGuestBox').hidden = el.value !== 'guest'; return; }
      if (['gbSpace', 'gbDate', 'gbStart', 'gbEnd'].indexOf(el.id) >= 0) { refreshGuestForm(el.id !== 'gbDate'); return; }
      if (el.id === 'plDate' && el.value) { S.planDate = el.value; render(); return; }
      if (d.seatbk && el.value) return run(async function () { F.must(await q('bookings').update({ desk_id: Number(el.value) }).eq('id', d.seatbk)); }, 'Seated.');
      if (el.id === 'f40Filter') { S.foundingFilter = el.value; render(); }
      if (el.id === 'msgFilter') { S.msgFilter = el.value; render(); }
      if (d.msgstatus) return run(async function () { F.must(await q('contact_messages').update({ status: el.value }).eq('id', d.msgstatus)); await loadDeskCounts(); updateBadges(); }, 'Marked ' + el.value.toLowerCase());
      if (el.id === 'memTier') { S.memberTier = el.value; render(); }
      if (el.id === 'tsPeriod') { S.tsPeriod = el.value; S.tsEdit = null; render(); }
    });

    var searchT;
    app.addEventListener('input', function (e) {
      if (e.target.id === 'barAmt' || e.target.id === 'barMember') {
        var amt = Number($('#barAmt').value) || 0, who = barFindMember($('#barMember').value), pts = Math.floor(amt / 100);
        $('#barPts').textContent = amt ? (who ? who.name + ' earns ' : 'Earns ') + pts + ' point' + (pts === 1 ? '' : 's') + '.' : '';
        return;
      }
      if (e.target.id !== 'memSearch') return;
      S.memberQuery = e.target.value;
      clearTimeout(searchT);
      searchT = setTimeout(async function () {
        await render();
        var s = $('#memSearch'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
      }, 300);
    });

    app.addEventListener('submit', function (e) {
      e.preventDefault();
      if (cl.submit(e.target)) return;
      var f = e.target, d = f.dataset, btn = $('button:not([type=button])', f);
      var val = function (id) { return $('#' + id).value.trim(); };
      F.setBusy(btn, true, 'Saving…');
      var p;

      if (f.id === 'tsForm') p = run(async function () {
        var date = val('tsDate'), tin = val('tsIn'), tout = val('tsOut');
        var inAt = new Date(date + 'T' + tin), outAt = null;
        if (tout) { outAt = new Date(date + 'T' + tout); if (outAt <= inAt) outAt.setDate(outAt.getDate() + 1); }
        if (inAt > new Date() || (outAt && outAt > new Date())) throw new Error('That time is in the future.');
        var row = { date: date, in_at: inAt.toISOString(), out_at: outAt ? outAt.toISOString() : null, note: val('tsNote') || null, edited_by: S.me.id, edited_at: new Date().toISOString() };
        if (d.id) F.must(await q('attendance').update(row).eq('id', d.id));
        else { row.staff_id = d.staff; F.must(await q('attendance').insert(row)); }
        S.tsEdit = null;
        await loadMine();
      }, d.id ? 'Shift corrected.' : 'Shift added.');

      else if (f.id === 'reportForm') p = run(async function () {
        var row = { staff_id: S.me.id, date: F.todayISO(), done: val('rDone'), tomorrow: val('rTomorrow'), blockers: val('rBlockers'), updated_at: new Date().toISOString() };
        if (S.report) F.must(await q('daily_reports').update({ done: row.done, tomorrow: row.tomorrow, blockers: row.blockers, updated_at: row.updated_at }).eq('id', S.report.id));
        else F.must(await q('daily_reports').insert(row));
        await loadMine();
      }, 'Report saved. Thank you!');

      else if (d.qreply) p = run(async function () {
        var body = $('textarea', f).value.trim();
        F.must(await q('query_replies').insert({ query_id: Number(d.qreply), by_id: S.me.id, body: body }));
        if (!d.mgr) F.must(await q('queries').update({ status: 'Replied' }).eq('id', d.qreply));
        await loadMine();
      }, 'Reply sent.');

      else if (d.repnote) p = run(async function () {
        F.must(await q('daily_reports').update({ manager_note: $('input', f).value.trim() }).eq('id', d.repnote));
      }, 'Note saved.', false);

      else if (f.id === 'memEdit') p = run(async function () {
        F.must(await sb.rpc('manager_update_member', { p_id: d.id, p_tier: val('meTier'), p_space: val('meSpace') || 'Hot desk', p_rep: val('meRep') || null }));
      }, 'Member updated.');

      else if (f.id === 'ptsForm') p = run(async function () {
        var n = parseInt(val('ptsAmt'), 10);
        if (!n) throw new Error('Enter a number of points other than 0.');
        F.must(await q('loyalty_tx').insert({ member_id: d.id, points: n, note: val('ptsNote'), by_staff: S.me.id }));
      }, 'Points updated.');

      else if (f.id === 'classForm') p = run(async function () {
        var weeks = Number(val('clWeeks')) || 4, st = val('clStart'), en = val('clEnd');
        if (!st || !en || en <= st) throw new Error('The class must end after it starts.');
        var t0 = F.todayISO(), d = new Date(t0 + 'T12:00:00'), dates = [];
        var iso = function (x) { return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
        var one = val('clDate');
        if (one) { if (one < t0) throw new Error('Pick a date from today onwards.'); dates.push(one); }
        else for (var i = 0; i < weeks * 7; i++) { var wd = d.getDay(); if (wd === 1 || wd === 4) dates.push(iso(d)); d.setDate(d.getDate() + 1); }
        var have = F.must(await q('classes').select('date').gte('date', t0).eq('cancelled', false)) || [];
        var taken = {}; have.forEach(function (x) { taken[x.date] = 1; });
        var rows = dates.filter(function (x) { return !taken[x]; }).map(function (x) { return { date: x, start_time: st, end_time: en, price: Number(val('clPrice')) || 0, capacity: Number(val('clCap')) || 6 }; });
        if (!rows.length) { F.toast('Those classes are already on the schedule.'); return; }
        F.must(await q('classes').insert(rows));
        F.toast('Added ' + rows.length + ' class' + (rows.length === 1 ? '' : 'es') + '.');
      });

      else if (f.id === 'notifyForm') p = run(async function () {
        var em = val('nfEmail').toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new Error('Please enter a valid email address.');
        F.must(await q('notify_recipients').insert({ email: em }));
      }, 'Added. Use "Send test" to check it arrives.');

      else if (f.id === 'classDiscForm') p = run(async function () {
        var ins = document.querySelectorAll('[data-cdisc]');
        for (var i = 0; i < ins.length; i++) {
          var v = Number(ins[i].value);
          if (!(v >= 0 && v <= 100)) throw new Error('Discounts must be between 0 and 100%.');
          F.must(await q('class_discounts').update({ percent: v }).eq('tier', ins[i].dataset.cdisc));
        }
      }, 'Class discounts saved.');

      else if (f.id === 'barForm') p = run(async function () {
        var who = barFindMember(val('barMember'));
        if (!who) throw new Error('Please choose a member from the list, or type their member number (e.g. 4S-1001).');
        var amt = Math.round(Number(val('barAmt')) || 0);
        if (amt < 100) throw new Error('Please enter the amount paid.');
        F.must(await q('invoices').insert({ member_id: who.id, description: 'Bar' + (val('barNote') ? ': ' + val('barNote') : ''), amount: amt,
          status: 'Paid', paid_method: val('barMethod'), paid_by: S.me.id }));
        F.toast('Recorded ' + F.NGN(amt) + ' for ' + who.name + ' · +' + Math.floor(amt / 100) + ' points.');
        S.scanned = null;
      });

      else if (f.id === 'newInvForm') p = run(async function () {
        var ins = { description: val('niDesc'), amount: Number(val('niAmt')) };
        if (val('niWho') === 'member') {
          if (!val('niMember')) throw new Error('Please choose the member.');
          ins.member_id = val('niMember');
        } else {
          if (!val('niName')) throw new Error('Please enter the guest\'s name.');
          ins.guest_name = val('niName'); ins.guest_phone = val('niPhone') || null; ins.guest_email = val('niEmail') || null;
        }
        if (d.booking) ins.booking_id = Number(d.booking);
        var row = F.must(await q('invoices').insert(ins).select('ref').single());
        S.invNew = false; S.invFrom = null;
        F.toast('Invoice ' + row.ref + ' created.' + (ins.member_id ? ' The member can see it in their portal.' : ' Use Print / PDF to send it to the guest.'));
      });

      else if (f.id === 'invForm') p = run(async function () {
        F.must(await q('invoices').insert({ member_id: d.id, description: val('invDesc'), amount: Number(val('invAmt')) }));
      }, 'Invoice created. The member can see it in their portal.');

      else if (f.id === 'docForm') p = run(async function () {
        var file = $('#docFile').files[0];
        if (!file) throw new Error('Choose a file first.');
        if (file.size > 20 * 1024 * 1024) throw new Error('That file is over 20 MB.');
        var safe = file.name.replace(/[^\w.\- ]+/g, '_');
        var path = d.id + '/' + Date.now() + '-' + safe;
        F.must(await sb.storage.from('member-docs').upload(path, file, { contentType: file.type || 'application/octet-stream' }));
        F.must(await q('documents').insert({ member_id: d.id, name: file.name, kind: val('docKind'), path: path }));
      }, 'Uploaded. The member can open it in their portal.');

      else if (f.id === 'evForm') p = run(async function () {
        var cap = parseInt(val('evCap'), 10);
        F.must(await q('events').insert({ title: val('evTitle'), date: val('evDate'), time: val('evTime'), description: val('evDesc'), capacity: cap > 0 ? cap : null }));
      }, 'Event added. Members can RSVP in their portal.');

      else if (f.id === 'noticeForm') p = run(async function () {
        var to = val('ntTo'), msg = val('ntMsg');
        var ids = to === 'all' ? S.staff.filter(canOversee).map(function (s) { return s.id; }) : [to];
        if (!ids.length) throw new Error('There\'s no one on your team to send to yet.');
        F.must(await q('notices').insert(ids.map(function (id) { return { staff_id: id, by_id: S.me.id, message: msg }; })));
        await loadMine();
      }, 'Notice sent.');

      else if (f.id === 'deskForm') p = run(async function () {
        var room = val('dkKind') === 'room', n = function (id) { var v = val(id); return v === '' ? null : Math.max(0, Math.round(Number(v))); };
        F.must(await q('desks').insert({ kind: val('dkKind'), name: val('dkName'), area: val('dkArea') || '', seats: Number(val('dkSeats')) || 1, sort: Date.now() % 100000,
          hour_price: room ? n('dkHour') : null, half_price: room ? n('dkHalf') : null, full_price: room ? n('dkFull') : null, min_hours: room ? (n('dkMin') || 1) : 1 }));
      }, 'Added.');

      else if (d.payform) p = run(async function () {
        var k = d.payform.split(':'), pay = { paid_method: f.elements.method.value, payment_ref: f.elements.ref.value.trim() || null, paid_by: S.me.id };
        if (k[0] === 'bk') F.must(await q('bookings').update(Object.assign({ paid: true }, pay)).eq('id', k[1]));
        else F.must(await q('invoices').update(Object.assign({ status: 'Paid' }, pay)).eq('id', k[1]));
        S.payFor = null;
      }, 'Payment recorded.');

      else if (f.id === 'discForm') p = run(async function () {
        var ins = f.querySelectorAll('[data-disc]');
        for (var i = 0; i < ins.length; i++) {
          var pc = Math.min(100, Math.max(0, Math.round(Number(ins[i].value) || 0)));
          F.must(await q('tier_discounts').update({ percent: pc }).eq('tier', ins[i].dataset.disc));
        }
      }, 'Member discounts saved.');

      else if (f.id === 'guestBkForm') p = run(async function () {
        var sp = val('gbSpace'), venue = sp === 'venue', rm = venue ? null : S.gbRooms.find(function (r) { return 'r' + r.id === sp; });
        var ins = { space: venue ? 'Whole venue (full day)' : rm.name, date: val('gbDate'), value: val('gbValue'), status: val('gbStatus'), note: val('gbNote'),
          guest_name: val('gbName'), guest_phone: val('gbPhone'), guest_email: val('gbEmail') || null, booked_by: S.me.id };
        if (!venue) { ins.desk_id = rm.id; ins.start_time = val('gbStart'); ins.end_time = val('gbEnd'); }
        var row = F.must(await q('bookings').insert(ins).select('ref').single());
        S.bkNew = false; await loadDeskCounts(); updateBadges();
        F.toast('Booking ' + row.ref + ' added for ' + ins.guest_name + '.');
      });

      else if (f.id === 'taskEditForm') p = run(async function () {
        F.must(await q('tasks').update({ title: val('teTitle'), due: val('teDue') || null, priority: val('tePri') }).eq('id', f.dataset.task));
        S.taskEdit = null;
        await loadMine();
      }, 'Task updated.');

      else if (f.id === 'selfTaskForm') p = run(async function () {
        F.must(await q('tasks').insert({ title: val('stTitle'), owner_id: S.me.id, created_by: S.me.id, due: val('stDue') || null, priority: val('stPri') }));
        await loadMine();
      }, 'Task added.');

      else if (f.id === 'taskForm') p = run(async function () {
        F.must(await q('tasks').insert({ title: val('tkTitle'), owner_id: val('tkOwner'), due: val('tkDue') || null, priority: val('tkPri'), created_by: S.me.id }));
        await loadMine();
      }, 'Task assigned.');

      else if (f.id === 'payDetForm') p = run(async function () {
        var no = val('pdNo').replace(/\s+/g, '');
        if (no && !/^[0-9]{6,20}$/.test(no)) throw new Error('The account number should be digits only.');
        F.must(await q('payment_details').update({ bank: val('pdBank'), account_name: val('pdName'), account_no: no, note: val('pdNote'), updated_at: new Date().toISOString(), updated_by: S.me.id }).eq('id', 1));
      }, 'Payment details saved. Members can see them now.');

      else if (f.id === 'queryForm') p = run(async function () {
        F.must(await q('queries').insert({ staff_id: val('qyTo'), issued_by: S.me.id, subject: val('qySubj'), body: val('qyBody'), deadline: val('qyDue') || null }));
        await loadMine();
      }, 'Query issued.');

      Promise.resolve(p).finally(function () { if (document.body.contains(btn)) F.setBusy(btn, false); });
    });
  }

  /* ── boot ────────────────────────────────────────────── */
  var wired = false;
  F.initAuth({
    portal: 'staff',
    onSignedIn: async function (user) {
      $('#signOut').hidden = false;
      try {
        S.me = F.must(await q('staff').select('*').eq('id', user.id).maybeSingle());
      } catch (e) { F.toast(F.errMsg(e), true); return; }
      if (!S.me || !S.me.approved) {
        if (!S.me) {
          $('#pendingTitle').textContent = 'No staff profile';
          $('#pendingText').innerHTML = 'This account isn\'t a staff account. Members can sign in on the <a href="member.html">member portal</a>.';
        }
        $('#pendingView').hidden = false;
        return;
      }
      $('#whoami').textContent = S.me.name || S.me.email;
      if (S.me.role === 'station') { startStation(); return; }
      try {
        S.staff = F.must(await q('staff').select('*').order('name')) || [];
        await reloadMine();
      } catch (e) { F.toast(F.errMsg(e), true); return; }
      $$('#tabs .mgr').forEach(function (b) { b.hidden = !isMgr(); });
      $$('#tabs .dir').forEach(function (b) { b.hidden = !isDir(); });
      if (!wired) { wire(); wired = true; }
      $('#appView').hidden = false;
      await render();
      handleScan().catch(function (e) { F.toast(F.errMsg(e), true); });
    },
    onSignedOut: function () {
      $('#appView').hidden = true; $('#pendingView').hidden = true; $('#stationView').hidden = true; $('#signOut').hidden = true; $('#whoami').textContent = '';
      clearInterval(liveIv); cl.reset();
      $$('.tab-panel').forEach(function (p) { p.innerHTML = ''; });
      S = { tab: 'today', staff: [], memberId: null, bookingFilter: 'upcoming', foundingFilter: 'New', msgFilter: 'open', memberQuery: '', memberView: 'members', memberTier: 'all' };
      F.setTab($('#tabs'), 'today');
    }
  });
  $('#signOut').addEventListener('click', function () { F.signOut(); });
  $('#pendingOut').addEventListener('click', function () { F.signOut(); });
})();
