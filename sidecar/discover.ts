import { readdir, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, platform, arch } from 'node:os';
import { resolve, join } from 'node:path';
import { ADT_CONTRACT } from '../src/core/contract.ts';

// Map Node's platform/arch to the ADT VSIX's bundled adt-ls subpath. Only the
// combinations SAP ships are listed; others make discovery return null.
const adtPlatform: Record<string, string> = { darwin: 'macosx/cocoa', linux: 'linux/gtk', win32: 'win32/win32' };
const adtArch: Record<string, string> = { arm64: 'aarch64', x64: 'x86_64' };

/** Whether an extension folder's suffix (`1.2.1-darwin-arm64`) is that version exactly. */
const isVersion = (key: string, version: string) => key === version || key.startsWith(`${version}-`);

export type AdtInstall = { binary: string; configuration: string | undefined; extension: string };

// Locate the adt-ls executable and its Eclipse configuration directory inside an installed SAPSE.adt-vscode
// extension: the version the mod's ADT contract targets first (`prefer`), then the newest.
export async function discoverAdt(extensionsDir: string = resolve(homedir(), '.vscode/extensions'), prefer: string = ADT_CONTRACT.extensionVersion): Promise<AdtInstall | null> {
  const segment = adtPlatform[platform()], cpu = adtArch[arch()];
  if (!segment || !cpu) return null;
  let entries: string[];
  try { entries = await readdir(extensionsDir); }
  catch { return null; }
  const prefix = 'sapse.adt-vscode-';
  const versions = entries
    .filter(name => name.startsWith(prefix))
    .map(name => ({ name, key: name.slice(prefix.length) }))
    .sort((a, b) => b.key.localeCompare(a.key, undefined, { numeric: true }))
    .sort((a, b) => Number(isVersion(b.key, prefer)) - Number(isVersion(a.key, prefer)));
  const app = join('adt-ls', segment, cpu, 'Adt-ls.app', 'Contents');
  const executable = platform() === 'win32' ? 'adt-ls.exe' : join('MacOS', 'adt-ls');
  for (const { name } of versions) {
    const base = resolve(extensionsDir, name, app);
    const binary = resolve(base, executable);
    try {
      await access(binary, constants.X_OK);
      const configuration = resolve(base, 'Eclipse', 'configuration');
      let hasConfiguration = true;
      try { await access(resolve(configuration, 'config.ini'), constants.R_OK); }
      catch { hasConfiguration = false; }
      return { binary, configuration: hasConfiguration ? configuration : undefined, extension: name };
    } catch { /* try the next installed version */ }
  }
  return null;
}

// SAP Secure Login Client's crypto library on macOS: SNC logons fail with SNCERR_INIT without it, and
// a subagent's sidecar often starts from an environment that never exported SNC_LIB.
export const SNC_CANDIDATES: Record<string, string[]> = {
  darwin: ['/Applications/Secure Login Client.app/Contents/MacOS/lib/libsapcrypto.dylib'],
};

/** SNC_LIB (or SNC_LIB_64) from the environment, else the first installed default library, else undefined. */
export async function findSncLib(env: NodeJS.ProcessEnv, candidates: string[] = SNC_CANDIDATES[platform()] ?? []): Promise<string | undefined> {
  const configured = env.SNC_LIB || env.SNC_LIB_64;
  if (configured) return configured;
  for (const candidate of candidates) {
    try { await access(candidate, constants.R_OK); return candidate; }
    catch { /* not installed here */ }
  }
  return undefined;
}
