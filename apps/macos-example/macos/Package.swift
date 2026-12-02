// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroMacOSExample",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../../../packages/nitro-ui-runtime"),
    .package(path: "../../../packages/nitro-ui-layout-starlight"),
    .package(path: "../../../packages/nitro-ui-desktop"),
    .package(path: "../../../packages/nitro-ui-glass"),
    .package(path: "../../../packages/nitro-ui-navigation"),
  ],
  targets: [
    .executableTarget(
      name: "NitroStep0",
      dependencies: [
        .product(name: "NitroUIRuntime", package: "nitro-ui-runtime"),
        .product(name: "NitroLayoutProvider", package: "nitro-ui-layout-starlight"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
    .target(
      name: "NitroAppModules",
      dependencies: [
        .product(name: "NitroDesktop", package: "nitro-ui-desktop"),
        .product(name: "NitroGlass", package: "nitro-ui-glass"),
      ],
      publicHeadersPath: "include"
    ),
    .executableTarget(
      name: "NitroMacOSExample",
      dependencies: [
        .product(name: "NitroUIRuntime", package: "nitro-ui-runtime"),
        .product(name: "NitroLayoutProvider", package: "nitro-ui-layout-starlight"),
        .product(name: "NitroDesktop", package: "nitro-ui-desktop"),
        .product(name: "NitroGlass", package: "nitro-ui-glass"),
        .product(name: "NitroUINavigation", package: "nitro-ui-navigation"),
        .target(name: "NitroAppModules"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
