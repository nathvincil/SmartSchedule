import Foundation
import UIKit
import Capacitor

@objc(ThemeIconBridgePlugin)
class ThemeIconBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ThemeIconBridgePlugin"
    let jsName = "ThemeIconBridge"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setIcon", returnType: CAPPluginReturnPromise),
    ]

    @objc func setIcon(_ call: CAPPluginCall) {
        let theme = call.getString("theme") ?? "default"
        guard theme.range(of: "^[A-Za-z0-9]+$", options: .regularExpression) != nil else {
            call.reject("Invalid theme icon")
            return
        }

        DispatchQueue.main.async {
            let application = UIApplication.shared
            let requestedName: String? = theme == "default" ? nil : "FastiThemeIcon_\(theme)"
            guard application.supportsAlternateIcons else {
                call.resolve(["theme": theme, "changed": false, "supported": false])
                return
            }
            guard application.alternateIconName != requestedName else {
                call.resolve(["theme": theme, "changed": false, "supported": true])
                return
            }
            application.setAlternateIconName(requestedName) { error in
                DispatchQueue.main.async {
                    if let error {
                        call.reject("Could not update the app icon", nil, error)
                    } else {
                        call.resolve(["theme": theme, "changed": true, "supported": true])
                    }
                }
            }
        }
    }
}
