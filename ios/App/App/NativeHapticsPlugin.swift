import UIKit
import Capacitor

@objc(NativeHapticsPlugin)
public class NativeHapticsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeHapticsPlugin"
    public let jsName = "NativeHaptics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "trigger", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openExternalUrl", returnType: CAPPluginReturnPromise),
    ]

    @objc func getCapabilities(_ call: CAPPluginCall) {
        call.resolve([
            "hasVibrator": true,
            "hasAmplitude": true,
            "supportsPredefined": true,
            "androidSdk": 0,
            "manufacturer": "Apple",
            "model": UIDevice.current.model,
        ])
    }

    @objc func trigger(_ call: CAPPluginCall) {
        let type = call.getString("type") ?? "light"
        let rawIntensity = call.getFloat("intensity") ?? 0.72
        let clampedIntensity = CGFloat(max(0.2, min(1.0, rawIntensity)))

        DispatchQueue.main.async {
            switch type {
            case "selection", "nav":
                let gen = UISelectionFeedbackGenerator()
                gen.prepare()
                gen.selectionChanged()
            case "detent":
                if #available(iOS 13.0, *) {
                    let gen = UIImpactFeedbackGenerator(style: .rigid)
                    gen.prepare()
                    gen.impactOccurred(intensity: clampedIntensity)
                } else {
                    let gen = UIImpactFeedbackGenerator(style: .light)
                    gen.prepare()
                    gen.impactOccurred()
                }
            case "medium":
                let gen = UIImpactFeedbackGenerator(style: .medium)
                gen.prepare()
                if #available(iOS 13.0, *) {
                    gen.impactOccurred(intensity: clampedIntensity)
                } else {
                    gen.impactOccurred()
                }
            case "heavy":
                let gen = UIImpactFeedbackGenerator(style: .heavy)
                gen.prepare()
                if #available(iOS 13.0, *) {
                    gen.impactOccurred(intensity: clampedIntensity)
                } else {
                    gen.impactOccurred()
                }
            case "success":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.success)
            case "warning":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.warning)
            case "error":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.error)
            default:
                let gen = UIImpactFeedbackGenerator(style: .light)
                gen.prepare()
                if #available(iOS 13.0, *) {
                    gen.impactOccurred(intensity: clampedIntensity)
                } else {
                    gen.impactOccurred()
                }
            }
            call.resolve(["ok": true])
        }
    }

    @objc func openExternalUrl(_ call: CAPPluginCall) {
        // 仅放行带主机名的 http/https 外链：既挡住 javascript: / file: / tel: 等危险协议，
        // 也拦住 "https://" 这类无主机名空壳 URL，避免 WebView 白屏或无效跳转。
        guard let rawUrl = call.getString("url")?.trimmingCharacters(in: .whitespacesAndNewlines),
              let url = URL(string: rawUrl),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              let host = url.host,
              !host.isEmpty else {
            call.reject("Invalid external URL")
            return
        }

        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened {
                    call.resolve(["opened": true])
                } else {
                    call.reject("Unable to open external URL")
                }
            }
        }
    }
}

class SesameBridgeViewController: CAPBridgeViewController, UIGestureRecognizerDelegate {
    private var edgeSwipeGesture: UIScreenEdgePanGestureRecognizer?

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeHapticsPlugin())
    }

    override open func viewDidLoad() {
        super.viewDidLoad()
        self.webView?.scrollView.showsVerticalScrollIndicator = false
        self.webView?.scrollView.showsHorizontalScrollIndicator = false
        installEdgeSwipeBackGesture()
    }

    private func installEdgeSwipeBackGesture() {
        guard edgeSwipeGesture == nil, let targetView = self.webView ?? self.view else { return }
        let edgePan = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleLeftEdgePan(_:)))
        edgePan.edges = .left
        edgePan.delegate = self
        edgePan.cancelsTouchesInView = false
        targetView.addGestureRecognizer(edgePan)
        // 让 WebView 内置滚动容器在左边缘右滑时让位给边缘返回识别器，防止滑到一半被 UIScrollView cancel 弹回
        if let scrollPan = self.webView?.scrollView.panGestureRecognizer {
            scrollPan.require(toFail: edgePan)
        }
        self.edgeSwipeGesture = edgePan
    }

    @objc private func handleLeftEdgePan(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard let targetView = gesture.view else { return }
        let translation = gesture.translation(in: targetView)
        let velocity = gesture.velocity(in: targetView)
        let dx = max(0, Double(translation.x))
        let vx = Double(velocity.x)

        switch gesture.state {
        case .began:
            bridge?.eval(js: "window.__iosNativeEdgeSwipe?.onStart?.()")
        case .changed:
            bridge?.eval(js: "window.__iosNativeEdgeSwipe?.onMove?.(\(Int(dx)))")
        case .ended:
            bridge?.eval(js: "window.__iosNativeEdgeSwipe?.onEnd?.(\(Int(dx)), \(Int(vx)), false)")
        case .cancelled, .failed:
            bridge?.eval(js: "window.__iosNativeEdgeSwipe?.onEnd?.(\(Int(dx)), \(Int(vx)), true)")
        default:
            break
        }
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let pan = gestureRecognizer as? UIScreenEdgePanGestureRecognizer,
              let view = pan.view else { return true }
        let v = pan.velocity(in: view)
        // 仅当明显向右滑时接管，避免影响边缘上下滚动
        return v.x > 0 && abs(v.x) >= abs(v.y) * 0.8
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        return false
    }
}
