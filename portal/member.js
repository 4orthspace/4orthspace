/* 4orth Space — member portal */
(function () {
  'use strict';
  var F = window.Forth, $ = F.$, $$ = F.$$, esc = F.esc, sb = F.sb;

  var POINT_VALUE = 10; // ₦ per point
  var LEVELS = [['Bronze', 0], ['Silver', 5000], ['Gold', 20000]]; // points levels (not membership tiers)
  // What members can book. Rooms (Conference room, Flexible Space…) come from the
  // database with their prices, so managers can change them in the staff portal.
  // [label, price text, kind, roomId]  kind: 'table' = a seat at a work table, 'room' = by the hour
  function bookable() {
    return [
      ['Hot desk', 'included with membership', 'table']
    ].concat(S.me && S.me.tier === 'Signature' ? [['Dedicated desk', 'included with Signature', 'table']] : []).concat((S.rooms || []).map(function (rm) {
      return [rm.name, rm.hour_price ? 'from ' + F.NGN(memberPrice(rm, 1)) + ' / hour' + (S.discount ? ', ' + S.discount + '% member discount' : '') + (rm.min_hours > 1 ? ', ' + rm.min_hours + ' hours minimum' : '') : 'price on request', 'room', rm.id];
    })).concat([['Whole venue (full day)', 'price on request', null]]);
  }
  // Members always get the cheapest combination: hourly, half day (up to 4 h), full day (up to 8 h).
  function roomPrice(rm, h) {
    var hr = rm.hour_price || 0, half = rm.half_price, full = rm.full_price;
    if (h > 8 && full) return full + roomPrice(rm, h - 8);
    var best = h * hr;
    if (half) best = h <= 4 ? Math.min(best, half) : Math.min(best, half + (h - 4) * hr);
    if (full && h <= 8) best = Math.min(best, full);
    return best;
  }
  // Room price after the member's tier discount, rounded to the nearest ₦100.
  function memberPrice(rm, h) { var p = roomPrice(rm, h); return S.discount ? Math.round(p * (1 - S.discount / 100) / 100) * 100 : p; }
  // Included meeting room hours each month (homepage promise), Conference room only.
  var INCLUDED_HOURS = { Resident: 2, Signature: 4 };
  function isMeetingRoom(rm) { return /^conference/i.test((rm && rm.name) || ''); }
  function freeHoursLeft(iso) {
    var allow = INCLUDED_HOURS[S.me && S.me.tier] || 0; if (!allow) return 0;
    var ym = String(iso || F.todayISO()).slice(0, 7);
    var used = (S.bookings || []).filter(function (b) { return String(b.date).slice(0, 7) === ym && ['Requested', 'Confirmed', 'Completed'].indexOf(b.status) >= 0; })
      .reduce(function (a, b) { return a + Number(b.free_hours || 0); }, 0);
    return Math.max(0, allow - used);
  }
  // Price for a room booking after any free included hours.
  function bookingPrice(rm, h, iso) {
    var free = isMeetingRoom(rm) ? Math.min(h, freeHoursLeft(iso)) : 0;
    return { free: free, paid: h - free, amount: h - free > 0 ? memberPrice(rm, h - free) : 0 };
  }
  function monthName(iso) { return new Date(String(iso || F.todayISO()).slice(0, 7) + '-01T12:00').toLocaleDateString('en-GB', { month: 'long' }); }
  function discountNote() { return S.discount ? ' (' + S.discount + '% member discount)' : ''; }
  function roomLabel(rm, h) { return h === 4 && rm.half_price ? 'Half day' : h === 8 && rm.full_price ? 'Full day' : ''; }
  var OPEN_HOUR = 9, CLOSE_HOUR = 21; // set per date from F.hoursFor (Sundays are shorter)

  var S = { tab: 'overview' }; // state: me, tools, bookings, invoices, tx, rewards, events, rsvps, docs, rep
  var timer = { remain: 1500, iv: null };
  var calYM = null;

  /* ── loading ─────────────────────────────────────────── */
  async function loadAll(uid) {
    var r = await Promise.all([
      sb.from('members').select('*').eq('id', uid).maybeSingle(),
      sb.from('member_tools').select('*').eq('member_id', uid).maybeSingle(),
      sb.from('bookings').select('*, desks(name)').eq('member_id', uid).order('date', { ascending: false }),
      sb.from('invoices').select('*').eq('member_id', uid).order('date', { ascending: false }),
      sb.from('loyalty_tx').select('*').eq('member_id', uid).order('created_at', { ascending: false }).limit(50),
      sb.from('rewards').select('*').eq('active', true).order('cost'),
      sb.from('events').select('*').gte('date', F.todayISO()).order('date'),
      sb.from('event_rsvps').select('event_id, member_id'),
      sb.from('documents').select('*').eq('member_id', uid).order('created_at', { ascending: false }),
      sb.rpc('my_rep_name'),
      sb.from('desks').select('id, name, hour_price, half_price, full_price, min_hours').eq('kind', 'room').eq('active', true).order('sort').order('id'),
      sb.from('tier_discounts').select('tier, percent'),
      sb.from('checkins').select('at').eq('member_id', uid).order('at', { ascending: false }).limit(1),
      sb.from('payment_details').select('bank, account_name, account_no, note').maybeSingle(),
      sb.rpc('class_schedule')
    ]);
    S.classes = r[14] && !r[14].error ? (r[14].data || []) : [];
    S.payDet = r[13] && !r[13].error ? r[13].data : null;
    S.me = F.must(r[0]);
    S.tools = F.must(r[1]) || { member_id: uid, todos: [], notes: '', cal_notes: {}, cal_events: [], daily: {} };
    if (!S.tools.daily) S.tools.daily = {};
    S.bookings = F.must(r[2]) || [];
    S.rooms = F.must(r[10]) || [];
    // The member's room discount for their tier (0 if none, or if the table isn't set up yet).
    var disc = (r[11] && !r[11].error && r[11].data || []).find(function (x) { return S.me && x.tier === S.me.tier; });
    S.discount = disc ? Number(disc.percent) || 0 : 0;
    var lastIn = r[12] && !r[12].error && (r[12].data || [])[0];
    S.checkedInAt = lastIn && new Date(lastIn.at).toDateString() === new Date().toDateString() ? lastIn.at : null;
    S.invoices = F.must(r[3]) || [];
    S.tx = F.must(r[4]) || [];
    S.rewards = F.must(r[5]) || [];
    S.events = F.must(r[6]) || [];
    S.rsvps = F.must(r[7]) || [];
    S.docs = F.must(r[8]) || [];
    S.rep = r[9].error ? null : r[9].data;
  }

  async function reloadClasses() {
    var r = await Promise.all([sb.rpc('class_schedule'), sb.from('invoices').select('*').eq('member_id', S.me.id).order('date', { ascending: false })]);
    S.classes = F.must(r[0]) || []; S.invoices = F.must(r[1]) || [];
    render();
  }

  async function refreshMe() {
    S.me = F.must(await sb.from('members').select('*').eq('id', S.me.id).single());
  }

  async function saveTools() {
    var keep = Object.keys(S.tools.daily || {}).sort().slice(-183), pruned = {};
    keep.forEach(function (k) { if ((S.tools.daily[k] || []).length) pruned[k] = S.tools.daily[k]; });
    S.tools.daily = pruned;
    S.tools.updated_at = new Date().toISOString();
    F.must(await sb.from('member_tools').upsert(S.tools));
  }

  /* ── header ──────────────────────────────────────────── */
  function level(points) {
    var cur = LEVELS[0], next = null;
    for (var i = 0; i < LEVELS.length; i++) {
      if (points >= LEVELS[i][1]) { cur = LEVELS[i]; next = LEVELS[i + 1] || null; }
    }
    if (!next) return { name: cur[0], next: null, pct: 100, need: 0 };
    return { name: cur[0], next: next[0], pct: Math.min(100, (points - cur[1]) / (next[1] - cur[1]) * 100), need: next[1] - points };
  }

  function renderHead() {
    var m = S.me, lv = level(m.points);
    $('#head').innerHTML =
      '<div class="p-head"><div>' +
        '<div class="tier">' + esc(m.tier) + ' member · ' + esc(m.member_no || '') + '</div>' +
        '<h1>Welcome back, ' + esc((m.name || 'friend').split(' ')[0]) + '</h1>' +
        '<div class="meta">Relationship manager: ' + esc(S.rep || 'assigned soon') +
          ' <button class="btn ghost small" data-act="msgrep">Message</button></div>' +
      '</div><div class="pts">' +
        '<div class="big">' + m.points.toLocaleString() + '</div>' +
        '<div class="sub">points · worth ' + F.NGN(m.points * POINT_VALUE) + '</div>' +
        '<div class="prog"><i style="width:' + lv.pct + '%"></i></div>' +
        '<div class="sub" style="margin-top:6px">' + esc(lv.name) + ' level' + (lv.next ? ' · ' + lv.need.toLocaleString() + ' pts to ' + lv.next : ' · top level') + '</div>' +
      '</div></div>';
  }

  /* ── tabs ────────────────────────────────────────────── */
  function upcomingBookings() {
    var t = F.todayISO();
    return S.bookings.filter(function (b) { return b.date >= t && b.status !== 'Cancelled' && b.status !== 'Declined'; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }
  function going(evId) { return S.rsvps.some(function (r) { return r.event_id === evId && r.member_id === S.me.id; }); }
  function attending(evId) { return S.rsvps.filter(function (r) { return r.event_id === evId; }).length; }

  var R = {};

  R.overview = function () {
    var nb = upcomingBookings()[0];
    var ev = S.events[0];
    var due = S.invoices.filter(function (i) { return i.status === 'Due'; });
    var open = (S.tools.todos || []).filter(function (t) { return !t.done; }).length;
    return '<div class="split"><div class="panel"><h2>Coming up</h2><ul class="feed">' +
      '<li><time>Booking</time><span>' + (nb ? esc(nb.space) + ' · ' + F.fmtDate(nb.date) + ' ' + F.pill(nb.status) : 'No upcoming bookings') + '</span></li>' +
      '<li><time>Event</time><span>' + (ev ? esc(ev.title) + ' · ' + F.fmtDate(ev.date) : 'No upcoming events') + '</span></li>' +
      '<li><time>Billing</time><span>' + (due.length ? due.length + ' invoice' + (due.length > 1 ? 's' : '') + ' due · ' + F.NGN(due.reduce(function (a, b) { return a + Number(b.amount); }, 0)) : 'All invoices settled') + '</span></li>' +
      '<li><time>Today</time><span>' + esc(cl.summary()) + ' <button class="btn ghost small" data-goto="planner">Open</button></span></li>' +
      '<li><time>To-do</time><span>' + (open ? open + ' open task' + (open > 1 ? 's' : '') + ' in your planner' : 'No open tasks') + '</span></li>' +
      '<li><time>Hours</time><span>' + F.HOURS_TEXT + '</span></li>' +
      '</ul></div><div class="panel"><h2>Your space</h2><div class="ph">Current allocation</div>' +
      '<div style="font-family:var(--serif);font-size:1.6rem;color:var(--brand)">' + esc(S.me.space) + '</div>' +
      (S.me.prefs ? '<p class="muted" style="margin-top:10px;font-size:14px">' + esc(S.me.prefs) + '</p>' : '') +
      '<div class="row-actions" style="justify-content:flex-start;margin-top:18px">' +
        '<button class="btn" data-goto="bookings">Book a space</button>' +
        '<button class="btn ghost" data-act="facilities">Facilities request</button></div>' +
      (INCLUDED_HOURS[S.me.tier] ? '<p class="muted" style="font-size:13px;margin-top:14px">Conference room: <b style="color:var(--text)">' + freeHoursLeft() + ' of ' + INCLUDED_HOURS[S.me.tier] + ' free hours</b> left in ' + monthName() + '.</p>' : '') +
      '</div></div>';
  };

  /* Check-in: the entrance poster opens member.html#checkin=CODE. */
  async function checkInFromPoster() {
    var m = /^#checkin=([A-Za-z0-9]+)$/.exec(F.startHash || '');
    if (!m || S.didCheckIn) return;
    S.didCheckIn = true;
    history.replaceState(null, '', location.pathname);
    try {
      var at = F.must(await sb.rpc('check_in', { p_code: m[1] }));
      S.checkedInAt = at;
      F.toast('Welcome, ' + String(S.me.name || '').split(' ')[0] + '! You\'re checked in at ' + F.fmtTime(at) + '.');
      render();
    } catch (e) { F.toast(F.errMsg(e), true); }
  }

  /* Daily checklist (shared with the staff portal: portal-checklist.js) */
  var cl = F.checklist({
    daily: function () { return S.tools.daily || (S.tools.daily = {}); },
    save: saveTools, render: render, run: run, place: 'at 4orth'
  });

  R.planner = function () {
    var todos = S.tools.todos || [];
    var items = todos.map(function (t) {
      return '<li class="' + (t.done ? 'done' : '') + '"><input type="checkbox" data-todo="' + esc(t.id) + '"' + (t.done ? ' checked' : '') + ' aria-label="Done" />' +
        '<span>' + esc(t.text) + (t.due ? ' <em class="muted" style="font-style:normal;font-size:12px">· due ' + F.fmtDate(t.due) + '</em>' : '') + '</span>' +
        '<button class="icon-x" data-todel="' + esc(t.id) + '" title="Remove" aria-label="Remove">✕</button></li>';
    }).join('');
    var open = todos.filter(function (t) { return !t.done; }).length;
    return cl.html() + '<div class="split" style="margin-top:20px"><div class="panel"><h2>To-do list</h2><div class="ph">' + open + ' open · ' + todos.length + ' total</div>' +
      '<form class="todo-add f" id="todoAdd" style="flex-direction:row"><input type="text" id="todoText" placeholder="Add a task…" maxlength="140" autocomplete="off" required />' +
      '<input type="date" id="todoDue" title="Due date" /><button class="btn">Add</button></form>' +
      '<ul class="todo-list">' + (items || '<li><span class="muted">Nothing yet. Add your first task.</span></li>') + '</ul></div>' +
      '<div class="panel"><h2>Focus timer</h2><div class="ph">A 25-minute work sprint</div>' +
      '<div class="timer" id="timerFace">' + tfmt(timer.remain) + '</div>' +
      '<div class="row-actions" style="justify-content:center"><button class="btn" id="timerStart">' + (timer.iv ? 'Pause' : 'Start') + '</button><button class="btn ghost" id="timerReset">Reset</button></div>' +
      '<h2 style="margin-top:28px">Quick notes</h2><div class="ph">Only you can see these</div>' +
      '<form class="f" id="notesForm"><textarea id="memNotes" rows="6" placeholder="Jot anything down…">' + esc(S.tools.notes || '') + '</textarea>' +
      '<div><button class="btn ghost">Save notes</button></div></form></div></div>';
  };

  function tfmt(s) { return s <= 0 ? 'Done' : String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  function timerTick() {
    timer.remain--;
    var f = $('#timerFace'); if (f) f.textContent = tfmt(timer.remain);
    if (timer.remain <= 0) { clearInterval(timer.iv); timer.iv = null; var b = $('#timerStart'); if (b) b.textContent = 'Start'; F.toast('Sprint done. Take a break.'); }
  }

  R.calendar = function () {
    var now = new Date();
    if (!calYM) calYM = { y: now.getFullYear(), m: now.getMonth() };
    var y = calYM.y, mo = calYM.m, first = new Date(y, mo, 1), start = first.getDay(), days = new Date(y, mo + 1, 0).getDate();
    var today = F.todayISO(), byDate = {}, mine = {};
    S.bookings.forEach(function (b) { if (b.status !== 'Cancelled' && b.status !== 'Declined') (byDate[b.date] = byDate[b.date] || []).push(b.space); });
    S.events.forEach(function (e) { if (going(e.id)) (byDate[e.date] = byDate[e.date] || []).push(e.title); });
    (S.tools.cal_events || []).forEach(function (e) { (mine[e.date] = mine[e.date] || []).push(e.title); });
    var notes = S.tools.cal_notes || {};
    var cells = '';
    for (var i = 0; i < start; i++) cells += '<div class="c empty"></div>';
    for (var d = 1; d <= days; d++) {
      var ds = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      var a = byDate[ds] || [], b = mine[ds] || [], n = notes[ds];
      var has = a.length || b.length || n;
      cells += '<div class="c' + (ds === today ? ' today' : '') + (has ? ' has' : '') + '" data-calday="' + ds + '" role="button" tabindex="0" aria-label="' + ds + '"><div class="d">' + d + '</div>' +
        (a.length ? '<div class="n">' + esc(a.join(', ')) + '</div>' : '') +
        (b.length ? '<div class="n mine">' + esc(b.join(', ')) + '</div>' : '') +
        (n ? '<div class="n mine">' + esc(n) + '</div>' : '') + '</div>';
    }
    var dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (x) { return '<div class="dow">' + x + '</div>'; }).join('');
    return '<div class="panel"><div class="cal-head"><button class="btn ghost small" id="calPrev" aria-label="Previous month">‹</button>' +
      '<h2 style="margin:0">' + first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + '</h2>' +
      '<button class="btn ghost small" id="calNext" aria-label="Next month">›</button></div>' +
      '<form class="todo-add f" id="calAdd" style="flex-direction:row"><input type="text" id="calTitle" placeholder="Add something to your calendar…" maxlength="80" autocomplete="off" required />' +
      '<input type="date" id="calDate" value="' + today + '" required /><button class="btn">Add</button></form>' +
      '<div class="cal">' + dow + cells + '</div>' +
      '<p class="muted" style="margin-top:14px;font-size:13px">Tap any day to add or edit a note. Your bookings and events you\'re going to show up automatically.</p></div>';
  };

  R.bookings = function () {
    var rows = S.bookings.map(function (b) {
      var where = [b.desks && b.desks.name !== b.space ? b.desks.name : '', b.start_time ? hm(b.start_time) + '–' + hm(b.end_time) : ''].filter(Boolean).join(' · ');
      return '<tr><td class="ref">' + esc(b.ref) + '</td><td>' + esc(b.space) + (where ? '<div class="muted" style="font-size:12px">' + esc(where) + '</div>' : '') + '</td><td>' + F.fmtDate(b.date) + '</td><td>' + esc(b.value) + (b.paid ? '<div style="font-size:12px;color:var(--ok)">Paid ✓' + (b.paid_method ? ' · ' + esc(b.paid_method) : '') + '</div>' : '') + '</td><td>' + F.pill(b.status) + '</td>' +
        '<td>' + (b.status === 'Requested' ? '<button class="btn ghost small" data-cancel="' + b.id + '">Cancel</button>' : '') + '</td></tr>';
    });
    var opts = bookable().map(function (o, i) { return '<option value="' + i + '">' + esc(o[0]) + ' — ' + esc(o[1]) + '</option>'; }).join('');
    return '<div class="panel"><h2>Book a space</h2><div class="ph">The front desk will confirm your booking.' + (S.me.tier === 'Founding 40' ? ' As a Founding 40 member, hot desking is free during your trial.' : '') + '</div>' +
      '<form class="f" id="bookForm"><div class="grid2"><div><label for="bkType">What</label><select id="bkType">' + opts + '</select></div>' +
      '<div><label for="bkDate">Date</label><input type="date" id="bkDate" min="' + F.todayISO() + '" value="' + F.todayISO() + '" required /></div></div>' +
      '<div id="bkWhere"></div>' +
      '<div><label for="bkNote">Anything we should know? (optional)</label><input type="text" id="bkNote" maxlength="200" placeholder="e.g. arriving at 10am, need a projector" /></div>' +
      '<div><button class="btn" id="bkSubmit">Request booking</button></div></form></div>' +
      '<div class="panel"><h2>Your bookings</h2>' + F.table(['Ref', 'Space', 'Date', 'Value', 'Status', ''], rows, 'No bookings yet.') + '</div>';
  };

  /* Live availability under the booking form: seats per table, or the room's busy times. */
  function hm(t) { return String(t || '').slice(0, 5); }
  function pad(n) { return String(n).padStart(2, '0') + ':00'; }
  function mins(t) { var p = String(t).split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  var dayCache = {}, whereSeq = 0;
  async function refreshWhere() {
    var box = $('#bkWhere'); if (!box) return;
    var o = bookable()[Number($('#bkType').value)], date = $('#bkDate').value, btn = $('#bkSubmit');
    var oh = F.hoursFor(date); OPEN_HOUR = oh[0]; CLOSE_HOUR = oh[1];
    // Remember the current choices before the box is redrawn.
    var prev = { room: $('#bkRoomId') && Number($('#bkRoomId').value), start: $('#bkStart') && Number($('#bkStart').value), len: $('#bkLen') && Number($('#bkLen').value), desk: $('#bkDesk') && $('#bkDesk').value };
    btn.disabled = false;
    if (!o[2] || !date) { box.innerHTML = ''; return; }
    var seq = ++whereSeq;
    box.innerHTML = '<div class="muted" style="font-size:13px">Checking availability…</div>';
    var day = dayCache[date];
    if (!day) {
      try { day = dayCache[date] = F.must(await sb.rpc('desk_day', { p_date: date })); }
      catch (e) { if (seq === whereSeq) box.innerHTML = ''; return; }
    }
    if (seq !== whereSeq || !$('#bkWhere')) return;
    if (o[2] === 'table') {
      var free = day.total - day.taken;
      if (!day.tables.length) { box.innerHTML = ''; return; }
      if (free <= 0) { box.innerHTML = '<div class="err-box">Fully booked on ' + F.fmtDate(date) + '. Please choose another day.</div>'; btn.disabled = true; return; }
      box.innerHTML = '<label for="bkDesk">Table</label><select id="bkDesk"><option value="">Any free table</option>' + day.tables.map(function (t) {
        var left = t.seats - t.taken;
        return '<option value="' + t.id + '"' + (left <= 0 ? ' disabled' : String(t.id) === prev.desk ? ' selected' : '') + '>' + esc(t.name) + (t.area ? ' · ' + esc(t.area) : '') + ' (' + (left <= 0 ? 'full' : left + ' of ' + t.seats + ' seats free') + ')</option>';
      }).join('') + '</select><div class="muted" style="font-size:12px;margin-top:4px">' + free + ' of ' + day.total + ' seats free that day</div>';
      return;
    }
    // room
    var room = day.rooms.find(function (r) { return r.id === o[3]; });
    if (!room) { box.innerHTML = '<div class="err-box">' + esc(o[0]) + ' isn\'t available to book right now.</div>'; btn.disabled = true; return; }
    if (prev.room !== room.id) { prev.start = null; prev.len = null; }
    var minH = Math.max(1, room.min_hours || 1);
    var nowH = date === F.todayISO() ? new Date().getHours() + 1 : OPEN_HOUR;
    var busy = room.busy.map(function (b) { return [mins(b.start), mins(b.end)]; });
    var isFree = function (a, z) { return !busy.some(function (b) { return a < b[1] && z > b[0]; }); };
    var starts = [];
    for (var h = Math.max(OPEN_HOUR, nowH); h + minH <= CLOSE_HOUR; h++) if (isFree(h * 60, (h + minH) * 60)) starts.push(h);
    var bar = '';
    for (var hh = OPEN_HOUR; hh < CLOSE_HOUR; hh++) {
      var taken = !isFree(hh * 60, hh * 60 + 60);
      bar += '<span title="' + pad(hh) + (taken ? ' booked' : ' free') + '" style="flex:1;height:22px;border-radius:3px;background:' + (taken ? 'var(--bad)' : '#CFDDBF') + '"></span>';
    }
    var labels = '<div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:3px"><span>' + pad(OPEN_HOUR) + '</span><span>' + pad((OPEN_HOUR + CLOSE_HOUR) / 2) + '</span><span>' + pad(CLOSE_HOUR) + '</span></div>';
    var html = (minH > 1 ? '<div class="muted" style="font-size:12px;margin-bottom:4px">Minimum booking: ' + minH + ' hours</div>' : '') +
      '<div style="margin:6px 0 12px"><div class="muted" style="font-size:12px;margin-bottom:4px">' + esc(room.name) + ' on ' + F.fmtDate(date) + ': <span style="color:var(--bad)">■</span> booked <span style="color:#9DB585">■</span> free</div>' +
      '<div style="display:flex;gap:2px">' + bar + '</div>' + labels + '</div>';
    if (!starts.length) { box.innerHTML = html + '<div class="err-box">No free times left that day. Please choose another day.</div>'; btn.disabled = true; return; }
    var st = starts.indexOf(prev.start) >= 0 ? prev.start : starts[0];
    var lens = [];
    for (var L = minH; st + L <= CLOSE_HOUR && isFree(st * 60, (st + L) * 60); L++) lens.push(L);
    var len = lens.indexOf(prev.len) >= 0 ? prev.len : lens[0];
    box.innerHTML = html + '<div class="grid2"><div><label for="bkStart">Start</label><select id="bkStart">' + starts.map(function (x) { return '<option value="' + x + '"' + (x === st ? ' selected' : '') + '>' + pad(x) + '</option>'; }).join('') + '</select></div>' +
      '<div><label for="bkLen">How long</label><select id="bkLen">' + lens.map(function (x) { var bp = bookingPrice(room, x, date); return '<option value="' + x + '"' + (x === len ? ' selected' : '') + '>' + x + ' hour' + (x > 1 ? 's' : '') + ' (until ' + pad(st + x) + ') · ' + (bp.paid === 0 ? 'Free' : (bp.free === 0 && roomLabel(room, x) ? roomLabel(room, x) + ' ' : '') + (room.hour_price ? F.NGN(bp.amount) : 'price on request')) + (bp.free ? ' (' + bp.free + ' free hour' + (bp.free > 1 ? 's' : '') + ')' : '') + '</option>'; }).join('') + '</select></div></div>' +
      (INCLUDED_HOURS[S.me.tier] && isMeetingRoom(room) ? '<div class="muted" style="font-size:13px;margin-top:8px">Included with ' + esc(S.me.tier) + ': <b style="color:var(--text)">' + freeHoursLeft(date) + ' of ' + INCLUDED_HOURS[S.me.tier] + ' free hours</b> left in ' + monthName(date) + '.</div>' : '') +
      '<input type="hidden" id="bkRoomId" value="' + room.id + '" />';
  }

  R.invoices = function () {
    var rows = S.invoices.map(function (i) {
      return '<tr><td class="ref">' + esc(i.ref) + '</td><td>' + esc(i.description) + '</td><td>' + F.fmtDate(i.date) + '</td><td>' + F.NGN(i.amount) + '</td><td>' + F.pill(i.status) + '</td>' +
        '<td><button class="btn ghost small" data-receipt="' + i.id + '">' + (i.status === 'Paid' ? 'Receipt' : 'View') + '</button></td></tr>';
    });
    var pay = F.payDetailsHtml(S.payDet);
    return '<div class="panel"><h2>Invoices</h2><div class="ph">' + (pay ? 'Pay by transfer using the details below, or by POS at the front desk.' : 'To pay an invoice, speak to the front desk or message your relationship manager.') + '</div>' +
      (pay ? '<div style="margin-bottom:16px;max-width:460px">' + pay + '</div>' : '') +
      F.table(['Invoice', 'Description', 'Date', 'Amount', 'Status', ''], rows, 'No invoices yet.') + '</div>';
  };

  R.rewards = function () {
    var m = S.me;
    var tx = S.tx.map(function (x) {
      return '<li><time>' + (x.points > 0 ? '+' : '') + x.points.toLocaleString() + '</time><span>' + esc(x.note) + ' <span class="muted">· ' + F.fmtDate(x.created_at) + '</span></span></li>';
    }).join('');
    var cat = S.rewards.map(function (r) {
      var ok = m.points >= r.cost;
      return '<div class="card"><h3>' + esc(r.name) + '</h3><div class="cost">' + r.cost.toLocaleString() + ' pts</div>' +
        '<button class="btn small' + (ok ? '' : ' ghost') + '" data-claim="' + r.id + '"' + (ok ? '' : ' disabled') + '>' + (ok ? 'Redeem' : 'Not enough points') + '</button></div>';
    }).join('');
    var qr = F.qrSvg(F.pageUrl('staff.html') + '#scan=' + encodeURIComponent(m.member_no || ''));
    return '<div class="split"><div class="panel"><h2>Points history</h2><div class="ph">Earn 1 point for every ₦100 you pay. Each point is worth ' + F.NGN(POINT_VALUE) + ' in rewards.</div><ul class="feed">' + (tx || '<li><span class="muted" style="grid-column:1/-1">No activity yet. You earn 1 point for every ₦100 you pay at 4orth, on bookings and invoices.</span></li>') + '</ul></div>' +
      '<div class="panel"><h2>Your 4orth card</h2><div class="ph">Show this at the bar or front desk. Staff scan the code to add your points.</div>' +
      '<div class="mcard"><div class="mc-text"><div class="no">4ORTH · ' + esc(m.member_no || '') + '</div><div class="nm">' + esc(m.name) + '</div>' +
      '<div class="tl">' + esc(m.tier) + ' · ' + m.points.toLocaleString() + ' pts · ' + F.NGN(m.points * POINT_VALUE) + '</div></div>' +
      (qr ? '<div class="mc-qr">' + qr + '</div>' : '') + '</div>' +
      (S.checkedInAt ? '<p style="font-size:13px;margin-top:12px;color:var(--ok)">✓ Checked in today at ' + F.fmtTime(S.checkedInAt) + '</p>'
        : '<p class="muted" style="font-size:13px;margin-top:12px">Arriving? Scan the check-in poster at the entrance.</p>') +
      '</div></div>' +
      '<div class="panel" style="margin-top:20px"><h2>Spend your points</h2><div class="rwd" style="margin-top:14px">' + (cat || '<div class="empty">No rewards available right now.</div>') + '</div></div>';
  };

  /* Self-defence classes: book a place, then pay by transfer. */
  function classesHtml() {
    var list = S.classes || [];
    if (!list.length) return '';
    var t12 = function (t) { var h = Number(String(t).slice(0, 2)), m = String(t).slice(3, 5); return (h % 12 || 12) + (m !== '00' ? ':' + m : '') + (h < 12 ? 'am' : 'pm'); };
    return '<div class="panel" style="margin-bottom:20px"><h2>Self-defence classes</h2><div class="ph">6:30pm to 7:30pm · small groups of 6 · ' + F.NGN(list[0].price) +
      ' a class' + (list[0].my_percent > 0 ? ', <b>' + Number(list[0].my_percent) + '% off for ' + esc(S.me.tier) + ' members</b>' : '') + '</div>' + list.map(function (c) {
      var left = c.capacity - c.booked, mine = c.mine, inv = mine && mine.invoice_id ? S.invoices.find(function (i) { return i.id === mine.invoice_id; }) : null;
      var price = Math.round(c.price * (100 - Number(c.my_percent || 0)) / 100);
      var status = mine ? (inv && inv.status === 'Paid' ? F.pill('Paid') : !inv ? F.pill('Confirmed') : '<span class="pill wait">To pay ' + F.NGN(inv.amount) + '</span>') : '';
      var acts = mine
        ? (inv && inv.status !== 'Paid' ? '<button class="btn small" data-payclass="' + inv.id + '">Pay ' + F.NGN(inv.amount) + '</button> <button class="btn ghost small" data-cancelclass="' + mine.id + '">Cancel my place</button>' : '<span class="muted" style="font-size:13px">You\'re booked. See you there!</span>')
        : '<button class="btn small" data-bookclass="' + c.id + '"' + (left <= 0 ? ' disabled' : '') + '>' + (left <= 0 ? 'Full' : 'Book a place · ' + F.NGN(price)) + '</button>';
      return '<div class="item"><header><div><h3>' + esc(c.title) + '</h3><div class="meta">' + F.fmtDate(c.date) + ' · ' + t12(c.start_time) + '–' + t12(c.end_time) + ' · ' +
        (left <= 0 ? 'Full' : left + ' of ' + c.capacity + ' places left') + '</div></div>' + status + '</header>' +
        '<div class="row-actions" style="justify-content:flex-start">' + acts + '</div></div>';
    }).join('') + '<p class="muted" style="font-size:13px;margin-top:10px">Pay by bank transfer using the invoice number as the reference. Your place is held once booked; the front desk confirms your payment.</p></div>';
  }

  R.events = function () {
    if (!S.events.length) return classesHtml() + '<div class="panel"><div class="empty">No member events scheduled yet. Check back soon.</div></div>';
    return classesHtml() + '<div class="panel"><h2>Member events</h2><div class="ph">RSVP so we can plan for you</div>' + S.events.map(function (e) {
      var g = going(e.id), n = attending(e.id), full = e.capacity && n >= e.capacity && !g;
      return '<div class="item"><header><div><h3>' + esc(e.title) + '</h3><div class="meta">' + F.fmtDate(e.date) + (e.time ? ' · ' + esc(e.time) : '') + ' · ' + n + ' attending' + (e.capacity ? ' of ' + e.capacity : '') + '</div></div>' +
        (g ? F.pill('Confirmed') : '') + '</header>' + (e.description ? '<p>' + esc(e.description) + '</p>' : '') +
        '<div class="row-actions" style="justify-content:flex-start"><button class="btn small' + (g ? ' ghost' : '') + '" data-rsvp="' + e.id + '"' + (full ? ' disabled' : '') + '>' + (g ? 'Cancel RSVP' : full ? 'Full' : 'RSVP') + '</button></div></div>';
    }).join('') + '</div>';
  };

  R.documents = function () {
    var rows = S.docs.map(function (d) {
      return '<tr><td>' + esc(d.name) + '</td><td class="muted">' + esc(d.kind) + '</td><td>' + F.fmtDate(d.created_at) + '</td><td><button class="btn ghost small" data-doc="' + d.id + '">Open</button></td></tr>';
    });
    return '<div class="panel"><h2>Documents</h2><div class="ph">Agreements, receipts and files the team has shared with you</div>' +
      F.table(['Document', 'Type', 'Added', ''], rows, 'No documents yet.') + '</div>';
  };

  R.profile = function () {
    var m = S.me;
    return '<div class="panel"><h2>Profile</h2><div class="ph">Signed in as ' + esc(m.email) + '</div>' +
      '<form class="f" id="profForm"><div class="grid2">' +
      '<div><label for="prName">Name</label><input id="prName" value="' + esc(m.name) + '" required maxlength="80" /></div>' +
      '<div><label for="prPhone">Phone / WhatsApp</label><input id="prPhone" type="tel" value="' + esc(m.phone) + '" maxlength="30" /></div>' +
      '<div><label for="prBday">Birthday</label><input id="prBday" placeholder="e.g. 14 March" value="' + esc(m.birthday) + '" maxlength="30" /></div></div>' +
      '<div><label for="prPrefs">Preferences (shared with the team)</label><textarea id="prPrefs" rows="3" maxlength="500" placeholder="e.g. window seat, oat milk, quiet zone">' + esc(m.prefs) + '</textarea></div>' +
      (m.email_updates === undefined ? '' : '<div><label style="display:flex;gap:10px;align-items:flex-start;font-weight:400;cursor:pointer"><input type="checkbox" id="prMail"' + (m.email_updates ? ' checked' : '') + ' style="width:auto;margin-top:3px" /><span>Email me updates, for example when my requests are dealt with<br><span class="muted" style="font-size:13px">Receipts, invoices and booking confirmations are always emailed.</span></span></label></div>') +
      '<div><button class="btn">Save profile</button></div></form></div>' +
      '<div class="panel"><h2>Password</h2><form class="f" id="passForm"><div><label for="newPass">New password</label><input type="password" id="newPass" minlength="8" autocomplete="new-password" required /></div><div><button class="btn ghost">Change password</button></div></form></div>';
  };

  function render() {
    renderHead();
    $('#tab-' + S.tab).innerHTML = R[S.tab]();
    if (S.tab === 'bookings') refreshWhere();
  }

  /* ── actions ─────────────────────────────────────────── */
  async function run(fn, okMsg) {
    try { await fn(); if (okMsg) F.toast(okMsg); }
    catch (e) { F.toast(F.errMsg(e), true); }
  }

  function wireApp() {
    F.wireTabs($('#tabs'), function (t) { S.tab = t; render(); });

    $('#appView').addEventListener('click', function (e) {
      var t = e.target;
      var el = t.closest('[data-goto],[data-act],[data-cancel],[data-receipt],[data-claim],[data-rsvp],[data-doc],[data-todel],[data-calday],[data-bookclass],[data-cancelclass],[data-payclass]');
      if (t.id === 'timerStart') {
        if (timer.iv) { clearInterval(timer.iv); timer.iv = null; t.textContent = 'Start'; }
        else { if (timer.remain <= 0) timer.remain = 1500; timer.iv = setInterval(timerTick, 1000); t.textContent = 'Pause'; }
        return;
      }
      if (t.id === 'timerReset') { clearInterval(timer.iv); timer.iv = null; timer.remain = 1500; render(); return; }
      if (t.id === 'calPrev' || t.id === 'calNext') {
        calYM.m += t.id === 'calNext' ? 1 : -1;
        if (calYM.m < 0) { calYM.m = 11; calYM.y--; } if (calYM.m > 11) { calYM.m = 0; calYM.y++; }
        render(); return;
      }
      if (cl.click(e)) return;
      if (!el) return;
      var d = el.dataset;

      if (d.goto) { F.setTab($('#tabs'), d.goto); S.tab = d.goto; render(); window.scrollTo(0, 0); return; }

      if (d.act === 'facilities' || d.act === 'msgrep') {
        var fac = d.act === 'facilities';
        F.ask(fac ? 'Facilities request' : 'Message your relationship manager', { hint: fac ? 'Tell us what you need and the team will follow up.' : 'They\'ll reply by email or WhatsApp.' }).then(function (txt) {
          if (!txt) return;
          run(async function () {
            F.must(await sb.from('member_requests').insert({ member_id: S.me.id, kind: fac ? 'Facilities' : 'Message', body: txt }));
          }, fac ? 'Request sent. The team will follow up.' : 'Message sent.');
        });
        return;
      }

      if (d.cancel) {
        run(async function () {
          F.must(await sb.from('bookings').update({ status: 'Cancelled' }).eq('id', d.cancel));
          dayCache = {};
          var b = S.bookings.find(function (x) { return String(x.id) === d.cancel; }); if (b) b.status = 'Cancelled';
          render();
        }, 'Booking cancelled.');
        return;
      }

      if (d.bookclass) {
        var cc = (S.classes || []).find(function (x) { return String(x.id) === d.bookclass; });
        if (!cc) return;
        var cp = Math.round(cc.price * (100 - Number(cc.my_percent || 0)) / 100);
        if (!confirm('Book a place on the ' + cc.title + ' on ' + F.fmtDate(cc.date) + '?\n\nPrice: ' + F.NGN(cp) + (cc.my_percent > 0 ? ' (' + Number(cc.my_percent) + '% member discount)' : '') + '. You\'ll get an invoice to pay by bank transfer.')) return;
        run(async function () {
          var res = F.must(await sb.rpc('book_class', { p_class: cc.id }));
          await reloadClasses();
          F.toast('Booked! ' + (res.ref ? 'Pay ' + F.NGN(res.amount) + ' by transfer using reference ' + res.ref + '.' : 'See you there.'));
          if (res.invoice_id) openReceipt(S.invoices.find(function (x) { return x.id === res.invoice_id; }));
        });
        return;
      }
      if (d.payclass) { openReceipt(S.invoices.find(function (x) { return String(x.id) === d.payclass; })); return; }
      if (d.cancelclass) {
        if (!confirm('Cancel your place on this class? Your unpaid invoice will be removed.')) return;
        run(async function () { F.must(await sb.rpc('cancel_class', { p_booking: Number(d.cancelclass) })); await reloadClasses(); }, 'Your place has been cancelled.');
        return;
      }
      if (d.receipt) { openReceipt(S.invoices.find(function (x) { return String(x.id) === d.receipt; })); return; }

      if (d.claim) {
        var rw = S.rewards.find(function (x) { return String(x.id) === d.claim; });
        if (!rw || !confirm('Redeem ' + rw.name + ' for ' + rw.cost.toLocaleString() + ' points?')) return;
        run(async function () {
          F.must(await sb.rpc('redeem_reward', { p_reward: rw.id }));
          await refreshMe();
          S.tx = F.must(await sb.from('loyalty_tx').select('*').eq('member_id', S.me.id).order('created_at', { ascending: false }).limit(50));
          render();
        }, 'Redeemed: ' + rw.name + '. The front desk will sort it for you.');
        return;
      }

      if (d.rsvp) {
        var id = Number(d.rsvp), g = going(id);
        run(async function () {
          if (g) F.must(await sb.from('event_rsvps').delete().eq('event_id', id).eq('member_id', S.me.id));
          else F.must(await sb.from('event_rsvps').insert({ event_id: id, member_id: S.me.id }));
          S.rsvps = F.must(await sb.from('event_rsvps').select('event_id, member_id'));
          render();
        }, g ? 'RSVP cancelled.' : 'You\'re on the list.');
        return;
      }

      if (d.doc) {
        var doc = S.docs.find(function (x) { return String(x.id) === d.doc; });
        run(async function () {
          var u = F.must(await sb.storage.from('member-docs').createSignedUrl(doc.path, 120));
          window.open(u.signedUrl, '_blank', 'noopener');
        });
        return;
      }

      if (d.todel) {
        S.tools.todos = S.tools.todos.filter(function (x) { return x.id !== d.todel; });
        render(); run(saveTools); return;
      }

      if (d.calday) {
        var ds = d.calday, cur = (S.tools.cal_notes || {})[ds] || '';
        F.ask('Note for ' + F.fmtDate(ds), { value: cur, ok: 'Save', required: false, rows: 2, max: 120, hint: 'Leave empty to remove the note.' }).then(function (v) {
          if (v === null) return;
          S.tools.cal_notes = S.tools.cal_notes || {};
          if (v) S.tools.cal_notes[ds] = v; else delete S.tools.cal_notes[ds];
          render(); run(saveTools);
        });
      }
    });

    $('#appView').addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.calday) { e.preventDefault(); e.target.click(); }
    });

    $('#appView').addEventListener('change', function (e) {
      if (cl.change(e)) return;
      if (e.target.closest('#bkType,#bkDate,#bkStart')) { refreshWhere(); return; }
      var c = e.target.closest('[data-todo]');
      if (!c) return;
      var it = S.tools.todos.find(function (x) { return x.id === c.dataset.todo; });
      if (it) { it.done = c.checked; render(); run(saveTools); }
    });

    $('#appView').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, btn = $('button:not([type=button])', f);
      if (cl.submit(f)) return;
      if (f.id === 'todoAdd') {
        S.tools.todos = (S.tools.todos || []).concat([{ id: 't' + Date.now().toString(36), text: $('#todoText').value.trim(), due: $('#todoDue').value || null, done: false }]);
        render(); run(saveTools); $('#todoText') && $('#todoText').focus();
      }
      if (f.id === 'notesForm') {
        S.tools.notes = $('#memNotes').value;
        run(saveTools, 'Notes saved.');
      }
      if (f.id === 'calAdd') {
        S.tools.cal_events = (S.tools.cal_events || []).concat([{ title: $('#calTitle').value.trim(), date: $('#calDate').value }]);
        render(); run(saveTools, 'Added to your calendar.');
      }
      if (f.id === 'bookForm') {
        var o = bookable()[Number($('#bkType').value)];
        F.setBusy(btn, true, 'Sending…');
        run(async function () {
          var ins = { member_id: S.me.id, space: o[0], value: o[1], date: $('#bkDate').value, note: $('#bkNote').value.trim() };
          if (o[2] === 'table' && $('#bkDesk') && $('#bkDesk').value) ins.desk_id = Number($('#bkDesk').value);
          if (o[2] === 'room') {
            if (!$('#bkStart')) throw new Error('Please choose a time for the room.');
            var h = Number($('#bkStart').value), len = Number($('#bkLen').value);
            ins.desk_id = Number($('#bkRoomId').value);
            ins.start_time = pad(h); ins.end_time = pad(h + len);
            var rm = S.rooms.find(function (x) { return x.id === ins.desk_id; }) || {};
            var bp = bookingPrice(rm, len, ins.date);
            ins.value = bp.paid === 0 ? 'Included (' + bp.free + ' free meeting room hour' + (bp.free > 1 ? 's' : '') + ')'
              : rm.hour_price ? F.NGN(bp.amount) + (bp.free ? ' (' + bp.free + ' free hour' + (bp.free > 1 ? 's' : '') + ' used)' : roomLabel(rm, len) ? ' (' + roomLabel(rm, len).toLowerCase() + ')' : '') + discountNote() : '';
          }
          var row = F.must(await sb.from('bookings').insert(ins).select('*, desks(name)').single());
          delete dayCache[ins.date];
          S.bookings.unshift(row);
          render();
          F.toast('Booking ' + row.ref + ' requested. The front desk will confirm.');
        }).finally(function () { F.setBusy(btn, false); dayCache = {}; refreshWhere(); });
      }
      if (f.id === 'profForm') {
        F.setBusy(btn, true, 'Saving…');
        run(async function () {
          var upd = { name: $('#prName').value.trim(), phone: $('#prPhone').value.trim(), birthday: $('#prBday').value.trim(), prefs: $('#prPrefs').value.trim() };
          if ($('#prMail')) upd.email_updates = $('#prMail').checked;
          F.must(await sb.from('members').update(upd).eq('id', S.me.id));
          Object.assign(S.me, upd); renderHead();
        }, 'Profile saved.').finally(function () { F.setBusy(btn, false); });
      }
      if (f.id === 'passForm') {
        F.setBusy(btn, true, 'Saving…');
        run(async function () {
          F.must(await sb.auth.updateUser({ password: $('#newPass').value }));
          f.reset();
        }, 'Password changed.').finally(function () { F.setBusy(btn, false); });
      }
    });
  }

  function openReceipt(inv) {
    if (!inv) return;
    var w = window.open('', '_blank');
    if (!w) { F.toast('Please allow pop-ups to view the receipt.', true); return; }
    var m = S.me;
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(inv.ref) + ' — 4orth Space</title>' +
      '<style>body{font-family:Inter,system-ui,sans-serif;color:#0E3F47;max-width:560px;margin:48px auto;padding:0 20px}h1{font-family:Georgia,serif;font-weight:400}td{padding:8px 0;border-bottom:1px solid #E9E7E1}td:last-child{text-align:right}table{width:100%;border-collapse:collapse;margin:24px 0}.m{color:#8E8A6E;font-size:13px}button{margin-top:20px;padding:10px 18px;border:0;border-radius:8px;background:#0E3F47;color:#fff;cursor:pointer}@media print{button{display:none}}</style></head><body>' +
      '<p class="m">4orth Space · 1397 Walter Ofonagoro Cl, Guzape, Abuja · contact@4orthspace.com</p>' +
      '<h1>' + (inv.status === 'Paid' ? 'Receipt' : 'Invoice') + ' ' + esc(inv.ref) + '</h1>' +
      '<table><tr><td>Member</td><td>' + esc(m.name) + ' (' + esc(m.member_no) + ')</td></tr>' +
      '<tr><td>Description</td><td>' + esc(inv.description) + '</td></tr>' +
      '<tr><td>Date</td><td>' + F.fmtDate(inv.date) + '</td></tr>' +
      '<tr><td>Amount</td><td><b>' + F.NGN(inv.amount) + '</b></td></tr>' +
      '<tr><td>Status</td><td>' + esc(inv.status) + '</td></tr>' +
      (inv.status === 'Paid' ? '<tr><td>Paid</td><td>' + [inv.paid_method, inv.paid_at ? F.fmtDate(inv.paid_at) : '', inv.payment_ref ? 'ref ' + esc(inv.payment_ref) : ''].filter(Boolean).join(' · ') + '</td></tr>' : '') + '</table>' +
      (inv.status === 'Due' ? F.payDetailsHtml(S.payDet, inv.ref, true) : '') +
      '<button onclick="print()">Print or save as PDF</button></body></html>');
    w.document.close();
  }

  /* ── boot ────────────────────────────────────────────── */
  var wired = false;
  F.initAuth({
    portal: 'member',
    onSignedIn: async function (user) {
      try {
        await loadAll(user.id);
      } catch (e) { F.toast(F.errMsg(e), true); return; }
      $('#signOut').hidden = false;
      if (!S.me) { $('#notMemberView').hidden = false; return; }
      if (S.me.status && S.me.status !== 'Active') {
        var first = F.esc(String(S.me.name || '').split(' ')[0]);
        $('#memPendingTitle').textContent = S.me.status === 'Declined' ? 'Membership not approved' : 'Thanks for applying' + (first ? ', ' + String(S.me.name).split(' ')[0] : '') + '!';
        $('#memPendingText').innerHTML = S.me.status === 'Declined'
          ? 'We weren\'t able to approve this membership. If you think this is a mistake, please get in touch.'
          : S.me.tier === 'Founding 40'
            ? 'Your Founding 40 place is confirmed. Once the 4orth team approves your account, you\'ll get your Founding 40 member number and can book spaces, check in and earn points here.<br/><br/>Questions? Message us on WhatsApp.'
            : 'Your application is with the 4orth team. Once it\'s approved and your membership fee is paid, you\'ll get your member number and can book spaces, check in and earn points here.<br/><br/>Questions, or ready to pay? Message us on WhatsApp.';
        $('#memPendingView').hidden = false;
        return;
      }
      if (!wired) { wireApp(); wired = true; }
      $('#appView').hidden = false;
      render();
      checkInFromPoster();
    },
    onSignedOut: function () {
      $('#appView').hidden = true; $('#notMemberView').hidden = true; $('#memPendingView').hidden = true; $('#signOut').hidden = true;
      clearInterval(timer.iv); timer.iv = null; timer.remain = 1500;
      S = { tab: 'overview' }; cl.reset(); F.setTab($('#tabs'), 'overview');
    }
  });
  $('#signOut').addEventListener('click', function () { F.signOut(); });
  $('#notMemberOut').addEventListener('click', function () { F.signOut(); });
  $('#memPendingOut').addEventListener('click', function () { F.signOut(); });
})();
