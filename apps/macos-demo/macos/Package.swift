// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroUIDesktopLab",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
    .package(path: "../.nitro/macos/native/nitro-core"),
    .package(path: "../.nitro/macos/native/app-nitrodesktop"),
    .package(path: "../.nitro/macos/native/nitro-ui-renderer"),
    .package(path: "../.nitro/macos/native/nitro-ui-navigation"),
  ],
  targets: [
    .target(
      name: "NitroDemoHost",
      dependencies: [
        .product(name: "NitroModules", package: "nitro-core"),
      ],
      publicHeadersPath: "include"
    ),
    .executableTarget(
      name: "NitroUIDesktopLab",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
        .product(name: "NitroDesktop", package: "app-nitrodesktop"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
        .product(name: "NitroUINavigation", package: "nitro-ui-navigation"),
        .target(name: "NitroDemoHost"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
