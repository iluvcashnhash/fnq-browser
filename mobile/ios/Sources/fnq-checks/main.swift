import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
let words = CommandLine.arguments.dropFirst()
Checks.only = words.first { !$0.hasPrefix("--") }
await kitChecks()
await ruleChecks()
await webChecks()
Checks.end()
