// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroMacOSExample",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../../../packages/nitro-ui-runtime"),
    .package(path: "../../../packages/nitro-ui-layout-starlight"),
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
    .executableTarget(
      name: "NitroMacOSExample",
      dependencies: [
        .product(name: "NitroUIRuntime", package: "nitro-ui-runtime"),
        .product(name: "NitroLayoutProvider", package: "nitro-ui-layout-starlight"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
