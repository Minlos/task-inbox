const $ = selector => document.querySelector(selector);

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

for (const toggle of document.querySelectorAll('[data-expand-notes]')) {
  const dialog = toggle.closest('dialog');
  const setExpanded = expanded => {
    dialog.classList.toggle('notes-expanded', expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded ? 'Collapse notes' : 'Expand notes';
  };
  toggle.addEventListener('click', () => setExpanded(!dialog.classList.contains('notes-expanded')));
  dialog.addEventListener('close', () => setExpanded(false));
}
