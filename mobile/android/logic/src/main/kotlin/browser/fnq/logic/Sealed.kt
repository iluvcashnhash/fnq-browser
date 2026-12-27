package browser.fnq.logic

import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Seals with AES-256-GCM under a key that is made from the storage key for this purpose alone. */
class Sealer(key: ByteArray, private val purpose: String) {
    private val own: SecretKeySpec
    init {
        require(key.size == 32) { "the storage key has 32 bytes" }
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }
        own = SecretKeySpec(mac.doFinal("fnq on the phone: $purpose".toByteArray()), "AES")
    }
    fun seal(plain: ByteArray): ByteArray {
        val nonce = ByteArray(NONCE).also(random::nextBytes)
        return nonce + cipher(Cipher.ENCRYPT_MODE, nonce).doFinal(plain)
    }
    /** Fails with [GeneralSecurityException] if a single bit has changed. */
    fun open(sealed: ByteArray): ByteArray {
        if (sealed.size < NONCE + 16) throw GeneralSecurityException("too short")
        return cipher(Cipher.DECRYPT_MODE, sealed.copyOf(NONCE)).doFinal(sealed, NONCE, sealed.size - NONCE)
    }
    private fun cipher(mode: Int, nonce: ByteArray) = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, own, GCMParameterSpec(128, nonce))
        updateAAD(purpose.toByteArray())
    }
    private companion object { const val NONCE = 12; val random = SecureRandom() }
}

/** One file that is written as a whole: either the old content is there or the new one, never half of it. */
class SealedFile(private val file: File, key: ByteArray, purpose: String) {
    private val sealer = Sealer(key, purpose)

    /** Null if there is none. */
    @Throws(GeneralSecurityException::class, IOException::class)
    fun read(): ByteArray? = if (file.exists()) sealer.open(file.readBytes()) else null

    @Synchronized
    fun write(plain: ByteArray) {
        val part = File(file.path + ".part")
        FileOutputStream(part).use { it.write(sealer.seal(plain)); it.fd.sync() }
        Files.move(part.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }
    fun delete() { file.delete() }
}

/** A file that grows line by line. A line that was cut off or changed is left out, and the others stay. */
class SealedLog(private val file: File, key: ByteArray, purpose: String) {
    private val sealer = Sealer(key, purpose)

    @Synchronized
    fun read(): List<ByteArray> {
        if (!file.exists()) return emptyList()
        val out = mutableListOf<ByteArray>()
        var whole = 0L
        DataInputStream(file.inputStream().buffered()).use { input ->
            while (true) {
                val size = try { input.readInt() } catch (_: EOFException) { break }
                if (size !in 1..MAX_LINE) break
                val line = ByteArray(size)
                try { input.readFully(line) } catch (_: EOFException) { break }
                whole += 4 + size
                try { out += sealer.open(line) } catch (_: GeneralSecurityException) { }
            }
        }
        // The next line must not be joined to the rest of a broken one.
        if (whole < file.length()) FileOutputStream(file, true).use { it.channel.truncate(whole) }
        return out
    }
    @Synchronized
    fun add(plain: ByteArray) { FileOutputStream(file, true).use { it.write(line(plain)) } }

    @Synchronized
    fun rewrite(lines: List<ByteArray>) {
        val part = File(file.path + ".part")
        FileOutputStream(part).use { out -> out.buffered().apply { lines.forEach { write(line(it)) }; flush() }; out.fd.sync() }
        Files.move(part.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }
    private fun line(plain: ByteArray): ByteArray {
        val sealed = sealer.seal(plain)
        require(sealed.size <= MAX_LINE) { "the line is too long" }
        return ByteBuffer.allocate(4 + sealed.size).putInt(sealed.size).put(sealed).array()
    }
    private companion object { const val MAX_LINE = 1 shl 20 }
}
