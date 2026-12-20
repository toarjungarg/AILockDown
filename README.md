# AI LockDown

Lock every AI tool in VS Code with one toggle, and unlock it just as fast when you're done.

It's meant for times when you want to work without AI: studying, practising for an exam, working through an assignment, or just focusing. Click the lock in the status bar and the AI features in VS Code turn off. Click it again and everything comes back exactly the way you had it.

It's a focus tool. See "Limitations" below for what that means.

![Locking and unlocking AI tools from the status bar](images/lock-unlock.gif)

## What it locks

**VS Code's built-in AI.** While locked, AI LockDown turns off VS Code's own AI features: chat, agents, the built-in Copilot features, the `copilot` command in terminals and the AI search toggle in the Settings editor. If your version of VS Code doesn't have one of the settings behind these, it's skipped. Controlled by `aiLockdown.blockBuiltInAI`.

**Inline suggestions.** `editor.inlineSuggest.enabled` is set to `false`, so the grey ghost text stops showing up from every extension. Controlled by `aiLockdown.blockInlineSuggestions`.

**AI extensions.** AI LockDown uses VS Code's own `extensions.allowed` setting to block them, so they can't run (or be installed) while you're locked. Which extensions get blocked:

- Everything on a built-in list of AI extensions (GitHub Copilot, Gemini Code Assist, Amazon Q, Tabnine, Windsurf, Continue, Cline, Roo Code, Cody, Supermaven and more).
- Any installed extension that describes itself as an AI tool: it's in the Marketplace's AI or Chat category, or it adds its own AI language models. Controlled by `aiLockdown.detectAIExtensions`.
- Extensions you add yourself with `aiLockdown.extraExtensions`.
- Anything you list in `aiLockdown.allowedExtensions` is never blocked.

Blocked extensions that are already running keep running until extensions restart. AI LockDown can ask you, restart for you, or leave it until the next time VS Code starts (`aiLockdown.restartExtensions`). Restarting extensions keeps your files and editors open. When you unlock, the extensions come back the same way. If you turn `aiLockdown.blockExtensions` off, AI LockDown instead switches off the completion settings of a few known extensions (Copilot, Windsurf, Continue and Cody) and leaves the extensions themselves alone.

**AI tools in the terminal.** Two layers, in VS Code's own terminals:

1. AI LockDown puts a folder of stand-in scripts first on the terminal's `PATH`. Typing the name of an AI tool (like `aider` or `gemini`) runs the stand-in, which prints a short message and stops with exit code 126. The scripts are deleted when you unlock.
2. If a blocked tool starts anyway (an alias, a full path, or a command like `gh copilot` or `code chat` that can't have a stand-in), AI LockDown presses Ctrl+C in that terminal if it's still running about a second later. Commands that install or run these tools (like `npm install -g` of an AI package, or a `curl` install script) are stopped the same way.

Add your own with `aiLockdown.extraTerminalCommands`. Controlled by `aiLockdown.blockTerminalTools`.

![Running a blocked AI tool in the terminal while locked](images/terminal.gif)

For the full list of what's covered, run **AI LockDown: Show What's Locked**. The lists live in `src/catalog/aiTools.ts` in the extension's source.

## How to use

Click the button on the right of the status bar. It shows `AI` with an open lock when AI is on, and `AI locked` with a closed lock (and a countdown, for timed locks) when it's locked. You can also press **Cmd+Alt+Shift+L** on Mac or **Ctrl+Alt+Shift+L** on Windows and Linux.

Every command is in the Command Palette:

| Command | What it does |
| --- | --- |
| AI LockDown: Toggle AI Lock | Locks if unlocked, unlocks if locked. Same as the status bar button and the shortcut. |
| AI LockDown: Lock AI Tools | Locks until you unlock. |
| AI LockDown: Lock AI Tools for a Set Time... | Locks for 25, 50, 60, 90, 120 or 180 minutes, until you unlock, or a length you type (like `45m` or `1h30m`, up to 24 hours). If you're already locked, it changes how long the lock lasts. |
| AI LockDown: Unlock AI Tools | Unlocks and puts everything back. |
| AI LockDown: Show What's Locked | Lists every setting, extension and terminal tool the lock covers (or would cover). |
| AI LockDown: Block Another Extension... | Pick an installed extension to block whenever you lock. |
| AI LockDown: Never Block an Extension... | Pick an extension the lock should always leave alone. |
| AI LockDown: Lock Whenever This Workspace Opens (On/Off) | Turns automatic locking on or off for the open folder. |
| AI LockDown: Show Log | Opens a log of everything AI LockDown changed, and when. |

**Timed locks.** A timed lock unlocks itself when the time is up, even if VS Code was closed in between (it unlocks the next time VS Code opens).

![Locking AI tools for 25 minutes](images/timed-lock.gif)

**Early unlock.** By default you can unlock a timed lock early. Turn `aiLockdown.allowEarlyUnlock` off if you want a timed lock to hold until its time is up. The value at the moment you lock is the one that counts, so changing the setting afterwards doesn't undo a lock already running. A lock can't be made shorter either once early unlock was off when it started.

**Confirm unlock.** Turn on `aiLockdown.confirmUnlock` to get an "Are you sure?" box before every manual unlock.

**Workspace auto-lock.** Run **Lock Whenever This Workspace Opens** inside a folder (like an assignments folder) and AI tools lock every time that folder opens. It's saved in that folder's own settings. If you set `aiLockdown.lockWhenOpened` in your user settings instead, it locks every time VS Code opens.

**Folders you haven't trusted.** A folder's own settings can include AI LockDown's settings, so VS Code ignores all of them in a folder you haven't trusted (Restricted Mode) until you click Trust. Until then, a folder can't lock your AI tools, add to the blocked lists or turn off early unlock. Your own user settings always apply.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `aiLockdown.blockBuiltInAI` | `true` | Turn off VS Code's built-in AI while locked. |
| `aiLockdown.blockInlineSuggestions` | `true` | Turn off inline suggestions from every extension while locked. |
| `aiLockdown.blockExtensions` | `true` | Block AI extensions while locked. |
| `aiLockdown.detectAIExtensions` | `true` | Also block extensions that describe themselves as AI tools. Needs `blockExtensions`. |
| `aiLockdown.blockTerminalTools` | `true` | Stop AI command line tools in VS Code's terminal while locked. |
| `aiLockdown.restartExtensions` | `"ask"` | What to do when you lock or unlock while an AI extension is running: `ask`, `always` or `never`. |
| `aiLockdown.allowEarlyUnlock` | `true` | Allow unlocking before a timed lock ends. |
| `aiLockdown.confirmUnlock` | `false` | Ask "Are you sure?" before unlocking. |
| `aiLockdown.lockWhenOpened` | `false` | Lock automatically when a folder opens. Best set per folder. |
| `aiLockdown.extraExtensions` | `[]` | More extensions to block, by ID (`publisher.name`) or publisher. |
| `aiLockdown.allowedExtensions` | `[]` | Extensions to never block, by ID or publisher. |
| `aiLockdown.extraTerminalCommands` | `[]` | More terminal commands to stop, by name. |

## How it works, and how it gets your settings back

Before AI LockDown changes anything, it saves what each setting was (including whether you had set it at all). Unlocking puts back exactly those values, and removes the line if you never had one. Your own `extensions.allowed` rules are kept, and only AI LockDown's entries are added and taken out.

- **Your newer values win.** On unlock, AI LockDown only restores a setting if it still holds the locked value. If it ended up with some other value anyway (for example, you edited `settings.json` while VS Code was closed), your value is left alone.
- **An unlock that got cut off gets finished.** The unlock is marked as in progress before anything is restored. If VS Code closes or crashes partway, the next start (or the next lock) finishes it.
- **Changes made while locked are switched back.** If you turn an AI setting back on (or edit `extensions.allowed`) while locked, AI LockDown switches it back after a moment and tells you to unlock first. AI extensions installed while locked get blocked too.
- **Workspace settings are covered.** If a folder's own settings would switch an AI feature back on, AI LockDown changes that value too and puts it back on unlock.
- **Every window stays in step.** The lock state is kept in one shared file that each VS Code window checks about once a second, so locking or unlocking in one window does the same in all of them.

## Limitations

AI LockDown is a focus tool, not proctoring or exam software. It can be turned off, uninstalled or worked around by anyone who wants to. It's there to stop you reaching for AI out of habit, not to stop you if you're set on it.

- **Unlock before you uninstall it.** If you uninstall or disable AI LockDown while locked, nothing is left to put your settings back, and they stay changed. Unlock first.
- **Profiles and Settings Sync.** Settings are changed in the profile you lock from. Other profiles are not locked. Unlock from the same profile you locked in. If Settings Sync is on, it may copy the locked settings to your other machines while you're locked, since they're ordinary user settings.
- **Language-specific overrides aren't covered.** A block like `"[python]": { "editor.inlineSuggest.enabled": true }` in your settings still wins for that language.
- **Only VS Code.** AI in a web browser, a phone, or other apps and editors isn't affected.
- **Extensions need a restart.** Blocked extensions stop (and come back on unlock) after an extensions restart or the next time VS Code starts, depending on `aiLockdown.restartExtensions`. If an organization sets `extensions.allowed` for you, it may override AI LockDown's list.
- **The terminal guard has limits.** It only works in VS Code's own terminals. The Ctrl+C backup needs VS Code's terminal shell integration, which isn't active in every shell or terminal. And the list of terminal tools is not every AI tool that exists: use `aiLockdown.extraTerminalCommands` to add more.
- **The lists are not complete.** New AI tools appear all the time. Use the extra lists to cover ones that aren't on it yet.

## Privacy

AI LockDown runs entirely on your computer. It makes no network requests and collects no data. Everything it saves (the lock state and the stand-in scripts) stays in the extension's own storage folder on your machine.

## License

MIT. See the LICENSE file.
