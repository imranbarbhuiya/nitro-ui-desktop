# nitro-ui-windows

> **Preview, not released.** This package is not published yet, and its commands and files may still change.

Out-of-tree native Windows target and CLI for NitroUI `0.5.0` apps. Today it stages and builds a console host that runs your app's JavaScript on Hermes with NitroUI's core modules (platform, timers, performance, logging, layout). It shows no window yet: NitroUI's views and the other native classes are generated stubs that throw `<Class>.<member> is not implemented on Windows yet` until the WinUI 3 renderer lands.

## Requirements

- Windows 10 2004 (build 19041) or later, x64
- Visual Studio 2022 Build Tools with the C++ workload and **C++ Clang tools for Windows** (clang 19+)
- A Windows SDK, 10.0.22621 or later
- CMake 3.25+, Ninja, Python 3 (a real install, not the Microsoft Store alias)
- Bun 1.4.4+
- Recommended: long paths enabled, Developer Mode (for symlinks), and `git config core.autocrlf false`

`nitro-ui-windows doctor` checks all of these.

## Commands

```sh
bunx nitro-ui-windows doctor     # check the toolchain
bunx nitro-ui-windows init       # add windows/config.json and windows/app.manifest
bunx nitro-ui-windows prepare    # run the Windows nitrogen pass and stage .nitro/windows
bunx nitro-ui-windows build      # build windows/build/Debug/<Name>.exe (--release for Release)
bunx nitro-ui-windows run        # build and launch, replacing a running instance (--attach to stream its log)
```

`create` and `start` are not available yet.

## How it builds

`prepare` never writes into `node_modules`. Everything goes under `.nitro/windows/`:

- `packages/`: junctions to the installed NitroUI, nitro-core, and Hermes packages.
- `codegen/<Lib>/`: a copy of each native module's specs, rewritten to C++ for nitrogen.
- `generated/<Lib>/`: nitrogen's C++ bindings plus the throwing stubs.
- `nuget/`: the Windows App SDK packages, pinned by version and SHA-512.
- `generated/cppwinrt/`: the C++/WinRT projection.
- `CMakeLists.txt`, `toolchain-clang.cmake`: the generated build files.

`build` compiles it with clang's GNU driver (`x86_64-pc-windows-msvc`), lld, and Ninja inside the Visual Studio developer environment.
