package browser.fnq.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** There is data, and its key cannot be had now. Nothing was changed, so it can be tried again. */
class KeyLost(why: String, cause: Throwable? = null) : Exception(why, cause)

/**
 * The 32 bytes that seal everything fnq keeps on this phone. They lie in a file, sealed themselves with a key that never leaves
 * the Keystore of the phone. The file is in a folder that no backup of Android takes.
 */
class StorageKey(private val file: File, private val hasData: () -> Boolean, private val alias: String = "fnq storage") {
    @Synchronized
    fun open(): ByteArray {
        if (file.exists()) return try { unseal(file.readBytes()) } catch (e: Exception) { throw KeyLost("the key does not open", e) }
        // A new key over old data would make that data unreadable for ever.
        if (hasData()) throw KeyLost("the key is gone")
        val key = ByteArray(32).also(SecureRandom()::nextBytes)
        val part = File(file.path + ".part")
        FileOutputStream(part).use { it.write(seal(key)); it.fd.sync() }
        check(unseal(part.readBytes()).contentEquals(key)) { "the Keystore gives back another key" }
        Files.move(part.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        return key
    }

    private fun seal(key: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(HOW).apply { init(Cipher.ENCRYPT_MODE, keystore().getKey(alias, null) as SecretKey? ?: made()) }
        return cipher.iv + cipher.doFinal(key)
    }
    private fun unseal(sealed: ByteArray): ByteArray {
        val own = keystore().getKey(alias, null) as SecretKey? ?: throw KeyLost("the Keystore has no key for fnq")
        return Cipher.getInstance(HOW).apply { init(Cipher.DECRYPT_MODE, own, GCMParameterSpec(128, sealed, 0, NONCE)) }.doFinal(sealed, NONCE, sealed.size - NONCE)
    }
    private fun made(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).apply {
        init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
    }.generateKey()
    private fun keystore() = KeyStore.getInstance(STORE).apply { load(null) }

    private companion object { const val STORE = "AndroidKeyStore"; const val HOW = "AES/GCM/NoPadding"; const val NONCE = 12 }
}
