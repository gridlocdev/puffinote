import Capacitor
import ObjectiveC
import UIKit
import WebKit

/// Capacitor's view controller with Puffinote's own file plugin, the web view's edge swipe for Back, no form
/// accessory bar over the keyboard, the keyboard trackpad moving the note's caret, and on iPad the keyboard bar's
/// buttons in the shortcut bar.
class MainViewController: CAPBridgeViewController {
    private var shortcutBar: ShortcutBar?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PuffinoteFilesPlugin())
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // A swipe from the left edge walks the page's history: it closes a sheet or leaves a note, as Back does.
        webView?.allowsBackForwardNavigationGestures = true
        // The app's keyboard bar has its own ✓, so WebKit's ^ ∨ ✓ bar would only stack a second bar over the keys.
        if let webView { adaptContentView(of: webView) }
        // On iPad the keys have iOS's own shortcut bar, which follows each half of a split keyboard. The page draws
        // no keyboard bar there (apps/ios/src/main.ts), so these buttons take its place.
        if UIDevice.current.userInterfaceIdiom == .pad, let webView { shortcutBar = ShortcutBar(webView: webView) }
    }
}

/// The keyboard bar's buttons in the iPad shortcut bar: Aa, Checklist, Table and Picture over the left of the keys
/// and ✓ over the right. Each runs a command from the page's catalog, as the menu bar does in the desktop app.
private final class ShortcutBar: NSObject {
    private weak var webView: WKWebView?
    private var leading: UIBarButtonItemGroup!
    private var trailing: UIBarButtonItemGroup!

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        leading = UIBarButtonItemGroup(
            barButtonItems: [
                button("textformat", "Format", "shell.formatSheet"),
                button("checklist", "Checklist", "format.task"),
                button("tablecells", "Table", "insert.table"),
                button("paperclip", "Picture", "insert.picture"),
            ],
            representativeItem: nil)
        trailing = UIBarButtonItemGroup(
            barButtonItems: [button("checkmark", "Hide Keyboard", "shell.hideKeyboard")], representativeItem: nil)
        // WebKit sets its own form buttons in the bar when the note takes the keyboard, so ours go back in each time
        // the keyboard comes up or changes shape (docked, split, floating).
        let center = NotificationCenter.default
        for name in [
            UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification,
            UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
        ] {
            center.addObserver(self, selector: #selector(apply), name: name, object: nil)
        }
        apply()
    }

    @objc private func apply() {
        guard let item = webView?.inputAssistantItem else { return }
        if item.leadingBarButtonGroups != [leading] { item.leadingBarButtonGroups = [leading] }
        if item.trailingBarButtonGroups != [trailing] { item.trailingBarButtonGroups = [trailing] }
    }

    private func button(_ symbol: String, _ label: String, _ command: String) -> UIBarButtonItem {
        let item = UIBarButtonItem(
            image: UIImage(systemName: symbol),
            primaryAction: UIAction { [weak self] _ in self?.run(command) })
        item.accessibilityLabel = label
        return item
    }

    /// The page hears it as a menu command (`onCommand` in apps/ios/src/main.ts).
    private func run(_ command: String) {
        webView?.evaluateJavaScript(
            "dispatchEvent(new CustomEvent('puffinote-command', { detail: '\(command)' }))")
    }
}

/// Gives the web view's content view a subclass whose `inputAccessoryView` is nil, so the keyboard comes up bare,
/// and which passes the keyboard trackpad's floating cursor to the page.
private func adaptContentView(of webView: WKWebView) {
    guard
        let content = webView.scrollView.subviews.first(where: {
            String(describing: type(of: $0)).hasPrefix("WKContent")
        }),
        let base = object_getClass(content)
    else { return }
    let name = "\(NSStringFromClass(base))_Puffinote"
    if let existing = NSClassFromString(name) {
        object_setClass(content, existing)
        return
    }
    guard let subclass = objc_allocateClassPair(base, name, 0) else { return }
    let accessory = #selector(getter: UIResponder.inputAccessoryView)
    if let method = class_getInstanceMethod(UIResponder.self, accessory) {
        let none: @convention(block) (AnyObject) -> UIView? = { _ in nil }
        class_addMethod(subclass, accessory, imp_implementationWithBlock(none), method_getTypeEncoding(method))
    }
    addKeyboardTrackpad(to: subclass, base: base)
    objc_registerClassPair(subclass)
    object_setClass(content, subclass)
}

/// Holding the space bar turns the keyboard into a trackpad, which moves the caret to a point in the web view, and a
/// second finger stretches the selection to it. The note's text isn't in the hidden input WebKit edits, so each point
/// goes to the page first: the note's editor puts its caret there (keyboardTrackpad.ts in the web client) and
/// cancels the event, and any other field gets WebKit's own handling.
private func addKeyboardTrackpad(to subclass: AnyClass, base: AnyClass) {
    typealias Done = @convention(block) () -> Void
    typealias Stretched = @convention(block) (Bool) -> Void
    typealias StayingIMP = @convention(c) (AnyObject, Selector, CGPoint, Bool, Done) -> Void
    typealias ExtentIMP = @convention(c) (AnyObject, Selector, CGPoint, Int, Stretched) -> Void

    let staying = NSSelectorFromString("_selectPositionAtPoint:stayingWithinFocusedElement:completionHandler:")
    if let method = class_getInstanceMethod(base, staying) {
        let parent = unsafeBitCast(method_getImplementation(method), to: StayingIMP.self)
        let block: @convention(block) (AnyObject, CGPoint, Bool, @escaping Done) -> Void = { view, point, stay, done in
            sendTrackpad(from: view, phase: "caret", point: point) { taken in
                if taken { done() } else { parent(view, staying, point, stay, done) }
            }
        }
        class_addMethod(subclass, staying, imp_implementationWithBlock(block), method_getTypeEncoding(method))
    }
    let extent = NSSelectorFromString("updateSelectionWithExtentPoint:withBoundary:completionHandler:")
    if let method = class_getInstanceMethod(base, extent) {
        let parent = unsafeBitCast(method_getImplementation(method), to: ExtentIMP.self)
        let block: @convention(block) (AnyObject, CGPoint, Int, @escaping Stretched) -> Void = { view, point, boundary, done in
            sendTrackpad(from: view, phase: "extend", point: point) { taken in
                if taken { done(true) } else { parent(view, extent, point, boundary, done) }
            }
        }
        class_addMethod(subclass, extent, imp_implementationWithBlock(block), method_getTypeEncoding(method))
    }
}

/// Dispatches a `keyboardtrackpad` event on the page's focused element and reports whether the page took the point.
private func sendTrackpad(from view: AnyObject, phase: String, point: CGPoint, then: @escaping (Bool) -> Void) {
    guard let content = view as? UIView else { return then(false) }
    var next = content.superview
    while let v = next, !(v is WKWebView) { next = v.superview }
    guard let webView = next as? WKWebView else { return then(false) }
    let p = content.convert(point, to: webView)
    webView.evaluateJavaScript(
        "document.activeElement?.dispatchEvent(new CustomEvent('keyboardtrackpad', { cancelable: true, "
            + "detail: { phase: '\(phase)', x: \(Double(p.x)), y: \(Double(p.y)) } })) === false"
    ) { result, _ in then(result as? Bool == true) }
}
