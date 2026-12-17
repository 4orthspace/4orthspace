/* 4orth Space portals: shared code for member.html and staff.html.
   1. Helpers (window.Forth)   2. Sign in / sign up   3. Daily checklist */

/* ── 1. Helpers ───────────────────────────────────────────────────── */
/* Shared helpers for member.html and staff.html */
(function () {
  'use strict';
  var startHash = location.hash; // read before Supabase tidies the URL
  var cfg = window.FORTH_CONFIG || {};
  // Opened straight from a file (file://)? Sign-in and email links need a web address.
  var isFile = location.protocol === 'file:';
  var ready = !isFile && !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);

  var sb = ready ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtDate(v) {
    if (!v) return '—';
    var d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00') : new Date(v);
    if (isNaN(d)) return String(v);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmtTime(v) {
    return new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function NGN(n) { return '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 0 }); }

  function pill(status) {
    var cls = ({
      Confirmed: 'ok', Paid: 'ok', Done: 'ok', Accepted: 'ok', Completed: 'ok', Replied: 'ok',
      Requested: 'wait', Due: 'wait', 'In progress': 'wait', New: 'wait', Open: 'wait', Waitlist: 'wait',
      Declined: 'bad', Cancelled: 'bad', Void: 'bad', Closed: 'muted', 'To do': 'muted'
    })[status] || 'muted';
    return '<span class="pill ' + cls + '">' + esc(status) + '</span>';
  }

  function table(headers, rows, empty) {
    if (!rows.length) return '<div class="empty">' + esc(empty || 'Nothing here yet.') + '</div>';
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
      headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }

  var toastTimer;
  function toast(msg, bad) {
    var t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, 3200);
  }

  /* Throws on a Supabase error so callers can use try/catch. */
  function must(res) {
    if (res && res.error) throw res.error;
    return res ? res.data : null;
  }
  function errMsg(e) {
    var m = (e && (e.message || e.error_description)) || 'Something went wrong. Please try again.';
    if (/Invalid login credentials/i.test(m)) return 'That email and password don\'t match. Please try again.';
    if (/Email not confirmed/i.test(m)) return 'Please confirm your email first. Check your inbox for the link we sent.';
    if (/User already registered/i.test(m)) return 'An account with that email already exists. Please sign in.';
    if (/Password should be/i.test(m)) return 'Your password needs to be at least 8 characters.';
    return m;
  }

  function showNotConfigured() {
    var box = $('#notConfigured');
    if (box && isFile) box.innerHTML = '<b>Please open the portal through its web address.</b><br>On this computer, double-click <b>Open 4orth Space</b> in the 4orthspace folder. It opens the site at <code>localhost:3334</code>, where signing in works.';
    if (box) box.hidden = false;
    $$('.auth-card form').forEach(function (f) { f.hidden = true; });
  }

  /* Tabs: <nav class="tabs"> with buttons data-tab="x" and panels #tab-x */
  function wireTabs(nav, onChange) {
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (!b) return;
      setTab(nav, b.dataset.tab);
      onChange(b.dataset.tab);
    });
  }
  function setTab(nav, name) {
    $$('[data-tab]', nav).forEach(function (x) { x.classList.toggle('on', x.dataset.tab === name); });
    $$('.tab-panel').forEach(function (p) { p.hidden = p.id !== 'tab-' + name; });
  }

  /* Small promise-based modal for text input (replaces prompt()). */
  function ask(title, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'ask-overlay';
      wrap.innerHTML = '<form class="ask-box"><h3>' + esc(title) + '</h3>' +
        (opts.hint ? '<p class="muted">' + esc(opts.hint) + '</p>' : '') +
        '<textarea rows="' + (opts.rows || 3) + '" maxlength="' + (opts.max || 1000) + '"' + (opts.required === false ? '' : ' required') + '>' + esc(opts.value || '') + '</textarea>' +
        '<div class="row-actions"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn">' + esc(opts.ok || 'Send') + '</button></div></form>';
      document.body.appendChild(wrap);
      var ta = $('textarea', wrap); ta.focus();
      function done(v) { wrap.remove(); resolve(v); }
      $('[data-x]', wrap).onclick = function () { done(null); };
      wrap.addEventListener('click', function (e) { if (e.target === wrap) done(null); });
      wrap.addEventListener('keydown', function (e) { if (e.key === 'Escape') done(null); });
      $('form', wrap).onsubmit = function (e) { e.preventDefault(); done(ta.value.trim()); };
    });
  }

  // Opening hours (same as the homepage): Mon–Sat 9am–9pm, Sun 10am–6pm. Returns [open, close] hours.
  function hoursFor(iso) {
    var d = iso ? new Date(iso + 'T12:00') : new Date();
    return d.getDay() === 0 ? [10, 18] : [9, 21];
  }
  var HOURS_TEXT = 'Mon–Sat 9am–9pm · Sun 10am–6pm';

  // Bank transfer details box (from the payment_details row). Empty string if not set up.
  function payDetailsHtml(pd, ref, plain) {
    if (!pd || !pd.account_no) return '';
    var row = function (k, v) { return v ? '<div><span style="color:#7d7a5e">' + k + ':</span> <b>' + esc(v) + '</b></div>' : ''; };
    return '<div style="' + (plain ? 'margin-top:20px;' : '') + 'background:#F4F1EA;border:1px solid #E3DFD3;border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.7">' +
      '<div style="font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#7d7a5e;margin-bottom:4px">Pay by bank transfer</div>' +
      row('Bank', pd.bank) + row('Account name', pd.account_name) + row('Account number', pd.account_no) +
      '<div style="color:#7d7a5e;font-size:13px;margin-top:4px">Use ' + (ref ? '<b>' + esc(ref) + '</b>' : 'your invoice number') + ' as the reference.' + (pd.note ? ' ' + esc(pd.note) : '') + '</div></div>';
  }

  // QR code as an <svg>, sized by its container. Empty if the QR library didn't load.
  function qrSvg(text) {
    if (typeof window.qrcode !== 'function') return '';
    var qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  // Address of another page in the same folder as this one (works locally and when live).
  function pageUrl(page) { return location.href.split(/[?#]/)[0].replace(/[^\/]*$/, page); }

  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Please wait…'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  window.Forth = {
    sb: sb, ready: ready, esc: esc, $: $, $$: $$, todayISO: todayISO, fmtDate: fmtDate, fmtTime: fmtTime,
    startHash: startHash, NGN: NGN, pill: pill, table: table, toast: toast, must: must, errMsg: errMsg,
    showNotConfigured: showNotConfigured, wireTabs: wireTabs, setTab: setTab, ask: ask, setBusy: setBusy, qrSvg: qrSvg, pageUrl: pageUrl, hoursFor: hoursFor, HOURS_TEXT: HOURS_TEXT, payDetailsHtml: payDetailsHtml
  };
})();

/* ── 2. Sign in / sign up / password reset ────────────────────────── */
/* Sign in / sign up / password reset, shared by member.html and staff.html.
   Forth.initAuth({ portal: 'member'|'staff', onSignedIn(user), onSignedOut() }) */
(function () {
  'use strict';
  var F = window.Forth, $ = F.$, $$ = F.$$;

  F.initAuth = function (opts) {
    var authView = $('#authView'), loading = $('#loadingView');
    var forms = { signIn: $('#signInForm'), signUp: $('#signUpForm'), forgot: $('#forgotForm'), newPass: $('#newPassForm') };
    var current = null; // user id currently shown

    function showErr(m) { var e = $('#authErr'); e.textContent = m; e.hidden = !m; }
    function showMsg(m) { var e = $('#authMsg'); e.textContent = m; e.hidden = !m; }
    function view(name) {
      Object.keys(forms).forEach(function (k) { if (forms[k]) forms[k].hidden = k !== name; });
      showErr(''); showMsg('');
    }
    function showAuth(name) {
      loading.hidden = true;
      authView.hidden = false;
      view(name || (F.startHash === '#signup' && !F.signupShown ? (F.signupShown = true, 'signUp') : 'signIn'));
    }

    $$('[data-view]', authView).forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); view(a.dataset.view); });
    });

    if (!F.ready) { showAuth('signIn'); F.showNotConfigured(); return; }
    var sb = F.sb;
    var pageUrl = location.origin + location.pathname;

    forms.signIn.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', forms.signIn);
      F.setBusy(btn, true, 'Signing in…'); showErr('');
      var r = await sb.auth.signInWithPassword({ email: $('#siEmail').value.trim(), password: $('#siPass').value });
      F.setBusy(btn, false);
      if (r.error) showErr(F.errMsg(r.error));
    });

    forms.signUp.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', forms.signUp);
      F.setBusy(btn, true, 'Creating account…'); showErr('');
      var r = await sb.auth.signUp({
        email: $('#suEmail').value.trim(),
        password: $('#suPass').value,
        options: {
          emailRedirectTo: pageUrl,
          data: { portal: opts.portal, name: $('#suName').value.trim(), phone: ($('#suPhone') || {}).value ? $('#suPhone').value.trim() : '' }
        }
      });
      F.setBusy(btn, false);
      if (r.error) { showErr(F.errMsg(r.error)); return; }
      if (!r.data.session) {
        view('signIn');
        showMsg('Almost done. We\'ve sent a confirmation link to ' + $('#suEmail').value.trim() + '. Click it, then sign in here.');
      }
    });

    forms.forgot.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', forms.forgot);
      F.setBusy(btn, true, 'Sending…');
      var r = await sb.auth.resetPasswordForEmail($('#fpEmail').value.trim(), { redirectTo: pageUrl });
      F.setBusy(btn, false);
      if (r.error) { showErr(F.errMsg(r.error)); return; }
      view('signIn');
      showMsg('If that email has an account, a reset link is on its way.');
    });

    forms.newPass.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', forms.newPass);
      F.setBusy(btn, true, 'Saving…');
      var r = await sb.auth.updateUser({ password: $('#npPass').value });
      F.setBusy(btn, false);
      if (r.error) { showErr(F.errMsg(r.error)); return; }
      F.toast('Password updated.');
      authView.hidden = true;
      enter(r.data.user);
    });

    var recovering = false;
    function enter(user) {
      if (!user || current === user.id) return;
      current = user.id;
      authView.hidden = true;
      loading.hidden = false;
      Promise.resolve(opts.onSignedIn(user)).finally(function () { loading.hidden = true; });
    }

    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'PASSWORD_RECOVERY') {
        recovering = true;
        showAuth('newPass');
        return;
      }
      if (recovering) return;
      // Defer: Supabase recommends not awaiting other calls inside this callback.
      setTimeout(function () {
        if (session && session.user) enter(session.user);
        else { current = null; opts.onSignedOut && opts.onSignedOut(); showAuth(); }
      }, 0);
    });

    F.signOut = async function () {
      await sb.auth.signOut();
      location.hash = '';
    };
  };
})();

/* ── 3. Daily checklist ──────────────────────────────────────────── */
/* Daily checklist, shared by the member and staff portals.

   var cl = Forth.checklist({
     daily:  function () { return <object of { 'YYYY-MM-DD': [items] }> },
     save:   function () { return <promise that saves daily> },
     render: function () { <re-render the page> },
     run:    function (fn, okMsg) { <run fn, toast okMsg or the error> },
     place:  'at 4orth'            // wording for the progress panel
   });
   cl.html()            -> the tab's HTML
   cl.summary()         -> "2 of 5 checklist items done" for overview pages
   cl.click(e)          -> true if it handled the click
   cl.change(e)         -> true if it handled the change
   cl.submit(form)      -> true if it handled the form
   cl.reset()           -> back to today (on sign-out) */
(function () {
  'use strict';
  var F = window.Forth, esc = F.esc, $ = F.$;

  F.checklist = function (o) {
    var dayView = null;
    var place = o.place || 'at 4orth';
    var AHEAD = 30; // how many days ahead you can plan

    function daily() { return o.daily(); }
    function list(ds) { return daily()[ds] || []; }
    function setList(ds, items) { daily()[ds] = items; }
    function shift(ds, n) {
      var d = new Date(ds + 'T12:00'); d.setDate(d.getDate() + n);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function lastDayBefore(ds) {
      return Object.keys(daily()).filter(function (k) { return k < ds && list(k).length; }).sort().pop() || null;
    }
    function anyDone(ds) { return list(ds).some(function (x) { return x.done; }); }
    function streak() {
      var t = F.todayISO(), d = anyDone(t) ? t : shift(t, -1), n = 0;
      while (anyDone(d)) { n++; d = shift(d, -1); }
      return n;
    }
    function newId(i) { return 'd' + Date.now().toString(36) + (i || ''); }
    function save(msg) { o.render(); o.run(o.save, msg); }

    /* Keep about six months of history so the record stays small. */
    function prune() {
      var d = daily(), keep = Object.keys(d).sort().slice(-183);
      Object.keys(d).forEach(function (k) { if (keep.indexOf(k) < 0 || !d[k].length) delete d[k]; });
    }

    function summary() {
      var l = list(F.todayISO()), done = l.filter(function (x) { return x.done; }).length;
      var tm = list(shift(F.todayISO(), 1)).length;
      return (l.length ? done + ' of ' + l.length + ' checklist item' + (l.length > 1 ? 's' : '') + ' done' : 'Nothing on today\'s checklist yet') +
        (tm ? ' · ' + tm + ' planned for tomorrow' : '');
    }

    function html() {
      var today = F.todayISO();
      if (!dayView) dayView = today;
      var ds = dayView, items = list(ds), done = items.filter(function (x) { return x.done; }).length;
      var pct = items.length ? Math.round(done / items.length * 100) : 0;
      var tomorrow = shift(today, 1), future = ds > today;
      var label = ds === today ? 'Today' : ds === tomorrow ? 'Tomorrow' : ds === shift(today, -1) ? 'Yesterday' : new Date(ds + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long' });
      // Unfinished items from the last day with a list can be brought into today or a future day.
      var prev = ds >= today ? lastDayBefore(ds) : null;
      var carry = prev ? list(prev).filter(function (x) { return !x.done && !items.some(function (y) { return y.text === x.text; }); }) : [];

      var rows = items.map(function (x) {
        return '<li class="' + (x.done ? 'done' : '') + '"><input type="checkbox" data-dchk="' + esc(x.id) + '"' + (x.done ? ' checked' : '') + ' aria-label="Done" />' +
          '<span>' + esc(x.text) + (x.done && x.at ? ' <em class="muted" style="font-style:normal;font-size:12px">· ' + F.fmtTime(x.at) + '</em>' : '') + '</span>' +
          '<button class="icon-x" data-ddel="' + esc(x.id) + '" title="Remove" aria-label="Remove">✕</button></li>';
      }).join('');

      var hist = [];
      for (var i = 0; i < 7; i++) {
        var d = shift(today, -i), l = list(d), dn = l.filter(function (x) { return x.done; }).length;
        hist.push('<li><time>' + (i === 0 ? 'Today' : i === 1 ? 'Yesterday' : new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })) + '</time>' +
          '<span>' + (l.length ? '<a href="#" data-dview="' + d + '">' + dn + ' of ' + l.length + ' done</a>' + (dn && dn === l.length ? ' ✓' : '') : '<span class="muted">—</span>') + '</span></li>');
      }
      var month = today.slice(0, 7), mDays = 0, mDone = 0;
      Object.keys(daily()).forEach(function (k) {
        if (k.slice(0, 7) !== month) return;
        var c = list(k).filter(function (x) { return x.done; }).length;
        if (c) { mDays++; mDone += c; }
      });
      var st = streak();

      return '<div class="split"><div class="panel">' +
        '<div class="cal-head"><button class="btn ghost small" data-dshift="-1" aria-label="Previous day">‹</button>' +
          '<div style="text-align:center"><h2 style="margin:0">' + esc(label) + '</h2><div class="muted" style="font-size:12px">' + F.fmtDate(ds) + '</div></div>' +
          '<button class="btn ghost small" data-dshift="1" aria-label="Next day"' + (ds >= shift(today, AHEAD) ? ' disabled' : '') + '>›</button></div>' +
        '<div class="ph" style="margin:0 0 6px">' + (future
          ? (items.length ? items.length + ' thing' + (items.length > 1 ? 's' : '') + ' planned' : 'Plan ahead: what do you want to get done ' + (ds === tomorrow ? 'tomorrow' : 'this day') + '?')
          : items.length ? done + ' of ' + items.length + ' done' + (done === items.length ? '. Nice work.' : '') : (ds === today ? 'What do you want to get done today?' : 'Nothing was on the list this day.')) + '</div>' +
        '<div class="prog" style="background:var(--cream-mid);margin:0 0 16px"><i style="width:' + pct + '%;background:var(--brand)"></i></div>' +
        '<form class="todo-add f" id="dailyAdd" style="flex-direction:row"><input type="text" id="dailyText" placeholder="' + (ds === today ? 'Add something to get done today…' : future ? 'Add something to plan for ' + (ds === tomorrow ? 'tomorrow' : 'this day') + '…' : 'Add to this day…') + '" maxlength="140" autocomplete="off" required />' +
          '<button class="btn">Add</button></form>' +
        (carry.length ? '<div class="notice-box" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><span>' + carry.length + ' unfinished from ' + F.fmtDate(prev) + '</span><button class="btn small ghost" data-dcarry="' + prev + '">Bring them over</button></div>' : '') +
        '<ul class="todo-list">' + rows + '</ul>' +
        '<p style="margin-top:14px;display:flex;gap:16px;flex-wrap:wrap">' +
          (ds !== today ? '<a href="#" data-dview="' + today + '">Back to today</a>' : '') +
          (ds === today ? '<a href="#" data-dview="' + tomorrow + '">Plan tomorrow →</a>' : '') + '</p>' +
        '<p class="muted" style="font-size:12px;margin-top:14px">Only you can see your checklist.</p>' +
        '</div>' +
        '<div class="panel"><h2>Your progress</h2><div class="ph">Days you got something done ' + esc(place) + '</div>' +
          '<div class="cards stats" style="grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:18px">' +
            '<div class="card"><div class="k">Streak</div><div class="v">' + st + ' day' + (st === 1 ? '' : 's') + '</div></div>' +
            '<div class="card"><div class="k">This month</div><div class="v">' + mDays + ' day' + (mDays === 1 ? '' : 's') + '</div></div>' +
            '<div class="card"><div class="k">Ticked off</div><div class="v">' + mDone + '</div></div>' +
          '</div><ul class="feed">' + hist.join('') + '</ul></div></div>';
    }

    function click(e) {
      var el = e.target.closest('[data-dshift],[data-dview],[data-ddel],[data-dcarry]');
      if (!el) return false;
      e.preventDefault();
      var z = el.dataset, today = F.todayISO();
      if (z.dshift) { dayView = shift(dayView || today, Number(z.dshift)); if (dayView > shift(today, AHEAD)) dayView = shift(today, AHEAD); o.render(); }
      else if (z.dview) { dayView = z.dview; o.render(); }
      else if (z.ddel) { setList(dayView, list(dayView).filter(function (x) { return x.id !== z.ddel; })); save(); }
      else if (z.dcarry) {
        var cur = list(dayView);
        var add = list(z.dcarry).filter(function (x) { return !x.done && !cur.some(function (y) { return y.text === x.text; }); })
          .map(function (x, i) { return { id: newId(i), text: x.text, done: false }; });
        setList(dayView, cur.concat(add));
        save(add.length + ' item' + (add.length > 1 ? 's' : '') + ' brought over.');
      }
      return true;
    }

    function change(e) {
      var c = e.target.closest('[data-dchk]');
      if (!c) return false;
      var it = list(dayView).find(function (x) { return x.id === c.dataset.dchk; });
      if (it) {
        it.done = c.checked; it.at = c.checked ? new Date().toISOString() : null;
        save();
        if (c.checked && list(dayView).every(function (x) { return x.done; })) F.toast('Everything ticked off. Great day!');
      }
      return true;
    }

    function submit(form) {
      if (form.id !== 'dailyAdd') return false;
      setList(dayView, list(dayView).concat([{ id: newId(), text: $('#dailyText').value.trim(), done: false }]));
      prune();
      save();
      var t = $('#dailyText'); if (t) t.focus();
      return true;
    }

    return { html: html, summary: summary, click: click, change: change, submit: submit, reset: function () { dayView = null; } };
  };
})();
