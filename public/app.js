const byId = id => document.getElementById(id);
const dashboard = byId('dashboard');
const formPage = byId('check-in');
const form = byId('check-in-form');
const toolFields = byId('tool-fields');
const addTool = byId('add-tool');
const submit = byId('submit-button');
const refresh = byId('refresh');
const entriesPanel = byId('entries');
const search = byId('search');
const teamFilter = byId('team-filter');
const notice = byId('notice');
const formError = byId('form-error');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

let entries = null;
let activeLoad;
let submissionId;
let activePage;

function dateInputValue(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function monday() {
  const date = new Date();
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return dateInputValue(date);
}

function setCurrentWeek() {
  const value = monday();
  byId('current-week').textContent = `Week of ${formatWeek(value)}`;
  form.elements.week.value = value;
}

function formatWeek(week) {
  return dateFormat.format(new Date(`${week}T00:00:00Z`));
}

function element(tag, contents, className) {
  const node = document.createElement(tag);
  if (contents !== undefined) node.textContent = contents;
  if (className) node.className = className;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed. Please try again.');
  return data;
}

function reviewCard(tool) {
  const card = element('div', undefined, 'tool-review');
  card.append(element('strong', tool.name), element('span', `★ ${tool.rating} out of 5`, 'rating'), element('p', tool.description));
  if (tool.link) {
    const link = element('a', 'Open tool link');
    link.href = tool.link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `Open link for ${tool.name} (new tab)`);
    card.append(link);
  }
  return card;
}

function showEntry(entry) {
  const details = element('details', undefined, 'entry');
  details.dataset.id = entry.id;
  const summary = element('summary', undefined, 'entry-summary');
  summary.append(element('strong', entry.name), element('span', entry.department), element('span', formatWeek(entry.week), 'entry-week'),
    element('span', entry.tools.length, 'entry-tool-count'), icon('chevron'));

  const body = element('div', undefined, 'entry-body');
  const submitted = element('p', 'Submitted ');
  const timestamp = element('time', timeFormat.format(new Date(entry.submittedAt)));
  timestamp.dateTime = entry.submittedAt;
  submitted.append(timestamp);
  body.append(submitted);

  const fields = element('div', undefined, 'entry-fields');
  for (const [label, value] of [
    ['Weekly accomplishments', entry.accomplishments],
    ['Goals for the upcoming week', entry.goals],
    ['Major challenges / blockers', entry.blockers || 'None reported.'],
  ]) {
    const field = element('div');
    field.append(element('h3', label), element('p', value));
    fields.append(field);
  }
  body.append(fields, element('h3', 'Tools or technologies evaluated'));
  if (entry.tools.length) {
    const reviews = element('div', undefined, 'tool-reviews');
    for (const tool of entry.tools) {
      reviews.append(reviewCard(tool));
    }
    body.append(reviews);
  } else {
    body.append(element('p', 'None reported.'));
  }
  details.append(summary, body);
  return details;
}

function showEmpty(title, description, firstCheckIn = false) {
  const container = element('div', undefined, 'empty-state');
  const mark = element('div', undefined, 'empty-icon blue');
  mark.append(icon('list'));
  container.append(mark, element('h3', title), element('p', description));
  if (firstCheckIn) {
    const link = element('a', 'Write the first check-in', 'button button-secondary');
    link.href = '#check-in';
    container.append(link);
  }
  entriesPanel.replaceChildren(container);
  byId('entry-status').textContent = title;
}

function renderEntries() {
  if (entries === null) return;
  if (!entries.length) {
    showEmpty('No check-ins yet', 'Submit an update to start building your team’s weekly record.', true);
    return;
  }
  const query = search.value.trim().toLowerCase();
  const selectedTeam = teamFilter.value;
  const visible = entries.filter(entry => {
    if (selectedTeam && entry.department.toLowerCase() !== selectedTeam) return false;
    if (!query) return true;
    const fields = [entry.name, entry.department, entry.week, entry.accomplishments, entry.goals, entry.blockers];
    for (const tool of entry.tools) fields.push(tool.name, tool.description);
    return fields.some(value => value.toLowerCase().includes(query));
  });
  if (!visible.length) {
    showEmpty('No matching check-ins', 'Change the search terms or team filter.');
    return;
  }
  const columns = element('div', undefined, 'column-labels');
  columns.append(...['Submitted by', 'Team', 'Week of', 'Tools'].map(label => element('span', label)));
  columns.setAttribute('aria-hidden', 'true');
  const open = new Set(Array.from(entriesPanel.querySelectorAll('details[open]'), row => row.dataset.id));
  const rows = visible.map(entry => {
    const row = showEntry(entry);
    row.open = open.has(entry.id);
    return row;
  });
  entriesPanel.replaceChildren(columns, ...rows);
  byId('entry-status').textContent = `${visible.length} ${visible.length === 1 ? 'check-in' : 'check-ins'} shown.`;
}

function renderMetrics() {
  const teams = new Map();
  let toolCount = 0;
  for (const entry of entries) {
    const key = entry.department.toLowerCase();
    if (!teams.has(key)) teams.set(key, entry.department);
    toolCount += entry.tools.length;
  }
  byId('metric-entries').textContent = entries.length.toLocaleString();
  byId('metric-teams').textContent = teams.size.toLocaleString();
  byId('metric-tools').textContent = toolCount.toLocaleString();
  const previous = teamFilter.value;
  const options = [...teams].sort(([, left], [, right]) => left.localeCompare(right));
  teamFilter.replaceChildren(new Option('All teams', ''), ...options.map(([value, name]) => new Option(name, value)));
  teamFilter.value = teams.has(previous) ? previous : '';
}

async function loadEntries() {
  activeLoad?.abort();
  const controller = new AbortController();
  activeLoad = controller;
  refresh.disabled = true;
  entriesPanel.setAttribute('aria-busy', 'true');
  try {
    const result = await request('/api/entries', { signal: controller.signal });
    if (controller.signal.aborted) return;
    entries = result.entries;
    renderMetrics();
    renderEntries();
    renderDiscovery();
  } catch (error) {
    if (controller.signal.aborted) return;
    clearTimeout(noticeTimer);
    if (entries === null) {
      showEmpty('Couldn’t load check-ins', 'Use the refresh button to try again.');
    } else {
      notice.textContent = 'Couldn’t refresh check-ins. The last loaded results are still visible.';
      notice.hidden = false;
    }
  } finally {
    if (activeLoad === controller) {
      refresh.disabled = false;
      entriesPanel.setAttribute('aria-busy', 'false');
    }
  }
}

function navigate(focus = false) {
  if (location.hash === '#main' && activePage) return;
  const page = location.hash === '#check-in' ? 'check-in' : 'dashboard';
  const onForm = page === 'check-in';
  const label = onForm ? 'New check-in' : 'Dashboard';
  activePage = page;
  dashboard.hidden = onForm;
  formPage.hidden = !onForm;
  byId('current-page').textContent = label;
  document.title = `${label} · Weekly Check-ins`;
  for (const link of document.querySelectorAll('[data-route]')) {
    if (link.dataset.route === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (onForm) notice.hidden = true;
  else void loadEntries();
  if (focus) {
    window.scrollTo(0, 0);
    byId(onForm ? 'form-title' : 'dashboard-title').focus({ preventScroll: true });
  }
}

function numberToolFields() {
  const fields = [...toolFields.children];
  fields.forEach((field, index) => {
    field.querySelector('legend').textContent = `Tool evaluation ${index + 1}`;
    field.querySelector('button').setAttribute('aria-label', `Remove tool evaluation ${index + 1}`);
  });
  addTool.disabled = fields.length >= 10;
}

function makeSubmissionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

addTool.addEventListener('click', () => {
  const field = byId('tool-template').content.firstElementChild.cloneNode(true);
  toolFields.append(field);
  numberToolFields();
  field.querySelector('input').focus();
});

toolFields.addEventListener('click', event => {
  const button = event.target.closest('.remove-tool');
  if (!button) return;
  button.closest('fieldset').remove();
  numberToolFields();
  addTool.focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const values = new FormData(form);
  const payload = Object.fromEntries(['name', 'department', 'week', 'accomplishments', 'goals', 'blockers'].map(key => [key, values.get(key)]));
  submissionId ||= makeSubmissionId();
  payload.id = submissionId;
  payload.tools = [...toolFields.children].map(field => {
    const value = name => field.querySelector(`[name="tool-${name}"]`).value;
    return { name: value('name'), description: value('description'), link: value('link'), rating: Number(value('rating')) };
  });
  formError.hidden = true;
  submit.disabled = true;
  submit.textContent = 'Submitting…';

  try {
    await request('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    form.reset();
    toolFields.replaceChildren();
    numberToolFields();
    setCurrentWeek();
    submissionId = undefined;
    search.value = '';
    teamFilter.value = '';
    celebrate(payload.name);
    location.hash = 'dashboard';
  } catch (error) {
    formError.textContent = error instanceof TypeError ? 'Couldn’t reach the dashboard. Check your connection and try again.' : error.message;
    formError.hidden = false;
  } finally {
    submit.disabled = false;
    submit.textContent = 'Submit check-in';
  }
});

search.addEventListener('input', renderEntries);
teamFilter.addEventListener('change', renderEntries);
refresh.addEventListener('click', loadEntries);
window.addEventListener('hashchange', () => navigate(true));

const theme = byId('theme');
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let preference;
try { preference = localStorage.getItem('weekly-theme'); } catch { /* Storage is optional. */ }

function applyTheme() {
  const dark = preference ? preference === 'dark' : systemTheme.matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0d1915' : '#f2f6f4';
  theme.setAttribute('aria-pressed', String(dark));
  theme.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  theme.replaceChildren(icon(dark ? 'sun' : 'moon'));
}

theme.addEventListener('click', () => {
  preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('weekly-theme', preference); } catch { /* Use for this visit. */ }
  applyTheme();
});
systemTheme.addEventListener('change', applyTheme);
applyTheme();

let noticeTimer;
function celebrate(name) {
  clearTimeout(noticeTimer);
  notice.replaceChildren(icon('check'), element('span', `Thanks, ${name.trim()}! Your check-in was submitted.`));
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const burst = element('div', undefined, 'burst');
  burst.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 24; i++) {
    const bit = element('i');
    const angle = (i / 24) * Math.PI * 2;
    bit.style.setProperty('--x', Math.cos(angle) * (70 + Math.random() * 120) + 'px');
    bit.style.setProperty('--y', Math.sin(angle) * 85 + 'px');
    burst.append(bit);
  }
  notice.append(burst);
  setTimeout(() => burst.remove(), 1200);
}

// Group spelling variants without changing the original submitted reviews.
function rankTools(records) {
  const groups = new Map();
  for (const { tools, name, department, week } of records) {
    for (const tool of tools) {
      const key = tool.name.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!groups.has(key)) groups.set(key, { name: tool.name, reviews: [], total: 0 });
      const group = groups.get(key);
      group.reviews.push({ tool, name, department, week });
      group.total += tool.rating;
    }
  }
  const ranked = [...groups.values()];
  for (const group of ranked) group.average = group.total / group.reviews.length;
  return ranked.sort((a, b) => b.average - a.average || b.reviews.length - a.reviews.length || a.name.localeCompare(b.name));
}

function countReviews(group) {
  const n = group.reviews.length;
  return `${n} ${n === 1 ? 'evaluation' : 'evaluations'}`;
}

function openReviews(group, period) {
  byId('review-title').textContent = group.name;
  byId('review-summary').textContent = `${period} · ★ ${group.average.toFixed(1)} / 5 · ${countReviews(group)}`;
  byId('review-list').replaceChildren(...group.reviews.map(({ tool, name, department, week }) => {
    const card = reviewCard(tool);
    card.querySelector('strong').textContent = `${name} · ${department}`;
    card.append(element('small', `Week of ${formatWeek(week)}`));
    return card;
  }));
  byId('reviews').showModal();
  byId('reviews').scrollTop = 0;
}

const pageSize = 5;
let page = 0;
let ranked = [];
function renderRadar() {
  const start = page * pageSize;
  const groups = ranked.slice(start, start + pageSize);
  const scope = byId('scope');
  const tools = byId('tools');
  scope.replaceChildren();
  tools.replaceChildren();
  groups.forEach((group, index) => {
    const dot = element('button', undefined, 'blip');
    const row = element('button', undefined, 'legend-row');
    const score = group.average.toFixed(1);
    const label = `${group.name}, ${score} out of 5, ${countReviews(group)}`;
    dot.title = label;
    row.append(element('span', group.name), element('strong', '★ ' + score));
    for (const button of [dot, row]) {
      button.type = 'button';
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', () => openReviews(group, 'All weeks'));
      const peer = button === dot ? row : dot;
      for (const event of ['pointerenter', 'focus']) button.addEventListener(event, () => peer.classList.add('paired'));
      for (const event of ['pointerleave', 'blur']) button.addEventListener(event, () => peer.classList.remove('paired'));
    }
    // Keep even five tied 5-star targets apart on the smallest screen.
    const angle = index * 2 * Math.PI / groups.length - Math.PI / 3;
    const radius = 17 + (5 - group.average) * 6.5;
    dot.style.left = (50 + radius * Math.cos(angle)) + '%';
    dot.style.top = (50 + radius * Math.sin(angle)) + '%';
    scope.append(dot);
    tools.append(row);
  });
  byId('paging').hidden = ranked.length <= pageSize;
  const range = groups.length === 1 ? start + 1 : `${start + 1}–${start + groups.length}`;
  byId('range').textContent = `${range} of ${ranked.length}`;
  byId('previous').disabled = page === 0;
  byId('next').disabled = start + pageSize >= ranked.length;
  if (!groups.length) tools.append(element('p', 'Add a tool evaluation to place the first dot.'));
}
byId('previous').onclick = () => { page--; renderRadar(); };
byId('next').onclick = () => { page++; renderRadar(); };

function renderDiscovery() {
  const week = monday();
  byId('current-week').textContent = `Week of ${formatWeek(week)}`;
  ranked = rankTools(entries);
  page = 0;
  renderRadar();
  const [winner] = rankTools(entries.filter(entry => entry.week === week));
  const spot = byId('winner');
  spot.replaceChildren();
  if (winner) {
    const button = element('button', 'View evaluations →', 'button button-primary');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => openReviews(winner, 'Week of ' + formatWeek(week));
    spot.append(element('h3', winner.name), element('p', `★ ${winner.average.toFixed(1)} / 5 · ${countReviews(winner)}`), button);
  } else {
    const link = element('a', 'Add a check-in →', 'button button-primary');
    link.href = '#check-in';
    spot.append(element('p', 'The highest-rated tool will appear here once someone reviews a tool for this week.'), link);
  }
  byId('discover').hidden = false;
}

setCurrentWeek();
navigate();
