// Who is at the other end of the line.
import Foundation
import Security

func path(_ pid: pid_t) -> String? {
  var out = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
  guard proc_pidpath(pid, &out, UInt32(out.count)) > 0 else { return nil }
  return URL(fileURLWithPath: String(cString: out)).resolvingSymlinksInPath().path
}

func parent(_ pid: pid_t) -> pid_t? {
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? pid_t(info.pbi_ppid) : nil
}

/// Whether a running program is an app that opens web addresses, by a developer whom Apple knows.
/// Anyone can write such words into an app, so they are read from what the developer has signed.
func isBrowser(_ pid: pid_t) -> Bool {
  let developer = "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
  var (code, rule, file, info): (SecCode?, SecRequirement?, SecStaticCode?, CFDictionary?)
  guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: pid] as CFDictionary, [], &code) == errSecSuccess, let code,
    SecRequirementCreateWithString(developer as CFString, [], &rule) == errSecSuccess, let rule,
    SecCodeCheckValidity(code, [], rule) == errSecSuccess,
    SecCodeCopyStaticCode(code, [], &file) == errSecSuccess, let file,
    SecCodeCopySigningInformation(file, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
    let words = (info as? [String: Any])?[kSecCodeInfoPList as String] as? [String: Any]
  else { return false }
  let kinds = words["CFBundleURLTypes"] as? [[String: Any]] ?? []
  return kinds.contains { ($0["CFBundleURLSchemes"] as? [String] ?? []).contains("https") }
}
