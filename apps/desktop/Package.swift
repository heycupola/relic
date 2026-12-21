// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "RelicDesktop",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "RelicDesktop", targets: ["RelicDesktop"]),
    ],
    dependencies: [
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.0"),
    ],
    targets: [
        .target(
            name: "RelicDesktopCore",
            linkerSettings: [.linkedFramework("Security")]
        ),
        .executableTarget(
            name: "RelicDesktop",
            dependencies: [
                "RelicDesktopCore",
                .product(name: "Sparkle", package: "Sparkle"),
            ],
            linkerSettings: [
                .linkedFramework("LocalAuthentication"),
                .linkedFramework("Carbon"),
            ]
        ),
        .testTarget(
            name: "RelicDesktopCoreTests",
            dependencies: ["RelicDesktopCore"]
        ),
    ]
)
