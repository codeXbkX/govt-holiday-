// Builds the static site in ./site from data/holidays-2027.json.
// Usage: SITE_URL=https://your-domain.com node build.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = import.meta.dirname;
const OUT = join(ROOT, 'site');
const SITE_URL = (process.env.SITE_URL || 'https://assam-holidays.example.com').replace(/\/$/, '');
const SITE_NAME = 'Assam Holidays 2027';
const UPDATED = '2026-12-17';
const DTSTAMP = '20261217T000000Z';

const data = JSON.parse(readFileSync(join(ROOT, 'data/holidays-2027.json'), 'utf8'));
const { year, source } = data;

// ---------- dates ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const parse = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = (dt) => dt.toISOString().slice(0, 10);
const ymd = (isoDate) => isoDate.replaceAll('-', '');
const addDays = (isoDate, n) => { const dt = parse(isoDate); dt.setUTCDate(dt.getUTCDate() + n); return iso(dt); };
const weekday = (isoDate) => DAYS[parse(isoDate).getUTCDay()];
const monthIndex = (isoDate) => Number(isoDate.slice(5, 7)) - 1;
const dayNum = (isoDate) => Number(isoDate.slice(8, 10));
const longDate = (isoDate) => `${dayNum(isoDate)} ${MONTHS[monthIndex(isoDate)]} ${year}`;

// The Saka year turns on 1 Chaitra (22 March); the Bhaskarabda year on 1 Bohag (15 April).
const sakaYear = (isoDate) => (isoDate >= `${year}-03-22` ? 1949 : 1948);
const bhaskarYear = (isoDate) => (isoDate >= `${year}-04-15` ? 1434 : 1433);

const CATEGORIES = {
  gazetted: { label: 'Gazetted holiday', short: 'Gazetted' },
  half: { label: 'Half holiday', short: 'Half holiday' },
  bank: { label: 'Bank holiday (NI Act)', short: 'Bank' },
  restricted: { label: 'Restricted holiday', short: 'Restricted' },
  saturday: { label: 'Office holiday (2nd/4th Saturday)', short: 'Saturday' },
};

function enrich(list, category) {
  return list.map((h) => {
    const wd = weekday(h.date);
    if (!wd.startsWith(h.day)) throw new Error(`${category} ${h.date} ${h.name}: notification says ${h.day}, calendar says ${wd}`);
    return {
      ...h,
      category,
      weekday: wd,
      sakaFull: `${h.saka} ${sakaYear(h.date)}`,
      assameseFull: `${h.assamese} ${bhaskarYear(h.date)}`,
    };
  });
}

const gazetted = enrich(data.gazetted, 'gazetted');
const half = enrich(data.half, 'half');
const bank = enrich(data.bank, 'bank');
const restricted = enrich(data.restricted, 'restricted');

// 2nd and 4th Saturdays are office holidays (clause 4 of the notification).
const gazettedByDate = new Map(gazetted.map((h) => [h.date, h]));
const saturdays = [];
for (let m = 0; m < 12; m++) {
  let count = 0;
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, m, d));
    if (dt.getUTCMonth() !== m) break;
    if (dt.getUTCDay() !== 6) continue;
    count++;
    if (count === 2 || count === 4) {
      const date = iso(dt);
      const clash = gazettedByDate.get(date);
      saturdays.push({
        date, weekday: 'Saturday', category: 'saturday', aka: [],
        name: `${count === 2 ? '2nd' : '4th'} Saturday`,
        note: clash ? `Also ${clash.name}` : '',
        clash: Boolean(clash),
      });
    }
  }
}

// ---------- text helpers ----------

const esc = (s) => String(s).replace(/'/g, '’').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function describe(h) {
  const lines = [`${CATEGORIES[h.category].label}, Government of Assam ${year}.`];
  if (h.note) lines.push(h.note + '.');
  if (h.category === 'restricted') lines.push('Employees may take any 2 restricted holidays in the year.');
  if (h.assameseFull) lines.push(`Assamese calendar: ${h.assameseFull}`);
  if (h.sakaFull) lines.push(`National calendar: ${h.sakaFull} Saka`);
  lines.push(`Source: GAD notification, ${source.file}.`, SITE_URL + '/');
  return lines.join('\n');
}

function googleLink(h) {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle(h),
    dates: `${ymd(h.date)}/${ymd(addDays(h.date, 1))}`,
    details: describe(h),
    location: 'Assam, India',
  });
  return `https://calendar.google.com/calendar/render?${p}`;
}

function eventTitle(h) {
  switch (h.category) {
    case 'half': return `${h.name} (half holiday from 1 PM)`;
    case 'restricted': return `${h.name} (restricted holiday)`;
    case 'bank': return `${h.name} (bank holiday)`;
    case 'saturday': return `${h.name}: office holiday`;
    default: return h.name;
  }
}

// ---------- iCalendar ----------

const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function fold(line) {
  // RFC 5545: lines longer than 75 octets are folded with CRLF + space.
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--; // never split a UTF-8 character
    parts.push(bytes.subarray(start, end).toString('utf8'));
    start = end;
    limit = 74;
  }
  return parts.join('\r\n ');
}

// Consecutive days with the same name in the same category become one multi-day event.
function mergeRuns(list) {
  const out = [];
  for (const h of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
    const prev = out.at(-1);
    if (prev && prev.name === h.name && prev.category === h.category && addDays(prev.end, 1) === h.date) {
      prev.end = h.date;
      continue;
    }
    out.push({ ...h, end: h.date });
  }
  return out;
}

function buildIcs({ name, description, events }) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${SITE_NAME}//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, `X-WR-CALDESC:${icsText(description)}`, 'X-WR-TIMEZONE:Asia/Kolkata',
    'REFRESH-INTERVAL;VALUE=DURATION:P1D', 'X-PUBLISHED-TTL:P1D',
  ];
  for (const h of mergeRuns(events)) {
    const days = (parse(h.end) - parse(h.date)) / 864e5 + 1;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${ymd(h.date)}-${h.category}-${slug(h.name)}@assam-holidays-${year}`,
      `DTSTAMP:${DTSTAMP}`,
      `DTSTART;VALUE=DATE:${ymd(h.date)}`,
      `DTEND;VALUE=DATE:${ymd(addDays(h.end, 1))}`,
      `SUMMARY:${icsText(eventTitle(h))}`,
      `DESCRIPTION:${icsText(describe(h) + (days > 1 ? `\n${days} days, ${longDate(h.date)} to ${longDate(h.end)}.` : ''))}`,
      `CATEGORIES:${icsText(CATEGORIES[h.category].label)}`,
      'LOCATION:Assam\\, India',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

const CALENDARS = [
  {
    file: 'assam-office-holidays-2027.ics',
    name: 'Assam Govt Office Holidays 2027',
    title: 'Office holidays',
    blurb: 'Gazetted holidays, the Lakshmi Puja half day and every 2nd and 4th Saturday. The one most government staff want.',
    events: [...gazetted, ...half, ...saturdays.filter((s) => !s.clash)],
  },
  {
    file: 'assam-gazetted-holidays-2027.ics',
    name: 'Assam Gazetted Holidays 2027',
    title: 'Gazetted holidays only',
    blurb: 'The 37 public holidays and the half day, without Saturdays.',
    events: [...gazetted, ...half],
  },
  {
    file: 'assam-restricted-holidays-2027.ics',
    name: 'Assam Restricted Holidays 2027',
    title: 'Restricted holidays',
    blurb: 'All 39 optional days. Each employee may take any two.',
    events: restricted,
  },
  {
    file: 'assam-bank-holidays-2027.ics',
    name: 'Assam Bank Holidays 2027',
    title: 'Bank holidays',
    blurb: 'Days declared under the Negotiable Instruments Act, plus the 1 April account closing.',
    events: bank,
  },
  {
    file: 'assam-all-holidays-2027.ics',
    name: 'Assam All Holidays 2027',
    title: 'Everything',
    blurb: 'Gazetted, half, restricted and bank-only days with the office Saturdays, labelled by type.',
    events: [...gazetted, ...half, ...restricted, ...bank.filter((b) => !gazettedByDate.has(b.date)), ...saturdays.filter((s) => !s.clash)],
  },
];

const calUrl = (file) => `${SITE_URL}/calendars/${file}`;
const webcal = (file) => calUrl(file).replace(/^https?:/, 'webcal:');
const googleSubscribe = (file) => `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal(file))}`;
const outlookSubscribe = (c) => `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(calUrl(c.file))}&name=${encodeURIComponent(c.name)}`;

// ---------- HTML pieces ----------

const searchText = (h) => [h.name, ...(h.aka || []), h.note || '', MONTHS[monthIndex(h.date)], h.weekday].join(' ').toLowerCase();

function row(h) {
  const m = MONTHS[monthIndex(h.date)];
  const aka = h.aka?.length ? `<span class="aka">${esc(h.aka.join(', '))}</span>` : '';
  const note = h.note ? `<span class="note">${esc(h.note)}</span>` : '';
  const local = h.assameseFull
    ? `<td class="cal"><span class="cal-label">Assamese</span> ${esc(h.assameseFull)}</td><td class="cal"><span class="cal-label">Saka</span> ${esc(h.sakaFull)}</td>`
    : '<td class="cal"></td><td class="cal"></td>';
  return `<tr data-date="${h.date}" data-search="${esc(searchText(h))}">
<td class="date"><time datetime="${h.date}"><span class="d">${dayNum(h.date)}</span> <span class="m">${m.slice(0, 3)}</span></time><span class="wd">${h.weekday}</span></td>
<td class="name"><span class="title">${esc(h.name)}</span>${aka}${note}</td>
${local}
<td class="act"><a href="${esc(googleLink(h))}" target="_blank" rel="noopener nofollow" aria-label="Add ${esc(h.name)} on ${longDate(h.date)} to Google Calendar">Google</a><button type="button" class="ics-btn" data-ics="${h.category}:${h.date}" aria-label="Download ${esc(h.name)} as a calendar file">Apple / Outlook</button></td>
</tr>`;
}

function table(list, id, caption) {
  const byMonth = new Map();
  for (const h of list) {
    const m = monthIndex(h.date);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(h);
  }
  const groups = [...byMonth.entries()].map(([m, rows]) => `<tbody>
<tr class="month-row"><th colspan="5" scope="rowgroup" id="${id}-${MONTHS[m].slice(0, 3).toLowerCase()}">${MONTHS[m]}</th></tr>
${rows.map(row).join('\n')}
</tbody>`).join('\n');
  return `<table class="list">
<caption class="visually-hidden">${esc(caption)}</caption>
<thead><tr><th scope="col">Date</th><th scope="col">Holiday</th><th scope="col">Assamese calendar</th><th scope="col">National (Saka)</th><th scope="col"><span class="visually-hidden">Add to calendar</span></th></tr></thead>
${groups}
</table>`;
}

const PANELS = [
  { id: 'gazetted', tab: 'Gazetted', count: gazetted.length, list: gazetted, head: `${gazetted.length} gazetted holidays`, intro: 'Government offices and all Revenue and Magisterial Courts in Assam stay closed.' },
  { id: 'restricted', tab: 'Restricted', count: restricted.length, list: restricted, head: `${restricted.length} restricted holidays`, intro: 'Optional days. Each employee may take any two of them in 2027.' },
  { id: 'bank', tab: 'Bank', count: bank.length, list: bank, head: 'Bank holidays', intro: `${bank.length - 1} public holidays under the Negotiable Instruments Act, 1881, plus 1 April, when nationalised banks hold no public transactions.` },
  { id: 'half', tab: 'Half day', count: half.length, list: half, head: 'Half holiday', intro: 'Offices and courts close at 1 PM.' },
  { id: 'saturdays', tab: 'Saturdays', count: saturdays.length, list: saturdays, head: '2nd and 4th Saturdays', intro: 'Every 2nd and 4th Saturday is an office holiday. All other Saturdays are full working days.' },
];

function panels() {
  return PANELS.map((p, i) => `<section class="panel" id="${p.id}" role="tabpanel" aria-labelledby="tab-${p.id}" tabindex="0"${i ? ' data-inactive' : ''}>
<div class="panel-head"><h3>${esc(p.head)}</h3><p>${esc(p.intro)}</p></div>
${table(p.list, p.id, `${p.head}, Assam ${year}`)}
<p class="empty" hidden>No ${esc(p.tab.toLowerCase())} holiday matches that search.</p>
</section>`).join('\n');
}

function tabs() {
  return PANELS.map((p, i) => `<a class="tab" role="tab" id="tab-${p.id}" href="#${p.id}" aria-controls="${p.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${p.tab} <span class="count">${p.count}</span></a>`).join('');
}

// Year at a glance: twelve small month grids.
function yearGrid() {
  const marks = new Map();
  const mark = (date, cls, label) => { const m = marks.get(date) || { cls: new Set(), labels: [] }; m.cls.add(cls); m.labels.push(label); marks.set(date, m); };
  gazetted.forEach((h) => mark(h.date, 'g', h.name));
  half.forEach((h) => mark(h.date, 'h', `${h.name} (half day)`));
  restricted.forEach((h) => mark(h.date, 'r', `${h.name} (restricted)`));
  saturdays.forEach((s) => mark(s.date, 's', s.name));
  bank.filter((b) => !gazettedByDate.has(b.date)).forEach((b) => mark(b.date, 'b', `${b.name} (banks)`));

  return MONTHS.map((name, m) => {
    const first = new Date(Date.UTC(year, m, 1)).getUTCDay();
    const len = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push('<td></td>');
    for (let d = 1; d <= len; d++) {
      const date = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const mk = marks.get(date);
      const sun = new Date(Date.UTC(year, m, d)).getUTCDay() === 0;
      const cls = [...(mk?.cls || []), sun ? 'sun' : ''].filter(Boolean).join(' ');
      const title = mk ? ` title="${esc(`${d} ${name.slice(0, 3)}: ${mk.labels.join('; ')}`)}"` : '';
      cells.push(`<td${cls ? ` class="${cls}"` : ''}${title}>${mk ? `<span class="visually-hidden">${esc(mk.labels.join('; '))}, </span>` : ''}${d}</td>`);
    }
    while (cells.length % 7) cells.push('<td></td>');
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(`<tr>${cells.slice(i, i + 7).join('')}</tr>`);
    const n = gazetted.filter((h) => monthIndex(h.date) === m).length;
    return `<figure class="mini">
<figcaption><span class="mini-name">${name}</span> <span class="mini-count">${n ? `${n} gazetted` : 'none gazetted'}</span></figcaption>
<table><caption class="visually-hidden">${name} ${year}</caption>
<thead><tr>${['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => `<th scope="col" abbr="${DAYS.find((x) => x.startsWith(d))}">${d}</th>`).join('')}</tr></thead>
<tbody>${weeks.join('')}</tbody></table>
</figure>`;
  }).join('\n');
}

function calendarRows() {
  return CALENDARS.map((c, i) => `<tr${i === 0 ? ' class="recommended"' : ''}>
<th scope="row"><span class="cal-title">${esc(c.title)}</span>${i === 0 ? ' <span class="rec">Recommended</span>' : ''}<span class="cal-blurb">${esc(c.blurb)}</span></th>
<td><a data-sub="google" data-file="${c.file}" href="${esc(googleSubscribe(c.file))}" target="_blank" rel="noopener">Google Calendar</a></td>
<td><a data-sub="webcal" data-file="${c.file}" href="${esc(webcal(c.file))}">iPhone and Mac</a></td>
<td><a data-sub="outlook" data-file="${c.file}" data-name="${esc(c.name)}" href="${esc(outlookSubscribe(c))}" target="_blank" rel="noopener">Outlook</a></td>
<td><a href="calendars/${c.file}" download>Download .ics</a></td>
</tr>`).join('\n');
}

const FAQ = [
  ['How many government holidays are there in Assam in 2027?',
    `The notification lists ${gazetted.length} gazetted holidays and one half holiday (Lakshmi Puja, 15 October, from 1 PM). On top of these, every 2nd and 4th Saturday is an office holiday, and each employee may take 2 of the ${restricted.length} restricted holidays.`],
  ['When is Bohag Bihu in 2027?',
    'Bohag Bihu is a three-day holiday from Wednesday 14 April to Friday 16 April 2027. The Assamese new year, 1 Bohag 1434, falls on 15 April. Banks are also closed on all three days.'],
  ['When are the Durga Puja holidays in Assam in 2027?',
    'Durga Puja runs from Thursday 7 October to Saturday 9 October 2027, followed by Vijoya Dashomi on Sunday 10 October. Lakshmi Puja on Friday 15 October is a half holiday.'],
  ['Are 2nd and 4th Saturdays holidays for Assam government offices?',
    'Yes. Clause 4 of the notification makes all 2nd and 4th Saturdays holidays. Every other Saturday is a full working day.'],
  ['What is a restricted holiday?',
    `It is an optional holiday. The list has ${restricted.length} of them, covering festivals of different communities, and each employee may choose any two in the year.`],
  ['Do these holidays apply to schools and colleges?',
    'Not automatically. Educational institutions and medical and engineering colleges follow this list only if they adopt it, and they are encouraged to keep fewer holidays in their academic calendars.'],
  ['How do I add the Assam holidays to Google Calendar?',
    'Pick a calendar in the “Add to your calendar” section and choose Google Calendar. It opens Google Calendar with the subscription ready to confirm. You can also download the .ics file and import it from Settings, Import and export.'],
];

// ---------- page ----------

const firstHoliday = [...gazetted, ...half].sort((a, b) => a.date.localeCompare(b.date))[0];
const clientData = {
  year,
  site: SITE_URL,
  source: source.file,
  items: [...gazetted, ...half, ...bank, ...restricted, ...saturdays].map((h) => ({
    c: h.category, d: h.date, n: h.name, w: h.weekday, a: h.assameseFull || '', s: h.sakaFull || '', note: h.note || '',
  })),
};

const TITLE = `Assam Govt Holiday List ${year}: Gazetted, Bank & Restricted Holidays`;
const DESCRIPTION = `Assam Government holiday list ${year} from the official GAD notification: ${gazetted.length} gazetted, ${bank.length - 1} bank and ${restricted.length} restricted holidays. Add them to Google Calendar, iPhone or Outlook.`;

const jsonLd = [
  {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${SITE_URL}/#page`,
    url: `${SITE_URL}/`,
    name: TITLE,
    description: DESCRIPTION,
    inLanguage: 'en-IN',
    dateModified: UPDATED,
    isPartOf: { '@type': 'WebSite', '@id': `${SITE_URL}/#site`, name: SITE_NAME, url: `${SITE_URL}/` },
    about: { '@type': 'Place', name: 'Assam, India' },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: `Assam Government Holiday List ${year}`,
    description: `Gazetted, half, bank (NI Act) and restricted holidays for ${year} declared by the General Administration Department, Government of Assam, with Assamese (Bhaskarabda) and national (Saka) calendar dates.`,
    url: `${SITE_URL}/`,
    keywords: ['Assam holidays 2027', 'Assam government holiday list', 'Bihu 2027', 'Assam bank holidays 2027', 'restricted holidays Assam'],
    temporalCoverage: `${year}-01-01/${year}-12-31`,
    spatialCoverage: { '@type': 'Place', name: 'Assam, India' },
    isBasedOn: `${SITE_URL}/${source.pdf}`,
    dateModified: UPDATED,
    distribution: [
      { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${SITE_URL}/assam-holidays-${year}.csv` },
      ...CALENDARS.map((c) => ({ '@type': 'DataDownload', encodingFormat: 'text/calendar', name: c.name, contentUrl: calUrl(c.file) })),
    ],
  },
  {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  },
];

const ldScript = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

const html = `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(TITLE)}</title>
<meta name="description" content="${esc(DESCRIPTION)}">
<link rel="canonical" href="${SITE_URL}/">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#f3e9d8">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="Assam Government Holiday List ${year}">
<meta property="og:description" content="${esc(DESCRIPTION)}">
<meta property="og:url" content="${SITE_URL}/">
<meta property="og:image" content="${SITE_URL}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="en_IN">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Assam Government Holiday List ${year}">
<meta name="twitter:description" content="${esc(DESCRIPTION)}">
<meta name="twitter:image" content="${SITE_URL}/og-image.png">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<link rel="alternate" type="text/calendar" title="Assam Govt Office Holidays ${year}" href="calendars/${CALENDARS[0].file}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500&family=Archivo+Narrow:wght@600&family=Yeseva+One&display=swap" rel="stylesheet">
<link rel="stylesheet" href="styles.css">
<script>document.documentElement.classList.add('js')</script>
${jsonLd.map(ldScript).join('\n')}
</head>
<body>
<a class="skip" href="#holidays">Skip to the holiday list</a>
<header class="site-head">
<nav class="container nav" aria-label="Main">
<a class="wordmark" href="./">Assam Holidays <span>${year}</span></a>
<ul>
<li><a href="#holidays">Holidays</a></li>
<li><a href="#year">Year view</a></li>
<li><a href="#calendar">Add to calendar</a></li>
<li><a href="#faq">FAQ</a></li>
</ul>
</nav>
</header>

<main>
<section class="hero container" aria-labelledby="hero-title">
<div class="hero-copy">
<h1 id="hero-title">Assam Government Holiday List ${year}</h1>
<p class="lead">Every holiday from the official notification, ready for your calendar.</p>
<div class="actions">
<a class="btn" data-sub="google" data-file="${CALENDARS[0].file}" href="${esc(googleSubscribe(CALENDARS[0].file))}" target="_blank" rel="noopener">Add to Google Calendar</a>
<a class="btn--secondary" href="#calendar">iPhone, Outlook and others</a>
</div>
</div>
<figure class="well next" id="next">
<div class="next-date"><time id="next-time" datetime="${firstHoliday.date}"><span class="next-d" id="next-d">${dayNum(firstHoliday.date)}</span><span class="next-m" id="next-m">${MONTHS[monthIndex(firstHoliday.date)]}</span></time><span class="next-wd" id="next-wd">${firstHoliday.weekday}</span></div>
<p class="next-name" id="next-name">${esc(firstHoliday.name)}</p>
<p class="next-when" id="next-when" role="status">${esc(firstHoliday.assameseFull)}</p>
<figcaption id="next-cap">The first holiday of ${year}</figcaption>
<dl class="ledger">
<div><dt>Gazetted holidays</dt><dd>${gazetted.length}</dd></div>
<div><dt>Restricted, pick any 2</dt><dd>${restricted.length}</dd></div>
<div><dt>Bank holidays, NI Act</dt><dd>${bank.length - 1}</dd></div>
<div><dt>2nd and 4th Saturdays</dt><dd>${saturdays.length}</dd></div>
</dl>
</figure>
</section>

<section class="holidays container" id="holidays" aria-labelledby="holidays-title">
<div class="section-head">
<h2 id="holidays-title">All ${year} holidays, month by month</h2>
<p>Dates as notified by the General Administration Department, with the Assamese and Saka calendar days alongside.</p>
</div>
<div class="toolbar">
<div class="tabs" role="tablist" aria-label="Holiday type">${tabs()}</div>
<label class="search"><span class="visually-hidden">Search holidays</span><input type="search" id="search" placeholder="Search: Bihu, Eid, Durga Puja" autocomplete="off"></label>
</div>
${panels()}
</section>

<section class="year band--ink" id="year" aria-labelledby="year-title">
<div class="container">
<div class="section-head">
<h2 id="year-title">The year at a glance</h2>
<ul class="legend" aria-label="Legend">
<li><span class="key g" aria-hidden="true">7</span> Gazetted holiday</li>
<li><span class="key h" aria-hidden="true">7</span> Half day</li>
<li><span class="key r" aria-hidden="true">7</span> Restricted</li>
<li><span class="key s" aria-hidden="true">7</span> 2nd and 4th Saturday</li>
<li><span class="key b" aria-hidden="true">7</span> Banks only</li>
</ul>
</div>
<div class="months">
${yearGrid()}
</div>
</div>
</section>

<section class="calendar container" id="calendar" aria-labelledby="calendar-title">
<div class="section-head">
<h2 id="calendar-title">Add to your calendar</h2>
<p>Subscribe and your phone stays in step if the government revises a date. Download for a one-time copy.</p>
</div>
<table class="cals">
<caption class="visually-hidden">Calendar files and subscribe links</caption>
<thead><tr><th scope="col">Calendar</th><th scope="col">Subscribe</th><th scope="col"><span class="visually-hidden">Subscribe on Apple</span></th><th scope="col"><span class="visually-hidden">Subscribe in Outlook</span></th><th scope="col">File</th></tr></thead>
<tbody>
${calendarRows()}
</tbody>
</table>
<div class="howto">
<div>
<h3>Google Calendar</h3>
<ol><li>Download an .ics file above.</li><li>On a computer, open Google Calendar, then Settings, then Import and export.</li><li>Choose the file and the calendar to add it to.</li></ol>
</div>
<div>
<h3>iPhone and iPad</h3>
<ol><li>Tap iPhone and Mac above.</li><li>Confirm Subscribe, then Add.</li><li>The holidays show in the Calendar app on every Apple device.</li></ol>
</div>
<div>
<h3>Android</h3>
<ol><li>Subscribe with Google Calendar above.</li><li>In the Calendar app, open Settings and turn on sync for the new calendar.</li></ol>
</div>
<div>
<h3>Outlook</h3>
<ol><li>Tap Outlook above to subscribe on Outlook.com.</li><li>In Outlook for Windows, use Add calendar, then Upload from file.</li></ol>
</div>
</div>
</section>

<section class="notes band--paper" id="rules" aria-labelledby="rules-title">
<div class="container notes-grid">
<h2 id="rules-title">What else the notification says</h2>
<ol class="clauses">
<li><span class="clause">4</span><p>All 2nd and 4th Saturdays are holidays. Every other Saturday is a full working day.</p></li>
<li><span class="clause">5</span><p>Each employee may take 2 days from the restricted holiday list.</p></li>
<li><span class="clause">6</span><p>If a festival does not fall on the notified day, a revised date will be issued.</p></li>
<li><span class="clause">7</span><p>Each District Commissioner may declare one local holiday. For Kamrup (Metro), the GAD may declare two with the Chief Minister’s approval.</p></li>
<li><span class="clause">9</span><p>Schools, colleges and medical and engineering colleges follow this list only if they adopt it.</p></li>
</ol>
</div>
</section>

<section class="faq container" id="faq" aria-labelledby="faq-title">
<h2 id="faq-title">Questions people ask</h2>
<div class="faq-list">
${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n')}
</div>
</section>
</main>

<footer class="site-foot">
<div class="container foot">
<p class="foot-mark">Assam Holidays ${year}</p>
<div class="foot-body">
<p>Compiled from the notification of the General Administration Department, Government of Assam, ${esc(source.file)}, digitally signed on 15 December 2026. This is an independent reference site, not a government website. Check the official notification before relying on a date.</p>
<ul>
<li><a href="${source.pdf}">Official notification (PDF)</a></li>
<li><a href="${source.website}" rel="noopener">gad.assam.gov.in</a></li>
<li><a href="assam-holidays-${year}.csv" download>Download as CSV</a></li>
</ul>
<p class="updated">Last checked <time datetime="${UPDATED}">17 December 2026</time></p>
</div>
</div>
</footer>

<script type="application/json" id="holiday-data">${JSON.stringify(clientData).replace(/</g, '\\u003c')}</script>
<script src="app.js" defer></script>
</body>
</html>
`;

// ---------- write ----------

if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(join(OUT, 'calendars'), { recursive: true });

writeFileSync(join(OUT, 'index.html'), html);
for (const c of CALENDARS) {
  writeFileSync(join(OUT, 'calendars', c.file), buildIcs({
    name: c.name,
    description: `${c.blurb} Source: GAD notification, Government of Assam (${source.file}). ${SITE_URL}/`,
    events: c.events,
  }));
}

const csvCell = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
const csvRows = [['Date', 'Day', 'Holiday', 'Type', 'Assamese calendar', 'National calendar (Saka)', 'Note']];
for (const h of [...gazetted, ...half, ...restricted, ...bank, ...saturdays].sort((a, b) => a.date.localeCompare(b.date))) {
  csvRows.push([h.date, h.weekday, h.name, CATEGORIES[h.category].label, h.assameseFull || '', h.sakaFull || '', h.note || '']);
}
writeFileSync(join(OUT, `assam-holidays-${year}.csv`), '\ufeff' + csvRows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');

writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${SITE_URL}/</loc><lastmod>${UPDATED}</lastmod><changefreq>monthly</changefreq><priority>1.0</priority></url>
</urlset>
`);
writeFileSync(join(OUT, 'site.webmanifest'), JSON.stringify({
  name: `Assam Government Holiday List ${year}`, short_name: SITE_NAME, start_url: './', display: 'standalone',
  background_color: '#f3e9d8', theme_color: '#f3e9d8',
  icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' }, { src: 'apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
}, null, 2));

// Netlify and Cloudflare Pages read _headers; Vercel reads vercel.json.
writeFileSync(join(OUT, '_headers'), `/calendars/*\n  Content-Type: text/calendar; charset=utf-8\n  Access-Control-Allow-Origin: *\n  Cache-Control: public, max-age=3600\n`);
writeFileSync(join(OUT, 'vercel.json'), JSON.stringify({
  headers: [{ source: '/calendars/(.*)', headers: [
    { key: 'Content-Type', value: 'text/calendar; charset=utf-8' },
    { key: 'Access-Control-Allow-Origin', value: '*' },
    { key: 'Cache-Control', value: 'public, max-age=3600' },
  ] }],
}, null, 2));

for (const f of ['styles.css', 'tokens.css', 'base.css', 'app.js', 'favicon.svg', 'og-image.png', 'apple-touch-icon.png']) {
  if (existsSync(join(ROOT, 'src', f))) copyFileSync(join(ROOT, 'src', f), join(OUT, f));
}
copyFileSync(join(ROOT, 'Holiday List 2027 Assam_0.pdf'), join(OUT, source.pdf));

console.log(`Built ${OUT} for ${SITE_URL}`);
console.log(`  ${gazetted.length} gazetted, ${half.length} half, ${bank.length} bank, ${restricted.length} restricted, ${saturdays.length} Saturdays`);
for (const c of CALENDARS) console.log(`  calendars/${c.file}: ${mergeRuns(c.events).length} events`);
