// This indirection keeps native sync/telemetry from eagerly booting Firebase.
let ownerProvider: () => string = () => "anonymous";
export function registerUpgradeIntentOwner(provider: () => string) { ownerProvider = provider; }
export function upgradeIntentOwner() { return ownerProvider(); }
