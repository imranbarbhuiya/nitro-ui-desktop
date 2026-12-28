# NitroUI Windows example

Install the [Windows toolchain](../../packages/nitro-ui-windows/README.md#requirements). From the repository root, run the following in PowerShell. On an ARM64 PC, add `--cpu="*"` to the install command to include the Hermes compilers.

```powershell
bun install --frozen-lockfile
cd apps/windows-example
bun run nitro-ui-windows doctor
bun run nitro-ui-windows start
```

Resolve any issues reported by `doctor` before starting the server. Press `d` to build and launch the app. Press Ctrl+C in the terminal to stop the server.

## Desktop tab

Choose **Desktop** next to Gallery. [DesktopScreen.tsx](src/DesktopScreen.tsx) shows how to use the [desktop APIs](../../packages/nitro-ui-macos/docs/desktop-apis/index.md) and release resources when a tab loses focus.

### Windows & input

- Select **Open window**, then **Send a ping** in the companion window. The counter in the main window updates from a separate React root. Close the companion or leave this panel to dismiss it.
- Right-click the note to choose its text. Drag it onto the drop area, or drop text or files from another app. The example displays dropped file names without opening the files.

### System

- Select **Start session** or **Color** to update the focus widget, [focus.widget.tsx](widgets/focus.widget.tsx). To see it, [install the example as an MSIX](../../packages/nitro-ui-macos/docs/widgets.md#on-windows) and add **Focus** from the Widgets Board.
- Choose a file. **Copy path** replaces the system clipboard with its path. **Show in Explorer** reveals the selected file.
- Add a tray icon, find **NitroUI desktop tools** in the notification area and choose **Show NitroUI** from its menu. Register **Ctrl+Shift+F9** to request activation from another app. Leaving this panel removes the icon and unregisters the shortcut.
- Select **Send notification** to send a silent local notification. Run without administrator privileges. For notification clicks in unpackaged builds, keep the executable at a [stable path](../../packages/nitro-ui-macos/docs/desktop-apis/notifications.md#windows-activation).
