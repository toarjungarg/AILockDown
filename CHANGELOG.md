# Changelog

## 1.0.2

- Fixed: a folder you opened could change AI LockDown's settings through its own settings file (for example turn on locking when it opens, or add blocked extensions and terminal commands), even before you trusted the folder. VS Code now ignores a folder's AI LockDown settings until you trust it.
- Fixed: the terminal guard didn't recognise a package written with a space before its extras or version, like `pip install "name [extra]"`.
- Fixed: a very long argument with lots of spaces in it could make the terminal guard pause for several seconds.

## 1.0.1

- Fixed: a lock could stop partway. Turning off VS Code's built-in AI makes VS Code restart its extensions, which cut the lock off before inline suggestions and AI extensions were locked. That setting is now changed last, and a lock that gets cut off is finished as soon as AI LockDown starts again.
- Fixed: pressing the toggle twice quickly could lock twice instead of locking and then unlocking.
- Fixed: after VS Code restarted its extensions, locking or unlocking could wait about 10 seconds before it started.

## 1.0.0

First version.

- One toggle (status bar button or Cmd+Alt+Shift+L / Ctrl+Alt+Shift+L) locks and unlocks AI tools in VS Code.
- Turns off VS Code's built-in AI (chat, agents, the copilot terminal command) and inline suggestions from every extension.
- Blocks AI extensions with VS Code's own allowed extensions setting. Uses a built-in list, and also spots AI extensions by their Marketplace category or by the AI models they add.
- Stops AI command line tools in VS Code's terminal with stand-in scripts, and presses Ctrl+C on any that start anyway.
- Timed locks (25 minutes to 24 hours, or a length you type), with a setting to allow or forbid unlocking early.
- Optional "Are you sure?" before unlocking.
- Lock automatically whenever a workspace opens.
- Saves your old settings before locking and puts them back on unlock. Finishes an unlock that was cut off, and switches back settings changed while locked.
- Keeps every VS Code window in step.
- "Show What's Locked" command, plus commands to block or never block a specific extension.
- Runs on your computer only. No network requests, no data collected.
