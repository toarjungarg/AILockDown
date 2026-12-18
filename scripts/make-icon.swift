// Draws the extension's icon (media/icon.png, 256 by 256 pixels).
// Uses only what macOS already has (CoreGraphics and ImageIO), nothing to install.
//
// Run from the project folder:
//   swift scripts/make-icon.swift
// Or give a different output path:
//   swift scripts/make-icon.swift path/to/icon.png

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

// --- Numbers you might want to change ---------------------------------------
let size = 256
let cornerRadius: CGFloat = 56
let navy = CGColor(red: 0x1b / 255.0, green: 0x1f / 255.0, blue: 0x2a / 255.0, alpha: 1)
let white = CGColor(red: 1, green: 1, blue: 1, alpha: 1)
let accent = CGColor(red: 0x4f / 255.0, green: 0xc3 / 255.0, blue: 0xf7 / 255.0, alpha: 1)

// The lock (the picture's origin is the bottom left corner).
let centreX: CGFloat = 128
let bodyWidth: CGFloat = 124
let bodyHeight: CGFloat = 94
let bodyBottom: CGFloat = 50
let bodyRadius: CGFloat = 18
let shackleRadius: CGFloat = 35
let shackleThickness: CGFloat = 18
let shackleLegHeight: CGFloat = 26

// --- Where to save ----------------------------------------------------------
// By default the file goes in ../media next to this script's folder.
let outputPath: String
if CommandLine.arguments.count > 1 {
    outputPath = CommandLine.arguments[1]
} else {
    let scriptFolder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    outputPath = scriptFolder.deletingLastPathComponent().appendingPathComponent("media/icon.png").path
}

// --- Drawing ----------------------------------------------------------------
guard let context = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    fatalError("Couldn't make the drawing area.")
}
context.setShouldAntialias(true)
context.interpolationQuality = .high
context.clear(CGRect(x: 0, y: 0, width: size, height: size))

// 1. Navy rounded square (transparent outside the corners).
let square = CGRect(x: 0, y: 0, width: size, height: size)
context.addPath(CGPath(roundedRect: square, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil))
context.setFillColor(navy)
context.fillPath()

// 2. The shackle (the U shape on top): two legs and a half circle, drawn as a thick line.
let bodyTop = bodyBottom + bodyHeight
let arcCentreY = bodyTop + shackleLegHeight
context.setStrokeColor(white)
context.setLineWidth(shackleThickness)
context.setLineCap(.round)
context.setLineJoin(.round)
context.move(to: CGPoint(x: centreX - shackleRadius, y: bodyTop - 4))
context.addLine(to: CGPoint(x: centreX - shackleRadius, y: arcCentreY))
context.addArc(center: CGPoint(x: centreX, y: arcCentreY), radius: shackleRadius, startAngle: .pi, endAngle: 0, clockwise: true)
context.addLine(to: CGPoint(x: centreX + shackleRadius, y: bodyTop - 4))
context.strokePath()

// 3. The solid body.
let body = CGRect(x: centreX - bodyWidth / 2, y: bodyBottom, width: bodyWidth, height: bodyHeight)
context.addPath(CGPath(roundedRect: body, cornerWidth: bodyRadius, cornerHeight: bodyRadius, transform: nil))
context.setFillColor(white)
context.fillPath()

// 4. The sparkle: a four point star with curved sides, in the accent colour.
func addSparkle(to path: CGMutablePath, centre: CGPoint, outer: CGFloat, waist: CGFloat) {
    let tips = [
        CGPoint(x: centre.x, y: centre.y + outer),
        CGPoint(x: centre.x + outer, y: centre.y),
        CGPoint(x: centre.x, y: centre.y - outer),
        CGPoint(x: centre.x - outer, y: centre.y),
    ]
    // Pull each curve toward the middle: a small number gives thin, sharp points.
    let pull = CGPoint(x: centre.x + waist, y: centre.y + waist)
    path.move(to: tips[0])
    for index in 0..<4 {
        let next = tips[(index + 1) % 4]
        // The control point sits in the corner between two tips, moved toward the centre.
        let signX: CGFloat = (tips[index].x + next.x - 2 * centre.x) >= 0 ? 1 : -1
        let signY: CGFloat = (tips[index].y + next.y - 2 * centre.y) >= 0 ? 1 : -1
        let control = CGPoint(x: centre.x + signX * (pull.x - centre.x), y: centre.y + signY * (pull.y - centre.y))
        path.addQuadCurve(to: next, control: control)
    }
    path.closeSubpath()
}
let sparklePath = CGMutablePath()
addSparkle(to: sparklePath, centre: CGPoint(x: centreX, y: bodyBottom + bodyHeight / 2), outer: 30, waist: 6)
context.addPath(sparklePath)
context.setFillColor(accent)
context.fillPath()

// --- Saving -----------------------------------------------------------------
guard let image = context.makeImage() else {
    fatalError("Couldn't make the picture.")
}
let url = URL(fileURLWithPath: outputPath)
try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    fatalError("Couldn't open the output file.")
}
CGImageDestinationAddImage(destination, image, nil)
guard CGImageDestinationFinalize(destination) else {
    fatalError("Couldn't save the picture.")
}
print("Saved \(size) by \(size) icon to \(url.lastPathComponent)")
