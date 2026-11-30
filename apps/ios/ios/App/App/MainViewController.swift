import Capacitor
import ObjectiveC
import UIKit
import WebKit

/// Capacitor's view controller with Puffinote's own file plugin, the web view's edge swipe for Back, and no form
/// accessory bar over the keyboard.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PuffinoteFilesPlugin())
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // A swipe from the left edge walks the page's history: it closes a sheet or leaves a note, as Back does.
        webView?.allowsBackForwardNavigationGestures = true
        // The app's keyboard bar has its own ✓, so WebKit's ^ ∨ ✓ bar would only stack a second bar over the keys.
        if let webView { hideFormAccessoryBar(in: webView) }
    }
}

/// Gives the web view's content view a subclass whose `inputAccessoryView` is nil, so the keyboard comes up bare.
private func hideFormAccessoryBar(in webView: WKWebView) {
    guard
        let content = webView.scrollView.subviews.first(where: {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }),
        let base = object_getClass(content)
    else { return }
    let name = "\(NSStringFromClass(base))_PuffinoteNoAccessory"
    if let existing = NSClassFromString(name) {
        object_setClass(content, existing)
        return
    }
    let selector = #selector(getter: UIResponder.inputAccessoryView)
    guard
        let subclass = objc_allocateClassPair(base, name, 0),
        let method = class_getInstanceMethod(UIResponder.self, selector)
    else { return }
    let none: @convention(block) (AnyObject) -> UIView? = { _ in nil }
    class_addMethod(subclass, selector, imp_implementationWithBlock(none), method_getTypeEncoding(method))
    objc_registerClassPair(subclass)
    object_setClass(content, subclass)
}
