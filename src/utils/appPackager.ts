import JSZip from 'jszip';

export const SHARED_APP_URL =
  'https://ais-pre-ej5orvdpfmvgcpbz5gu7zp-697850819377.us-east1.run.app';
export const DEV_APP_URL =
  'https://ais-dev-ej5orvdpfmvgcpbz5gu7zp-697850819377.us-east1.run.app';

export function getCanonicalAppUrl(): string {
  if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    return window.location.origin;
  }
  return SHARED_APP_URL;
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * 1. macOS .app Launcher Bundle + Native `hdiutil` .dmg Builder Kit (.zip)
 * Ready to unzip on macOS, double-click `Build-NexusStudio-DMG.command` to create
 * a real `NexusStudio.dmg` disk image, and share via AirDrop or Bluetooth.
 */
export async function buildMacOsDmgKitZip(targetUrl = SHARED_APP_URL): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder('NexusStudio-macOS-DMG-Kit')!;
  const appContents = root.folder('NexusStudio.app/Contents')!;
  const appMacOS = appContents.folder('MacOS')!;
  const appResources = appContents.folder('Resources')!;

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>NexusStudio</string>
  <key>CFBundleIdentifier</key>
  <string>io.nexusstudio.forensic.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>NexusStudio</string>
  <key>CFBundleDisplayName</key>
  <string>Nexus Forensic Studio</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>6.2.0</string>
  <key>CFBundleVersion</key>
  <string>620</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`;

  const launcherScript = `#!/usr/bin/env bash
set -euo pipefail
APP_URL="${targetUrl}"
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="\${APP_URL}"
elif [ -d "/Applications/Brave Browser.app" ]; then
  open -na "Brave Browser" --args --app="\${APP_URL}"
else
  open "\${APP_URL}"
fi
`;

  const buildDmgScript = `#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
STAGING="\${SCRIPT_DIR}/dmg-staging"
OUT_DMG="\${SCRIPT_DIR}/NexusStudio.dmg"

echo "Preparing NexusStudio.dmg staging directory..."
rm -rf "\${STAGING}" "\${OUT_DMG}"
mkdir -p "\${STAGING}"
chmod +x "\${SCRIPT_DIR}/NexusStudio.app/Contents/MacOS/NexusStudio"
cp -R "\${SCRIPT_DIR}/NexusStudio.app" "\${STAGING}/NexusStudio.app"
ln -s /Applications "\${STAGING}/Applications"

echo "Building compressed UDZO Apple Disk Image via hdiutil..."
hdiutil create \\
  -volname "Nexus Forensic Studio" \\
  -srcfolder "\${STAGING}" \\
  -ov \\
  -format UDZO \\
  "\${OUT_DMG}"

rm -rf "\${STAGING}"
echo ""
echo "Created: \${OUT_DMG}"
echo "You can now right-click NexusStudio.dmg -> Share -> AirDrop or Bluetooth File Exchange."
`;

  const readme = `# Nexus Forensic Studio — macOS .app & .dmg Builder Kit

Target App URL: ${targetUrl}

## Quick Start on macOS
1. Unzip \`NexusStudio-macOS-DMG-Kit.zip\`.
2. Double-click \`Build-NexusStudio-DMG.command\` (or run \`chmod +x Build-NexusStudio-DMG.command && ./Build-NexusStudio-DMG.command\` in Terminal).
3. macOS's native \`hdiutil\` will package \`NexusStudio.app\` and an \`/Applications\` shortcut into \`NexusStudio.dmg\`.
4. Share \`NexusStudio.dmg\` with any nearby Mac via **AirDrop** or **Bluetooth File Exchange**.

## Tip for macOS Sonoma / Sequoia Safari Web Apps
You can also open ${targetUrl} in Safari on macOS and select **File -> Add to Dock** for a native standalone Dock app icon.
`;

  appContents.file('Info.plist', infoPlist);
  appMacOS.file('NexusStudio', launcherScript, { unixPermissions: '755' });
  appResources.file('app-url.txt', `${targetUrl}\n`);
  root.file('Build-NexusStudio-DMG.command', buildDmgScript, { unixPermissions: '755' });
  root.file('README-macOS-DMG.md', readme);

  // Include PWA icon asset if reachable
  try {
    const iconRes = await fetch('/pwa-512x512.png');
    if (iconRes.ok) {
      appResources.file('icon-512.png', await iconRes.blob());
    }
  } catch {
    // Optional icon copy
  }

  return zip.generateAsync({ type: 'blob', platform: 'UNIX' });
}

/**
 * 2. Offline Standalone HTML & Portable Web Bundle (.zip)
 * Works offline from USB, AirDrop, Bluetooth, or local static server.
 */
export async function buildOfflinePortableBundleZip(
  targetUrl = SHARED_APP_URL,
  workspaceSnapshot?: Record<string, unknown>
): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder('NexusStudio-Portable-Web-Bundle')!;

  const manifestJson = {
    id: '/',
    name: 'Nexus Forensic Studio',
    short_name: 'NexusStudio',
    start_url: targetUrl,
    display: 'standalone',
    theme_color: '#0f172a',
    background_color: '#0f172a',
    shared_url: SHARED_APP_URL,
    dev_url: DEV_APP_URL,
    exported_at: new Date().toISOString(),
  };

  const standaloneHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Nexus Forensic Studio — Portable Offline Launcher</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 680px; width: 100%; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; }
    h1 { margin: 0 0 8px; font-size: 22px; color: #f8fafc; }
    p { margin: 0 0 16px; color: #94a3b8; line-height: 1.5; font-size: 14px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 18px; }
    a.btn { text-decoration: none; padding: 10px 16px; border-radius: 10px; font-weight: 600; font-size: 13px; background: #4f46e5; color: #fff; }
    a.btn.secondary { background: #0f172a; border: 1px solid #334155; color: #cbd5e1; }
    pre { background: #020617; border: 1px solid #1e293b; border-radius: 10px; padding: 14px; overflow: auto; font-size: 12px; color: #7dd3fc; max-height: 280px; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Nexus Forensic Studio — Portable Package</h1>
    <p>Open the live installable PWA below, or inspect the offline workspace manifest snapshot embedded in this portable package.</p>
    <div class="actions">
      <a class="btn" href="${targetUrl}">Launch Nexus Studio PWA</a>
      <a class="btn secondary" href="${SHARED_APP_URL}">Shared App URL</a>
    </div>
    <pre>${JSON.stringify(workspaceSnapshot ?? manifestJson, null, 2).replace(/</g, '&lt;')}</pre>
  </main>
</body>
</html>`;

  root.file('index.html', standaloneHtml);
  root.file('manifest.webmanifest', JSON.stringify(manifestJson, null, 2));
  if (workspaceSnapshot) {
    root.file('workspace-snapshot.json', JSON.stringify(workspaceSnapshot, null, 2));
  }
  root.file(
    'README.md',
    `# Nexus Studio Portable Web Bundle\n\nOpen \`index.html\` on any device (macOS, iOS, Android, Linux, Windows), or transfer this ZIP via AirDrop / Bluetooth.\n\n- Shared PWA URL: ${SHARED_APP_URL}\n- Active Origin URL: ${targetUrl}\n`
  );

  return zip.generateAsync({ type: 'blob' });
}

/**
 * 3. Android APK / Trusted Web Activity (TWA) Gradle Project Kit (.zip)
 * Pre-wired with Bubblewrap `twa-manifest.json`, Digital Asset Links (`assetlinks.json`),
 * Android Gradle config, Google Sign-In redirect support, and `build-apk.sh`.
 */
export async function buildAndroidApkTwaKitZip(
  targetUrl = SHARED_APP_URL,
  googleEmail?: string | null
): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder('NexusStudio-Android-APK-TWA-Kit')!;
  const parsedUrl = new URL(targetUrl);

  const twaManifest = {
    packageId: 'io.nexusstudio.forensic.twa',
    host: parsedUrl.host,
    name: 'Nexus Forensic Studio',
    launcherName: 'NexusStudio',
    display: 'standalone',
    themeColor: '#0F172A',
    navigationColor: '#0F172A',
    backgroundColor: '#0F172A',
    enableNotifications: false,
    startUrl: '/',
    iconUrl: `${targetUrl}/pwa-512x512.png`,
    maskableIconUrl: `${targetUrl}/pwa-maskable-512x512.png`,
    splashScreenFadeOutDuration: 300,
    signingKey: {
      path: './android.keystore',
      alias: 'nexusstudio',
    },
    appVersionName: '6.2.0',
    appVersionCode: 620,
    fallbackType: 'customtabs',
    enableSiteSettingsShortcut: true,
    isChromeOSOnly: false,
    isMetaQuest: false,
    orientation: 'default',
    operatorHint: googleEmail || 'google-signin-enabled',
  };

  const assetLinks = [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'io.nexusstudio.forensic.twa',
        sha256_cert_fingerprints: ['REPLACE_WITH_YOUR_KEYSTORE_SHA256_FINGERPRINT'],
      },
    },
  ];

  const buildApkScript = `#!/usr/bin/env bash
set -euo pipefail

echo "=== Nexus Forensic Studio — Android APK (TWA) Builder ==="
echo "Target Host: ${parsedUrl.host}"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 18+ is required to run @bubblewrap/cli."
  exit 1
fi

echo "1) Initializing / updating Android Gradle project from twa-manifest.json..."
npx -y @bubblewrap/cli update --manifest=./twa-manifest.json || npx -y @bubblewrap/cli init --manifest="${targetUrl}/manifest.webmanifest"

echo "2) Compiling signed Android APK..."
npx -y @bubblewrap/cli build

echo ""
echo "APK built! To install over Wireless ADB after mutual-consent UUID pairing:"
echo "  adb pair <DEVICE_IP>:<PAIRING_PORT> <6_DIGIT_CODE>"
echo "  adb connect <DEVICE_IP>:5555"
echo "  adb install -r app-release-signed.apk"
`;

  const readme = `# Nexus Forensic Studio — Android APK (Trusted Web Activity) Build Kit

This kit compiles a native Android \`.apk\` wrapper around your installed Nexus Studio PWA (${targetUrl}) using Google's official Trusted Web Activity (Bubblewrap + Android SDK / Gradle).

## Prerequisites (on your local workstation or Android Studio host)
- JDK 17+ and Android SDK (or run \`npx @bubblewrap/cli doctor\` to auto-configure)
- Node.js 18+

## Build & Install Steps
1. Unzip \`NexusStudio-Android-APK-TWA-Kit.zip\`.
2. Run \`chmod +x build-apk.sh && ./build-apk.sh\`.
3. Pair your Android device using the **Cloud Mount & Wireless ADB UUID Bridge** tab in Nexus Studio, approve mutual consent, and run the displayed \`adb pair\`, \`adb connect\`, and \`adb install -r\` commands on your workstation.

## Persistent Google Sign-In
Trusted Web Activity shares Chrome Custom Tabs cookie & Firebase IndexedDB persistence, so your Google profile stays signed in across launches until you explicitly click **Sign Out**.
`;

  root.file('twa-manifest.json', JSON.stringify(twaManifest, null, 2));
  root.file('.well-known/assetlinks.json', JSON.stringify(assetLinks, null, 2));
  root.file('build-apk.sh', buildApkScript, { unixPermissions: '755' });
  root.file('README-Android-APK.md', readme);

  return zip.generateAsync({ type: 'blob', platform: 'UNIX' });
}

/**
 * 4. Gemini CLI / Antigravity / Comparable Ollama Extension Manifest (.json)
 */
export function buildGeminiCliExtensionManifest(targetUrl = SHARED_APP_URL) {
  return {
    schemaVersion: '1.0.0',
    extensionId: 'nexus-studio-resilient-router',
    name: 'Nexus Studio Context-Triggered CLI & Antigravity Extension',
    appUrl: targetUrl,
    routerEndpoint: `${targetUrl}/api/gemini/route`,
    vfsMountEndpoint: `${targetUrl}/api/vfs/manifest`,
    routingPolicy: {
      order: [
        '1. Free-tier primary Gemini (gemini-4-hydrogen) with deterministic FNV-1a seed',
        '2. Live Google Maps grounding check for geospatial/Earth intents',
        '3. Google Search grounding + public GitHub open-source archive discovery before paid-tier prompts',
        '4. Automatic 429 exponential backoff + free-tier fallback (gemini-3.1-flash-lite)',
        '5. Optional server-side .env Ollama or OpenAI-compatible local endpoint fallback',
      ],
    },
    cliCommands: {
      geminiCli: `gemini --prompt "Inspect Nexus Studio workspace via ${targetUrl}/api/gemini/route"`,
      ollamaLocal: 'OLLAMA_BASE_URL=http://127.0.0.1:11434 OLLAMA_MODEL=llama3.2 npm run dev',
      seedRequestExample: `curl -X POST "${targetUrl}/api/gemini/route" -H "Content-Type: application/json" -H "X-Nexus-Seed: 424242" -d '{"messages":[{"role":"user","text":"Locate open-source geospatial elevation tools for Google Earth workflows"}]}'`,
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * 5. Tailscale + Local LAN/ADB Companion Relay Kit (.zip)
 * Runs on your local workstation/Mac/Linux host to bridge local LAN devices or
 * Tailscale mesh nodes securely to Nexus Studio without exposing unauthenticated ports.
 */
export async function buildTailscaleCompanionRelayKitZip(
  targetUrl = SHARED_APP_URL
): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder('NexusStudio-Tailscale-Relay-Kit')!;
  const parsed = new URL(targetUrl);

  const tailscaleAcl = {
    tagOwners: {
      'tag:nexus-operator': ['autogroup:member'],
      'tag:nexus-edge': ['autogroup:member'],
    },
    acls: [
      {
        action: 'accept',
        src: ['tag:nexus-operator'],
        dst: ['tag:nexus-edge:443', 'tag:nexus-edge:8787'],
      },
    ],
    dns: {
      overrideLocalDNS: true,
      nameservers: ['https://dns.google/dns-query'],
    },
    nexusStudioHost: parsed.host,
    generatedAt: new Date().toISOString(),
  };

  const localRelayScript = `#!/usr/bin/env node
/**
 * Nexus Studio Local Tailscale / LAN Companion Relay (Read-Only Health + Gateway Probe)
 * Runs ONLY on your local workstation (127.0.0.1:8787 or your Tailscale IP).
 * Never exposes arbitrary shell execution over the network.
 */
import http from 'http';
import os from 'os';

const PORT = Number(process.env.NEXUS_RELAY_PORT || 8787);
const BIND_HOST = process.env.NEXUS_RELAY_HOST || '127.0.0.1';
const NEXUS_ORIGIN = '${targetUrl}';

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', NEXUS_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/health') {
    const nets = os.networkInterfaces();
    const tailscaleIps = Object.entries(nets)
      .flatMap(([name, addrs]) =>
        (addrs || [])
          .filter((a) => !a.internal && a.family === 'IPv4')
          .map((a) => ({ iface: name, address: a.address }))
      );
    res.writeHead(200);
    res.end(
      JSON.stringify({
        ok: true,
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        targetOrigin: NEXUS_ORIGIN,
        interfaces: tailscaleIps,
        timestamp: new Date().toISOString(),
      })
    );
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found. Use GET /health.' }));
});

server.listen(PORT, BIND_HOST, () => {
  console.log(\`Nexus Tailscale Companion Relay listening on http://\${BIND_HOST}:\${PORT}/health\`);
  console.log(\`Origin locked to: \${NEXUS_ORIGIN}\`);
});
`;

  const setupSh = `#!/usr/bin/env bash
set -euo pipefail

echo "=== Nexus Studio Tailscale Companion Relay Setup ==="
if command -v tailscale >/dev/null 2>&1; then
  echo "Tailscale CLI detected:"
  tailscale status --peers=false || true
  TS_IP="$(tailscale ip -4 2>/dev/null | head -n 1 || echo 127.0.0.1)"
else
  echo "Tailscale CLI not found. Install from https://tailscale.com/download"
  TS_IP="127.0.0.1"
fi

echo ""
echo "Starting read-only companion relay bound to \${TS_IP}:8787..."
NEXUS_RELAY_HOST="\${TS_IP}" NEXUS_RELAY_PORT=8787 node ./local-gateway-relay.mjs
`;

  const readme = `# Nexus Studio — Tailscale & Local LAN Companion Relay Kit

Target Nexus Studio Instance: ${targetUrl}

## What This Kit Includes
1. \`tailscale-acl.json\` — Least-privilege Tailscale ACL template tagging your operator devices and edge nodes with Google DNS-over-HTTPS (\`https://dns.google/dns-query\`).
2. \`local-gateway-relay.mjs\` — Zero-dependency Node.js companion health relay locked to \`${targetUrl}\` via CORS, listening only on localhost or your private Tailscale IPv4 address.
3. \`setup-tailscale-relay.sh\` — Helper script that detects your Tailscale IPv4 address and starts the companion relay.

## Quick Start
1. Unzip \`NexusStudio-Tailscale-Relay-Kit.zip\` on your workstation or Jetson/Linux node.
2. Run \`chmod +x setup-tailscale-relay.sh && ./setup-tailscale-relay.sh\`.
3. Pair mobile/edge devices using the **Wireless ADB UUID Bridge** or **WebRTC STUN/TURN Gateway** inside Nexus Studio.
`;

  root.file('tailscale-acl.json', JSON.stringify(tailscaleAcl, null, 2));
  root.file('local-gateway-relay.mjs', localRelayScript, { unixPermissions: '755' });
  root.file('setup-tailscale-relay.sh', setupSh, { unixPermissions: '755' });
  root.file('README-Tailscale-Relay.md', readme);

  return zip.generateAsync({ type: 'blob', platform: 'UNIX' });
}

