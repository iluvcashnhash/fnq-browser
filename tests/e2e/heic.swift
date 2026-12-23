// Makes HEIC files for the tests: heic <file> <width> <height> <orientation> [alpha|plain|wide|owner]
// The picture has four colors: red and green above, blue and white below. All notes in it are made up.
import CoreGraphics
import Foundation
import ImageIO

let args = CommandLine.arguments
let (width, height, orientation) = (Int(args[2])!, Int(args[3])!, Int(args[4])!)
let kind = args.count > 5 ? args[5] : ""
let space = CGColorSpace(name: kind == "wide" ? CGColorSpace.itur_2100_PQ : CGColorSpace.displayP3)!
let bits = kind == "wide" ? 16 : 8
let alpha: CGImageAlphaInfo = kind == "alpha" ? .premultipliedLast : .noneSkipLast
let order: UInt32 = kind == "wide" ? CGBitmapInfo.byteOrder16Little.rawValue : 0
let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: bits, bytesPerRow: 0, space: space, bitmapInfo: alpha.rawValue | order)!
let (w, h) = (CGFloat(width) / 2, CGFloat(height) / 2)
let colors: [(CGFloat, CGFloat, [CGFloat])] = [(0, h, [1, 0, 0, 1]), (w, h, [0, 1, 0, 1]), (0, 0, [0, 0, 1, 1]), (w, 0, [1, 1, 1, kind == "alpha" ? 0 : 1])]
for (x, y, color) in colors {
  context.setFillColor(CGColor(colorSpace: space, components: kind == "plain" ? [0, 0, 0, 1] : color)!)
  context.fill(CGRect(x: x, y: y, width: w, height: h))
}
let notes: [CFString: Any] = kind == "owner" ? [
  kCGImagePropertyExifDictionary: [kCGImagePropertyExifCameraOwnerName: "SECRET owner", kCGImagePropertyExifBodySerialNumber: "SECRET 123"],
  kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCObjectName: "SECRET title", kCGImagePropertyIPTCKeywords: ["SECRET word"]],
] : [
  kCGImagePropertyOrientation: orientation,
  kCGImageDestinationLossyCompressionQuality: 0.9,
  kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "SECRET maker", kCGImagePropertyTIFFModel: "SECRET model", kCGImagePropertyTIFFArtist: "SECRET artist", kCGImagePropertyTIFFSoftware: "SECRET program"],
  kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2020:01:02 03:04:05", kCGImagePropertyExifUserComment: "SECRET comment"],
  kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 34.5, kCGImagePropertyGPSLongitudeRef: "E"],
]
guard let file = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, "public.heic" as CFString, 1, nil) else { exit(3) }
CGImageDestinationAddImage(file, context.makeImage()!, notes as CFDictionary)
exit(CGImageDestinationFinalize(file) ? 0 : 2)
