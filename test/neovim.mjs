import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@vscode/test-cli';

const { VSCODE_EXECUTABLE, VSCODE_NEOVIM_EXTENSION, NVIM_BIN } = process.env;
if (!VSCODE_EXECUTABLE || !VSCODE_NEOVIM_EXTENSION) {
  throw new Error('Set VSCODE_EXECUTABLE and VSCODE_NEOVIM_EXTENSION to absolute paths.');
}

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'daily-nvim-')));
process.once('exit', () => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
const workspaceFolder = mkdtempSync(join(temp, 'workspace-'));
const data = join(temp, 'profile');
mkdirSync(join(data, 'User'), { recursive: true });
writeFileSync(join(data, 'User', 'settings.json'), JSON.stringify({
  [`vscode-neovim.neovimExecutablePaths.${process.platform}`]: NVIM_BIN,
  'vscode-neovim.neovimClean': true,
  'vscode-neovim.NVIM_APPNAME': 'daily-notes-test',
  'extensions.experimental.affinity': { 'asvetliakov.vscode-neovim': 0 },
  'extensions.autoCheckUpdates': false,
  'extensions.autoUpdate': false,
  'workbench.startupEditor': 'none',
  'workbench.experimental.modernUI': true,
  'workbench.modernUIFrostedGlass': true,
}));

export default defineConfig({
  workspaceFolder,
  extensionDevelopmentPath: ['..', VSCODE_NEOVIM_EXTENSION],
  useInstallation: { fromPath: VSCODE_EXECUTABLE },
  launchArgs: [
    '--user-data-dir=' + data, '--extensions-dir=' + join(temp, 'extensions'),
    '--disable-updates', '--skip-welcome', '--disable-telemetry', '--skip-release-notes',
  ],
  env: {
    DAILY_NOTES_TEST_NEOVIM: '1',
    XDG_CONFIG_HOME: join(temp, 'config'),
    XDG_STATE_HOME: join(temp, 'state'),
    XDG_CACHE_HOME: join(temp, 'cache'),
    XDG_DATA_HOME: join(temp, 'data'),
    NVIM: undefined,
    NVIM_LOG_FILE: join(temp, 'nvim.log'),
    NVIM_APPNAME: 'daily-notes-test',
  },
  files: '../out/test/zen_neovim.test.js',
});
