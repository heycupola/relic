// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "RelicDesktop",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "RelicDesktop", targets: ["RelicDesktop"]),
    ],
    targets: [
        .target(
            name: "RelicDesktopCore",
            linkerSettings: [.linkedFramework("Security")]
        ),
        .executableTarget(
            name: "RelicDesktop",
            dependencies: ["RelicDesktopCore"],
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
