// makeicon.swift — 生成 Scripleaf 应用图标（1024² 主图 + 各尺寸），供 iconutil 打包 .icns
//
// 图形：米色圆角方块上，一片双色叶子（中间留出叶脉），叶柄接一支钢笔笔尖。
// 坐标按 1024×1024、y 向下的设计稿写（与 docs/icon.svg 同一套数字，改图形时两边一起改），绘制前翻转坐标系。
import Cocoa

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

let CREAM = rgb(0xF6F1E3)

// 小工具：用设计稿坐标拼路径
func path(_ build: (CGMutablePath) -> Void) -> CGMutablePath {
    let p = CGMutablePath()
    build(p)
    return p
}
func P(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

// 叶子左右两半（中线 x=512）
let leafLeft = path { p in
    p.move(to: P(512, 228))
    p.addCurve(to: P(362, 452), control1: P(450, 282), control2: P(362, 340))
    p.addCurve(to: P(450, 596), control1: P(362, 530), control2: P(418, 560))
    p.addLine(to: P(450, 618)); p.addLine(to: P(512, 618)); p.closeSubpath()
}
let leafRight = path { p in
    p.move(to: P(512, 228))
    p.addCurve(to: P(662, 452), control1: P(574, 282), control2: P(662, 340))
    p.addCurve(to: P(574, 596), control1: P(662, 530), control2: P(606, 560))
    p.addLine(to: P(574, 618)); p.addLine(to: P(512, 618)); p.closeSubpath()
}
// 笔尖
let nib = path { p in
    p.move(to: P(452, 634)); p.addLine(to: P(572, 634))
    p.addCurve(to: P(598, 702), control1: P(574, 662), control2: P(584, 686))
    p.addCurve(to: P(528, 850), control1: P(578, 742), control2: P(548, 792))
    p.addQuadCurve(to: P(496, 850), control: P(512, 864))
    p.addCurve(to: P(426, 702), control1: P(476, 792), control2: P(446, 742))
    p.addCurve(to: P(452, 634), control1: P(440, 686), control2: P(450, 662))
    p.closeSubpath()
}

func fill(_ ctx: CGContext, _ p: CGPath, _ c: CGColor) {
    ctx.addPath(p); ctx.setFillColor(c); ctx.fillPath()
}

func drawIcon(size: CGFloat) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: Int(size), pixelsHigh: Int(size),
        bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0
    )!
    rep.size = NSSize(width: size, height: size)

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let ctx = NSGraphicsContext.current!.cgContext

    // 1024 设计稿、y 向下
    ctx.translateBy(x: 0, y: size)
    ctx.scaleBy(x: size / 1024, y: -size / 1024)

    // 圆角方块（macOS 图标网格：824² 居中，圆角 185）+ 柔和投影
    let body = CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824),
                      cornerWidth: 185, cornerHeight: 185, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -size * 0.010), blur: size * 0.028, color: rgb(0x000000, 0.28))
    fill(ctx, body, CREAM)
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: CGRect(x: 102, y: 102, width: 820, height: 820),
                       cornerWidth: 183, cornerHeight: 183, transform: nil))
    ctx.setStrokeColor(rgb(0xE0D7C1)); ctx.setLineWidth(4); ctx.strokePath()
    ctx.restoreGState()

    // 叶子左半：深绿，上方一道亮带、下方一道暗带
    ctx.saveGState()
    ctx.addPath(leafLeft); ctx.clip()
    ctx.setFillColor(rgb(0x2E5E39)); ctx.fill(CGRect(x: 300, y: 200, width: 212, height: 430))
    fill(ctx, path { p in
        p.move(to: P(300, 290)); p.addCurve(to: P(512, 450), control1: P(400, 330), control2: P(450, 360))
        p.addLine(to: P(512, 200)); p.addLine(to: P(300, 200)); p.closeSubpath()
    }, rgb(0x3C7047))
    fill(ctx, path { p in
        p.move(to: P(300, 520)); p.addCurve(to: P(512, 560), control1: P(400, 470), control2: P(460, 520))
        p.addLine(to: P(512, 630)); p.addLine(to: P(300, 630)); p.closeSubpath()
    }, rgb(0x26502F))
    ctx.restoreGState()

    // 叶子右半：浅绿
    ctx.saveGState()
    ctx.addPath(leafRight); ctx.clip()
    ctx.setFillColor(rgb(0x64994A)); ctx.fill(CGRect(x: 512, y: 200, width: 212, height: 430))
    fill(ctx, path { p in
        p.move(to: P(512, 260)); p.addCurve(to: P(724, 360), control1: P(560, 340), control2: P(620, 330))
        p.addLine(to: P(724, 200)); p.addLine(to: P(512, 200)); p.closeSubpath()
    }, rgb(0x7DB35E))
    fill(ctx, path { p in
        p.move(to: P(512, 470)); p.addCurve(to: P(724, 500), control1: P(580, 520), control2: P(640, 470))
        p.addLine(to: P(724, 630)); p.addLine(to: P(512, 630)); p.closeSubpath()
    }, rgb(0x558A3F))
    ctx.restoreGState()

    // 中间叶脉留白
    ctx.setFillColor(CREAM); ctx.fill(CGRect(x: 503, y: 214, width: 18, height: 408))

    // 笔尖：左深右浅，通气孔 + 笔缝
    fill(ctx, nib, rgb(0x2D2E30))
    ctx.saveGState()
    ctx.clip(to: CGRect(x: 512, y: 600, width: 200, height: 300))
    fill(ctx, nib, rgb(0x46484B))
    ctx.restoreGState()
    ctx.setFillColor(CREAM)
    ctx.fillEllipse(in: CGRect(x: 496, y: 700, width: 32, height: 32))
    ctx.fill(CGRect(x: 508, y: 716, width: 8, height: 140))

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "./iconset"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let specs: [(String, CGFloat)] = [
    ("icon_16x16.png", 16), ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32), ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128), ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256), ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512), ("icon_512x512@2x.png", 1024)
]

for (name, px) in specs {
    let rep = drawIcon(size: px)
    guard let data = rep.representation(using: .png, properties: [:]) else { continue }
    try? data.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(name))
}

// 同时输出一张 1024 预览图
let big = drawIcon(size: 1024)
if let d = big.representation(using: .png, properties: [:]) {
    try? d.write(to: URL(fileURLWithPath: outDir).appendingPathComponent("preview-1024.png"))
}
print("icons written to \(outDir)")
