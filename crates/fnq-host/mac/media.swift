// What macOS can decode and the browser cannot. It gets bytes over a socket on standard input and gives bytes back:
//   fnq-apple video      packets of a film come in, and pictures as H.264 go out
//   fnq-apple pictures   photos of any kind come in, and JPEG or PNG and what the camera wrote go out
//
// Each message is two lengths (32 bits, little endian), a piece of JSON, and bytes that belong to it.
// It cannot open files or use the network. When macOS lacks a permission for that, it may report success and give
// black pictures, so a picture with known colors is read first.

import CoreGraphics
import CoreMedia
import Foundation
import ImageIO
import VideoToolbox

struct Failed: Error {}

/* ---------- messages ---------- */

func readAll(_ count: Int) -> Data? {
  var out = Data(count: count)
  var at = 0
  while at < count {
    let n = out.withUnsafeMutableBytes { read(0, $0.baseAddress! + at, count - at) }
    if n <= 0 { return nil }
    at += n
  }
  return out
}

func next() -> (head: [String: Any], bytes: Data)? {
  guard let lengths = readAll(8) else { return nil }
  let sizes = lengths.withUnsafeBytes { ($0.loadUnaligned(as: UInt32.self), $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self)) }
  guard sizes.0 <= 1 << 20, sizes.1 <= 600 << 20, let head = readAll(Int(sizes.0)), let bytes = readAll(Int(sizes.1)),
    let order = try? JSONSerialization.jsonObject(with: head) as? [String: Any]
  else { return nil }
  return (order, bytes)
}

func writeAll(_ data: Data) {
  var at = 0
  while at < data.count {
    let n = data.withUnsafeBytes { write(0, $0.baseAddress! + at, data.count - at) }
    if n <= 0 { exit(0) }
    at += n
  }
}

func say(_ head: [String: Any], _ bytes: Data = Data()) {
  guard let text = try? JSONSerialization.data(withJSONObject: head) else { return }
  var lengths = [UInt32(text.count).littleEndian, UInt32(bytes.count).littleEndian]
  writeAll(Data(bytes: &lengths, count: 8) + text + bytes)
}

/* ---------- films ---------- */

func note(_ tag: UInt8, _ body: [UInt8]) -> [UInt8] {
  let n = body.count
  return [tag, 0x80 | UInt8(n >> 21 & 127), 0x80 | UInt8(n >> 14 & 127), 0x80 | UInt8(n >> 7 & 127), UInt8(n & 127)] + body
}

final class Film {
  let format: CMVideoFormatDescription?
  var decoder: VTDecompressionSession?
  var encoder: VTCompressionSession?
  let width: Int, height: Int, rate: Double, back: Int
  let lock = NSLock()
  /// Decoded, but others that are shown earlier may still come.
  var waiting: [(at: Int64, image: CVPixelBuffer)] = []
  var ready: [([String: Any], Data)] = []
  var toldHead = false
  var last = Int64.min
  var bad = 0

  init(_ order: [String: Any], _ config: Data) throws {
    width = order["width"] as? Int ?? 0
    height = order["height"] as? Int ?? 0
    rate = min(max(order["rate"] as? Double ?? 25, 1), 240)
    back = order["back"] as? Int ?? 0
    let codec = order["codec"] as? String ?? ""
    if codec == "raw" {
      format = nil
      return
    }
    let four = order["four"] as? String
    let names: [String: String] = ["mpeg1": "mp1v", "mpeg2": "mp2v", "mjpeg": "jpeg", "h263": "h263", "h264": "avc1", "hevc": "hvc1"]
    guard let name = four ?? names[codec], name.utf8.count == 4 else { throw Failed() }
    var extra: [CFString: Any] = [:]
    if codec == "h264" || codec == "hevc" {
      extra[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms] = [codec == "h264" ? "avcC" : "hvcC": config]
    }
    var made: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreate(allocator: nil, codecType: name.utf8.reduce(0) { $0 << 8 | UInt32($1) }, width: Int32(width), height: Int32(height),
      extensions: extra.isEmpty ? nil : extra as CFDictionary, formatDescriptionOut: &made)
    guard let made else { throw Failed() }
    format = made
    let want = [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange] as CFDictionary
    guard VTDecompressionSessionCreate(allocator: nil, formatDescription: made, decoderSpecification: nil, imageBufferAttributes: want, outputCallback: nil, decompressionSessionOut: &decoder) == noErr,
      let decoder
    else { throw Failed() }
    // Television comes in half pictures. Without this, whatever moves has combs. Decoders that cannot do it say so and go on.
    VTSessionSetProperty(decoder, key: kVTDecompressionPropertyKey_FieldMode, value: kVTDecompressionProperty_FieldMode_DeinterlaceFields)
  }

  func startEncoder(_ w: Int, _ h: Int) -> Bool {
    if encoder != nil { return true }
    guard VTCompressionSessionCreate(allocator: nil, width: Int32(w), height: Int32(h), codecType: kCMVideoCodecType_H264, encoderSpecification: nil,
      imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &encoder) == noErr, let encoder
    else { return false }
    let set: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_ExpectedFrameRate, rate as CFNumber),
      (kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, 2 as CFNumber),
      // Nothing is kept of it, so it may be large.
      (kVTCompressionPropertyKey_AverageBitRate, Int(min(max(Double(w * h) * rate * 0.2, 1_500_000), 60_000_000)) as CFNumber),
    ]
    set.forEach { VTSessionSetProperty(encoder, key: $0.0, value: $0.1) }
    VTCompressionSessionPrepareToEncodeFrames(encoder)
    return true
  }

  func show(_ image: CVPixelBuffer, _ at: Int64) {
    // Two pictures at the same moment would confuse whoever plays them.
    let at = max(at, last == Int64.min ? at : last + 1)
    last = at
    guard startEncoder(CVPixelBufferGetWidth(image), CVPixelBufferGetHeight(image)), let encoder else { bad += 1; return }
    VTCompressionSessionEncodeFrame(encoder, imageBuffer: image, presentationTimeStamp: CMTime(value: at, timescale: 1_000_000), duration: .invalid, frameProperties: nil, infoFlagsOut: nil) { status, _, sample in
      guard status == noErr, let sample, let block = CMSampleBufferGetDataBuffer(sample) else { return }
      var bytes = Data(count: CMBlockBufferGetDataLength(block))
      bytes.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
      let notes = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
      let key = !(notes?.first?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
      let at = CMSampleBufferGetPresentationTimeStamp(sample).convertScale(1_000_000, method: .default).value
      self.lock.lock()
      if !self.toldHead, let format = CMSampleBufferGetFormatDescription(sample),
        let atoms = CMFormatDescriptionGetExtension(format, extensionKey: kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms) as? [String: Any], let head = atoms["avcC"] as? Data {
        self.toldHead = true
        self.ready.append((["head": true], head))
      }
      self.ready.append((["at": at, "key": key], bytes))
      self.lock.unlock()
    }
  }

  /// Hands on what cannot be followed by anything earlier any more.
  func sortOut(_ keep: Int) {
    lock.lock()
    waiting.sort { $0.at < $1.at }
    let out = Array(waiting.prefix(max(0, waiting.count - keep)))
    waiting.removeFirst(out.count)
    lock.unlock()
    out.forEach { show($0.image, $0.at) }
  }

  func frame(_ order: [String: Any], _ data: Data) {
    let at = order["at"] as? Int64 ?? 0
    guard let decoder, let format else {
      if let image = image(data) { show(image, at) } else { bad += 1 }
      return
    }
    var block: CMBlockBuffer?
    CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: data.count, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: data.count, flags: 0, blockBufferOut: &block)
    guard let block, !data.isEmpty else { return }
    data.withUnsafeBytes { _ = CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count) }
    var sample: CMSampleBuffer?
    var size = data.count
    var times = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(value: at, timescale: 1_000_000), decodeTimeStamp: .invalid)
    CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 1, sampleTimingArray: &times, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample)
    guard let sample else { return }
    let wanted = order["show"] as? Bool ?? true
    VTDecompressionSessionDecodeFrame(decoder, sampleBuffer: sample, flags: [], infoFlagsOut: nil) { status, _, image, time, _ in
      guard status == noErr, let image else { self.bad += 1; return }
      guard wanted else { return }
      self.lock.lock()
      self.waiting.append((time.value, image))
      self.lock.unlock()
    }
    VTDecompressionSessionWaitForAsynchronousFrames(decoder)
    sortOut(back)
  }

  /// A picture that was decoded elsewhere: brightness, and then the two colors side by side.
  func image(_ data: Data) -> CVPixelBuffer? {
    let (w, h) = (width & ~1, height & ~1)
    guard data.count == w * h * 3 / 2 else { return nil }
    var out: CVPixelBuffer?
    CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &out)
    guard let out else { return nil }
    CVPixelBufferLockBaseAddress(out, [])
    defer { CVPixelBufferUnlockBaseAddress(out, []) }
    data.withUnsafeBytes { bytes in
      for (plane, rows, from) in [(0, h, 0), (1, h / 2, w * h)] {
        guard let base = CVPixelBufferGetBaseAddressOfPlane(out, plane) else { continue }
        let stride = CVPixelBufferGetBytesPerRowOfPlane(out, plane)
        for row in 0..<rows { memcpy(base + row * stride, bytes.baseAddress! + from + row * w, w) }
      }
    }
    return out
  }

  func flush() {
    if let decoder { VTDecompressionSessionWaitForAsynchronousFrames(decoder) }
    sortOut(0)
    if let encoder { VTCompressionSessionCompleteFrames(encoder, untilPresentationTimeStamp: .invalid) }
  }

  func answer() {
    lock.lock()
    let out = ready
    ready = []
    lock.unlock()
    out.forEach { say($0.0, $0.1) }
    // Something that is damaged here and there still plays. Something that gives nothing at all does not.
    say(bad > 60 && !toldHead ? ["error": "unknown"] : ["next": true])
  }

  deinit {
    if let decoder { VTDecompressionSessionInvalidate(decoder) }
    if let encoder { VTCompressionSessionInvalidate(encoder) }
  }
}

func films() {
  var film: Film?
  while let (order, bytes) = next() {
    switch order["do"] as? String {
    case "open":
      film = nil
      do {
        film = try Film(order, bytes)
        say(["next": true])
      } catch { say(["error": "unknown"]) }
    case "frame": autoreleasepool { film?.frame(order, bytes); film?.answer() }
    case "flush": film?.flush(); film?.answer()
    default: say(["error": "unknown"])
    }
    if film == nil, order["do"] as? String != "open" { say(["error": "unknown"]) }
  }
}

/* ---------- photos ---------- */

/// 64 by 64 dots as HEIC: red and green above, blue and white below.
let sample = "AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAADlm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAvZpcHJwAAAC1WlwY28AAAIkY29scnByb2YAAAIYYXBwbAQAAABtbnRyUkdCIFhZWiAH5gABAAEAAAAAAABhY3NwQVBQTAAAAABBUFBMAAAAAAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWFwcGzs/aOOOIVHw220vU962hgvAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAADBjcHJ0AAABLAAAAFB3dHB0AAABfAAAABRyWFlaAAABkAAAABRnWFlaAAABpAAAABRiWFlaAAABuAAAABRyVFJDAAABzAAAACBjaGFkAAAB7AAAACxiVFJDAAABzAAAACBnVFJDAAABzAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABQAAAAcAEQAaQBzAHAAbABhAHkAIABQADNtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADQAAAAcAEMAbwBwAHkAcgBpAGcAaAB0ACAAQQBwAHAAbABlACAASQBuAGMALgAsACAAMgAwADIAMlhZWiAAAAAAAAD21QABAAAAANMsWFlaIAAAAAAAAIPfAAA9v////7tYWVogAAAAAAAASr8AALE3AAAKuVhZWiAAAAAAAAAoOAAAEQsAAMi5cGFyYQAAAAAAAwAAAAJmZgAA8qcAAA1ZAAAT0AAACltzZjMyAAAAAAABDEIAAAXe///zJgAAB5MAAP2Q///7ov///aMAAAPcAADAbgAAAAxjbGxpAMsAQAAAABRpc3BlAAAAAAAAAEAAAABAAAAACWlyb3QAAAAAEHBpeGkAAAAAAwgICAAAAHBodmNDAQNwAAAAsAAAAAAAHvAA/P34+AAACwOgAAEAF0ABDAH//wNwAAADALAAAAMAAAMAHnAkoQABACJCAQEDcAAAAwCwAAADAAADAB6gFCBBwY+Ie5FlU3AgIGAIogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIDhAWGAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAA8oAAABkAAAAAW1kYXQAAAAAAAAAdAAAAGAoAa+jU0aBfP/92s//9uX7L9AKPVf/yWH//mIIv/OFjIf/wmYY+DliH5LmQUC/0D6DYP/457zgoXtq1OAW/EzsKCly7yDvQmHeT/s//i0bY6J/3fyX+oKId4rF73uVx/g="
let mostDots = 150_000_000

/// Red, green and blue of the middle of each quarter have to be there.
func sampleIsRight() -> Bool {
  guard let data = Data(base64Encoded: sample), let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
    let context = canvas(64, 64)
  else { return false }
  context.draw(image, in: CGRect(x: 0, y: 0, width: 64, height: 64))
  guard let dots = context.data else { return false }
  let wanted = [(16, 16, [255, 0, 0]), (48, 16, [0, 255, 0]), (16, 48, [0, 0, 255]), (48, 48, [255, 255, 255])]
  return wanted.allSatisfy { x, y, color in
    let at = dots + y * context.bytesPerRow + x * 4
    return (0..<3).allSatisfy { abs(Int(at.load(fromByteOffset: $0, as: UInt8.self)) - color[$0]) < 40 }
  }
}

func canvas(_ w: Int, _ h: Int) -> CGContext? {
  guard w > 0, h > 0, w <= mostDots, h <= mostDots, w * h <= mostDots, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
  return CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
}

func isBlank(_ image: CGImage) -> Bool {
  // A small copy is enough to see that there is nothing.
  guard let context = canvas(32, 32) else { return true }
  context.draw(image, in: CGRect(x: 0, y: 0, width: 32, height: 32))
  guard let dots = context.data else { return true }
  for y in 0..<32 {
    let row = (dots + y * context.bytesPerRow).assumingMemoryBound(to: UInt8.self)
    for x in 0..<32 * 4 where x % 4 != 3 && row[x] != 0 { return false }
  }
  return true
}

/// What the camera wrote, as numbers and short texts. The page finds words for it.
func notes(_ all: [CFString: Any]) -> [String: Any] {
  var out: [String: Any] = [:]
  func text(_ value: Any?) -> String? {
    guard let value = value as? String else { return nil }
    let clean = String(value.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.prefix(200)).trimmingCharacters(in: .whitespaces)
    return clean.isEmpty ? nil : clean
  }
  func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue.isFinite == true ? (value as? NSNumber)?.doubleValue : nil }
  let exif = all[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
  let tiff = all[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
  let gps = all[kCGImagePropertyGPSDictionary] as? [CFString: Any] ?? [:]
  out["maker"] = text(tiff[kCGImagePropertyTIFFMake])
  out["camera"] = text(tiff[kCGImagePropertyTIFFModel])
  out["program"] = text(tiff[kCGImagePropertyTIFFSoftware])
  out["author"] = text(tiff[kCGImagePropertyTIFFArtist])
  out["words"] = text(tiff[kCGImagePropertyTIFFImageDescription])
  out["lens"] = text(exif[kCGImagePropertyExifLensModel])
  out["date"] = text(exif[kCGImagePropertyExifDateTimeOriginal]) ?? text(tiff[kCGImagePropertyTIFFDateTime])
  out["aperture"] = number(exif[kCGImagePropertyExifFNumber])
  out["exposure"] = number(exif[kCGImagePropertyExifExposureTime])
  out["bias"] = number(exif[kCGImagePropertyExifExposureBiasValue])
  out["iso"] = number((exif[kCGImagePropertyExifISOSpeedRatings] as? [Any])?.first)
  out["focal"] = number(exif[kCGImagePropertyExifFocalLength])
  out["focal35"] = number(exif[kCGImagePropertyExifFocalLenIn35mmFilm])
  out["flash"] = number(exif[kCGImagePropertyExifFlash])
  if let a = number(gps[kCGImagePropertyGPSLatitude]), let o = number(gps[kCGImagePropertyGPSLongitude]) {
    out["lat"] = text(gps[kCGImagePropertyGPSLatitudeRef]) == "S" ? -a : a
    out["lon"] = text(gps[kCGImagePropertyGPSLongitudeRef]) == "W" ? -o : o
    out["alt"] = number(gps[kCGImagePropertyGPSAltitude])
  }
  out["depth"] = number(all[kCGImagePropertyDepth])
  out["space"] = text(all[kCGImagePropertyProfileName])
  return out
}

func pack(_ image: CGImage, _ quality: Double, _ from: CGImageSource? = nil) -> (String, Data)? {
  let clear = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
  let type = clear ? "public.png" : "public.jpeg"
  let out = NSMutableData()
  guard let to = CGImageDestinationCreateWithData(out, type as CFString, 1, nil) else { return nil }
  CGImageDestinationAddImage(to, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
  return CGImageDestinationFinalize(to) ? (clear ? "image/png" : "image/jpeg", out as Data) : nil
}

func picture(_ order: [String: Any], _ data: Data) throws -> ([String: Any], Data) {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source) as String? else { throw Failed() }
  let index = CGImageSourceGetPrimaryImageIndex(source)
  guard let all = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any], let w = all[kCGImagePropertyPixelWidth] as? Int, let h = all[kCGImagePropertyPixelHeight] as? Int,
    w > 0, h > 0, w <= mostDots, h <= mostDots, w * h <= mostDots
  else { throw Failed() }
  let turned = (5...8).contains(all[kCGImagePropertyOrientation] as? Int ?? 1)
  var out: [String: Any] = ["type": type, "width": turned ? h : w, "height": turned ? w : h, "count": CGImageSourceGetCount(source)]
  if order["notes"] as? Bool == true { out["notes"] = notes(all) }
  guard let most = order["most"] as? Int, most > 0 else { return (out, Data()) }
  // A copy of the wanted size is also turned upright. Small ones come from the preview inside of the file, if it has one.
  let small = order["small"] as? Bool == true
  var options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: min(most, max(w, h)), kCGImageSourceShouldCacheImmediately: true,
  ]
  options[small ? kCGImageSourceCreateThumbnailFromImageIfAbsent : kCGImageSourceCreateThumbnailFromImageAlways] = true
  var image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary)
  // Some cameras put in a preview that is far too small.
  if small, let found = image, max(found.width, found.height) < min(most, max(w, h)) / 2 {
    options[kCGImageSourceCreateThumbnailFromImageAlways] = true
    image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) ?? found
  }
  guard let image else { throw Failed() }
  if ["public.heic", "public.heif", "public.avif"].contains(type), isBlank(image), !heicWorks { throw Failed() }
  // Without the graphics chip a raw picture comes out black, and macOS calls that a success. A real sensor always has some noise.
  if type.contains("raw"), isBlank(image) { throw Failed() }
  guard let (mime, bytes) = pack(image, small ? 0.8 : 0.93) else { throw Failed() }
  out["mime"] = mime
  out["w"] = image.width
  out["h"] = image.height
  return (out, bytes)
}

/// Puts what the camera wrote into a picture that was made of the photo: `split` bytes of the new picture, and then the old photo.
func dress(_ order: [String: Any], _ data: Data) throws -> ([String: Any], Data) {
  guard let split = order["split"] as? Int, split > 0, split < data.count else { throw Failed() }
  let new = data.subdata(in: 0..<split)
  guard let to = CGImageSourceCreateWithData(new as CFData, nil), let type = CGImageSourceGetType(to),
    let old = CGImageSourceCreateWithData(data.subdata(in: split..<data.count) as CFData, nil),
    var notes = CGImageSourceCopyPropertiesAtIndex(old, CGImageSourceGetPrimaryImageIndex(old), nil) as? [CFString: Any]
  else { throw Failed() }
  // The new picture is upright already and has its own size and colors.
  for name in [kCGImagePropertyOrientation, kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight, kCGImagePropertyProfileName, kCGImagePropertyDepth, kCGImagePropertyColorModel] { notes[name] = nil }
  if var tiff = notes[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
    tiff[kCGImagePropertyTIFFOrientation] = nil
    notes[kCGImagePropertyTIFFDictionary] = tiff
  }
  if var exif = notes[kCGImagePropertyExifDictionary] as? [CFString: Any] {
    for name in [kCGImagePropertyExifPixelXDimension, kCGImagePropertyExifPixelYDimension, kCGImagePropertyExifColorSpace] { exif[name] = nil }
    notes[kCGImagePropertyExifDictionary] = exif
  }
  notes[kCGImageDestinationLossyCompressionQuality] = 0.95
  let out = NSMutableData()
  guard let into = CGImageDestinationCreateWithData(out, type, 1, nil) else { throw Failed() }
  CGImageDestinationAddImageFromSource(into, to, 0, notes as CFDictionary)
  guard CGImageDestinationFinalize(into) else { throw Failed() }
  return ([:], out as Data)
}

let heicWorks = sampleIsRight()

func pictures() {
  while let (order, bytes) = next() {
    autoreleasepool {
      do {
        var (out, data) = try order["do"] as? String == "dress" ? dress(order, bytes) : picture(order, bytes)
        out["id"] = order["id"]
        say(out, data)
      } catch { say(["id": order["id"] ?? 0, "error": "media_picture"]) }
    }
  }
}

signal(SIGPIPE, SIG_IGN)
switch CommandLine.arguments.dropFirst().first {
case "video": films()
case "pictures": pictures()
default: exit(2)
}
