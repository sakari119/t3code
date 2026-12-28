import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(sys.argv[1])
version = os.environ["VERSION"]
tag = os.environ.get("RELEASE_TAG", f"v{version}")
code = int(os.environ["VERSION_CODE"])
apk = root / f"T3-Custom-{version}-android.apk"
if not apk.is_file():
    raise SystemExit("The signed Android APK is missing.")
manifest = {
    "applicationId": "com.sakari119.t3custom",
    "version": version,
    "versionCode": code,
    "size": apk.stat().st_size,
    "sha256": hashlib.file_digest(apk.open("rb"), "sha256").hexdigest(),
    "url": f"https://github.com/sakari119/t3code/releases/download/{tag}/{apk.name}",
}
(root / "android-update.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
lines = []
for path in sorted(root.iterdir()):
    if path.is_file() and path.name != "SHA256SUMS":
        with path.open("rb") as stream:
            lines.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {path.name}")
(root / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")
