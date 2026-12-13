import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins

/// A crisp QR code image for `text`, drawn with Core Image so no web view or
/// network is needed (issue #341).
func qrCodeImage(for text: String, size: CGFloat = 240) -> NSImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "M"
    guard let code = filter.outputImage, code.extent.width > 0 else { return nil }
    let scale = (size / code.extent.width).rounded(.down)
    let scaled = code.transformed(by: CGAffineTransform(scaleX: max(scale, 1), y: max(scale, 1)))
    let representation = NSCIImageRep(ciImage: scaled)
    let image = NSImage(size: representation.size)
    image.addRepresentation(representation)
    return image
}
