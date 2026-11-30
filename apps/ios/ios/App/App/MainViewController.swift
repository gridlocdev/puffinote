import Capacitor
import UIKit

/// Capacitor's view controller with Puffinote's own file plugin and the web view's edge swipe for Back.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PuffinoteFilesPlugin())
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // A swipe from the left edge walks the page's history: it closes a sheet or leaves a note, as Back does.
        webView?.allowsBackForwardNavigationGestures = true
    }
}
