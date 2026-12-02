// Builds the iOS app for every iPhone and iPad paired with this Mac and installs it, over Wi-Fi or a cable.
// The devices come from `xcrun devicectl list devices`, so no device ID is written down anywhere. Run
// `just build-ios` first (`just install-ios` does), so the Xcode project has the latest web client.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A device to install on: its name as the Settings app shows it, and its UDID. */
export interface Target {
  readonly name: string;
  readonly udid: string;
}

interface ListedDevice {
  readonly deviceProperties?: { readonly name?: string };
  readonly hardwareProperties?: {
    readonly platform?: string;
    readonly reality?: string;
    readonly udid?: string;
  };
  readonly connectionProperties?: { readonly pairingState?: string };
}

/**
 * The real iPhones and iPads paired with this Mac in `devicectl list devices --json-output`: not simulators,
 * not an Apple TV, and not a device that was seen but never paired.
 */
export function installTargets(json: string): Target[] {
  const parsed = JSON.parse(json) as { result?: { devices?: readonly ListedDevice[] } };
  const targets: Target[] = [];
  for (const d of parsed.result?.devices ?? []) {
    const hw = d.hardwareProperties;
    if (hw?.platform !== 'iOS' || hw.reality !== 'physical' || !hw.udid) continue;
    if (d.connectionProperties?.pairingState !== 'paired') continue;
    targets.push({ name: d.deviceProperties?.name ?? hw.udid, udid: hw.udid });
  }
  return targets;
}

function listDevices(): string {
  const dir = mkdtempSync(join(tmpdir(), 'puffinote-devices-'));
  try {
    const file = join(dir, 'devices.json');
    const r = spawnSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', file], {
      stdio: 'ignore',
    });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error('xcrun devicectl list devices failed. Is Xcode installed?');
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(): void {
  if (process.platform !== 'darwin') {
    console.error('Installing on devices needs Xcode on a Mac.');
    process.exit(1);
  }
  const project = fileURLToPath(new URL('../ios/App/', import.meta.url));
  const derived = fileURLToPath(new URL('../ios/DerivedData/', import.meta.url));
  const app = join(derived, 'Build/Products/Debug-iphoneos/App.app');
  const targets = installTargets(listDevices());
  if (targets.length === 0) {
    console.error(
      'No paired iPhone or iPad. Connect one with a cable once and trust this Mac, then try again.',
    );
    process.exit(1);
  }
  const failed: string[] = [];
  for (const t of targets) {
    console.log(`\n== ${t.name}`);
    // Building for the device itself lets Xcode add a new device to the signing profile.
    const build = spawnSync(
      'xcodebuild',
      [
        '-scheme',
        'App',
        '-configuration',
        'Debug',
        '-destination',
        `id=${t.udid}`,
        '-derivedDataPath',
        derived,
        '-allowProvisioningUpdates',
        '-quiet',
        'build',
      ],
      { cwd: project, stdio: 'inherit' },
    );
    const install =
      build.status === 0 &&
      spawnSync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', t.udid, app], {
        stdio: 'inherit',
      }).status === 0;
    if (!install) failed.push(t.name);
  }
  const done = targets.length - failed.length;
  console.log(`\nInstalled on ${done} of ${targets.length} devices.`);
  if (failed.length > 0) {
    // One device asleep or off the network shouldn't stop the others.
    console.error(
      `Not installed: ${failed.join(', ')}. Unlock it, keep it on the same Wi-Fi, and run again.`,
    );
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
