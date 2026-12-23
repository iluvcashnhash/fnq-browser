// Turns a HEIC photo into a JPEG with the pixels turned upright. It knows bytes only: the photo comes over
// standard input, one line of JSON and the JPEG go out. So it can run without access to files or the network.
//
// macOS does the reading. When it lacks a permission for that, it reports success and gives a black picture.
// So a picture with known colors is read first, every time.

import CoreGraphics
import Foundation
import ImageIO

/// 64 by 64 dots: red and green above, blue and white below.
let sample = "AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAADlm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAvZpcHJwAAAC1WlwY28AAAIkY29scnByb2YAAAIYYXBwbAQAAABtbnRyUkdCIFhZWiAH5gABAAEAAAAAAABhY3NwQVBQTAAAAABBUFBMAAAAAAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWFwcGzs/aOOOIVHw220vU962hgvAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAADBjcHJ0AAABLAAAAFB3dHB0AAABfAAAABRyWFlaAAABkAAAABRnWFlaAAABpAAAABRiWFlaAAABuAAAABRyVFJDAAABzAAAACBjaGFkAAAB7AAAACxiVFJDAAABzAAAACBnVFJDAAABzAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABQAAAAcAEQAaQBzAHAAbABhAHkAIABQADNtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADQAAAAcAEMAbwBwAHkAcgBpAGcAaAB0ACAAQQBwAHAAbABlACAASQBuAGMALgAsACAAMgAwADIAMlhZWiAAAAAAAAD21QABAAAAANMsWFlaIAAAAAAAAIPfAAA9v////7tYWVogAAAAAAAASr8AALE3AAAKuVhZWiAAAAAAAAAoOAAAEQsAAMi5cGFyYQAAAAAAAwAAAAJmZgAA8qcAAA1ZAAAT0AAACltzZjMyAAAAAAABDEIAAAXe///zJgAAB5MAAP2Q///7ov///aMAAAPcAADAbgAAAAxjbGxpAMsAQAAAABRpc3BlAAAAAAAAAEAAAABAAAAACWlyb3QAAAAAEHBpeGkAAAAAAwgICAAAAHBodmNDAQNwAAAAsAAAAAAAHvAA/P34+AAACwOgAAEAF0ABDAH//wNwAAADALAAAAMAAAMAHnAkoQABACJCAQEDcAAAAwCwAAADAAADAB6gFCBBwY+Ie5FlU3AgIGAIogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIDhAWGAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAA8oAAABkAAAAAW1kYXQAAAAAAAAAdAAAAGAoAa+jU0aBfP/92s//9uX7L9AKPVf/yWH//mIIv/OFjIf/wmYY+DliH5LmQUC/0D6DYP/457zgoXtq1OAW/EzsKCly7yDvQmHeT/s//i0bY6J/3fyX+oKId4rF73uVx/g="
let mostDots = 150_000_000

struct Failed: Error {
  let problem: String
  init(_ problem: String) { self.problem = problem }
}

struct Picture {
  let context: CGContext
  let image: CGImage
  let notes: [CFString: Any]
  let metadata: CGImageMetadata?
}

/// The main picture of the file, upright and on white. Depth, brightness for HDR and further pictures are left out.
func read(_ data: Data) throws -> Picture {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source) as String?, ["public.heic", "public.heif"].contains(type)
  else { throw Failed("unsupported") }
  let index = CGImageSourceGetPrimaryImageIndex(source)
  guard CGImageSourceGetStatus(source) == .statusComplete, CGImageSourceGetStatusAtIndex(source, index) == .statusComplete,
    let notes = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
    let width = notes[kCGImagePropertyPixelWidth] as? Int, let height = notes[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
  else { throw Failed("damaged") }
  guard width <= mostDots, height <= mostDots, width * height <= mostDots else { throw Failed("too_big") }
  guard let image = CGImageSourceCreateImageAtIndex(source, index, [kCGImageSourceShouldCache: false] as CFDictionary) else { throw Failed("not_converted") }
  guard image.width == width, image.height == height else { throw Failed("not_converted") }

  // Phones use Display P3. Everything rare, HDR above all, is brought into it, because few programs could show it in a JPEG.
  let usual = image.colorSpace?.name == CGColorSpace.sRGB ? CGColorSpace.sRGB : CGColorSpace.displayP3
  let orientation = notes[kCGImagePropertyOrientation] as? Int ?? 1
  let (w, h) = (CGFloat(width), CGFloat(height))
  let turned = (5...8).contains(orientation)
  guard let space = CGColorSpace(name: usual),
    let context = CGContext(data: nil, width: turned ? height : width, height: turned ? width : height, bitsPerComponent: 8, bytesPerRow: 0,
      space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { throw Failed("too_big") }
  context.setFillColor(CGColor(gray: 1, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
  let turns: [Int: CGAffineTransform] = [
    2: CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: w, ty: 0),
    3: CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: w, ty: h),
    4: CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: h),
    5: CGAffineTransform(a: 0, b: -1, c: -1, d: 0, tx: h, ty: w),
    6: CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: w),
    7: CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: 0, ty: 0),
    8: CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: h, ty: 0),
  ]
  context.concatenate(turns[orientation] ?? .identity)
  context.interpolationQuality = CGInterpolationQuality.none
  context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  guard let upright = context.makeImage() else { throw Failed("too_big") }
  return Picture(context: context, image: upright, notes: notes, metadata: CGImageSourceCopyMetadataAtIndex(source, index, nil))
}

/// Red, green and blue of a dot, counted from the top left.
func dot(_ context: CGContext, _ x: Int, _ y: Int) -> [Int] {
  guard let data = context.data else { return [] }
  let at = data.advanced(by: y * context.bytesPerRow + x * 4)
  return (0..<3).map { Int(at.load(fromByteOffset: $0, as: UInt8.self)) }
}

func sampleIsRight() -> Bool {
  guard let data = Data(base64Encoded: sample), let picture = try? read(data) else { return false }
  let wanted = [(16, 16, [255, 0, 0]), (48, 16, [0, 255, 0]), (16, 48, [0, 0, 255]), (48, 48, [255, 255, 255])]
  return wanted.allSatisfy { x, y, color in zip(dot(picture.context, x, y), color).allSatisfy { abs($0 - $1) < 24 } }
}

/// Whether all dots are the same. A real photo never is, but one that could not be read is.
func isBlank(_ context: CGContext) -> Bool {
  guard let data = context.data else { return true }
  let first = data.load(as: UInt32.self)
  for y in 0..<context.height {
    let row = data.advanced(by: y * context.bytesPerRow).assumingMemoryBound(to: UInt32.self)
    for x in 0..<context.width where row[x] != first { return false }
  }
  return true
}

/// What the photo said about its owner, so that they can be told. A note that is not known here counts as "other".
func found(_ notes: [CFString: Any], _ metadata: CGImageMetadata?) -> [String] {
  var all: Set<String> = []
  if let maker = notes[kCGImagePropertyMakerAppleDictionary] as? [String: Any], !maker.isEmpty { all.insert("camera") }
  guard let metadata else { return all.sorted() }
  CGImageMetadataEnumerateTagsUsingBlock(metadata, nil, nil) { _, tag in
    if let name = CGImageMetadataTagCopyName(tag) as String?, let part = part(name, CGImageMetadataTagCopyPrefix(tag) as String? ?? "") { all.insert(part) }
    return true
  }
  return all.sorted()
}

func part(_ name: String, _ prefix: String) -> String? {
  let sizes = ["Orientation", "NativeDigest", "PhotometricInterpretation", "Compression", "ColorSpace", "ExifVersion", "FlashpixVersion", "FlashPixVersion", "ComponentsConfiguration",
    "CompositeImage", "ImageWidth", "ImageLength", "PixelXDimension", "PixelYDimension", "XResolution", "YResolution", "ResolutionUnit", "TileWidth", "TileLength", "YCbCrPositioning"]
  if sizes.contains(name) || prefix == "iio" { return nil } // the last are remarks of macOS itself
  if name.hasPrefix("GPS") || name.contains("Location") || ["City", "State", "Country", "CountryCode"].contains(name) { return "location" }
  if name.contains("Date") || name.hasPrefix("OffsetTime") || name.hasPrefix("SubsecTime") || name.hasPrefix("SubSecTime") { return "date" }
  if ["creator", "rights", "Artist", "Copyright", "CameraOwnerName", "OwnerName", "Credit", "AuthorsPosition", "CaptionWriter", "Source"].contains(name) { return "author" }
  if ["title", "Headline"].contains(name) { return "title" }
  if ["Software", "CreatorTool"].contains(name) { return "program" }
  if ["description", "subject", "UserComment", "ImageDescription", "Instructions"].contains(name) { return "comment" }
  return ["exif", "exifEX", "aux", "tiff"].contains(prefix) ? "camera" : "other"
}

func convert(_ data: Data) throws -> (line: [String: Any], file: Data) {
  guard sampleIsRight() else { throw Failed("not_converted") }
  let picture = try read(data)
  guard !isBlank(picture.context) else { throw Failed("not_converted") }
  let file = NSMutableData()
  guard let jpeg = CGImageDestinationCreateWithData(file, "public.jpeg" as CFString, 1, nil) else { throw Failed("not_converted") }
  CGImageDestinationAddImage(jpeg, picture.image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
  guard CGImageDestinationFinalize(jpeg) else { throw Failed("not_converted") }
  let shape = ["picture": ["width": picture.image.width, "height": picture.image.height, "orientation": 1]]
  return (["done": ["kind": "jpeg", "shape": shape, "removed": found(picture.notes, picture.metadata), "stays": [String]()] as [String: Any]], file as Data)
}

func say(_ line: [String: Any], _ file: Data = Data()) throws {
  try FileHandle.standardOutput.write(contentsOf: JSONSerialization.data(withJSONObject: line) + Data([10]) + file)
}

do {
  let (line, file) = try convert(FileHandle.standardInput.readToEnd() ?? Data())
  try say(line, file)
} catch let error as Failed {
  try say(["failed": error.problem])
}
