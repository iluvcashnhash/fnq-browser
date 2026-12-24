// Reaches the folder "fnq Backups" in iCloud Drive, and nothing else.
//
// macOS asks the owner once about the exact program that wants files from iCloud Drive. So this one is
// apart from fnq-host and is written anew only when this source changes.
//
//   fnq-icloud list                    size, time in milliseconds and name of every file
//   fnq-icloud put NAME                standard input becomes the file
//   fnq-icloud get NAME [FROM LENGTH]  the file, or a piece of it, to standard output
//   fnq-icloud remove NAME
import Foundation

enum Exit: Int32 { case other = 1, denied = 3, noCloud = 4, missing = 5, full = 6 }

func stop(_ exit: Exit, _ text: String = "") -> Never {
    FileHandle.standardError.write(Data(text.utf8))
    Foundation.exit(exit.rawValue)
}

func stop(_ error: Error) -> Never {
    var inner: NSError? = error as NSError
    while let e = inner {
        if e.domain == NSPOSIXErrorDomain {
            switch Int32(e.code) {
            case EPERM, EACCES: stop(.denied)
            case ENOENT: stop(.missing)
            case ENOSPC, EDQUOT: stop(.full)
            default: break
            }
        }
        inner = e.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    let e = error as NSError
    if e.domain == NSCocoaErrorDomain, [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(e.code) { stop(.missing) }
    if e.domain == NSCocoaErrorDomain, [NSFileReadNoPermissionError, NSFileWriteNoPermissionError].contains(e.code) { stop(.denied) }
    stop(.other, e.localizedDescription)
}

let files = FileManager.default
guard let home = ProcessInfo.processInfo.environment["HOME"], home.hasPrefix("/") else { stop(.other, "no home folder") }
let cloud = URL(fileURLWithPath: home).appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs", isDirectory: true)
let folder = cloud.appendingPathComponent("fnq Backups", isDirectory: true)
let words = Array(CommandLine.arguments.dropFirst())

/// Files that iCloud has taken off this Mac stand there under another name until macOS 14.
func stub(_ name: String) -> URL { folder.appendingPathComponent(".\(name).icloud") }

func named(_ index: Int) -> String {
    guard words.count > index else { stop(.other, "no name") }
    let name = words[index]
    guard !name.isEmpty, name.utf8.count < 200, !name.hasPrefix("."), !name.contains("/") else { stop(.other, "bad name") }
    return name
}

/// Brings a file back to this Mac if only its stub is here.
func fetched(_ name: String) throws -> URL {
    let file = folder.appendingPathComponent(name)
    guard !files.fileExists(atPath: file.path), files.fileExists(atPath: stub(name).path) else { return file }
    try files.startDownloadingUbiquitousItem(at: file)
    for _ in 0..<1200 where !files.fileExists(atPath: file.path) { Thread.sleep(forTimeInterval: 0.5) }
    return file
}

do {
    // A Mac without iCloud Drive has no such folder, and one made here would go nowhere.
    var isFolder: ObjCBool = false
    guard files.fileExists(atPath: cloud.path, isDirectory: &isFolder), isFolder.boolValue else { stop(.noCloud) }
    switch words.first {
    case "list":
        // Asks for the outer folder first, so that a refusal does not look like an empty place.
        _ = try files.contentsOfDirectory(atPath: cloud.path)
        guard files.fileExists(atPath: folder.path) else { break }
        var text = ""
        for name in try files.contentsOfDirectory(atPath: folder.path) where !name.contains("\n") {
            let facts = try? files.attributesOfItem(atPath: folder.appendingPathComponent(name).path)
            let time = Int64(((facts?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000)
            if name.hasPrefix("."), name.hasSuffix(".icloud") {
                text += "-1\t\(time)\t\(name.dropFirst().dropLast(7))\n"
            } else if !name.hasPrefix("."), !name.hasSuffix(".tmp") {
                text += "\((facts?[.size] as? Int64) ?? -1)\t\(time)\t\(name)\n"
            }
        }
        try FileHandle.standardOutput.write(contentsOf: Data(text.utf8))
    case "put":
        let name = named(1)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        // iCloud leaves files with this ending alone.
        let fresh = folder.appendingPathComponent("\(name).tmp")
        guard files.createFile(atPath: fresh.path, contents: nil) else { stop(.denied) }
        let out = try FileHandle(forWritingTo: fresh)
        while let bytes = try FileHandle.standardInput.read(upToCount: 1 << 20), !bytes.isEmpty { try autoreleasepool { try out.write(contentsOf: bytes) } }
        try out.synchronize()
        try out.close()
        guard rename(fresh.path, folder.appendingPathComponent(name).path) == 0 else { stop(.other, String(cString: strerror(errno))) }
    case "get":
        let from = try FileHandle(forReadingFrom: fetched(named(1)))
        var left = Int.max
        if words.count == 4, let start = UInt64(words[2]), let length = Int(words[3]) {
            try from.seek(toOffset: start)
            left = length
        }
        while left > 0, let bytes = try from.read(upToCount: min(left, 1 << 20)), !bytes.isEmpty {
            try autoreleasepool { try FileHandle.standardOutput.write(contentsOf: bytes) }
            left -= bytes.count
        }
    case "remove":
        let name = named(1)
        let file = folder.appendingPathComponent(name)
        try files.removeItem(at: files.fileExists(atPath: file.path) ? file : stub(name))
    default:
        stop(.other, "usage: fnq-icloud list | put NAME | get NAME [FROM LENGTH] | remove NAME")
    }
} catch {
    stop(error)
}
