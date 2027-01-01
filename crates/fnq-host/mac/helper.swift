// The few things that need Apple's Swift-only or AppKit interfaces.
// Secrets travel through standard input and output, never through arguments,
// which other programs can read.
import AppKit
import CryptoKit
import Foundation
import LocalAuthentication
import UniformTypeIdentifiers

enum Exit: Int32 { case failed = 1, cancelled = 2 }

func fail(_ message: String, _ code: Exit = .failed) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(code.rawValue)
}
func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
func bytes(_ line: String?) -> Data {
  guard let line, line.count % 2 == 0 else { fail("bad input") }
  var out = Data()
  var at = line.startIndex
  while at < line.endIndex {
    let next = line.index(at, offsetBy: 2)
    guard let byte = UInt8(line[at..<next], radix: 16) else { fail("bad input") }
    out.append(byte)
    at = next
  }
  return out
}

/// Usable only on this Mac, while it is unlocked, by a person who proves presence.
func access() -> SecAccessControl {
  guard let control = SecAccessControlCreateWithFlags(
    nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil)
  else { fail("no access control") }
  return control
}

func create() throws {
  guard SecureEnclave.isAvailable else { fail("this Mac has no Secure Enclave") }
  let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access())
  print(hex(key.dataRepresentation))
  print(hex(key.publicKey.x963Representation))
}

func agree() throws {
  let blob = bytes(readLine())
  let theirs = try P256.KeyAgreement.PublicKey(x963Representation: bytes(readLine()))
  let russian = Locale.preferredLanguages.first?.hasPrefix("ru") == true
  let context = LAContext()
  let done = DispatchSemaphore(value: 0)
  var problem: Error?
  context.evaluateAccessControl(
    access(), operation: .useKeyKeyExchange,
    localizedReason: russian ? "открыть хранилище паролей fnq" : "open the fnq password vault"
  ) { ok, error in
    if !ok { problem = error ?? LAError(.authenticationFailed) }
    done.signal()
  }
  done.wait()
  if let problem {
    let cancelled: [LAError.Code] = [.userCancel, .systemCancel, .appCancel, .authenticationFailed]
    let code = (problem as? LAError)?.code
    fail(problem.localizedDescription, code.map(cancelled.contains) == true ? .cancelled : .failed)
  }
  let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob, authenticationContext: context)
  print(hex(try key.sharedSecretFromKeyAgreement(with: theirs).withUnsafeBytes { Data($0) }))
}

func copy() {
  let text = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
  let board = NSPasteboard.general
  board.clearContents()
  // Clipboard managers skip items marked this way, and other devices do not get them.
  let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
  let item = NSPasteboardItem()
  item.setString(text, forType: .string)
  item.setString("", forType: concealed)
  board.prepareForNewContents(with: .currentHostOnly)
  board.writeObjects([item])
  let mine = board.changeCount
  print("ok")
  fflush(stdout)
  Thread.sleep(forTimeInterval: 45)
  if board.changeCount == mine { board.clearContents() }
}

/// Prints a line whenever the screen locks or the Mac goes to sleep.
func watch() {
  let report: (Notification) -> Void = { _ in print("lock"); fflush(stdout) }
  DistributedNotificationCenter.default().addObserver(
    forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main, using: report)
  NSWorkspace.shared.notificationCenter.addObserver(
    forName: NSWorkspace.willSleepNotification, object: nil, queue: .main, using: report)
  // The browser closing ends standard input, and this helper with it.
  DispatchQueue.global().async {
    while !FileHandle.standardInput.availableData.isEmpty {}
    exit(0)
  }
  RunLoop.main.run()
}

/// Paths of a program and of everything that started it, one per line.
func who() {
  var pid = Int32(CommandLine.arguments.dropFirst(2).first ?? "") ?? 0
  for _ in 0..<32 where pid > 1 {
    var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    if proc_pidpath(pid, &path, UInt32(path.count)) > 0 { print(String(cString: path)) }
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return }
    pid = Int32(info.pbi_ppid)
  }
}

/// Asks the person to show that it is them, by Touch ID or the password of the Mac.
func confirm() {
  let russian = Locale.preferredLanguages.first?.hasPrefix("ru") == true
  let done = DispatchSemaphore(value: 0)
  var problem: Error?
  LAContext().evaluatePolicy(
    .deviceOwnerAuthentication, localizedReason: russian ? "открыть запертую папку fnq" : "open a locked fnq folder"
  ) { ok, error in
    if !ok { problem = error ?? LAError(.authenticationFailed) }
    done.signal()
  }
  done.wait()
  guard let problem else { return print("ok") }
  let cancelled: [LAError.Code] = [.userCancel, .systemCancel, .appCancel, .authenticationFailed]
  let code = (problem as? LAError)?.code
  fail(problem.localizedDescription, code.map(cancelled.contains) == true ? .cancelled : .failed)
}

/// Whether there is any way to ask: a Mac without a password has none.
func canConfirm() {
  guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { exit(Exit.cancelled.rawValue) }
  print("ok")
}

/// The program that opens PDF files. An empty line if there is none.
func viewer() { print(NSWorkspace.shared.urlForApplication(toOpen: UTType.pdf)?.path ?? "") }

/// Makes an app the one that opens PDF files. Some versions of macOS ask the person first.
func setViewer() {
  guard let path = CommandLine.arguments.dropFirst(2).first else { fail("bad input") }
  NSWorkspace.shared.setDefaultApplication(at: URL(fileURLWithPath: path), toOpen: UTType.pdf) { error in
    if let error { fail(error.localizedDescription) }
    exit(0)
  }
  RunLoop.main.run(until: Date(timeIntervalSinceNow: 300))
  fail("no answer")
}

do {
  switch CommandLine.arguments.dropFirst().first {
  case "create": try create()
  case "agree": try agree()
  case "copy": copy()
  case "watch": watch()
  case "who": who()
  case "confirm": confirm()
  case "can-confirm": canConfirm()
  case "viewer": viewer()
  case "set-viewer": setViewer()
  default: fail("usage: fnq-mac create | agree | copy | watch | who | viewer | set-viewer | confirm | can-confirm")
  }
} catch { fail(error.localizedDescription) }
