package browser.fnq.logic

import java.io.InputStream
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromStream

private const val RAD = PI / 180

/** Where a phone is, roughly, from its clock alone. Nobody is asked for the place. */
data class Spot(val latitude: Double, val longitude: Double) {
    companion object {
        fun of(offsetMinutes: Int) = Spot(45.0, (offsetMinutes / 4.0).let { if (it > 180) it - 360 else it })
    }
}

/** The real stars of a moment, seen as on the new tab of the computer: `extension/lib/home-sky.js` and `lib/sky/window.js`. */
class Sky(stars: List<Double>, val figures: List<Figure>) {
    class Direction(rightAscension: Double, declination: Double) {
        val x = cos(declination * RAD) * cos(rightAscension * RAD)
        val y = cos(declination * RAD) * sin(rightAscension * RAD)
        val z = sin(declination * RAD)
    }
    class Star(val at: Direction, magnitude: Double) {
        private val light = ((5.4 - magnitude) / 6).coerceIn(0.0, 1.0)
        val alpha = (.27 + .73 * light.pow(1.2)).toFloat()
        val radius = (.55 + 1.7 * light.pow(1.8)).toFloat()
    }
    class Figure(val main: Boolean, val middle: Direction, val lines: List<List<Direction>>)
    data class Point(val x: Float, val y: Float, val light: Float)

    val stars = stars.chunked(4).filter { it[2] <= FAINTEST }.map { Star(Direction(it[0], it[1]), it[2]) }

    /** Turns directions into places on a page of this size, at a time in milliseconds. Null below the horizon or behind. */
    class View(time: Long, spot: Spot, private val width: Float, private val height: Float) {
        private val days = time / 86_400_000.0 - 10_957.5 // since noon of the first day of 2000
        private val turn = ((280.46061837 + 360.98564736629 * days + spot.longitude) % 360) * RAD
        private val sinTurn = sin(turn)
        private val cosTurn = cos(turn)
        private val sinPlace = sin(spot.latitude * RAD)
        private val cosPlace = cos(spot.latitude * RAD)
        private val south = spot.latitude >= 0

        /** East, up, south. */
        internal fun horizon(d: Direction): Triple<Double, Double, Double> {
            val along = d.x * cosTurn + d.y * sinTurn // towards the meridian
            val east = d.y * cosTurn - d.x * sinTurn
            return Triple(east, sinPlace * d.z + cosPlace * along, sinPlace * along - cosPlace * d.z)
        }
        fun place(d: Direction): Point? {
            val (east, up, toSouth) = horizon(d)
            val side = if (south) -east else east
            val ahead = if (south) toSouth else -toSouth
            val front = ahead * COS + up * SIN
            if (up < -.02 || front < -.35) return null
            val scale = max(width.toDouble(), height * 1.5) * .62 / (1 + front)
            val haze = min(1.0, max(0.0, (up + .02) / .22))
            return Point((width / 2 + side * scale).toFloat(), (height / 2 - (up * COS - ahead * SIN) * scale).toFloat(), (haze * haze * (3 - 2 * haze)).toFloat())
        }
    }

    @Serializable
    private data class Raw(val stars: List<Double>, val constellations: List<RawFigure>)
    @Serializable
    private data class RawFigure(val rank: Int, val at: List<Double>, val lines: List<List<Double>>)

    companion object {
        private const val FAINTEST = 5.2
        private const val TILT = 38 * RAD
        private val SIN = sin(TILT)
        private val COS = cos(TILT)

        @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
        fun of(input: InputStream): Sky {
            val raw = json.decodeFromStream(Raw.serializer(), input)
            fun way(pairs: List<Double>) = pairs.chunked(2).map { Direction(it[0], it[1]) }
            return Sky(raw.stars, raw.constellations.map { Figure(it.rank == 1, way(it.at).single(), it.lines.map(::way)) })
        }
    }
}
