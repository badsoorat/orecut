// Draws the picture behind the disk image window: "Install OreCut" in a serif, "Drag to Applications" under it,
// a soft gold glow where the app's icon sits, and a hand-drawn loop of an arrow pointing to the Applications folder.
// Run on a Mac: swift scripts/make-dmg-background.swift resources/dmg  → background.png and background@2x.png
// build.sh joins the two into one picture for normal and Retina screens (tiffutil) inside the app, and package.sh
// lays out the window in Finder. The icon spots here must match the positions in package.sh: OreCut at (170, 220), Applications at (490, 220).
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")
let W: CGFloat = 660, H: CGFloat = 380            // the window's inside, in points
// The whole picture. Finder draws it from the top left and never stretches it, and anyone can drag a Finder window
// bigger, so the paper goes on well past the window: a bigger window still looks finished.
let CW: CGFloat = 2560, CH: CGFloat = 1600
let app = CGPoint(x: 170, y: 220), apps = CGPoint(x: 490, y: 220)   // icon centres, from the top left

func color(_ s: String, _ a: CGFloat = 1) -> NSColor {
    let v = Int(s.dropFirst(), radix: 16)!
    return NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: a)
}
let paper = color("#FAF6EE"), paper2 = color("#F3EDE1"), ink = color("#2B2721"), ink2 = color("#857B6C"), gold = color("#E3A21A")

func draw(scale: CGFloat) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(CW * scale), pixelsHigh: Int(CH * scale), bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let cg = NSGraphicsContext(bitmapImageRep: rep)!.cgContext                  // in pixels: rep.size is set at the end
    cg.translateBy(x: 0, y: CH * scale); cg.scaleBy(x: scale, y: -scale)          // points, from the top left
    let ctx = NSGraphicsContext(cgContext: cg, flipped: true)
    NSGraphicsContext.current = ctx

    // Warm paper, a touch darker towards the window's bottom, and that darker tone from there on.
    paper2.setFill(); NSRect(x: 0, y: 0, width: CW, height: CH).fill()
    NSGradient(starting: paper, ending: paper2)!.draw(in: NSRect(x: 0, y: 0, width: CW, height: H), angle: 90)

    // The glow behind OreCut's icon.
    NSGradient(colors: [gold.withAlphaComponent(0.42), gold.withAlphaComponent(0.14), gold.withAlphaComponent(0)],
               atLocations: [0, 0.45, 1], colorSpace: .sRGB)!
        .draw(fromCenter: app, radius: 0, toCenter: app, radius: 128, options: [])

    // Title and line under it, centred.
    func centred(_ s: String, _ font: NSFont, _ c: NSColor, y: CGFloat, kern: CGFloat = 0) {
        let a = NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: c, .kern: kern])
        a.draw(at: NSPoint(x: ((W - a.size().width) / 2).rounded(), y: y))
    }
    let serif = NSFont.systemFont(ofSize: 30, weight: .semibold).fontDescriptor.withDesign(.serif).flatMap { NSFont(descriptor: $0, size: 30) }
        ?? NSFont(name: "Georgia", size: 30)!
    centred("Install OreCut", serif, ink, y: 46, kern: -0.3)
    centred("Drag OreCut to Applications", NSFont.systemFont(ofSize: 14, weight: .regular), ink2, y: 92)

    // The arrow: leaves OreCut, makes one loop, and lands just before the Applications folder.
    let p = NSBezierPath()
    p.move(to: NSPoint(x: 252, y: 212))
    p.curve(to: NSPoint(x: 330, y: 186), controlPoint1: NSPoint(x: 278, y: 192), controlPoint2: NSPoint(x: 306, y: 180))
    p.curve(to: NSPoint(x: 336, y: 236), controlPoint1: NSPoint(x: 366, y: 196), controlPoint2: NSPoint(x: 360, y: 236))
    p.curve(to: NSPoint(x: 322, y: 206), controlPoint1: NSPoint(x: 318, y: 236), controlPoint2: NSPoint(x: 312, y: 218))
    p.curve(to: NSPoint(x: 404, y: 218), controlPoint1: NSPoint(x: 340, y: 186), controlPoint2: NSPoint(x: 380, y: 196))
    p.lineWidth = 3; p.lineCapStyle = .round; p.lineJoinStyle = .round
    ink.withAlphaComponent(0.72).setStroke(); p.stroke()
    let head = NSBezierPath()                                                    // two short strokes, like a pen
    head.move(to: NSPoint(x: 391, y: 202)); head.line(to: NSPoint(x: 405, y: 219)); head.line(to: NSPoint(x: 384, y: 224))
    head.lineWidth = 3; head.lineCapStyle = .round; head.lineJoinStyle = .round; head.stroke()

    NSGraphicsContext.current = nil
    rep.size = NSSize(width: CW, height: CH)                                        // so the 2x file says 144 dpi
    return rep
}

try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
for (scale, name) in [(1, "background.png"), (2, "background@2x.png")] as [(CGFloat, String)] {
    try! draw(scale: scale).representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(name))
}
print("drawn into \(out.path)")
