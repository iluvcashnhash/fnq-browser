package browser.fnq.engine

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import browser.fnq.logic.FileName
import browser.fnq.logic.SealedLog
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.mozilla.geckoview.WebResponse

class Download(val name: String, val from: String, val type: String, val time: Long, val private: Boolean, val size: Long?) {
    enum class State { RUNNING, DONE, FAILED, STOPPED }
    var state by mutableStateOf(State.RUNNING)
    var got by mutableStateOf(0L)
    var place: Uri? = null
    internal var job: Job? = null
    fun stop() { job?.cancel() }
}

/** Files from sites go into the folder "Downloads" of the phone. What came in private is not written into the list. */
class Downloads(private val context: Context, private val scope: CoroutineScope) {
    val all = mutableStateListOf<Download>()
    private var log: SealedLog? = null

    fun remember(kept: SealedLog, lines: List<ByteArray>) {
        log = kept
        for (line in lines) try {
            val o = Json.parseToJsonElement(line.decodeToString()).jsonObject
            fun text(name: String) = o.getValue(name).jsonPrimitive.content
            all += Download(text("name"), text("from"), text("type"), o.getValue("time").jsonPrimitive.long, false, o.getValue("size").jsonPrimitive.long)
                .apply { state = Download.State.DONE; got = size ?: 0; place = Uri.parse(text("place")) }
        } catch (_: RuntimeException) { }
        all.sortByDescending { it.time }
    }

    fun start(response: WebResponse, private: Boolean): Download? {
        val body = response.body ?: return null
        val headers = response.headers.mapKeys { it.key.lowercase() }
        val type = headers["content-type"]?.substringBefore(';')?.trim()?.lowercase()?.ifEmpty { null } ?: "application/octet-stream"
        val name = FileName.of(headers["content-disposition"], response.uri, MimeTypeMap.getSingleton().getExtensionFromMimeType(type))
        return take(Download(name, response.uri, type, System.currentTimeMillis(), private, headers["content-length"]?.toLongOrNull()), body)
    }
    /** A file that lay on a board. [file] is only for passing it on, and goes away. */
    fun save(name: String, type: String, file: File): Download =
        take(Download(name, "", type, System.currentTimeMillis(), false, file.length()), file.inputStream()).also { it.job?.invokeOnCompletion { file.delete() } }

    private fun take(download: Download, body: InputStream): Download {
        all.add(0, download)
        download.job = scope.launch {
            download.state = try {
                download.place = withContext(Dispatchers.IO) { write(download, body) }
                if (!download.private) note(download)
                Download.State.DONE
            } catch (_: CancellationException) { Download.State.STOPPED } catch (_: IOException) { Download.State.FAILED } catch (_: RuntimeException) { Download.State.FAILED }
        }
        return download
    }
    private suspend fun note(d: Download) = withContext(Dispatchers.IO) {
        log?.add(buildJsonObject { put("name", d.name); put("from", d.from); put("type", d.type); put("time", d.time); put("size", d.got); put("place", d.place.toString()) }.toString().toByteArray())
    }
    /** Clears the list. The files stay. */
    fun forget() { all.removeAll { it.state != Download.State.RUNNING }; val kept = log; scope.launch(Dispatchers.IO) { kept?.rewrite(emptyList()) } }

    private suspend fun copy(download: Download, from: InputStream, to: OutputStream) {
        val piece = ByteArray(1 shl 16)
        var got = 0L
        var told = 0L
        while (true) {
            kotlin.coroutines.coroutineContext.ensureActive()
            val n = from.read(piece)
            if (n < 0) break
            to.write(piece, 0, n)
            got += n
            if (got - told > 1 shl 18) { told = got; withContext(Dispatchers.Main) { download.got = got } }
        }
        // A connection that broke off must not look like a whole file.
        if (download.size != null && got < download.size) throw IOException("the file broke off")
        withContext(Dispatchers.Main) { download.got = got }
    }

    private suspend fun write(download: Download, body: InputStream): Uri = body.use { from ->
        if (Build.VERSION.SDK_INT >= 29) {
            val files = context.contentResolver
            val row = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, download.name)
                put(MediaStore.Downloads.MIME_TYPE, download.type)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val place = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, row) ?: throw IOException("no place for the file")
            try {
                (files.openOutputStream(place) ?: throw IOException("no place for the file")).use { copy(download, from, it) }
                files.update(place, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                place
            } catch (e: Throwable) { files.delete(place, null, null); throw e }
        } else {
            // Before Android 10 the common folder needs a permission for all files. The app's own folder needs none.
            val folder = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw IOException("no place for the file")
            val file = free(folder, download.name)
            try { file.outputStream().use { copy(download, from, it) } } catch (e: Throwable) { file.delete(); throw e }
            FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        }
    }
    private fun free(folder: File, name: String): File {
        var n = 1
        var file = File(folder, name)
        while (!file.createNewFile()) file = File(folder, "${name.substringBeforeLast('.')} (${n++})" + name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" })
        return file
    }
}
