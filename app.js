const $ = selector => document.querySelector(selector);
const views = [...document.querySelectorAll('[data-view]')];
const labels = { all: 'All open', priority: 'Priorities', inbox: 'Inbox', today: 'Today', waiting: 'Waiting', review: 'Review', done: 'Done' };
const sources = { personal: 'Manual', slack: 'Slack', jira: 'Jira', docs: 'Google Docs', chat: 'Codex Chat' };
const areas = { work: 'Work', personal: 'Personal', jira: 'Jira', chat: 'Codex Chats' };
const contexts = [...document.querySelectorAll('[data-area]')];
const dubai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', dateStyle: 'short' });
let tasks = [];
let view = 'all';
const initialArea = new URLSearchParams(location.search).get('context');
let area = contexts.some(control => control.dataset.area === initialArea) ? initialArea : '';
let editing = null;

function localDate() {
  const parts = Object.fromEntries(dubai.formatToParts().map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function node(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function button(label, action, className) {
  const element = node('button', label, className);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load the task inbox.');
  return data;
}

async function refresh() {
  tasks = await api('/api/tasks');
  render();
}

function notice(message, target = $('#notice')) {
  target.hidden = !message;
  target.textContent = message;
}

async function run(action, target, trigger) {
  notice('', target);
  if (trigger) trigger.disabled = true;
  try { await action(); } catch (error) { notice(error.message, target); }
  finally { if (trigger) trigger.disabled = false; }
}

function inView(task, name) {
  if (name === 'all') return area === 'chat' || !['done', 'review'].includes(task.state);
  if (name === 'priority') return task.priority != null;
  if (name === 'today') return task.state === 'today' || (task.state === 'inbox' && task.due && task.due <= localDate());
  return task.state === name;
}

function taskRow(task, rankedCount) {
  const row = node('li', '', `row ${task.state}`);
  const complete = task.state === 'done';
  const ranked = task.priority != null;
  const check = button(complete ? '✓' : '', event => saveStatus(task, complete ? 'inbox' : 'done', event.currentTarget), 'check');
  check.setAttribute('aria-label', `${complete ? 'Reopen' : 'Complete'} ${task.title}`);
  const summary = node('div', '');
  const headline = node('div', '', 'task-headline');
  if (ranked) {
    const rank = node('span', `#${task.priority}`, 'rank');
    rank.setAttribute('aria-label', `Priority rank ${task.priority}`);
    headline.append(rank);
  }
  headline.append(button(task.title, () => editTask(task), 'task-title'));
  summary.append(headline);
  const meta = node('div', '', 'meta');
  const sourceLabel = task.jira_key || sources[task.source];
  if (task.url) {
    const codexLink = /^codex:\/\/threads\//i.test(task.url);
    const chatgptLink = /^https:\/\/chatgpt\.com\/c\//i.test(task.url);
    const link = node('a', codexLink ? 'Open Codex chat' : chatgptLink ? 'Open ChatGPT chat' : sourceLabel);
    link.href = task.url;
    if (!codexLink) link.target = '_blank';
    link.rel = 'noopener noreferrer';
    meta.append(link);
  } else {
    meta.append(node('span', sourceLabel));
  }
  if (task.area) meta.append(node('span', areas[task.area]));
  if (task.state !== 'inbox' && task.state !== view) meta.append(node('span', labels[task.state]));
  if (task.jira_status) meta.append(node('span', `Jira · ${task.jira_status}`));
  if (task.due) {
    const overdue = task.due < localDate() && !complete;
    const due = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(task.due));
    meta.append(node('span', `${overdue ? 'Overdue' : 'Due'} · ${due}`, overdue ? 'late' : ''));
  }
  summary.append(meta);
  row.append(check, summary);
  if (task.state === 'review') row.append(button('Accept', event => saveStatus(task, 'inbox', event.currentTarget), 'accept'));
  if (ranked && view === 'priority') {
    const order = node('div', '', 'order');
    for (const [step, symbol, label] of [[-1, '↑', 'Move up'], [1, '↓', 'Move down']]) {
      const move = button(symbol, event => savePriority(task, { priority_step: step }, event.currentTarget));
      move.setAttribute('aria-label', `${label}: ${task.title}`);
      move.title = label;
      move.dataset.move = `${task.id}-${step}`;
      move.disabled = step < 0 ? task.priority === 1 : task.priority === rankedCount;
      order.append(move);
    }
    row.append(order);
  } else if (!ranked && !complete && task.state !== 'review') {
    const rank = button('Rank', event => savePriority(task, { priority: 'last' }, event.currentTarget), 'accept');
    rank.setAttribute('aria-label', `Rank ${task.title}`);
    row.append(rank);
  }
  return row;
}

function render() {
  const allLabel = area === 'chat' ? 'All chats' : labels.all;
  $('[data-view="all"] .view-label').textContent = allLabel;
  $('#heading').textContent = view === 'all' ? allLabel : labels[view];
  const scoped = tasks.filter(task => !area || task.area === area);
  for (const control of contexts) control.setAttribute('aria-pressed', String(control.dataset.area === area));
  for (const control of views) {
    const name = control.dataset.view;
    control.toggleAttribute('aria-current', name === view);
    if (name === view) control.setAttribute('aria-current', 'page');
    control.querySelector('span:last-child').textContent = scoped.filter(task => inView(task, name)).length;
  }
  const query = $('#search').value.trim().toLowerCase();
  const source = $('#source').value;
  const filtered = scoped.filter(task => inView(task, view) && (!source || task.source === source) &&
    [task.title, task.jira_key, task.notes].join(' ').toLowerCase().includes(query))
    .sort((left, right) => (left.priority ?? Infinity) - (right.priority ?? Infinity));
  const rankedCount = tasks.filter(task => task.priority != null).length;
  $('#tasks').replaceChildren(...filtered.map(task => taskRow(task, rankedCount)));
  $('#tasks').hidden = !filtered.length;
  $('#empty').hidden = !!filtered.length;
  $('#empty h2').textContent = query || source ? 'No matching tasks' : `Nothing in ${labels[view].toLowerCase()}`;
  $('#empty p').textContent = query || source ? 'Try a different search or source.' :
    view === 'priority' ? 'Choose Rank on an open task to add it here.' :
      view === 'all' || view === 'inbox' ? 'Add a personal task, capture a Slack message, or import Jira issues.' : '';
}

function savePriority(task, update, trigger) {
  const move = trigger.dataset.move;
  return run(async () => {
    await api(`/api/tasks/${task.id}`, update);
    await refresh();
    const updated = tasks.find(item => item.id === task.id);
    notice(`Priority #${updated.priority}.`);
    if (move) {
      const current = $(`[data-move="${move}"]`);
      if (current && !current.disabled) current.focus();
      else $(`[data-move="${task.id}-${-update.priority_step}"]`)?.focus();
    }
  }, $('#notice'), trigger);
}

function saveStatus(task, state, trigger) {
  return run(async () => {
    await api(`/api/tasks/${task.id}`, { state });
    await refresh();
    notice(`Moved to ${labels[state]}.`);
  }, $('#notice'), trigger);
}

function editTask(task) {
  editing = task;
  const form = $('#edit-form');
  form.reset();
  notice('', form.querySelector('.error'));
  $('#edit-heading').textContent = task.id ? 'Edit task' : `Capture ${sources[task.source]}`;
  form.elements.url.required = !task.id || task.source === 'slack';
  for (const name of ['title', 'url', 'due', 'state', 'notes', 'area']) form.elements[name].value = task[name] || '';
  form.elements.priority.value = task.priority ?? '';
  updatePriorityField();
  $('#delete').hidden = !task.id;
  $('#edit').showModal();
}

function updatePriorityField() {
  const fields = $('#edit-form').elements;
  fields.priority.disabled = ['done', 'review'].includes(fields.state.value);
}

$('#date').textContent = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Dubai', dateStyle: 'full' }).format();
for (const control of views) control.addEventListener('click', () => { view = control.dataset.view; render(); });
for (const control of contexts) control.addEventListener('click', () => {
  area = control.dataset.area;
  if (area === 'chat') view = 'all';
  $('#source').value = '';
  render();
});
$('#search').addEventListener('input', render);
$('#source').addEventListener('change', render);
$('#edit-form').elements.state.addEventListener('change', updatePriorityField);
for (const close of document.querySelectorAll('[data-close]')) close.addEventListener('click', () => close.closest('dialog').close());
$('#slack').addEventListener('click', () => editTask({ source: 'slack', area: 'work', state: 'inbox' }));
$('#chat').addEventListener('click', () => editTask({ source: 'chat', area: 'chat', state: 'inbox' }));
$('#jira').addEventListener('click', () => {
  notice('', $('#import .error'));
  $('#import').showModal();
});
$('#assistant').addEventListener('click', () => {
  $('#copy').textContent = 'Copy prompt';
  $('#capture').showModal();
});
$('#prompt').value = 'Review the Slack message or thread I provide for tasks I own. Use the Slack connector to read it. If I ask for a sweep, search recent mentions and DMs in the period I specify, and tell me what you could access. From the Task Inbox folder, run python3 inbox.py list and skip duplicate actions. For each distinct action, run python3 inbox.py capture --source slack --url "MESSAGE_PERMALINK" --title "NEXT ACTION". Add --due YYYY-MM-DD only when the conversation states a specific deadline, using Dubai time for relative dates. Add brief notes only when needed. Leave suggestions in Review. If the owner is unclear, identify the ambiguity in the notes. If Slack access fails, ask me for the relevant excerpt.';
$('#copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#prompt').value); $('#copy').textContent = 'Copied'; }
  catch { $('#prompt').focus(); $('#prompt').select(); }
});

$('#quick').addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const state = view === 'today' || view === 'waiting' ? view : 'inbox';
    await api('/api/tasks', { title: event.target.elements.title.value, source: area === 'chat' ? 'chat' : 'personal', area: area || 'personal', state });
    event.target.reset();
    view = state;
    $('#search').value = '';
    $('#source').value = '';
    await refresh();
    notice('Task added.');
  }, $('#notice'), event.submitter);
});

$('#edit-form').addEventListener('submit', event => {
  event.preventDefault();
  const task = editing;
  run(async () => {
    const path = task.id ? `/api/tasks/${task.id}` : '/api/tasks';
    const data = Object.fromEntries(new FormData(event.target));
    if ('priority' in data) {
      const priority = data.priority === '' ? null : Number(data.priority);
      if (priority === (task.priority ?? null)) delete data.priority;
      else data.priority = priority;
    }
    await api(path, { ...data, source: task.source });
    $('#edit').close();
    if (!task.id) {
      view = data.state;
      if (area && area !== data.area) area = data.area;
      $('#search').value = '';
      $('#source').value = '';
    }
    await refresh();
    notice('Task saved.');
  }, $('#edit .error'), event.submitter);
});

$('#delete').addEventListener('click', event => {
  if (!window.confirm('Delete this task from your inbox?')) return;
  run(async () => {
    await api(`/api/tasks/${editing.id}`, { delete: true });
    $('#edit').close();
    await refresh();
    notice('Task deleted.');
  }, $('#edit .error'), event.currentTarget);
});

$('#import-form').addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const fields = event.target.elements;
    const file = fields.file.files[0];
    if (file.size > 3_900_000) throw new Error('Choose a CSV smaller than 3.9 MB.');
    const { count } = await api('/api/jira', { csv: await file.text(), base: fields.base.value });
    fields.file.value = '';
    $('#import').close();
    view = 'all';
    area = 'jira';
    $('#source').value = '';
    $('#search').value = '';
    await refresh();
    notice(`Imported or refreshed ${count} Jira ${count === 1 ? 'issue' : 'issues'}.`);
  }, $('#import .error'), event.submitter);
});

window.addEventListener('focus', () => run(refresh, $('#notice')));
run(refresh, $('#notice'));
