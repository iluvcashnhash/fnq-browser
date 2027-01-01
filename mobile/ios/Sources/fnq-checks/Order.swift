import Darwin
import Foundation

/// One line to the made-up computer (`crates/fnq-phone/examples/desk.rs`) and the line that it answers. Also used by the tests in the simulator.
func order(_ line: String, port: UInt16) -> String {
    let s = socket(AF_INET, SOCK_STREAM, 0)
    defer { close(s) }
    var at = sockaddr_in()
    (at.sin_len, at.sin_family, at.sin_port, at.sin_addr.s_addr) = (UInt8(MemoryLayout<sockaddr_in>.size), sa_family_t(AF_INET), port.bigEndian, inet_addr("127.0.0.1"))
    let there = withUnsafePointer(to: &at) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
    guard there == 0 else { return "" }
    let bytes = Array((line + "\n").utf8)
    var sent = 0
    while sent < bytes.count {
        let n = bytes[sent...].withUnsafeBytes { write(s, $0.baseAddress, $0.count) }
        guard n > 0 else { return "" }
        sent += n
    }
    var answer = Data(), part = [UInt8](repeating: 0, count: 65536)
    while true {
        let n = read(s, &part, part.count)
        guard n > 0 else { break }
        answer += part[..<n]
    }
    return String(decoding: answer, as: UTF8.self).trimmingCharacters(in: .newlines)
}
/// An answer that is only a text, such as a code.
func orderText(_ line: String, port: UInt16) -> String { (try? JSONDecoder().decode(String.self, from: Data(order(line, port: port).utf8))) ?? "" }
