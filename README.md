# Task Inbox

Task Inbox is a local task manager for Work, Personal, Jira, and Codex Chats. Use it to keep a numbered priority list and link tasks back to the conversations where they started.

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
- Click **Rank** to add it to **Priorities**. Use **↑** and **↓** to change the order, or enter a rank directly when editing a task.
- Paste Slack and Codex links using **+ Slack message** and **+ Codex chat**. A native Codex link opens the original conversation on a Mac with access to that chat.
- Import a Jira CSV with `Issue key` and `Summary` columns. `Status` and `Due date` are optional. Re-importing refreshes issues by key.

These features work without AI. **Capture with Codex** is optional and saves suggested tasks to **Review** when used with Codex.

## Save content

Open **Library** to save books, articles, videos, podcasts, and courses. Use **Want to consume** for your backlog and **Consumed** for what you finished. A Library entry can have a link and notes.

## Data and distribution

Task Inbox listens only on this computer. It stores tasks and private source links in `data/inbox.sqlite3`. To distribute it, share the files tracked by Git or use `git archive` to make a source ZIP. Each recipient starts with an empty task list. Keep the `data/` folder private.

To back up your own tasks, stop the server and copy the `data/` folder to a private location.
