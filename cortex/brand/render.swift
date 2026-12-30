// 把 SVG 畫成 PNG：render.swift <in.svg> <out.png> <邊長> [背景色 hex，省略＝透明]
import AppKit
let a = CommandLine.arguments
let size = Int(a[3])!
guard let img = NSImage(contentsOfFile: a[1]) else { fatalError("讀不到 \(a[1])") }
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let r = NSRect(x: 0, y: 0, width: size, height: size)
if a.count > 4 { NSColor.white.setFill(); r.fill() }
img.draw(in: r)
NSGraphicsContext.current?.flushGraphics()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2]))
