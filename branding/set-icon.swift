// Gives an app the icon of fnq, the way the Info window of Finder does it. The app's own files stay as they are.
//   swift branding/set-icon.swift /Applications/Helium.app          sets the icon
//   swift branding/set-icon.swift /Applications/Helium.app --undo   brings the app's own icon back
//   swift branding/set-icon.swift --png icon.png                    writes the icon as a picture
import AppKit

func fail(_ text: String) -> Never { FileHandle.standardError.write(Data((text + "\n").utf8)); exit(1) }

func render(_ image: NSImage, _ side: Int) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current!.imageInterpolation = .high
    image.draw(in: NSRect(x: 0, y: 0, width: side, height: side))
    NSGraphicsContext.restoreGraphicsState()
    return rep
}

let args = Array(CommandLine.arguments.dropFirst())
let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("app-icon.svg")
guard let drawing = NSImage(contentsOf: source) else { fail("cannot read \(source.path)") }

if args.count == 2, args[0] == "--png" {
    try! render(drawing, 1024).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[1]))
    exit(0)
}
guard let app = args.first, args.count == 1 || args[1...] == ["--undo"], app.hasSuffix(".app"), FileManager.default.fileExists(atPath: app) else {
    fail("usage: set-icon.swift <app> [--undo] | --png <file>")
}
if args.count == 2 {
    // Without this mark the app counts as a plain folder. Apps have none of their own.
    try? FileManager.default.removeItem(atPath: app + "/Icon\r")
    if removexattr(app, "com.apple.FinderInfo", 0) != 0 && errno != ENOATTR { fail("macOS did not change the icon of \(app)") }
    NSWorkspace.shared.noteFileSystemChanged(app)
    print("The app has its own icon again.")
    exit(0)
}
let icon = NSImage(size: NSSize(width: 512, height: 512))
for side in [16, 32, 64, 128, 256, 512, 1024] { icon.addRepresentation(render(drawing, side)) }
if !NSWorkspace.shared.setIcon(icon, forFile: app, options: []) { fail("macOS did not change the icon of \(app)") }
print("The app has the icon of fnq.")
