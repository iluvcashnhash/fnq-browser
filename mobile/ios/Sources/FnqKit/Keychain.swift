import Foundation
import Security

/// Keys lie in the Keychain of this phone, can be read only while it is unlocked, and go neither into a backup nor to another phone.
public struct Keychain: Keys {
    private let service: String
    private let group: String?
    /// Without a group only the program that wrote a key can read it.
    public init(service: String = "browser.fnq.FnQ", group: String? = nil) { (self.service, self.group) = (service, group) }

    private func query(_ name: String) -> [CFString: Any] {
        var q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: name, kSecAttrSynchronizable: false, kSecUseDataProtectionKeychain: true]
        if let group { q[kSecAttrAccessGroup] = group }
        return q
    }
    public func read(_ name: String) throws -> Data? {
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query(name).merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 } as CFDictionary, &found)
        switch status {
        case errSecSuccess: if let key = found as? Data, !key.isEmpty { return key }; throw Failure("keychain", "an empty answer")
        case errSecItemNotFound: return nil
        // Such as a locked phone. To take it for "there is none" would mean a new key and lost data.
        default: throw Failure("keychain", "\(status)")
        }
    }
    public func write(_ name: String, _ key: Data) throws {
        let status = SecItemAdd(query(name).merging([kSecValueData: key, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 } as CFDictionary, nil)
        // One that is there is never written over.
        if status != errSecSuccess { throw Failure("keychain", "\(status)") }
    }
    public func remove(_ name: String) { SecItemDelete(query(name) as CFDictionary) }
}

/// The place that the app and its share extension have together.
public enum Shelf {
    static let group = "group.browser.fnq.FnQ"
    /// Only the app makes the key. The extension waits until there is one.
    public static func door(making: Bool = false) throws -> Door {
        guard let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { throw Failure("storage", "no shared folder") }
        let keys = Keychain(service: "browser.fnq.FnQ.door", group: group)
        var key = try keys.read("door")
        if key == nil, making {
            let new = Data((0..<32).map { _ in UInt8.random(in: .min ... .max) })
            try keys.write("door", new)
            key = new
        }
        guard let key else { throw Failure("not_found", "fnq was not opened yet") }
        let door = dir.appending(path: "door")
        let made = try Door(dir: door, key: key)
        try Opening.keepOut(door)
        return made
    }
}
