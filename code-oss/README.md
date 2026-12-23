# Native Zen Blur (experimental)

Zen Mode+ works in standard VS Code without this patch. On macOS the editor can become fully opaque even while the command reports that blur is on.

[zen-editor-blur.patch](zen-editor-blur.patch) targets [Code - OSS 1.150.0](https://github.com/microsoft/vscode/tree/c1c08d4bc39acf595a956a93846b9cd257d466af). It adds a desktop command named `workbench.action.toggleZenEditorBlur`. The command toggles a backdrop behind Markdown in Zen Mode. It shares the [Command Palette's paint layer](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/workbench/contrib/modernUI/browser/media/frostedGlass.css) and leaves the text, cursor, input method, and Neovim buffer in the native editor.

## Build from source

Use a separate checkout of Code - OSS at the linked revision. From the root of Daily Notes, set `CODE_OSS` to the absolute path of that checkout. In fish, run the following commands.

```fish
git -C "$CODE_OSS" apply --check "$PWD/code-oss/zen-editor-blur.patch"
git -C "$CODE_OSS" apply "$PWD/code-oss/zen-editor-blur.patch"
npm run compile
```

Follow the [upstream instructions](https://github.com/microsoft/vscode/wiki/How-to-Contribute) to build the desktop workbench with the Node and pnpm versions pinned by that checkout. Load Daily Notes and VSCode Neovim in that build. For example, after building, run this from the Daily Notes directory on macOS or Linux.

```fish
"$CODE_OSS/scripts/code.sh" --extensionDevelopmentPath="$PWD" --extensionDevelopmentPath="$VSCODE_NEOVIM_EXTENSION"
```

Set `VSCODE_NEOVIM_EXTENSION` to the extension's directory, including its version. This approach leaves the installed VS Code application untouched. Installing a Daily Notes VSIX alone cannot change the host workbench.

## Use

1. Enable `workbench.experimental.modernUI` and `workbench.modernUIFrostedGlass`. Keep `editor.experimentalGpuAcceleration` at its default `off` for DOM text rendering. The glass layer itself needs GPU compositing.
2. Open a workspace folder and a Markdown file. Run **Daily Notes: Toggle Zen Mode+**, then **Daily Notes: Toggle Zen Blur**. The patch requests a native system backdrop and uses no bundled background, screenshots, or screen-recording permissions.
3. Adjust `workbench.modernUIFrostedGlassOpacity` to change both the editor tint and the Command Palette. High contrast, reduced transparency, and unavailable GPU compositing suppress blur.
4. Run **Daily Notes: Toggle Zen Mode+** again to restore workspace settings. The native command for leaving Zen Mode also clears the effect in the patched build.

The desktop layer uses [Electron vibrancy and background materials](https://www.electronjs.org/docs/latest/api/base-window#winsetvibrancytype-macos). macOS uses the under-window material. Windows 11 build 22621 and later use Acrylic. Linux and older Windows versions keep the editor opaque. The operating system controls desktop blur strength and may limit transparency in full screen. The Command Palette's 12 px CSS filter applies to the workbench layer only. The window and text remain at full opacity.

## Integration test

Set `VSCODE_EXECUTABLE` to the absolute path of the host executable or a launcher that forwards arguments. Set `VSCODE_NEOVIM_EXTENSION` as above and optionally set `NVIM_BIN` to the Neovim executable. The test runs with a clean Neovim configuration and temporary VS Code profile.

```fish
npm test -- --config test/neovim.mjs
```

For the patched desktop build, add `env DAILY_NOTES_TEST_NATIVE_BLUR=1` before the command to check the command state during text input. This test cannot verify the visible backdrop.
