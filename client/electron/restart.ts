import { app } from 'electron';

let relaunchRequested = false;

export function restartApp(): void {
  relaunchRequested = true;
  app.quit();
}

/** Holds quit for the server stop and arms a verified update during the final quit. */
export function installQuitHandler(stopServer: () => Promise<boolean>, armUpdate: (relaunch: boolean) => boolean): () => boolean {
  let stopping = false;
  let confirmed: boolean | undefined;
  const finish = (result: boolean): void => {
    confirmed = result;
    if (!result) console.warn('[desktop] Server shutdown unconfirmed. Skipping update installation.');
    app.quit();
  };

  app.on('before-quit', (event) => {
    if (confirmed !== undefined) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    void stopServer().then(finish, (error: unknown) => {
      console.error('[desktop] Server shutdown failed.', error);
      finish(false);
    });
  });

  app.once('will-quit', () => {
    const relaunch = relaunchRequested;
    relaunchRequested = false;
    if (confirmed && armUpdate(relaunch)) return;
    if (relaunch) app.relaunch();
  });

  return () => confirmed !== undefined;
}
