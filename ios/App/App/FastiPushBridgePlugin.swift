import Capacitor
import FirebaseMessaging

@objc(FastiPushBridgePlugin)
public class FastiPushBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FastiPushBridgePlugin"
    public let jsName = "FastiPushBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getFcmToken", returnType: CAPPluginReturnPromise)
    ]

    @objc func getFcmToken(_ call: CAPPluginCall) {
        Messaging.messaging().token { token, error in
            DispatchQueue.main.async {
                guard let token, !token.isEmpty else {
                    call.reject(error?.localizedDescription ?? "FCM token is not available yet")
                    return
                }
                call.resolve(["token": token])
            }
        }
    }
}

