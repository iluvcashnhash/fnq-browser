import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
let words = CommandLine.arguments.dropFirst()
Checks.only = words.first { !$0.hasPrefix("--") }
if let at = words.firstIndex(of: "--pictures") { try await drawPictures(into: URL(filePath: words[at + 1])); exit(0) }
if let at = words.firstIndex(of: "--icon") { try drawIcon(URL(filePath: words[at + 1])); exit(0) }
await kitChecks()
await appChecks()
await exchangeChecks()
await pageChecks()
await ruleChecks()
await webChecks()
Checks.end()
