// swift-tools-version: 6.4

import PackageDescription

// `native` is linked from the installed nitro-core package during `nitro-ui-macos prepare`.
let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  // This host uses Hermes' native UTF-16 string creation.
  .define("NITRO_JSI_HAS_FAST_UTF16", to: "true"),
  .disableWarning("nullability-extension"),
]

let package = Package(
  name: "NitroCore",
  platforms: [.macOS(.v13)],
  products: [
    .library(
      name: "NitroModules",
      targets: [
        "NitroModulesCxx", "NitroModulesAppleCxx", "NitroModules", "NitroModulesSwiftBridge",
      ])
  ],
  dependencies: [
    .package(path: "../nitro-hermes"),
    .package(
      url: "https://github.com/margelo/simdutf-swift.git",
      from: "1.1.0",
      traits: ["UTF8", "UTF16", "ASCII"]
    ),
  ],
  targets: [
    .target(
      name: "NitroModulesCxx",
      dependencies: [.product(name: "HermesJSI", package: "nitro-hermes")],
      path: "native/cpp",
      sources: ["src"],
      publicHeadersPath: "include",
      cxxSettings: cxxSettings
    ),
    .target(
      name: "NitroModulesAppleCxx",
      dependencies: ["NitroModulesCxx"],
      path: "native/apple",
      sources: ["src"],
      publicHeadersPath: "include",
      cxxSettings: cxxSettings
    ),
    .target(
      name: "NitroModules",
      dependencies: [
        "NitroModulesCxx", "NitroModulesAppleCxx",
        .product(name: "SimdUTF", package: "simdutf-swift"),
      ],
      path: "native/apple",
      sources: ["core", "utils"],
      cxxSettings: cxxSettings,
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .enableUpcomingFeature("MemberImportVisibility"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
      ]
    ),
    .target(
      name: "NitroModulesSwiftBridge",
      dependencies: ["NitroModules", "NitroModulesAppleCxx"],
      path: "native/apple/swift-bridge",
      sources: ["src"],
      publicHeadersPath: "include",
      cxxSettings: cxxSettings + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
