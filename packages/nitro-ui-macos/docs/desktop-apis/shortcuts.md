# Global shortcuts

Run code when someone presses a key combination, even while another app is in front.

`DesktopShortcuts` uses `RegisterEventHotKey` on macOS and `RegisterHotKey` on Windows. On macOS these shortcuts work without Accessibility permission. For shortcuts that should only work while your macOS app is active, use [menu item shortcuts](menus.md#shortcuts).

## Register a shortcut

```tsx
import { useEffect } from 'react'
import { DesktopApp, DesktopShortcuts, isDesktopSupported } from 'nitro-ui-desktop'

export function useQuickCaptureShortcut(openQuickCapture: () => void) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    const accelerator = 'CmdOrCtrl+Shift+Space'
    if (DesktopShortcuts.isRegistered(accelerator)) return

    const id = DesktopShortcuts.register(accelerator, () => {
      DesktopApp.activate()
      openQuickCapture()
    })
    return () => DesktopShortcuts.unregister(id)
  }, [openQuickCapture])
}
```

`register` returns an ID. Pass it to `unregister` to remove that shortcut; an unknown or already removed ID does nothing. `unregisterAll()` removes every shortcut your app registered. A JavaScript reload unregisters them all too, so register them again from code that runs at startup.

Pressing the shortcut doesn't bring your app to the front. Call `DesktopApp.activate()` in the callback when the shortcut should show your app.

## Accelerators

An accelerator is modifiers and exactly one key joined with `+`, such as `'CmdOrCtrl+Shift+K'`. Names are not case-sensitive, and spaces around them are ignored.

| Names | macOS | Windows |
| --- | --- | --- |
| `CmdOrCtrl`, `CommandOrControl` | Command | Ctrl |
| `Cmd`, `Command`, `Meta`, `Super` | Command | Windows key |
| `Win`, `Windows` | Unsupported | Windows key |
| `Ctrl`, `Control` | Control | Ctrl |
| `Alt`, `Option`, `Opt` | Option | Alt |
| `Shift` | Shift | Shift |

| Keys | Names |
| --- | --- |
| Letters and digits | `a` to `z`, `0` to `9` |
| Function keys | `f1` to `f20` |
| Arrows | `up`, `down`, `left`, `right`, or `arrowUp`, `arrowDown`, `arrowLeft`, `arrowRight` |
| Navigation | `home`, `end`, `pageUp`, `pageDown` |
| Editing | `space`, `return`, `enter`, `tab`, `escape`, `esc`, `backspace`, `delete` |
| Punctuation | `-` (or `minus`), `=`, `[`, `]`, `;`, `'`, `,`, `.`, `/`, `\`, `` ` `` |

On Mac keyboards `backspace` is the key labeled Delete (⌫) and `delete` is Forward Delete (⌦). macOS matches keys by position on a US keyboard layout. Windows uses virtual keys, so punctuation depends on the keyboard layout. Windows reserves F12 for the debugger.

[Menu shortcuts](menus.md#shortcuts) use the same syntax and also accept `+` (`'Cmd++'` or `'Cmd+Plus'`). `+` has no fixed key, since it is Shift+= on a US keyboard, so it can't be a global shortcut.

The same combination is treated as one shortcut whatever order or alias you write it in, so `'Shift+Cmd+K'` and `'command+shift+k'` are the same as `'Cmd+Shift+K'`.

## Errors

`register` throws when it can't register the shortcut. On macOS the errors include

```text
Accelerator must not be empty.
Invalid accelerator '<accelerator>': expected keys separated by '+', such as 'CmdOrCtrl+S'.
Accelerator '<accelerator>' names more than one key.
Accelerator '<accelerator>' needs a key besides its modifiers.
Unknown key '<key>' in accelerator '<accelerator>'.
Key '+' in '<accelerator>' has no fixed key and cannot be a global shortcut.
Global shortcut '<accelerator>' is already registered.
Failed to register global shortcut '<accelerator>' (OSStatus=<status>). The shortcut may be reserved by the system.
```

"Already registered" means your app registered the same combination before. If the system or another app holds a shortcut, choose another combination or let people pick their own.

`isRegistered(accelerator)` returns `true` when your app has registered that combination, and `false` for combinations it hasn't, including ones it can't parse.

## On iOS and Android

Every `DesktopShortcuts` call throws when `isDesktopSupported()` is `false`.

## Types

```ts
const DesktopShortcuts: {
  register(accelerator: string, onTrigger: () => void): string
  unregister(id: string): void
  unregisterAll(): void
  isRegistered(accelerator: string): boolean
}
```
