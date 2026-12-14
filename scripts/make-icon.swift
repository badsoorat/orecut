// Draws the OreCut app icon at every Mac icon size: a gold nugget, cut like a gem, in the shape of a play button,
// on a deep blue tile. Drawn to Apple's app icon guidance: one idea, a few filled shapes, a gradient background,
// no text, no thin lines, and no shadows or glows of its own.
// Run on a Mac with macOS 26: swift scripts/make-icon.swift resources/icon  → icon-1024.png and OreCut.iconset/
// build.sh turns the iconset into OreCut.icns (iconutil).
// The tile's outline and soft shadow come from how macOS draws a system app's icon (Calculator): macOS 26 puts an
// old-style icon whose outline isn't exactly its own into a grey frame. The artwork is painted inside that outline.
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")

func hex(_ s: String, _ a: CGFloat = 1) -> CGColor {
    let v = Int(s.dropFirst(), radix: 16)!
    return CGColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: a)
}
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
func gradient(_ cs: [String]) -> CGGradient { CGGradient(colorsSpace: srgb, colors: cs.map { hex($0) } as CFArray, locations: nil)! }
/// The corners of a play button pointing right whose visual centre is at `c`.
func corners(_ c: CGPoint, _ s: CGFloat) -> (CGPoint, CGPoint, CGPoint) {
    let x = c.x + 0.113 * s
    return (CGPoint(x: x - s * 0.42, y: c.y - s * 0.5), CGPoint(x: x - s * 0.42, y: c.y + s * 0.5), CGPoint(x: x + s * 0.5, y: c.y))
}
/// That play button with rounded corners.
func play(_ c: CGPoint, _ s: CGFloat, corner: CGFloat) -> CGPath {
    let (a, b, d) = corners(c, s), p = CGMutablePath()
    p.move(to: CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2))
    p.addArc(tangent1End: b, tangent2End: d, radius: corner)
    p.addArc(tangent1End: d, tangent2End: a, radius: corner)
    p.addArc(tangent1End: a, tangent2End: b, radius: corner)
    p.closeSubpath()
    return p
}
/// Fills a closed shape through these points with a gradient.
func facet(_ cg: CGContext, _ pts: [CGPoint], _ cs: [String], _ from: CGPoint, _ to: CGPoint) {
    cg.saveGState()
    cg.addLines(between: pts); cg.closePath(); cg.clip()
    cg.drawLinearGradient(gradient(cs), start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    cg.restoreGState()
}

func draw(_ px: Int) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    let cg = ctx.cgContext, k = CGFloat(px) / 1024
    cg.setShouldAntialias(true); cg.interpolationQuality = .high
    cg.scaleBy(x: k, y: k); cg.translateBy(x: 0, y: 1024); cg.scaleBy(x: 1, y: -1)   // top-left origin, y down

    // Tile: deep blue, lighter at the top.
    cg.drawLinearGradient(gradient(["#3557A0", "#152650"]), start: CGPoint(x: 512, y: 100), end: CGPoint(x: 512, y: 924),
                          options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    // The nugget, in the tile's inner 824 × 824 area: three gold facets inside a rounded play button.
    cg.saveGState()
    cg.translateBy(x: 100, y: 100); cg.scaleBy(x: 824 / 1024, y: 824 / 1024)
    let c = CGPoint(x: 512, y: 512), s: CGFloat = 560
    let (a, b, d) = corners(c, s), mid = CGPoint(x: c.x + 0.113 * s - 70, y: c.y - 40)   // where the facets meet
    cg.addPath(play(c, s, corner: 78)); cg.clip()
    facet(cg, [a, mid, d], ["#FFF0A6", "#FFD24A"], CGPoint(x: 400, y: 250), CGPoint(x: 700, y: 500))   // top, catching the light
    facet(cg, [a, mid, b], ["#FFCB45", "#F5AE1E"], CGPoint(x: 300, y: 300), CGPoint(x: 420, y: 760))   // left
    facet(cg, [b, mid, d], ["#F6A21C", "#D98200"], CGPoint(x: 450, y: 520), CGPoint(x: 700, y: 780))   // lower right, in shade
    cg.restoreGState()

    // macOS's own tile outline and shadow (see the note at the top).
    ctx.flushGraphics()
    let m = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: px * 4, bitsPerPixel: 32)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: m)
    NSWorkspace.shared.icon(forFile: "/System/Applications/Calculator.app").draw(in: NSRect(x: 0, y: 0, width: px, height: px))
    NSGraphicsContext.restoreGraphicsState()
    let o = rep.bitmapData!, q = m.bitmapData!, ob = rep.bytesPerRow, qb = m.bytesPerRow
    for y in 0..<px { for x in 0..<px {
        let i = y * ob + x * 4, j = y * qb + x * 4, al = Int(q[j + 3])
        if al >= 250 { o[i + 3] = 255 }                                                  // inside: the artwork, opaque
        else if al <= 60 { o[i] = 0; o[i + 1] = 0; o[i + 2] = 0; o[i + 3] = UInt8(al) }   // outside: macOS's shadow
        else { for c in 0..<3 { o[i + c] = UInt8(Int(o[i + c]) * al / 255) }; o[i + 3] = UInt8(al) }   // the edge
    } }
    return rep
}

func save(_ rep: NSBitmapImageRep, _ url: URL) { try! rep.representation(using: .png, properties: [:])!.write(to: url) }

let set = out.appendingPathComponent("OreCut.iconset")
try? FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
save(draw(1024), out.appendingPathComponent("icon-1024.png"))
for s in [16, 32, 128, 256, 512] {
    save(draw(s), set.appendingPathComponent("icon_\(s)x\(s).png"))
    save(draw(s * 2), set.appendingPathComponent("icon_\(s)x\(s)@2x.png"))
}
print("drawn into \(out.path)")
