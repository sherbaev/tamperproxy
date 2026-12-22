# Inspect HTTPS traffic from Android and iPhone: connect a device

[← Back to the README](../README.md)

Point the phone, emulator or simulator at tamper-proxy, then trust its certificate so HTTPS calls can be read.

## Steps for each device

| Device | Steps |
|---|---|
| **Android phone** | Wi-Fi → your network → Proxy *Manual* → the address (or start with `--adb`). Open `http://mitm.it` → Android → install the certificate. Your debug build's `network_security_config` must trust user certificates. |
| **Android emulator** | A "Google APIs" image + `./proxy.sh cert-emulator` (system certificate, every app trusts it). Proxy host `10.0.2.2`. |
| **iPhone / iPad** | Wi-Fi → (i) → Configure Proxy → *Manual* → the address. Open `http://mitm.it` in Safari → install the profile → **Settings → General → About → Certificate Trust Settings** → full trust. |
| **iOS Simulator** | `./proxy.sh cert-ios-sim` once, then start with `--system-proxy` (the Mac's proxy points here and is restored on Ctrl+C). |

The panel's **Device setup** button shows the same steps with your exact address. When you're
done, switch the device proxy off (`./proxy.sh clear-adb-proxy` for `--adb`).

> Apps must trust user-installed certificates (debug builds) and must not pin certificates.
> That's true for every proxy, Charles included.

## Android: trust the certificate in debug builds

Since Android 7, apps ignore certificates installed by the user unless they opt in. Add this to the app you are testing:

```xml
<!-- res/xml/network_security_config.xml -->
<network-security-config>
  <debug-overrides>
    <trust-anchors>
      <certificates src="user" />
      <certificates src="system" />
    </trust-anchors>
  </debug-overrides>
</network-security-config>
```

```xml
<!-- AndroidManifest.xml -->
<application android:networkSecurityConfig="@xml/network_security_config" ...>
```

`debug-overrides` only applies to debuggable builds, so your release build is not affected.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No traffic | Check the device proxy address. On a VPN your computer may have two IPs: `TAMPER_PROXY_HOST=<wifi ip> ./proxy.sh` |
| HTTPS errors in the app | Certificate not installed or not trusted (iOS: Certificate Trust Settings), a release build, or certificate pinning |
| A host is missing from Traffic | Excluded in Settings → SSL proxying, or blocked |
| A mock answers 502 "mock file missing" | Wrong `local_file` path (relative paths start from the profile folder) |
| Breakpoint never pops up | The rule is off, its regex doesn't match, or a Map Local rule above answers first |
| A host fails over HTTP/2 | `TAMPER_MITM_OPTS="--set http2=false" ./proxy.sh` |
| "Address already in use" | Another copy is running, or use `--port` / `--panel-port` |
| "The proxy was restarted" banner | The tab is from a previous run: click **Reload** |
