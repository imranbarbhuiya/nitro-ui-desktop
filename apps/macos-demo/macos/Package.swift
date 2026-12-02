// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroUIDesktopLab",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../../../packages/nitro-core"),
    .package(path: "../../../packages/nitro-ui-runtime"),
    .package(path: "../../../packages/nitro-ui-layout-starlight"),
    .package(path: "../../../packages/nitro-ui-desktop"),
    .package(path: "../../../packages/nitro-ui-glass"),
    .package(path: "../../../packages/nitro-ui-navigation"),
  ],
  targets: [
    .target(
      name: "NitroAppModules",
      dependencies: [
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroDesktop", package: "nitro-ui-desktop"),
        .product(name: "NitroGlass", package: "nitro-ui-glass"),
      ],
      publicHeadersPath: "include"
    ),
    .executableTarget(
      name: "NitroUIDesktopLab",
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
