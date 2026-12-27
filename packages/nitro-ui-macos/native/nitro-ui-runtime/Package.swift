// swift-tools-version: 6.4

import PackageDescription

let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  .disableWarning("nullability-extension"),
]
let swiftSettings: [SwiftSetting] = [
  .enableUpcomingFeature("InternalImportsByDefault"),
  .enableUpcomingFeature("MemberImportVisibility"),
  .interoperabilityMode(.Cxx),
  .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
]

let package = Package(
  name: "NitroUIRuntime",
  platforms: [.macOS(.v13)],
  products: [
    .library(name: "NitroBundleStorage", targets: ["NitroBundleStorage"]),
    .library(name: "NitroUIRuntime", targets: ["NitroUIRuntime"]),
    .library(name: "NitroUIRuntimeCore", targets: ["NitroUIRuntimeCore"]),
    .library(name: "NitroUIRuntimeNetworking", targets: ["NitroUIRuntimeNetworking"]),
  ],
  dependencies: [
    .package(path: "../nitro-ui-layout"),
    .package(path: "../nitro-hermes"),
    .package(path: "../nitro-core"),
    .package(path: "../nitro-ui-core"),
    .package(path: "../nitro-networking"),
    .package(path: "../nitro-ui-renderer"),
    .package(path: "../nitro-ui-navigation"),
  ],
  targets: [
    .target(name: "NitroBundleStorage"),
    .target(
      name: "NitroUIRuntimeCoreCxx",
      dependencies: [
        .product(name: "Hermes", package: "nitro-hermes"),
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUICallbacks", package: "nitro-ui-core"),
        .product(name: "NitroUICore", package: "nitro-ui-core"),
      ],
      cxxSettings: cxxSettings
    ),
    .target(
      name: "NitroUIRuntimeCore",
      dependencies: [
        "NitroUIRuntimeCoreCxx",
        .product(name: "NitroModules", package: "nitro-core"),
      ],
      cxxSettings: cxxSettings,
      swiftSettings: swiftSettings
    ),
    .target(
      name: "NitroUIRuntimeNetworkingCxx",
      dependencies: [
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUINetworking", package: "nitro-networking"),
      ],
      cxxSettings: cxxSettings
    ),
    .target(
      name: "NitroUIRuntimeNetworking",
      dependencies: ["NitroUIRuntimeCore", "NitroUIRuntimeNetworkingCxx"],
      cxxSettings: cxxSettings,
      swiftSettings: swiftSettings
    ),
    .target(
      name: "NitroUIRuntimeCxx",
      dependencies: [
        "NitroUIRuntimeCoreCxx",
        .product(name: "NitroUILayout", package: "nitro-ui-layout"),
        .product(name: "Hermes", package: "nitro-hermes"),
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
        .product(name: "NitroUINavigation", package: "nitro-ui-navigation"),
      ],
      cxxSettings: cxxSettings
    ),
    .target(
      name: "NitroUIRuntime",
      dependencies: [
        "NitroBundleStorage",
        "NitroUIRuntimeCore",
        "NitroUIRuntimeCxx",
        "NitroUIRuntimeNetworking",
        .product(name: "NitroUICore", package: "nitro-ui-core"),
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
      ],
      path: "Sources",
      exclude: [
        "NitroBundleStorage",
        "NitroUIRuntimeCore",
        "NitroUIRuntimeCoreCxx",
        "NitroUIRuntimeCxx",
        "NitroUIRuntimeNetworking",
        "NitroUIRuntimeNetworkingCxx",
      ],
      sources: [
        "NitroUIRuntime/BundleStore.swift",
        "NitroUIRuntime/RuntimeModule+app.swift",
        "NitroUIRuntimeMac",
      ],
      cxxSettings: cxxSettings,
      swiftSettings: swiftSettings
    ),
  ],
  cxxLanguageStandard: .cxx20
)
