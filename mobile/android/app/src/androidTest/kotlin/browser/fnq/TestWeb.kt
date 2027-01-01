package browser.fnq

import java.io.BufferedReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * The whole internet of the tests: a proxy inside the test that plays every site, and writes down everything that the engine asks for.
 * So no test touches a real site, and nothing that the engine does on its own stays unseen.
 */
object TestWeb {
    data class Asked(val how: String, val host: String, val path: String, val headers: Map<String, String>)
    class Answer(val body: ByteArray, val type: String = "text/html; charset=utf-8", val more: List<String> = emptyList(), val code: String = "200 OK")

    val asked = CopyOnWriteArrayList<Asked>()
    private val pages = ConcurrentHashMap<String, (Asked) -> Answer>()
    private val server = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
    val port get() = server.localPort

    init {
        val hands = Executors.newCachedThreadPool { Thread(it, "test web").apply { isDaemon = true } }
        hands.execute { while (true) { val one = server.accept(); hands.execute { try { one.use(::serve) } catch (_: java.io.IOException) { } } } }
    }

    /** What stands at an address such as `sky.example/map`. */
    fun page(at: String, more: List<String> = emptyList(), html: (Asked) -> String) { pages[at] = { Answer(html(it).toByteArray(), more = more) } }
    fun answer(at: String, how: (Asked) -> Answer) { pages[at] = how }
    fun to(host: String) = asked.filter { it.host == host }

    private fun serve(socket: Socket) {
        val input = socket.getInputStream().bufferedReader(Charsets.ISO_8859_1)
        val (how, what) = (input.readLine() ?: return).split(' ')
        val headers = headers(input)
        if (how == "CONNECT") {
            // Nothing here speaks with encryption, so the engine tries the address without it, as it does with old sites.
            asked += Asked(how, what.substringBeforeLast(':'), "", headers)
            socket.getOutputStream().write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray())
            return
        }
        val uri = URI(what)
        val one = Asked(how, uri.host ?: "?", uri.rawPath.orEmpty() + (uri.rawQuery?.let { "?$it" } ?: ""), headers)
        asked += one
        val answer = pages[one.host + one.path.substringBefore('?')]?.invoke(one) ?: Answer("not here".toByteArray(), "text/plain", code = "404 Not Found")
        val head = listOf("HTTP/1.1 ${answer.code}", "Content-Type: ${answer.type}", "Content-Length: ${answer.body.size}", "Cache-Control: no-store", "Connection: close") + answer.more
        socket.getOutputStream().apply { write((head.joinToString("\r\n") + "\r\n\r\n").toByteArray()); write(answer.body); flush() }
    }
    private fun headers(input: BufferedReader) = generateSequence { input.readLine()?.ifEmpty { null } }.associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
}
