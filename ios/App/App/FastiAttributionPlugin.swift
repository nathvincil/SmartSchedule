import Capacitor
import AdServices

/// Bridges Apple's AdServices attribution token to the web layer, so a real Apple Search Ads
/// campaign/ad-group/keyword can be joined to activation and purchase events server-side.
///
/// Why this exists: every growth memo in performance/ flags the same gap — ad spend was never
/// tied to what a paid install actually did in the app. Apple's token is opaque and single-use
/// intent (it should be fetched once and exchanged server-side with Apple's Attribution API,
/// which returns the real campaign/adGroup/keyword ids); this plugin only exposes the token,
/// exchange happens in POST /api/attribution/apple.
@objc(FastiAttributionPlugin)
public class FastiAttributionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FastiAttributionPlugin"
    public let jsName = "FastiAttribution"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getAttributionToken", returnType: CAPPluginReturnPromise)
    ]

    @objc func getAttributionToken(_ call: CAPPluginCall) {
        // AAAttribution is iOS 14.3+; the deployment target is already above that, but guard
        // defensively since this call can throw on older or restricted environments.
        do {
            let token = try AAAttribution.attributionToken()
            call.resolve(["token": token])
        } catch {
            call.reject("attribution token unavailable", nil, error)
        }
    }
}
