#!/usr/bin/env python3
import argparse
import csv
import io
import json
import os
import re
import sqlite3
import sys
from contextlib import contextmanager
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get('TASK_INBOX_DB', ROOT / 'data' / 'inbox.sqlite3'))
FIELDS = ('title', 'source', 'url', 'due', 'state', 'notes', 'area', 'today_group')
STATES = ('inbox', 'today', 'waiting', 'done', 'review')
SOURCES = ('personal', 'slack', 'jira', 'docs', 'chat')
AREAS = ('work', 'personal', 'jira', 'chat')
SOURCE_AREA = {'personal': 'personal', 'slack': 'work', 'jira': 'jira', 'docs': 'personal', 'chat': 'chat'}
ISSUE = re.compile(r'[A-Z][A-Z0-9_]*-\d+')
CODEX_THREAD_LINK = re.compile(r'codex://threads/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.IGNORECASE)
CONTENT_KINDS = ('article', 'book', 'video', 'podcast', 'course', 'other')
CONTENT_STATES = ('want', 'later', 'consumed')
CONTENT_FIELDS = ('title', 'url', 'kind', 'state', 'notes')


@contextmanager
def database():
    DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with sqlite3.connect(DB) as db:
        db.row_factory = sqlite3.Row
        db.execute('''CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL,
            url TEXT NOT NULL, due TEXT NOT NULL, state TEXT NOT NULL, notes TEXT NOT NULL,
            jira_key TEXT, jira_status TEXT NOT NULL DEFAULT '',
            created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, area TEXT NOT NULL DEFAULT 'personal',
            priority INTEGER, today_group TEXT NOT NULL DEFAULT '', UNIQUE(jira_key)
        )''')
        columns = {row['name'] for row in db.execute('PRAGMA table_info(tasks)')}
        if not {'area', 'priority', 'today_group'} <= columns:
            db.execute('BEGIN IMMEDIATE')
            columns = {row['name'] for row in db.execute('PRAGMA table_info(tasks)')}
            if 'area' not in columns:
                db.execute("ALTER TABLE tasks ADD COLUMN area TEXT NOT NULL DEFAULT 'personal'")
                db.execute("UPDATE tasks SET area = CASE source WHEN 'slack' THEN 'work' WHEN 'jira' THEN 'jira' ELSE 'personal' END")
            if 'priority' not in columns:
                db.execute('ALTER TABLE tasks ADD COLUMN priority INTEGER')
            if 'today_group' not in columns:
                db.execute("ALTER TABLE tasks ADD COLUMN today_group TEXT NOT NULL DEFAULT ''")
            db.commit()
        db.execute('''CREATE TABLE IF NOT EXISTS content (
            id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
            kind TEXT NOT NULL, state TEXT NOT NULL, notes TEXT NOT NULL, consumed_at TEXT
        )''')
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS content_links ON content(url) WHERE url <> ''")
        yield db


def valid_web_link(url):
    parsed = urlsplit(url)
    return parsed.scheme == 'https' and parsed.hostname and parsed.username is None and not any(c.isspace() for c in url)


def clean_task(data):
    if not isinstance(data, dict):
        raise ValueError('Expected a task object.')
    if any(not isinstance(data.get(field, ''), str) for field in FIELDS):
        raise ValueError('Task fields must be text.')
    title, source, url, due, state, notes, area, today_group = (data.get(field, '').strip() for field in FIELDS)
    if not title or len(title) > 400:
        raise ValueError('Enter a task title of 1–400 characters.')
    if source not in SOURCES or state not in STATES:
        raise ValueError('Choose a valid source and status.')
    area = area or SOURCE_AREA[source]
    if area not in AREAS:
        raise ValueError('Choose a valid context.')
    if today_group not in ('', 'work', 'personal'):
        raise ValueError('Choose Work or Personal for Today.')
    if source == 'slack' and not url:
        raise ValueError('Paste a Slack message link so you can return to the conversation.')
    if url and not CODEX_THREAD_LINK.fullmatch(url) and not valid_web_link(url):
        raise ValueError('Use an HTTPS link or a Codex thread link.')
    if due:
        try:
            if date.fromisoformat(due).isoformat() != due:
                raise ValueError
        except ValueError:
            raise ValueError('Enter a valid due date in YYYY-MM-DD format.') from None
    return title, source, url, due, state, notes, area, today_group if area == 'chat' else ''


def add_task(db, data):
    task = clean_task(data)
    match = ISSUE.fullmatch(urlsplit(task[2]).path.rstrip('/').rsplit('/', 1)[-1])
    jira_key = match.group() if task[1] == 'jira' and match else None
    if jira_key:
        existing = db.execute('SELECT id FROM tasks WHERE jira_key = ?', (jira_key,)).fetchone()
        if existing:
            return existing['id']
    return db.execute('''INSERT INTO tasks (title,source,url,due,state,notes,area,today_group,jira_key)
        VALUES (?,?,?,?,?,?,?,?,?)''', (*task, jira_key)).lastrowid


def set_priority(db, task, requested):
    ranked = [row['id'] for row in db.execute(
        'SELECT id FROM tasks WHERE priority IS NOT NULL AND id <> ? ORDER BY priority', (task['id'],)
    )]
    if requested == 'last':
        requested = len(ranked) + 1
    if requested is not None:
        if type(requested) is not int or requested < 1:
            raise ValueError('Enter a positive priority rank.')
        if task['state'] in ('done', 'review'):
            raise ValueError('Move the task to Inbox, Today, or Waiting before ranking it.')
        ranked.insert(requested - 1, task['id'])
    else:
        db.execute('UPDATE tasks SET priority = NULL WHERE id = ?', (task['id'],))
    db.executemany('UPDATE tasks SET priority = ? WHERE id = ?', enumerate(ranked, 1))


def import_jira(db, raw, base):
    parsed = urlsplit(base)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
        raise ValueError('Enter your Jira site URL, such as https://company.atlassian.net.')
    reader = csv.DictReader(io.StringIO(raw.lstrip('\ufeff')))
    names = {name.strip().lower(): name for name in reader.fieldnames or []}
    if not {'issue key', 'summary'} <= names.keys():
        raise ValueError('The CSV must include Issue key and Summary columns.')
    rows = {}
    for number, row in enumerate(reader, 2):
        key = (row.get(names['issue key']) or '').strip().upper()
        title = (row.get(names['summary']) or '').strip()
        if not ISSUE.fullmatch(key) or not title:
            raise ValueError(f'CSV row {number} needs a valid issue key and summary.')
        status = (row.get(names.get('status')) or '').strip()
        due = (row.get(names.get('due date', names.get('due'))) or '').strip()
        due = due if re.fullmatch(r'\d{4}-\d{2}-\d{2}', due) else ''
        url = f'{base.rstrip("/")}/browse/{key}'
        task = clean_task(dict(title=title, source='jira', url=url, due=due, state='inbox'))
        rows[key] = (task[0], url, due, key, status)
    db.executemany('''INSERT INTO tasks (title,source,url,due,state,notes,area,jira_key,jira_status)
        VALUES (?,'jira',?,?,'inbox','','jira',?,?) ON CONFLICT(jira_key) DO UPDATE SET
        title=excluded.title,url=excluded.url,jira_status=excluded.jira_status,
        due=CASE WHEN excluded.due <> '' THEN excluded.due ELSE tasks.due END''', rows.values())
    return len(rows)


def clean_content(data):
    if any(not isinstance(data.get(field, ''), str) for field in CONTENT_FIELDS):
        raise ValueError('Content fields must be text.')
    title, url, kind, state, notes = (data.get(field, '').strip() for field in CONTENT_FIELDS)
    if not title or len(title) > 400:
        raise ValueError('Enter a title of 1–400 characters.')
    if url and not valid_web_link(url):
        raise ValueError('Use an HTTPS content link.')
    if kind not in CONTENT_KINDS or state not in CONTENT_STATES:
        raise ValueError('Choose a valid type and status.')
    return title, url, kind, state, notes


def save_content(db, data, item_id=None):
    db.execute('BEGIN IMMEDIATE')
    if item_id is None:
        item = clean_content(data)
        if item[1] and db.execute('SELECT id FROM content WHERE url=?', (item[1],)).fetchone():
            raise ValueError('That link is already in your Library.')
        return db.execute('''INSERT INTO content (title,url,kind,state,notes,consumed_at)
            VALUES (?,?,?,?,?,CASE WHEN ?='consumed' THEN CURRENT_TIMESTAMP END)''',
            (*item, item[3])).lastrowid
    old = db.execute('SELECT * FROM content WHERE id=?', (item_id,)).fetchone()
    if old is None:
        raise ValueError('This item no longer exists.')
    if data.get('delete') is True:
        db.execute('DELETE FROM content WHERE id=?', (item_id,))
        return item_id
    title, url, kind, state, notes = clean_content({**dict(old), **data})
    if url and db.execute('SELECT id FROM content WHERE url=? AND id<>?', (url, item_id)).fetchone():
        raise ValueError('That link is already in your Library.')
    db.execute('''UPDATE content SET title=?,url=?,kind=?,state=?,notes=?,
        consumed_at=CASE WHEN ?='consumed' THEN COALESCE(consumed_at,CURRENT_TIMESTAMP) END WHERE id=?''',
        (title, url, kind, state, notes, state, item_id))
    return item_id


def move_content_to_task(db, item_id, data):
    db.execute('BEGIN IMMEDIATE')
    item = db.execute('SELECT title,url,notes,state FROM content WHERE id=?', (item_id,)).fetchone()
    if item is None:
        raise ValueError('This Library item has already been moved or deleted.')
    if item['state'] != 'later':
        raise ValueError('Only items in Saved for later can be moved to tasks.')
    task_id = add_task(db, {
        'title': data.get('title', item['title']),
        'area': data.get('area', 'personal'),
        'url': item['url'],
        'notes': item['notes'],
        'source': 'personal',
        'state': 'inbox',
    })
    db.execute('DELETE FROM content WHERE id=?', (item_id,))
    return task_id


class Handler(BaseHTTPRequestHandler):
    def respond(self, code, body, content_type='application/json; charset=utf-8'):
        payload = json.dumps(body).encode() if content_type.startswith('application/json') else body
        self.send_response(code)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.respond(403, {'error': 'Use the local inbox address.'})
        path = urlsplit(self.path).path
        files = {
            '/': ('index.html', 'text/html'), '/library': ('library.html', 'text/html'),
            '/app.css': ('app.css', 'text/css'), '/app.js': ('app.js', 'text/javascript'),
            '/ui.js': ('ui.js', 'text/javascript'), '/library.js': ('library.js', 'text/javascript'),
        }
        if path in files:
            filename, kind = files[path]
            return self.respond(200, (ROOT / filename).read_bytes(), f'{kind}; charset=utf-8')
        if self.path == '/api/health':
            return self.respond(200, {'app': 'task-inbox'})
        if self.path == '/api/tasks':
            with database() as db:
                rows = db.execute('SELECT * FROM tasks ORDER BY id DESC')
                return self.respond(200, [dict(row) for row in rows])
        if self.path == '/api/content':
            with database() as db:
                rows = db.execute('SELECT * FROM content ORDER BY consumed_at DESC, id DESC')
                return self.respond(200, [dict(row) for row in rows])
        self.respond(404, {'error': 'Page not found.'})

    def do_POST(self):
        host = f'127.0.0.1:{self.server.server_port}'
        if self.headers.get('Host') != host or self.headers.get('Origin', f'http://{host}') != f'http://{host}':
            return self.respond(403, {'error': 'Only the local inbox can change tasks.'})
        if self.headers.get_content_type() != 'application/json':
            return self.respond(415, {'error': 'Send JSON.'})
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= 4_000_000:
                raise ValueError('The request must be between 1 byte and 4 MB.')
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError('Expected a JSON object.')
            with database() as db:
                result = self.mutate(db, data)
            self.respond(200, result)
        except (ValueError, KeyError, TypeError, csv.Error, sqlite3.IntegrityError) as error:
            self.respond(400, {'error': str(error)})

    def mutate(self, db, data):
        if self.path == '/api/content':
            return {'id': save_content(db, data)}
        move_path = re.fullmatch(r'/api/content/(\d+)/task', self.path)
        if move_path:
            return {'id': move_content_to_task(db, int(move_path.group(1)), data)}
        content_path = re.fullmatch(r'/api/content/(\d+)', self.path)
        if content_path:
            return {'id': save_content(db, data, int(content_path.group(1)))}
        if self.path == '/api/tasks':
            db.execute('BEGIN IMMEDIATE')
            task_id = add_task(db, data)
            if data.get('priority') is not None:
                task = db.execute('SELECT id,state FROM tasks WHERE id=?', (task_id,)).fetchone()
                set_priority(db, task, data['priority'])
            return {'id': task_id}
        if self.path == '/api/jira':
            if any(not isinstance(data.get(key), str) for key in ('csv', 'base')):
                raise ValueError('Provide a CSV file and a Jira site URL.')
            return {'count': import_jira(db, data['csv'], data['base'].strip())}
        match = re.fullmatch(r'/api/tasks/(\d+)', self.path)
        if not match:
            raise ValueError('Unknown action.')
        task_id = int(match.group(1))
        db.execute('BEGIN IMMEDIATE')
        old = db.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
        if old is None:
            raise ValueError('This task no longer exists.')
        if data.get('delete') is True:
            db.execute('DELETE FROM tasks WHERE id=?', (task_id,))
            if old['priority'] is not None:
                set_priority(db, old, None)
        else:
            updated = {**dict(old), **data, 'source': old['source']}
            task = clean_task(updated)
            db.execute('UPDATE tasks SET title=?,source=?,url=?,due=?,state=?,notes=?,area=?,today_group=? WHERE id=?', (*task, task_id))
            if 'priority_step' in data:
                step = data['priority_step']
                if type(step) is not int or step not in (-1, 1) or old['priority'] is None:
                    raise ValueError('Select a ranked task and move it one position.')
                set_priority(db, updated, max(1, old['priority'] + step))
            elif 'priority' in data:
                set_priority(db, updated, data['priority'])
            elif updated['state'] in ('done', 'review') and old['priority'] is not None:
                set_priority(db, updated, None)
        return {'id': task_id}


def main():
    parser = argparse.ArgumentParser(description='Local task inbox')
    sub = parser.add_subparsers(dest='command', required=True)
    serve = sub.add_parser('serve')
    serve.add_argument('--port', type=int, default=8765)
    capture = sub.add_parser('capture')
    capture.add_argument('--title', required=True)
    capture.add_argument('--source', choices=SOURCES, default='personal')
    capture.add_argument('--area', choices=AREAS, default='')
    capture.add_argument('--url', default='')
    capture.add_argument('--due', default='')
    capture.add_argument('--notes', default='')
    capture.add_argument('--state', choices=STATES, default='review')
    sub.add_parser('list')
    args = parser.parse_args()
    if args.command == 'serve':
        with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
            print(f'Task inbox listening on http://127.0.0.1:{args.port}', flush=True)
            server.serve_forever()
    else:
        with database() as db:
            if args.command == 'capture':
                result = {'id': add_task(db, vars(args))}
            else:
                result = [dict(row) for row in db.execute('SELECT * FROM tasks ORDER BY id DESC')]
        print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
