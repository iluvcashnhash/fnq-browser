import Foundation

/// The real sky of a moment, as on the new tab of the computer (`extension/lib/home-sky.js`, `sky/window.js`).
/// The slow turning of the Earth's axis since 2000 is left out: a third of a degree, which nobody sees here.
public struct Stars: Sendable {
    public struct Star: Sendable { public let way: SIMD3<Double>; public let magnitude, alpha, radius: Double }
    public struct Figure: Sendable { public let main: Bool; public let middle: SIMD3<Double>; public let lines: [[SIMD3<Double>]] }
    public struct Spot: Equatable, Sendable { public let x, y, light: Double }
    static let faintest = 5.2
    public let stars: [Star]
    public let figures: [Figure]

    public init(_ data: Data = Shared.file("stars.json")) throws {
        struct Raw: Decodable {
            struct Figure: Decodable { let rank: Int; let at: [Double]; let lines: [[Double]] }
            let stars: [Double]
            let constellations: [Figure]
        }
        let raw = try JSONDecoder().decode(Raw.self, from: data)
        stars = stride(from: 0, to: raw.stars.count - 3, by: 4).compactMap { i in
            let magnitude = raw.stars[i + 2]
            guard magnitude <= Self.faintest else { return nil }
            let light = min(1, max(0, (5.4 - magnitude) / 6))
            return Star(way: Self.way(raw.stars[i], raw.stars[i + 1]), magnitude: magnitude, alpha: 0.27 + 0.73 * pow(light, 1.2), radius: 0.55 + 1.7 * pow(light, 1.8))
        }
        figures = raw.constellations.map { f in
            Figure(main: f.rank == 1, middle: Self.way(f.at[0], f.at[1]), lines: f.lines.map { l in stride(from: 0, to: l.count - 1, by: 2).map { Self.way(l[$0], l[$0 + 1]) } })
        }
    }
    static func way(_ ra: Double, _ dec: Double) -> SIMD3<Double> {
        let (a, d) = (ra * .pi / 180, dec * .pi / 180)
        return [cos(d) * cos(a), cos(d) * sin(a), sin(d)]
    }

    /// Looks south from the middle of the time zone. The phone is never asked where it is.
    public struct View: Sendable {
        let east, up, south: SIMD3<Double>
        let width, height: Double
        public init(_ now: Date, zone: TimeZone = .current, width: Double, height: Double) {
            let latitude = 45 * Double.pi / 180
            let longitude = Double(zone.secondsFromGMT(for: now)) / 240
            let days = now.timeIntervalSince1970 / 86_400 + 2_440_587.5 - 2_451_545
            let t = (280.46061837 + 360.98564736629 * days + longitude).truncatingRemainder(dividingBy: 360) * .pi / 180
            up = [cos(latitude) * cos(t), cos(latitude) * sin(t), sin(latitude)]
            east = [-sin(t), cos(t), 0]
            south = [sin(latitude) * cos(t), sin(latitude) * sin(t), -cos(latitude)]
            (self.width, self.height) = (width, height)
        }
        /// `nil` if it is not seen. `light` is what the haze at the horizon leaves.
        public func callAsFunction(_ way: SIMD3<Double>) -> Spot? {
            let (e, u, s) = ((east * way).sum(), (up * way).sum(), (south * way).sum())
            let tilt = 38 * Double.pi / 180
            let front = s * cos(tilt) + u * sin(tilt)
            guard u >= -0.02, front >= -0.35 else { return nil }
            let scale = max(width, height * 1.5) * 0.62 / (1 + front)
            let haze = min(1, max(0, (u + 0.02) / 0.22))
            return Spot(x: width / 2 - e * scale, y: height / 2 - (u * cos(tilt) - s * sin(tilt)) * scale, light: haze * haze * (3 - 2 * haze))
        }
    }
}
