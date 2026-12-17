(() => {
  const data = JSON.parse(document.getElementById('holiday-data').textContent);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const LABELS = { gazetted: 'Gazetted holiday', half: 'Half holiday', bank: 'Bank holiday (NI Act)', restricted: 'Restricted holiday', saturday: 'Office holiday (2nd/4th Saturday)' };

  // Today's date in India, as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  // ---------- next holiday ----------
  const offDays = data.items.filter((h) => h.c === 'gazetted' || h.c === 'half').sort((a, b) => a.d.localeCompare(b.d));
  const next = offDays.find((h) => h.d >= today);
  const $ = (id) => document.getElementById(id);

  if (next) {
    const n = daysBetween(today, next.d);
    $('next-time').setAttribute('datetime', next.d);
    $('next-d').textContent = Number(next.d.slice(8));
    $('next-m').textContent = MONTHS[Number(next.d.slice(5, 7)) - 1];
    $('next-wd').textContent = next.w;
    $('next-name').textContent = next.n + (next.c === 'half' ? ' (half day from 1 PM)' : '');
    $('next-when').textContent = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days, ${next.a}`;
    $('next-cap').textContent = 'Next government holiday';
  } else {
    $('next-cap').textContent = `The ${data.year} list has ended`;
  }

  // ---------- rows: past and next ----------
  document.querySelectorAll('tr[data-date]').forEach((tr) => {
    if (tr.dataset.date < today) tr.classList.add('is-past');
  });
  if (next) document.querySelectorAll(`#gazetted tr[data-date="${next.d}"], #half tr[data-date="${next.d}"]`).forEach((tr) => tr.classList.add('is-next'));

  // ---------- tabs ----------
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = (tab, focus) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).toggleAttribute('data-inactive', !on);
    });
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      select(tab);
      history.replaceState(null, '', tab.getAttribute('href'));
    });
    tab.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { e.preventDefault(); select(tabs[(i + step + tabs.length) % tabs.length], true); }
      if (e.key === 'Home') { e.preventDefault(); select(tabs[0], true); }
      if (e.key === 'End') { e.preventDefault(); select(tabs.at(-1), true); }
    });
  });
  const fromHash = tabs.find((t) => t.getAttribute('href') === location.hash);
  if (fromHash) select(fromHash);

  // ---------- search ----------
  const search = $('search');
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase().replace(/'/g, '’');
    document.querySelectorAll('.panel').forEach((panel) => {
      let shown = 0;
      panel.querySelectorAll('tbody').forEach((tb) => {
        let inGroup = 0;
        tb.querySelectorAll('tr[data-date]').forEach((tr) => {
          const hit = !q || tr.dataset.search.includes(q);
          tr.hidden = !hit;
          if (hit) inGroup++;
        });
        tb.hidden = inGroup === 0;
        shown += inGroup;
      });
      panel.querySelector('.empty').hidden = shown > 0;
      const tab = document.querySelector(`[aria-controls="${panel.id}"] .count`);
      if (tab) tab.textContent = shown;
    });
    // Jump to the first tab with a match if the current one has none.
    const current = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
    if (q && current.querySelector('.count').textContent === '0') {
      const firstHit = tabs.find((t) => t.querySelector('.count').textContent !== '0');
      if (firstHit) select(firstHit);
    }
  });

  // ---------- subscribe links follow the host the page is served from ----------
  if (/^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname)) {
    const base = new URL('calendars/', location.href).href;
    document.querySelectorAll('a[data-sub]').forEach((a) => {
      const https = base + a.dataset.file;
      const webcal = https.replace(/^https?:/, 'webcal:');
      if (a.dataset.sub === 'google') a.href = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
      if (a.dataset.sub === 'webcal') a.href = webcal;
      if (a.dataset.sub === 'outlook') a.href = `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${encodeURIComponent(a.dataset.name)}`;
    });
  }

  // ---------- one holiday as an .ics file ----------
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const compact = (d) => d.replaceAll('-', '');
  const nextDay = (d) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ics]');
    if (!btn) return;
    const [c, d] = btn.dataset.ics.split(':');
    const h = data.items.find((x) => x.c === c && x.d === d);
    if (!h) return;
    const title = c === 'half' ? `${h.n} (half holiday from 1 PM)` : c === 'restricted' ? `${h.n} (restricted holiday)` : c === 'bank' ? `${h.n} (bank holiday)` : c === 'saturday' ? `${h.n}: office holiday` : h.n;
    const desc = [`${LABELS[c]}, Government of Assam ${data.year}.`, h.note, h.a && `Assamese calendar: ${h.a}`, h.s && `National calendar: ${h.s} Saka`, `Source: GAD notification, ${data.source}.`].filter(Boolean).join('\n');
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Assam Holidays 2027//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${compact(d)}-${c}-single@assam-holidays-${data.year}`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
      `DTSTART;VALUE=DATE:${compact(d)}`,
      `DTEND;VALUE=DATE:${compact(nextDay(d))}`,
      `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc(desc)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${h.n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${d}.ics` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
})();
