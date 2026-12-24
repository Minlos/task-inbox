# Task Inbox

Task Inbox is a local app for keeping track of what you need to do and what you want to come back to later. A Jira issue, a request in Slack, a commitment in a Codex chat, and a personal reminder can all live in one task list. Each task can link to its source. Use Today to plan your work and personal tasks in separate lists.

The Library keeps reading, watching, and reference links alongside the tasks. Save a course you want to take, an article you already read, or a browser tab you might need someday. These entries have their own statuses and stay out of the task list.

Task Inbox runs on your computer. The regular features work without AI or a subscription.

## Run on your Mac

1. Install Python 3.10 or later if `python3 --version` does not find it.
2. Double-click **Start Task Inbox.command**. It starts the app and opens your default browser.
3. Keep the launcher window open while you use the app.

You can also run this from the Task Inbox folder and open [Task Inbox](http://127.0.0.1:8765) in your browser.

```sh
python3 inbox.py serve
```

## Use Task Inbox

- Add a task in any context. Open its title to edit its status, due date, notes, or source link.
- Click **Add to Today** on an inbox task. **Today** has separate **Work** and **Personal** lists. Jira tasks go under Work, and Codex chat tasks can use either list.
- Paste Slack and Codex links using **+ Slack message** and **+ Codex chat**. A native Codex link opens the original conversation on a Mac with access to that chat.
- Import a Jira CSV with `Issue key` and `Summary` columns. `Status` and `Due date` are optional. Re-importing refreshes issues by key.

These features work without AI. **Capture with Codex** is optional and saves suggested tasks to **Review** when used with Codex.

## Save content

Open **Library** to save books, articles, videos, podcasts, and courses. Use **Want to consume** for your backlog, **Saved for later** for links you might need someday, and **Consumed** for what you finished. A Library entry can have a link and notes.

When a saved link becomes something you need to do, choose **Move to tasks**. You can rename it and select a task context. The new task keeps the link and notes and appears in Inbox.

## Data and distribution

Task Inbox listens only on this computer. It stores tasks and private source links in `data/inbox.sqlite3`. To distribute it, share the files tracked by Git or use `git archive` to make a source ZIP. Each recipient starts with an empty task list. Keep the `data/` folder private.

To back up your own tasks, stop the server and copy the `data/` folder to a private location.
