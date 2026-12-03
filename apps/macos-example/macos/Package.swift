// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroMacOSExample",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
    .package(path: "../.nitro/macos/native/app-nitrodesktop"),
    .package(path: "../.nitro/macos/native/nitro-ui-renderer"),
    .package(path: "../.nitro/macos/native/nitro-ui-navigation"),
    .package(path: "../.nitro/macos/native/nitro-ui-dev"),
  ],
  targets: [
    .executableTarget(
      name: "NitroStep0",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
    .executableTarget(
      name: "NitroMacOSExample",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
        .product(name: "NitroDesktop", package: "app-nitrodesktop"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
        .product(name: "NitroUINavigation", package: "nitro-ui-navigation"),
        .product(name: "NitroUIDev", package: "nitro-ui-dev"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
