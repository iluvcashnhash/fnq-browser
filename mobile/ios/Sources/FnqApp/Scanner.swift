import FnqKit
import SwiftUI
#if os(iOS)
@preconcurrency import AVFoundation
#endif

/// Reads the code from the computer's screen. The camera is asked for only here, after somebody has pressed "scan".
@MainActor struct ScanSheet: View {
    let hub: Hub
    enum Eye { case asks, looks, denied, none }
    @State private var eye = Eye.asks
    /// Another code was in the picture.
    @State private var other = false
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: words("scanTitle")) {
            VStack(spacing: 18) {
                switch eye {
                case .asks: ProgressView().frame(maxHeight: .infinity)
                case .looks:
                    #if os(iOS)
                    Finder { take($0) }
                        .clipShape(RoundedRectangle(cornerRadius: 30))
                        .overlay { Corners().stroke(Color.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).padding(18) }
                        .accessibilityElement().accessibilityLabel(words("scanPicture")).accessibilityIdentifier("finder")
                    #endif
                    Text(words(other ? "scanOther" : "scanHow")).foregroundStyle(other ? Color.ink : .soft).multilineTextAlignment(.center)
                case .denied:
                    Empty(text: words("cameraDenied"))
                    Button(words("phoneSettings")) { hub.openSettings() }.buttonStyle(Wide(main: true))
                case .none: Empty(text: words("cameraNone")).accessibilityIdentifier("no-camera")
                }
            }.frame(maxWidth: .infinity).padding(.horizontal, 20).padding(.vertical, 12)
        }
        .task { eye = await ask() }
    }
    private func ask() async -> Eye {
        #if os(iOS)
        guard AVCaptureDevice.default(for: .video) != nil else { return .none }
        return await AVCaptureDevice.requestAccess(for: .video) ? .looks : .denied
        #else
        return .none
        #endif
    }
    private func take(_ text: String) {
        guard let code = PairingCode.read(text) else { other = true; return }
        hub.sheet = nil
        Task { await hub.exchange.pair(code) }
    }
}

#if os(iOS)
/// The camera's picture, and the texts of QR codes in it. The picture goes to the screen and nowhere else.
@MainActor struct Finder: UIViewRepresentable {
    let found: (String) -> Void
    func makeUIView(context: Context) -> Lens { Lens(found) }
    func updateUIView(_ view: Lens, context: Context) {}
    static func dismantleUIView(_ view: Lens, coordinator: ()) { view.end() }

    final class Lens: UIView, @preconcurrency AVCaptureMetadataOutputObjectsDelegate {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        private var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        private let session = AVCaptureSession()
        /// Starting and stopping the camera takes a while.
        private let queue = DispatchQueue(label: "browser.fnq.camera")
        private let found: (String) -> Void
        private var last = ""

        init(_ found: @escaping (String) -> Void) {
            self.found = found
            super.init(frame: .zero)
            backgroundColor = .black
            preview.session = session
            preview.videoGravity = .resizeAspectFill
            let output = AVCaptureMetadataOutput()
            guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input), session.canAddOutput(output) else { return }
            session.addInput(input)
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            queue.async { [session] in session.startRunning() }
        }
        required init?(coder: NSCoder) { fatalError("made in code only") }
        override func layoutSubviews() {
            super.layoutSubviews()
            let angle: CGFloat = switch window?.windowScene?.interfaceOrientation { case .landscapeRight: 0; case .landscapeLeft: 180; case .portraitUpsideDown: 270; default: 90 }
            if let to = preview.connection, to.isVideoRotationAngleSupported(angle) { to.videoRotationAngle = angle }
        }
        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            // The same code comes many times a second.
            guard let text = objects.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first, text != last else { return }
            last = text
            if PairingCode.read(text) != nil { end() }
            found(text)
        }
        func end() { queue.async { [session] in if session.isRunning { session.stopRunning() } } }
    }
}
#endif
