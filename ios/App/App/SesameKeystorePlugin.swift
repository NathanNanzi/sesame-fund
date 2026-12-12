import Foundation
import Capacitor
import Security
import LocalAuthentication

/**
 * SesameKeystorePlugin — iOS 侧的硬件背书（与 Android 的 SesameKeystorePlugin 同一套 JS 契约）
 *
 * 目标与 Android 版本一致：让「保管密钥的密钥」不再以原始字节躺在 IndexedDB 里。
 * 这里在 Keychain 中生成一枚 EC P-256 密钥（**优先 Secure Enclave**），
 * 再用它包裹 Web 层的包装密钥。私钥材料由安全隔区持有，JS 永远读不到字节。
 *
 * 三个刻意的决定，和 Android 对齐：
 *   1. 优先 `kSecAttrTokenIDSecureEnclave`，设备不支持时回退到普通 Keychain 密钥；
 *   2. `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` —— 不随 iCloud Keychain 同步，
 *      换机不迁移，杜绝「备份带走就能解开」；
 *   3. 不做生物识别门控（不让 `kSecAccessControl` 带 `.biometryCurrentSet`），
 *      否则后台任务读 Key 会弹 Face ID，直接破坏自动化。
 *
 * 加密算法：ECIES + AES-GCM（`.eciesEncryptionCofactorVariableIVX963SHA256AESGCM`），
 * 与 Android 侧的 AES-GCM 语义对齐，且每次加密都由系统生成新的 IV。
 *
 * 诚实边界：这防住 Keychain 之外的备份/文件被拷走；防不住设备解锁状态下被注入的进程。
 */
@objc(SesameKeystorePlugin)
public class SesameKeystorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SesameKeystorePlugin"
    public let jsName = "SesameKeystore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "encrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "decrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise),
    ]

    private let keyTag = "com.shuonan.yangji.sesame.keyvault.v1"
    private let algorithm: SecKeyAlgorithm = .eciesEncryptionCofactorVariableIVX963SHA256AESGCM

    // MARK: - Keychain 存取

    private func baseQuery() -> [String: Any] {
        return [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: keyTag.data(using: .utf8)!,
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        ]
    }

    private func loadPrivateKey() -> SecKey? {
        var query = baseQuery()
        query[kSecReturnRef as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let key = item {
            // swiftlint:disable:next force_cast
            return (key as! SecKey)
        }
        return nil
    }

    /// 优先 Secure Enclave；设备不支持时回退到普通 Keychain 密钥
    private func createPrivateKey() -> (SecKey?, String) {
        let access = SecAccessControlCreateWithFlags(
            kCFAllocatorDefault,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            [],
            nil
        )

        // 第一轮：申请 Secure Enclave
        if let access = access {
            let enclaveParams: [String: Any] = [
                kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
                kSecAttrKeySizeInBits as String: 256,
                kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
                kSecPrivateKeyAttrs as String: [
                    kSecAttrIsPermanent as String: true,
                    kSecAttrApplicationTag as String: keyTag.data(using: .utf8)!,
                    kSecAttrAccessControl as String: access,
                ],
            ]
            var error: Unmanaged<CFError>?
            if let key = SecKeyCreateRandomKey(enclaveParams as CFDictionary, &error) {
                return (key, "secure-enclave")
            }
            error?.release()
        }

        // 第二轮：回退到普通 Keychain 密钥（模拟器 / 老设备）
        let fallbackParams: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256,
            kSecPrivateKeyAttrs as String: [
                kSecAttrIsPermanent as String: true,
                kSecAttrApplicationTag as String: keyTag.data(using: .utf8)!,
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            ],
        ]
        var fallbackError: Unmanaged<CFError>?
        if let key = SecKeyCreateRandomKey(fallbackParams as CFDictionary, &fallbackError) {
            return (key, "keychain")
        }
        fallbackError?.release()
        return (nil, "unavailable")
    }

    private func ensurePrivateKey() -> (SecKey?, String) {
        if let existing = loadPrivateKey() {
            return (existing, securityLevel(for: existing))
        }
        let created = createPrivateKey()
        if let key = created.0 {
            currentLevel = created.1
            return (key, created.1)
        }
        currentLevel = "unavailable"
        return (nil, "unavailable")
    }

    private var currentLevel: String = "unavailable"

    /// 通过私钥的 token id 判断是否真的落在 Secure Enclave
    private func securityLevel(for key: SecKey) -> String {
        if let attrs = SecKeyCopyAttributes(key) as? [String: Any],
           let tokenID = attrs[kSecAttrTokenID as String] as? String,
           tokenID == (kSecAttrTokenIDSecureEnclave as String) {
            return "secure-enclave"
        }
        return "keychain"
    }

    // MARK: - 桥接方法

    @objc func encrypt(_ call: CAPPluginCall) {
        guard let plainB64 = call.getString("data"), let plainData = Data(base64Encoded: plainB64) else {
            call.reject("data is required (base64)")
            return
        }
        let (maybeKey, level) = ensurePrivateKey()
        guard let key = maybeKey, let publicKey = SecKeyCopyPublicKey(key) else {
            call.reject("keystore unavailable")
            return
        }
        var error: Unmanaged<CFError>?
        guard let cipher = SecKeyCreateEncryptedData(publicKey, algorithm, plainData as CFData, &error) else {
            let message = (error?.takeRetainedValue()).map { String(describing: $0) } ?? "unknown"
            call.reject("encrypt failed: \(message)")
            return
        }
        call.resolve([
            "data": (cipher as Data).base64EncodedString(),
            "level": level,
        ])
    }

    @objc func decrypt(_ call: CAPPluginCall) {
        guard let cipherB64 = call.getString("data"), let cipherData = Data(base64Encoded: cipherB64) else {
            call.reject("data is required (base64)")
            return
        }
        let (maybeKey, level) = ensurePrivateKey()
        guard let key = maybeKey else {
            call.reject("keystore unavailable")
            return
        }
        var error: Unmanaged<CFError>?
        guard let plain = SecKeyCreateDecryptedData(key, algorithm, cipherData as CFData, &error) else {
            // 密钥失效（重装、抹掉设备、Secure Enclave 重置）→ 交给上层走「要求重新填写」
            let message = (error?.takeRetainedValue()).map { String(describing: $0) } ?? "unknown"
            call.reject("decrypt failed: \(message)")
            return
        }
        call.resolve([
            "data": (plain as Data).base64EncodedString(),
            "level": level,
        ])
    }

    @objc func status(_ call: CAPPluginCall) {
        let existing = loadPrivateKey()
        if let key = existing {
            let level = securityLevel(for: key)
            currentLevel = level
            call.resolve([
                "available": true,
                "level": level,
                "hasKey": true,
                "platform": "ios",
            ])
            return
        }
        // 还没建过密钥：只报告能力，不在这里生成（首次写入时才创建）
        call.resolve([
            "available": true,
            "level": "unavailable",
            "hasKey": false,
            "platform": "ios",
        ])
    }

    @objc func reset(_ call: CAPPluginCall) {
        let status = SecItemDelete(baseQuery() as CFDictionary)
        currentLevel = "unavailable"
        call.resolve(["ok": status == errSecSuccess || status == errSecItemNotFound])
    }
}
