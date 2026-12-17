    // Old one-page links (e.g. 4orthspace.com/#founding on printed posters) go to the new pages.
    (function () {
      var map = { about: 'about.html', founding: 'founding.html', memberships: 'memberships.html', spaces: 'spaces.html', services: 'services.html', contact: 'contact.html', classes: 'classes.html' };
      var h = (location.hash || '').slice(1);
      if (map[h] && !document.getElementById(h)) location.replace(map[h]);
    })();

    function toggleMenu(el) {
      const menu = document.getElementById('mobileMenu');
      menu.classList.toggle('open');
    }
    function closeMobileMenu() {
      document.getElementById('mobileMenu').classList.remove('open');
    }

    let billingYearly = false;
    function toggleBilling() {
      billingYearly = !billingYearly;
      const knob = document.getElementById('billing-knob');
      const lblMonthly = document.getElementById('lbl-monthly');
      const lblYearly = document.getElementById('lbl-yearly');
      knob.style.left = billingYearly ? '25px' : '3px';
      lblMonthly.style.color = billingYearly ? 'var(--muted)' : 'var(--text)';
      lblMonthly.style.fontWeight = billingYearly ? '400' : '500';
      lblYearly.querySelector('span') && (lblYearly.childNodes[0].textContent = 'Yearly ');
      document.querySelectorAll('.price-amount').forEach(el => {
        el.textContent = billingYearly ? el.dataset.yearly : el.dataset.monthly;
      });
      document.querySelectorAll('.price-period').forEach(el => {
        el.textContent = billingYearly ? '/year' : '/month';
      });
    }

    // Contact form: opens WhatsApp with the message ready to send to the team.
    function handleSubmit(e) {
      e.preventDefault();
      const f = e.target, val = n => (f.elements[n] ? f.elements[n].value.trim() : '');
      const msg = [
        "Hi 4orth! I'm interested in: " + val('interest'),
        '',
        'Name: ' + val('name'),
        val('email') ? 'Email: ' + val('email') : '',
        val('phone') ? 'Phone: ' + val('phone') : '',
        '',
        val('message')
      ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i < a.length - 1)).join('\n').trim();
      window.open('https://wa.me/2349112222501?text=' + encodeURIComponent(msg), '_blank');
      // Also saved for the team under Messages in the staff portal.
      const sb = window.Forth && window.Forth.sb;
      if (sb) sb.from('contact_messages').insert({
        name: val('name').slice(0, 120), email: val('email').slice(0, 200), phone: val('phone').slice(0, 40),
        interest: val('interest').slice(0, 80), message: val('message').slice(0, 3000)
      }).then(function () {}, function () {});
      const btn = f.querySelector('.form-submit');
      btn.textContent = 'Opened WhatsApp ✓ Press send there';
      setTimeout(() => { btn.textContent = 'Send on WhatsApp →'; }, 6000);
    }

    document.querySelectorAll('a[href^="#"]').forEach(a => {
      a.addEventListener('click', e => {
        const target = document.querySelector(a.getAttribute('href'));
        if (target) {
          e.preventDefault();
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });

    const nav = document.querySelector('nav');
    const heroEl = document.getElementById('hero') || document.querySelector('[data-hero]');
    const heroHeight = heroEl ? heroEl.offsetHeight : 0;
    if (!heroEl) nav.classList.add('scrolled');
    window.addEventListener('scroll', () => {
      if (!heroEl) return;
      nav.classList.toggle('scrolled', window.scrollY > 10);
    }, { passive: true });

    // The header's colours follow whatever is behind it (light or dark).
    (function () {
      function lum(c) {
        var m = c.match(/[\d.]+/g); if (!m) return null; if (m.length > 3 && Number(m[3]) < 0.5) return null;
        var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(+m[0]) + 0.7152 * f(+m[1]) + 0.0722 * f(+m[2]);
      }
      function behind(x, y) {
        var els = document.elementsFromPoint(x, y);
        for (var i = 0; i < els.length; i++) {
          if (nav.contains(els[i])) continue;
          for (var e = els[i]; e && e !== document.documentElement; e = e.parentElement) {
            if (e.tagName === 'IMG' || e.tagName === 'VIDEO' || getComputedStyle(e).backgroundImage !== 'none') return 'dark';
            var l = lum(getComputedStyle(e).backgroundColor); if (l !== null) return l > 0.45 ? 'light' : 'dark';
          }
        }
        return 'light';
      }
      function update() {
        var y = nav.offsetHeight / 2, light = 0;
        [40, innerWidth / 2, innerWidth - 40].forEach(function (x) { if (behind(x, y) === 'light') light++; });
        nav.classList.toggle('on-light', light >= 2);
      }
      var raf;
      addEventListener('scroll', function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); }, { passive: true });
      addEventListener('resize', update); addEventListener('load', update); update();
    })();


    async function submitFounding(e) {
      e.preventDefault();
      const v = id => document.getElementById(id).value.trim();
      const btn = e.target.querySelector('button[type=submit]');
      const sb = window.Forth && window.Forth.sb;
      const done = (title, text) => {
        document.getElementById('f40DoneTitle').textContent = title;
        document.getElementById('f40DoneText').textContent = text;
        document.getElementById('foundingForm').style.display = 'none';
        document.getElementById('foundingSuccess').style.display = 'block';
      };

      // Saved straight to the team's database when the portals are connected.
      if (sb) {
        btn.disabled = true; btn.textContent = 'Sending…';
        const { error } = await sb.from('founding_applications').insert({
          name: v('f40Name'), email: v('f40Email'), phone: v('f40Whatsapp'), work: v('f40Work'),
          days: v('f40Days'), start_pref: v('f40Start'), visit_date: v('f40VisitDate') || null,
          visit_time: v('f40VisitTime'), why: v('f40Why'),
          consent: document.getElementById('f40Consent').checked,
          media_policy: document.getElementById('f40Pics').checked
        });
        btn.disabled = false; btn.textContent = 'Apply';
        if (!error) {
          done('Application received', 'Thank you, ' + v('f40Name').split(' ')[0] + '. We reply to every applicant, usually within two days.');
          return;
        }
        // If saving fails, fall back to WhatsApp so the application isn't lost.
      }

      const date = v('f40VisitDate')
        ? new Date(v('f40VisitDate') + 'T12:00').toLocaleDateString('en-GB', { weekday:'long', day:'numeric', month:'long', year:'numeric' })
        : '';
      const msg = [
        "Hi 4orth! I'd like to apply for a Founding 40 charter seat.",
        '',
        'Name: ' + v('f40Name'),
        'Email: ' + v('f40Email'),
        'Phone / WhatsApp: ' + v('f40Whatsapp'),
        'What I do: ' + v('f40Work'),
        "Days a week I'd come: " + v('f40Days'),
        'Preferred start: ' + v('f40Start'),
        'First visit: ' + date + ' at ' + v('f40VisitTime'),
        v('f40Why') ? 'Working on: ' + v('f40Why') : '',
        '',
        "I've read and agree to the picture & video policy.",
        'Please confirm my charter seat. Thank you!'
      ].filter((l, i, arr) => l !== '' || (arr[i-1] !== '' && arr[i-1] !== undefined)).join('\n');
      window.open('https://wa.me/2349112222501?text=' + encodeURIComponent(msg), '_blank');
      done('Almost there', 'Send the WhatsApp message to finish registering. Our team will confirm your seat.');
    }
    // Live "charter seats claimed" counter.
    (async function () {
      const sb = window.Forth && window.Forth.sb;
      if (!sb) return;
      const { data, error } = await sb.rpc('founding_claimed');
      if (error || typeof data !== 'number') return;
      if (window.f40Rack) window.f40Rack(data);
      const c = document.getElementById('f40Claimed');
      if (!c) return;
      c.textContent = Math.min(data, 40) + ' / ';
      c.hidden = false;
      document.getElementById('f40CountText').innerHTML = data >= 40
        ? 'All charter seats are taken. Apply to join the waitlist.'
        : 'charter seats claimed. Once they\'re gone,<br/>the next members join at public rates.';
    })();
    (function () {
      const d = document.getElementById('f40VisitDate');
      if (d) d.min = new Date().toISOString().slice(0, 10);
    })();
  

    // Founding 40 page: hang one key per seat on the rack.
    (function () {
      if (!document.body.classList.contains('f40-page')) return;
      var rack = document.getElementById('f40Rack');
      window.f40Rack = function (claimed) {
        if (!rack) return;
        var h = '';
        for (var i = 1; i <= 40; i++) h += '<span class="f40-key' + (i <= claimed ? ' taken' : '') + '"><i></i><b>' + (i < 10 ? '0' : '') + i + '</b></span>';
        rack.innerHTML = h;
      };
      window.f40Rack(0);
    })();

    // Classes page: register for a free self-defence class (no sign-in needed).
    // Before dates are announced people register without a date; staff put
    // them on a class later.
    (function () {
      var form = document.getElementById('fcForm');
      if (!form) return;
      var sel = document.getElementById('fcClass'), box = document.getElementById('fcDateBox'), err = document.getElementById('fcErr'), btn = document.getElementById('fcBtn');
      var sb = window.Forth && window.Forth.sb;
      var t12 = function (t) { var h = Number(String(t).slice(0, 2)), m = String(t).slice(3, 5); return (h % 12 || 12) + (m !== '00' ? ':' + m : '') + (h < 12 ? 'am' : 'pm'); };
      var day = function (d) { return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); };
      var label = function (c) { return day(c.date) + ', ' + t12(c.start_time) + '–' + t12(c.end_time); };
      var showErr = function (m) { err.textContent = m; err.hidden = !m; };
      async function load() {
        if (!sb) return;
        var r = await sb.rpc('free_class_dates');
        var open = (!r.error && Array.isArray(r.data) ? r.data : []).filter(function (c) { return c.left > 0; });
        if (!open.length) { box.hidden = true; sel.innerHTML = ''; return; }
        document.getElementById('fcLead').textContent = 'Register for a free self-defence class in a group of six. Pick a date and we\'ll message you on WhatsApp to confirm your place.';
        sel.innerHTML = '<option value="">Choose a date</option>' + open.map(function (c) {
          return '<option value="' + c.id + '">' + label(c) + (c.left <= 2 ? ' · ' + c.left + ' place' + (c.left > 1 ? 's' : '') + ' left' : '') + '</option>';
        }).join('') + '<option value="later">None of these dates work, let me know about new ones</option>';
        box.hidden = false;
      }
      form.addEventListener('submit', async function (e) {
        e.preventDefault(); showErr('');
        var name = document.getElementById('fcName').value.trim(), phone = document.getElementById('fcPhone').value.trim(), email = document.getElementById('fcEmail').value.trim();
        if (!sb) return showErr('Registration isn\'t available right now. Please message us on WhatsApp.');
        if (!box.hidden && !sel.value) return showErr('Please choose a class date.');
        if (!name) return showErr('Please enter your name.');
        if (phone.replace(/\D/g, '').length < 7) return showErr('Please enter your WhatsApp number.');
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return showErr('Please check your email address.');
        var cls = !box.hidden && sel.value && sel.value !== 'later' ? Number(sel.value) : null;
        btn.disabled = true; btn.textContent = 'Registering…';
        var r = await sb.rpc('register_free_class', { p_class: cls, p_name: name, p_phone: phone, p_email: email || null });
        btn.disabled = false; btn.textContent = 'Register for my free class';
        if (r.error) { showErr(r.error.message || 'Something went wrong. Please try again.'); if (/filled|started|running/.test(r.error.message || '')) load(); return; }
        var first = name.split(' ')[0];
        document.getElementById('fcDoneText').textContent = r.data && r.data.waiting
          ? 'Thanks, ' + first + '. Your free class is saved. We\'ll message you on WhatsApp as soon as the dates are announced so you can pick yours.'
          : 'See you on ' + label(r.data) + ', ' + first + '. Your class is at 4orth Space, Guzape, Abuja.';
        if (r.data && r.data.waiting) document.getElementById('fcDoneSmall').innerHTML = 'Questions? Message us on <a href="https://wa.me/2349112222501" target="_blank" rel="noopener">WhatsApp</a>.';
        form.hidden = true; document.getElementById('fcDone').hidden = false;
      });
      load();
    })();
