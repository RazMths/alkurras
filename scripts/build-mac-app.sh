#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
OUT_APP="${1:-$HOME/Desktop/AlKurras.app}"
ICON_SRC="$ROOT_DIR/public/icons/icon-512.png"

if [ ! -d "$DIST_DIR" ] || [ ! -f "$DIST_DIR/index.html" ]; then
  echo "Error: dist/ not found. Run 'npm run build' first." >&2
  exit 1
fi

echo "Building standalone macOS bundle at: $OUT_APP"
rm -rf "$OUT_APP"

# 1. Compile native Mach-O macOS applet via osacompile (so LaunchServices opens it cleanly!)
TMP_SCPT="$(mktemp /tmp/alkurras_XXXX.applescript)"
cat > "$TMP_SCPT" << 'APPLESCRIPT'
on run
	set appPath to POSIX path of (path to me)
	set serverPy to appPath & "Contents/Resources/server.py"
	set logFile to POSIX path of (path to home folder) & "Library/Logs/AlKurras.log"
	do shell script "if ! /usr/bin/python3 -c \"import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1',4179))==0 else 1)\" 2>/dev/null; then nohup /usr/bin/python3 " & quoted form of serverPy & " >> " & quoted form of logFile & " 2>&1 </dev/null & for i in $(seq 1 30); do if /usr/bin/python3 -c \"import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1',4179))==0 else 1)\" 2>/dev/null; then break; fi; sleep 0.1; done; fi"
	open location "http://127.0.0.1:4179/"
end run
APPLESCRIPT

osacompile -o "$OUT_APP" "$TMP_SCPT"
rm -f "$TMP_SCPT"

# 2. Copy compiled production web app inside Resources/dist
mkdir -p "$OUT_APP/Contents/Resources/dist"
cp -R "$DIST_DIR/" "$OUT_APP/Contents/Resources/dist/"

# 3. Build native macOS .icns icon from 512x512 PNG
if [ -f "$ICON_SRC" ]; then
  TMP_ICONSET="$(mktemp -d)/AppIcon.iconset"
  mkdir -p "$TMP_ICONSET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_SRC" --out "$TMP_ICONSET/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    if [ "$double" -le 512 ]; then
      sips -z "$double" "$double" "$ICON_SRC" --out "$TMP_ICONSET/icon_${size}x${size}@2x.png" >/dev/null
    fi
  done
  sips -z 512 512 "$ICON_SRC" --out "$TMP_ICONSET/icon_512x512@2x.png" >/dev/null
  # Replace default applet icon with AlKurras custom icon
  iconutil -c icns "$TMP_ICONSET" -o "$OUT_APP/Contents/Resources/applet.icns"
  rm -rf "$(dirname "$TMP_ICONSET")"
fi

# 4. Update Info.plist metadata cleanly
/usr/libexec/PlistBuddy -c "Set :CFBundleName AlKurras" "$OUT_APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string 'AlKurras | الكُرّاس'" "$OUT_APP/Contents/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName 'AlKurras | الكُرّاس'" "$OUT_APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string 'com.infinitemazestudios.alkurras'" "$OUT_APP/Contents/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier 'com.infinitemazestudios.alkurras'" "$OUT_APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string '1.0.0'" "$OUT_APP/Contents/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString '1.0.0'" "$OUT_APP/Contents/Info.plist"

# 5. Create embedded local HTTP server helper (fixed port keeps IndexedDB persistent!)
cat > "$OUT_APP/Contents/Resources/server.py" << 'PY'
import functools
import http.server
import mimetypes
import os
import socket
import sys

DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist")
PREFERRED_PORT = 4179

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def is_port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def main():
    port = PREFERRED_PORT
    if is_port_in_use(port):
        sys.exit(0)

    handler = functools.partial(QuietHandler, directory=DIST)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
PY

# Clear extended attributes & refresh icon cache
xattr -cr "$OUT_APP" 2>/dev/null || true
codesign --force --deep --sign - "$OUT_APP" >/dev/null 2>&1 || true
touch "$OUT_APP"
echo "Done! Created $OUT_APP"
