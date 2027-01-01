package browser.fnq.engine

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Size
import android.view.SurfaceHolder
import browser.fnq.logic.CodeReader

/**
 * The camera at the back, as long as its picture is on the screen. Each picture is searched for a code in memory and thrown away.
 * [onText] gets the text of every code that is seen, and [onFailed] is called when there is no picture. Both come on the main thread.
 */
class CodeCamera(context: Context, private val onText: (String) -> Unit, private val onFailed: () -> Unit) : SurfaceHolder.Callback {
    private val cameras = context.getSystemService(CameraManager::class.java)
    private val screen = Handler(Looper.getMainLooper())
    private val id: String?
    /** As the camera gives it: the long side is the width, however the phone is held. */
    val size: Size
    private var now: Session? = null
    /** How many pictures were looked at, for tests. */
    @Volatile var looked = 0
        private set

    init {
        val found = try { cameras.cameraIdList.map { it to cameras.getCameraCharacteristics(it) } } catch (_: CameraAccessException) { emptyList() }
        val best = found.find { (_, of) -> of[CameraCharacteristics.LENS_FACING] == CameraMetadata.LENS_FACING_BACK } ?: found.firstOrNull()
        val sizes = best?.second?.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)?.let { map ->
            val drawn = map.getOutputSizes(SurfaceHolder::class.java).orEmpty().toSet()
            map.getOutputSizes(ImageFormat.YUV_420_888).orEmpty().filter { it in drawn }
        }.orEmpty()
        size = choose(sizes) ?: Size(4, 3)
        id = best?.first?.takeIf { sizes.isNotEmpty() }
    }

    override fun surfaceCreated(holder: SurfaceHolder) { if (id == null) screen.post(onFailed) }
    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (id != null && now == null && width == size.width && height == size.height) now = Session(id, holder)
    }
    /** Also when the person leaves the app: nobody films unseen. */
    override fun surfaceDestroyed(holder: SurfaceHolder) { now?.close(); now = null }

    private inner class Session(id: String, private val holder: SurfaceHolder) {
        private val thread = HandlerThread("fnq camera").apply { start() }
        private val work = Handler(thread.looper)
        private val pictures = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
        private val reader = CodeReader()
        private var device: CameraDevice? = null
        private var light = ByteArray(0)
        @Volatile private var closed = false

        init {
            pictures.setOnImageAvailableListener({ look() }, work)
            work.post { open(id) }
        }
        fun close() {
            closed = true
            work.post { try { device?.close() } finally { pictures.close(); thread.quitSafely() } }
        }
        private fun failed() { if (!closed) screen.post { if (!closed) onFailed() } }

        @SuppressLint("MissingPermission") // The screen with the camera opens only after the person has said yes, and a refusal is caught here.
        private fun open(id: String) {
            if (closed) return
            try {
                cameras.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(camera: CameraDevice) { device = camera; if (closed) camera.close() else show(camera) }
                    override fun onDisconnected(camera: CameraDevice) { camera.close(); failed() }
                    override fun onError(camera: CameraDevice, error: Int) { camera.close(); failed() }
                }, work)
            } catch (_: CameraAccessException) { failed() } catch (_: SecurityException) { failed() } catch (_: IllegalArgumentException) { failed() }
        }
        @Suppress("DEPRECATION") // What takes its place needs Android 9.
        private fun show(camera: CameraDevice) = tried {
            val to = listOf(holder.surface, pictures.surface)
            camera.createCaptureSession(to, object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) = tried {
                    val wish = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
                    to.forEach(wish::addTarget)
                    val focus = cameras.getCameraCharacteristics(camera.id)[CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES]
                    if (focus != null && CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_PICTURE in focus) wish[CaptureRequest.CONTROL_AF_MODE] = CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_PICTURE
                    session.setRepeatingRequest(wish.build(), null, work)
                }
                override fun onConfigureFailed(session: CameraCaptureSession) = failed()
            }, work)
        }
        /** The camera or the surface can go away at any moment. */
        private fun tried(what: () -> Unit) {
            if (closed) return
            try { what() } catch (_: CameraAccessException) { failed() } catch (_: IllegalStateException) { failed() } catch (_: IllegalArgumentException) { failed() }
        }
        private fun look() {
            if (closed) return
            val text = pictures.acquireLatestImage()?.use { picture ->
                val plane = picture.planes[0]
                val bytes = plane.buffer
                val row = plane.rowStride
                // The last line can end with its last point, without the rest of its row.
                if (light.size < row * picture.height) light = ByteArray(row * picture.height)
                bytes.get(light, 0, minOf(bytes.remaining(), light.size))
                reader.read(light, row, picture.width, picture.height)
            }
            looked++
            if (text != null) screen.post { if (!closed) onText(text) }
        }
    }

    private companion object {
        /** Enough points for a long code, and not so many that a slow phone takes long to look at them. */
        fun choose(sizes: List<Size>): Size? {
            val fit = sizes.filter { it.width <= 1440 && it.height <= 1440 && it.width >= it.height }
            return fit.filter { it.width * 3 == it.height * 4 }.maxByOrNull { it.width } ?: fit.maxByOrNull { it.width * it.height } ?: sizes.minByOrNull { it.width * it.height }
        }
    }
}
