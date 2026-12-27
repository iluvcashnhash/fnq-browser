import FnqKit
import SwiftUI

/// The colors of `extension/ui.css`.
// SwiftUI has a `Tab` of its own since iOS 18.
public typealias Tab = FnqKit.Tab

struct Paint: Equatable, Sendable {
    let r, g, b: Double
    init(_ hex: UInt32) { (r, g, b) = (Double(hex >> 16 & 255) / 255, Double(hex >> 8 & 255) / 255, Double(hex & 255) / 255) }
    init(r: Double, g: Double, b: Double) { (self.r, self.g, self.b) = (r, g, b) }
    var color: Color { Color(.sRGB, red: r, green: g, blue: b) }

    static let bg = Paint(0x0d1021), surface = Paint(0x151930), raised = Paint(0x1c2140), ink = Paint(0xe8eaf7), soft = Paint(0x9ba2c6)
    static let line = Paint(0x272d4d), hover = Paint(0x20264a), accent = Paint(0xaab6ff), danger = Paint(0xffa8a0), good = Paint(0x5cc98b)

    /// `color-mix(in oklab, self share, other)`.
    func mixed(_ share: Double, _ other: Paint) -> Paint {
        func lab(_ p: Paint) -> SIMD3<Double> {
            let c = SIMD3(p.r, p.g, p.b)
            let f = { (v: Double) in v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            let (r, g, b) = (f(c.x), f(c.y), f(c.z))
            let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
            return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s]
        }
        let v = lab(self) * share + lab(other) * (1 - share)
        let l = pow(v.x + 0.3963377774 * v.y + 0.2158037573 * v.z, 3), m = pow(v.x - 0.1055613458 * v.y - 0.0638541728 * v.z, 3), s = pow(v.x - 0.0894841775 * v.y - 1.2914855480 * v.z, 3)
        let f = { (v: Double) in min(1, max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055)) }
        return Paint(r: f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), g: f(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), b: f(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s))
    }
}
extension Tint {
    var paint: Paint {
        switch self {
        case .pink: Paint(0xff7fb0); case .purple: Paint(0xab8bff); case .blue: Paint(0x6ea2ff); case .cyan: Paint(0x4fc8d8); case .green: Paint(0x5cc98b)
        case .yellow: Paint(0xf7c744); case .orange: Paint(0xff9d57); case .red: Paint(0xff7a70); case .grey: Paint(0x8d8aa5)
        }
    }
    var word: String { "color" + rawValue.capitalized }
}
extension Color {
    static let bg = Paint.bg.color, surface = Paint.surface.color, raised = Paint.raised.color, ink = Paint.ink.color, soft = Paint.soft.color, line = Paint.line.color, accent = Paint.accent.color
}

/* ---------- icons ---------- */

/// The drawings of `icons/ui.svg` and `icons/signs.svg`: only what these two files use.
final class Drawings: NSObject, XMLParserDelegate {
    struct Stroke { let path: Path; let filled: Bool; let stroked: Bool; let width: Double }
    static let ui = Drawings("ui.svg").all, signs = Drawings("signs.svg").all
    private var all: [String: [Stroke]] = [:]
    private var name = ""
    init(_ file: String) {
        super.init()
        let parser = XMLParser(data: Shared.file(file))
        parser.delegate = self
        parser.parse()
    }
    func parser(_ parser: XMLParser, didStartElement element: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
        let n = { (key: String) in Double(a[key] ?? "") ?? 0 }
        var path: Path
        switch element {
        case "symbol": name = a["id"] ?? ""; all[name] = []; return
        case "path": path = Self.path(a["d"] ?? "")
        case "rect": path = Path(roundedRect: CGRect(x: n("x"), y: n("y"), width: n("width"), height: n("height")), cornerRadius: n("rx"), style: .circular)
        case "circle": path = Path(ellipseIn: CGRect(x: n("cx") - n("r"), y: n("cy") - n("r"), width: 2 * n("r"), height: 2 * n("r")))
        case "ellipse": path = Path(ellipseIn: CGRect(x: n("cx") - n("rx"), y: n("cy") - n("ry"), width: 2 * n("rx"), height: 2 * n("ry")))
        default: return
        }
        if let move = a["transform"]?.firstMatch(of: /translate\((-?[\d.]+)[ ,]+(-?[\d.]+)\)/), let x = Double(move.1), let y = Double(move.2) { path = path.offsetBy(dx: x, dy: y) }
        all[name]?.append(Stroke(path: path, filled: a["fill"] == "currentColor", stroked: a["stroke"] != "none", width: a["stroke-width"].flatMap(Double.init) ?? 1.75))
    }

    static func path(_ d: String) -> Path {
        var (path, at, start, last) = (Path(), CGPoint.zero, CGPoint.zero, CGPoint?.none)
        let bytes = Array(d.utf8)
        var i = 0
        var command: Character = "M"
        func skip() { while i < bytes.count, bytes[i] == 32 || bytes[i] == 44 || bytes[i] == 10 { i += 1 } }
        func more() -> Bool { skip(); return i < bytes.count && !(65...122).contains(bytes[i]) }
        func number() -> Double {
            skip()
            let from = i
            var dot = false
            if i < bytes.count, bytes[i] == 45 { i += 1 }
            while i < bytes.count, (48...57).contains(bytes[i]) || (bytes[i] == 46 && !dot) { if bytes[i] == 46 { dot = true }; i += 1 }
            return Double(String(decoding: bytes[from..<i], as: UTF8.self)) ?? 0
        }
        /// The flags of an arc may stand without a space behind them.
        func flag() -> Bool { skip(); defer { i += 1 }; return i < bytes.count && bytes[i] == 49 }
        while true {
            skip()
            guard i < bytes.count else { break }
            if (65...122).contains(bytes[i]) { command = Character(UnicodeScalar(bytes[i])); i += 1 }
            let by = command.isLowercase ? at : .zero
            func point() -> CGPoint { let x = number(); return CGPoint(x: x + by.x, y: number() + by.y) }
            var bend: CGPoint?
            switch command {
            case "Z", "z": path.closeSubpath(); at = start; if more() { return path }
            case "M", "m": at = point(); start = at; path.move(to: at); command = command == "m" ? "l" : "L"
            case "L", "l": at = point(); path.addLine(to: at)
            case "H", "h": at.x = number() + by.x; path.addLine(to: at)
            case "V", "v": at.y = number() + by.y; path.addLine(to: at)
            case "C", "c": let (a, b) = (point(), point()); at = point(); path.addCurve(to: at, control1: a, control2: b); bend = b
            case "S", "s":
                let a = last.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at
                let b = point()
                at = point(); path.addCurve(to: at, control1: a, control2: b); bend = b
            case "A", "a":
                let (rx, ry, turn, large, sweep) = (number(), number(), number(), flag(), flag())
                let to = point()
                arc(&path, from: at, to: to, rx, ry, turn * .pi / 180, large, sweep)
                at = to
            default: return path
            }
            last = bend
        }
        return path
    }
    /// SVG 1.1, F.6.5: from two ends to a middle and two angles.
    private static func arc(_ path: inout Path, from: CGPoint, to: CGPoint, _ rx0: Double, _ ry0: Double, _ turn: Double, _ large: Bool, _ sweep: Bool) {
        var rx = abs(rx0), ry = abs(ry0)
        guard rx > 0, ry > 0, from != to else { path.addLine(to: to); return }
        let c = cos(turn), s = sin(turn)
        let dx = Double(from.x - to.x) / 2, dy = Double(from.y - to.y) / 2
        let x: Double = c * dx + s * dy
        let y: Double = c * dy - s * dx
        let wide: Double = x * x / (rx * rx) + y * y / (ry * ry)
        if wide > 1 { rx *= sqrt(wide); ry *= sqrt(wide) }
        let under: Double = rx * rx * y * y + ry * ry * x * x
        let over: Double = max(0, rx * rx * ry * ry - under)
        let k: Double = (large == sweep ? -1 : 1) * sqrt(over / under)
        let mx: Double = k * rx * y / ry
        let my: Double = -k * ry * x / rx
        let middle = CGPoint(x: c * mx - s * my + Double(from.x + to.x) / 2, y: s * mx + c * my + Double(from.y + to.y) / 2)
        let begin = atan2((y - my) / ry, (x - mx) / rx)
        let end = atan2((-y - my) / ry, (-x - mx) / rx)
        let shape = CGAffineTransform(translationX: middle.x, y: middle.y).rotated(by: turn).scaledBy(x: rx, y: ry)
        path.addArc(center: .zero, radius: 1, startAngle: .radians(begin), endAngle: .radians(end), clockwise: !sweep, transform: shape)
    }
}

/// One of fnq's icons in the color of the text around it. It grows with the letters.
@MainActor struct Icon: View {
    let strokes: [Drawings.Stroke]
    @ScaledMetric private var size: Double
    init(_ name: String, _ size: Double = 22) { strokes = Drawings.ui[name] ?? []; _size = ScaledMetric(wrappedValue: size, relativeTo: .body) }
    init(sign: String, _ size: Double = 22) { strokes = Drawings.signs[sign] ?? []; _size = ScaledMetric(wrappedValue: size, relativeTo: .body) }
    var body: some View {
        let size = min(size, 40)
        Canvas { c, box in
            let scale = box.width / 24
            for s in strokes {
                let path = s.path.applying(CGAffineTransform(scaleX: scale, y: scale))
                if s.filled { c.fill(path, with: .foreground) }
                if s.stroked { c.stroke(path, with: .foreground, style: StrokeStyle(lineWidth: s.width * scale, lineCap: .round, lineJoin: .round)) }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
/// The logo, at any size.
@MainActor struct Logo: View {
    var body: some View {
        Canvas { c, box in
            let scale = min(box.width, box.height) / 24
            for s in Drawings.ui["fnq"] ?? [] { c.fill(s.path.applying(CGAffineTransform(scaleX: scale, y: scale)), with: .foreground) }
        }
        .accessibilityHidden(true)
    }
}

/// The face of a folder: its sign, or the first letter of its name.
@MainActor struct Face: View {
    let folder: Folder?
    var size = 34.0
    var picture: PlatformImage?
    var body: some View {
        let tint = folder?.color.paint ?? .soft
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.32).fill(tint.mixed(0.24, .bg).color)
            switch folder?.look?.avatar {
            case .emoji(let text): Text(text).font(.system(size: size * 0.54))
            case .sign(let name): Icon(sign: name, size * 0.6).foregroundStyle(tint.color)
            case .picture where picture != nil: Image(platform: picture!).resizable().scaledToFill()
            default:
                if folder == nil { Icon("page", size * 0.6).foregroundStyle(tint.color) } else { Text(folder!.name.prefix(1).uppercased()).font(.system(size: size * 0.46, weight: .semibold)).foregroundStyle(tint.color) }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.32))
        .accessibilityHidden(true)
    }
}

#if os(iOS)
public typealias PlatformImage = UIImage
#else
public typealias PlatformImage = NSImage
#endif
extension Image {
    init(platform image: PlatformImage) {
        #if os(iOS)
        self.init(uiImage: image)
        #else
        self.init(nsImage: image)
        #endif
    }
}

/// A press that can be felt, and a target that a thumb hits.
struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle()).opacity(configuration.isPressed ? 0.55 : 1)
    }
}
struct Wide: ButtonStyle {
    var main = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.body.weight(.semibold)).multilineTextAlignment(.center).padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(main ? Color.bg : .ink)
            .background(main ? Color.ink : .clear, in: RoundedRectangle(cornerRadius: 17))
            .overlay { if !main { RoundedRectangle(cornerRadius: 17).stroke(Color.line) } }
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
