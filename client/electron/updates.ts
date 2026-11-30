import { createUpdater, type UpdateStatus as ToolkitStatus } from '@cujuju/electron-updates';
import { app, net } from 'electron';
import { APP_NAME } from './appEnv.ts';
import type { UpdateStatus } from './contract.ts';
import { restartApp } from './restart.ts';
import { profilePath } from './settingsFile.ts';
import { UPDATE_REPO, UPDATE_SIGNATURE_CONTEXT } from './updateFeed.ts';

declare const __UPDATE_PUBLIC_KEY__: string;

function desktopStatus(status: ToolkitStatus): UpdateStatus {
  switch (status.state) {
    case 'unavailable': return { phase: 'unsupported' };
    case 'idle':
    case 'checking': return { phase: status.state };
    case 'up-to-date': return { phase: 'current' };
    case 'available': return { phase: 'downloading', version: status.version, percent: 0 };
    case 'downloading': return { phase: 'downloading', version: status.version, percent: status.percent };
    case 'ready': return { phase: 'ready', version: status.version };
    case 'error': return { phase: 'failed', message: status.message };
  }
}

export class Updates {
  private readonly updater = createUpdater({
    app,
    appName: APP_NAME,
    repo: UPDATE_REPO,
    signatureContext: UPDATE_SIGNATURE_CONTEXT,
    publicKey: __UPDATE_PUBLIC_KEY__,
    channel: () => 'stable',
    dir: profilePath('updates'),
    fetch: (url, init) => net.fetch(url, init),
    autoDownload: true,
    installOnQuit: false,
  });

  constructor(onChange: (status: UpdateStatus) => void) {
    this.updater.on('status', (status) => {
      if (status.state === 'error') console.error(`[updates] ${status.message}`);
      onChange(desktopStatus(status));
    });
    this.updater.setAutoCheck(true);
    void this.check();
  }

  current(): UpdateStatus {
    return desktopStatus(this.updater.status());
  }

  check(): Promise<void> {
    return this.updater.check();
  }

  install(): void {
    if (this.updater.status().state === 'ready') restartApp();
  }

  armOnQuit(relaunch: boolean): boolean {
    if (this.updater.status().state !== 'ready') return false;
    this.updater.installOnQuit(relaunch);
    return true;
  }
}
