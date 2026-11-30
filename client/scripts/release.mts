import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildManifest, promote, type ReleaseConfig } from '@cujuju/electron-updates/node';
import { appVersion } from '../../server/src/app-version.ts';
import { UPDATE_REPO, UPDATE_SIGNATURE_CONTEXT, updatePublicKey } from '../electron/updateFeed.ts';

const APP_NAME = 'Terrace';
const root = resolve(import.meta.dirname, '../..');
const dist = join(root, 'release');
const archs = { win32: ['x64'], darwin: ['arm64', 'x64'] };

const [command, platform] = process.argv.slice(2);
const signing = command === 'sign' && (platform === 'win32' || platform === 'darwin');
if (!signing && !(command === 'promote' && platform === undefined)) {
  throw new Error('Usage: release.mts sign <win32|darwin> or release.mts promote');
}

const privateKey = process.env['TERRACE_UPDATE_KEY'];
delete process.env['TERRACE_UPDATE_KEY'];

const version = appVersion(root);
const temp = await mkdtemp(join(tmpdir(), 'terrace-update-'));
const config: ReleaseConfig = {
  appName: APP_NAME,
  repo: UPDATE_REPO,
  signatureContext: UPDATE_SIGNATURE_CONTEXT,
  dist,
  archs,
  keyFile: join(temp, 'private.pem'),
  publicKeyFile: join(temp, 'public.pem'),
  version: () => version,
  updateSource: (os, arch, v) => os === 'darwin'
    ? `${arch === 'arm64' ? 'mac-arm64' : 'mac'}/${APP_NAME}.app`
    : `${APP_NAME}-Setup-${v}.exe`,
};

try {
  if (signing) {
    const publicKey = updatePublicKey();
    if (!publicKey || !privateKey?.trim()) {
      throw new Error('Signing requires TERRACE_UPDATE_PUBLIC_KEY and TERRACE_UPDATE_KEY.');
    }
    const privateKeyMode = 0o600;
    await writeFile(config.keyFile, privateKey, { mode: privateKeyMode });
    await writeFile(config.publicKeyFile, publicKey);
    if (platform === 'darwin') {
      await Promise.all(archs.darwin.map((arch) => access(join(dist, `${APP_NAME}-${version}-${arch}.dmg`))));
    }
    const manifest = await buildManifest(config, platform, version);
    await writeFile(join(dist, `update-${platform}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    promote(config, version, false);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
