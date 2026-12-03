// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "NitroUIRuntime",
  platforms: [.macOS(.v13)],
  products: [
    .library(name: "NitroUIRuntime", targets: ["NitroUIRuntime"]),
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
    .target(
      name: "NitroUIRuntimeCxx",
      dependencies: [
        .product(name: "NitroUILayout", package: "nitro-ui-layout"),
        .product(name: "Hermes", package: "nitro-hermes"),
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUICore", package: "nitro-ui-core"),
        .product(name: "NitroUINetworking", package: "nitro-networking"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
        .product(name: "NitroUINavigation", package: "nitro-ui-navigation"),
      ],
      cxxSettings: [
        .define("DEBUG", .when(configuration: .debug)),
        .define("NDEBUG", .when(configuration: .release)),
        .disableWarning("nullability-extension"),
      ]
    ),
    .target(
      name: "NitroUIRuntime",
      dependencies: [
        "NitroUIRuntimeCxx",
        .product(name: "NitroModules", package: "nitro-core"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
      ],
      path: "Sources",
      exclude: [
        "NitroUIRuntimeCxx",
      ],
      sources: [
        "NitroUIRuntime/JSRuntime.swift",
        "NitroUIRuntime/PreparedJavaScript.swift",
        "NitroUIRuntimeMac",
      ],
      cxxSettings: [
        .define("DEBUG", .when(configuration: .debug)),
        .define("NDEBUG", .when(configuration: .release)),
      ],
      swiftSettings: [
        .enableUpcomingFeature("InternalImportsByDefault"),
        .enableUpcomingFeature("MemberImportVisibility"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
