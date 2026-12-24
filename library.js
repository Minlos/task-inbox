const kinds = { article: 'Article', book: 'Book', video: 'Video', podcast: 'Podcast', course: 'Course', other: 'Other' };
const controls = [...document.querySelectorAll('[data-state]')];
const form = $('#content-form');
const moveForm = $('#move-form');
const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'Asia/Dubai' });
const emptyMessages = {
  want: 'Save something you want to read, watch, or listen to.',
  later: 'Keep links here for when you need them.',
  consumed: 'Nothing marked as consumed yet.',
};
let items = [];
const requestedView = new URLSearchParams(location.search).get('view');
let view = controls.some(control => control.dataset.state === requestedView) ? requestedView : 'want';
let editing = null;
let moving = null;

function itemRow(item) {
  const row = node('li', '', 'row library-row');
  const summary = node('div', '');
  summary.append(button(item.title, () => edit(item), 'task-title'));
  const meta = node('div', '', 'meta');
  meta.append(node('span', kinds[item.kind]));
  if (item.url) {
    const link = node('a', 'Open source');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    meta.append(link);
  }
  if (item.consumed_at) {
    const date = dateFormatter.format(new Date(item.consumed_at.replace(' ', 'T') + 'Z'));
    meta.append(node('span', `Consumed ${date}`));
  }
  summary.append(meta);
  const consumed = item.state === 'consumed';
  const actions = node('div', '', 'library-actions');
  if (item.state === 'later') actions.append(button('Move to tasks', () => move(item)));
  actions.append(button(consumed ? 'Move back' : 'Mark consumed', event => run(async () => {
    await api(`/api/content/${item.id}`, { state: consumed ? 'want' : 'consumed' });
    await refresh();
    notice(consumed ? 'Moved to Want to consume.' : 'Marked as consumed.');
  }, $('#notice'), event.currentTarget)));
  row.append(summary, actions);
  return row;
}

function render() {
  for (const control of controls) {
    control.setAttribute('aria-pressed', String(control.dataset.state === view));
    control.querySelector('span').textContent = items.filter(item => item.state === control.dataset.state).length;
  }
  const visible = items.filter(item => item.state === view);
  $('#items').replaceChildren(...visible.map(itemRow));
  $('#items').hidden = !visible.length;
  $('#empty').hidden = !!visible.length;
  $('#empty').textContent = emptyMessages[view];
}

async function refresh() {
  items = await api('/api/content');
  render();
}

function edit(item) {
  editing = item;
  form.reset();
  notice('', form.querySelector('.error'));
  $('#edit-heading').textContent = item ? 'Edit content' : 'Add content';
  form.elements.kind.value = 'other';
  form.elements.state.value = view;
  if (item) {
    for (const name of ['title', 'url', 'kind', 'state', 'notes']) form.elements[name].value = item[name];
  }
  $('#delete').hidden = !item;
  $('#edit').showModal();
}

function move(item) {
  moving = item;
  moveForm.reset();
  moveForm.elements.title.value = item.title;
  notice('', moveForm.querySelector('.error'));
  $('#move').showModal();
}

for (const control of controls) control.addEventListener('click', () => { view = control.dataset.state; render(); });
$('#add').addEventListener('click', () => edit(null));
$('#cancel').addEventListener('click', () => $('#edit').close());
$('#cancel-move').addEventListener('click', () => $('#move').close());
moveForm.addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const data = Object.fromEntries(new FormData(moveForm));
    await api(`/api/content/${moving.id}/task`, data);
    $('#move').close();
    await refresh();
    notice('Moved to Inbox.');
    const link = node('a', 'View task inbox');
    link.href = `/?context=${encodeURIComponent(data.area)}`;
    $('#notice').append(' ', link);
  }, moveForm.querySelector('.error'), event.submitter);
});
form.addEventListener('submit', event => {
  event.preventDefault();
  run(async () => {
    const data = Object.fromEntries(new FormData(form));
    await api(editing ? `/api/content/${editing.id}` : '/api/content', data);
    view = data.state;
    $('#edit').close();
    await refresh();
    notice('Content saved.');
  }, form.querySelector('.error'), event.submitter);
});
$('#delete').addEventListener('click', event => {
  if (!window.confirm('Delete this item from your Library?')) return;
  run(async () => {
    await api(`/api/content/${editing.id}`, { delete: true });
    $('#edit').close();
    await refresh();
    notice('Content deleted.');
  }, form.querySelector('.error'), event.currentTarget);
});
window.addEventListener('focus', () => run(refresh, $('#notice')));
run(refresh, $('#notice'));
