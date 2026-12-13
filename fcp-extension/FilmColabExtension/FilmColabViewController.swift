import AppKit
import SwiftUI

/// The principal class Final Cut Pro loads into the extension's floating window.
/// The Objective-C name matches `ProExtensionPrincipalViewControllerClass` in Info.plist.
@objc(FilmColabViewController)
final class FilmColabViewController: NSViewController {
    /// Made when the view loads, on the main thread: Final Cut creates this
    /// controller on an XPC queue, and the model's web views can't start there.
    private lazy var model = PanelModel()

    override func loadView() {
        view = NSHostingView(rootView: PanelView(model: model))
        view.frame = NSRect(x: 0, y: 0, width: 380, height: 560)
    }

    override func viewWillAppear() {
        super.viewWillAppear()
        model.reopened()
    }

    override func viewWillDisappear() {
        super.viewWillDisappear()
        model.closed()
    }
}
