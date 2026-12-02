---
name: restart-dev
description: Start or restart the Terrace dev app through its Start Menu link. Use when asked to run, start, launch, relaunch or restart the dev app.
---

# Restart the dev app

The Start Menu link `Dev\Terrace` is the dev app's launcher: it runs `pnpm electron:dev` in the main checkout with no console window, one instance at a time. Start and restart the dev app only through it.

## Restart (or start)

From the repo root (main checkout or any worktree):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .claude/skills/restart-dev/restart-dev.ps1 -Link 'Dev\Terrace'
```

The same command starts the app when it isn't running. The script detaches first, so the app comes back even if your turn or shell ends mid-restart. Never stop the app and relaunch it as separate steps: a session that dies in between leaves the app down.

The detached script:
1. Waits up to `-GraceSeconds` (default 0) for the app to exit on its own. Pass it when you quit the app gracefully yourself right after starting the script.
2. Force-stops what is left: the repo's Electron and the link's launcher, with their child processes.
3. Waits up to 60 s for them to exit, then opens the link. If they are still running, it does not relaunch.

## Check

- `%TEMP%\Dev-Terrace-restart.log` ends with `relaunched from the Start Menu link`.
- Build and app output: `%TEMP%\Terrace-dev.log`.

The link always runs the main checkout, never a worktree's changes.