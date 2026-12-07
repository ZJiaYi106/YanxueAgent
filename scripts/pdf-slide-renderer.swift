import Foundation
import PDFKit
import AppKit

// 高速并行 PDF 页面光栅化工具（Apple PDFKit + 并发渲染）
// 用法：scripts/pdf-slide-renderer <input.pdf> <outputDir> [maxWidthPx]

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: pdf-slide-renderer <input.pdf> <outputDir> [maxWidthPx]\n", stderr)
    exit(1)
}

let pdfPath = args[1]
let outputDir = args[2]
let maxWidthPx: CGFloat = args.count >= 4 ? CGFloat(Double(args[3]) ?? 1440.0) : 1440.0

let fileURL = URL(fileURLWithPath: pdfPath)
guard let doc = PDFDocument(url: fileURL) else {
    fputs("Failed to load PDF: \(pdfPath)\n", stderr)
    exit(1)
}

let fm = FileManager.default
try? fm.createDirectory(atPath: outputDir, withIntermediateDirectories: true, attributes: nil)

let pageCount = doc.pageCount
if pageCount == 0 {
    print("{\"pageCount\":0,\"width\":0,\"height\":0,\"orientation\":\"landscape\",\"pages\":[]}")
    exit(0)
}

// 获取首页尺寸用于确定主画幅比例
let firstBounds = doc.page(at: 0)?.bounds(for: .mediaBox) ?? CGRect(x: 0, y: 0, width: 842, height: 473)
let isLandscape = firstBounds.width >= firstBounds.height

let lock = NSLock()
var renderedPages: [Int: [String: Any]] = [:]

DispatchQueue.concurrentPerform(iterations: pageCount) { idx in
    autoreleasepool {
        // 为并发安全在每线程重新读取同一 PDF（macOS PDFKit 跨线程共享 PDFDocument 偶尔不稳定）
        guard let threadDoc = PDFDocument(url: fileURL),
              let page = threadDoc.page(at: idx) else { return }
        let rect = page.bounds(for: .mediaBox)
        let targetW = min(maxWidthPx, max(960.0, rect.width * 1.8))
        let scale = targetW / max(1.0, rect.width)
        let targetH = rect.height * scale

        let pixelW = Int(round(targetW))
        let pixelH = Int(round(targetH))

        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: pixelW,
            pixelsHigh: pixelH,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else { return }

        rep.size = NSSize(width: targetW, height: targetH)
        NSGraphicsContext.saveGraphicsState()
        if let ctx = NSGraphicsContext(bitmapImageRep: rep) {
            NSGraphicsContext.current = ctx
            ctx.imageInterpolation = .high
            NSColor.white.setFill()
            NSRect(x: 0, y: 0, width: targetW, height: targetH).fill()
            let cgCtx = ctx.cgContext
            cgCtx.scaleBy(x: scale, y: scale)
            cgCtx.translateBy(x: -rect.origin.x, y: -rect.origin.y)
            page.draw(with: .mediaBox, to: cgCtx)
        }
        NSGraphicsContext.restoreGraphicsState()

        if let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.86]) {
            let fileName = String(format: "page-%02d.jpg", idx + 1)
            let outPath = (outputDir as NSString).appendingPathComponent(fileName)
            try? jpegData.write(to: URL(fileURLWithPath: outPath))
            lock.lock()
            renderedPages[idx + 1] = [
                "index": idx + 1,
                "fileName": fileName,
                "width": pixelW,
                "height": pixelH,
            ]
            lock.unlock()
        }
    }
}

let orderedPages = (1...pageCount).compactMap { renderedPages[$0] }
let manifest: [String: Any] = [
    "pageCount": orderedPages.count,
    "width": round(firstBounds.width * 10) / 10,
    "height": round(firstBounds.height * 10) / 10,
    "aspectRatio": round((firstBounds.width / max(1.0, firstBounds.height)) * 1000) / 1000,
    "orientation": isLandscape ? "landscape" : "portrait",
    "pages": orderedPages,
]

if let jsonData = try? JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted]) {
    let manifestPath = (outputDir as NSString).appendingPathComponent("manifest.json")
    try? jsonData.write(to: URL(fileURLWithPath: manifestPath))
    if let jsonStr = String(data: jsonData, encoding: .utf8) {
        print(jsonStr)
    }
}
