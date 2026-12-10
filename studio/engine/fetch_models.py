"""Download the E.D.E.N. Studio models listed in models.json into ComfyUI's models folder.

Usage (inside the engine container):  python /opt/eden/fetch_models.py manga [edit]
Only missing files are fetched. Files with a sha256 in the manifest are verified; a mismatch is deleted and reported.
Prints one JSON line per event so E.D.E.N. can show progress.
"""
import hashlib
import json
import os
import sys
import time
import urllib.request

ROOT = os.environ.get("EDEN_PUBLIC_MODELS", "/opt/comfyui/models")
MANIFEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models.json")


def say(**event):
    print(json.dumps(event, ensure_ascii=False), flush=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(8 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(item):
    dest = os.path.join(ROOT, item["dest"])
    if os.path.exists(dest) and (not item.get("size") or os.path.getsize(dest) == item["size"]):
        say(event="present", dest=item["dest"])
        return True
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    have = os.path.getsize(part) if os.path.exists(part) else 0
    request = urllib.request.Request(item["url"], headers={"User-Agent": "eden-public-studio/3.0", **({"Range": f"bytes={have}-"} if have else {})})
    with urllib.request.urlopen(request, timeout=60) as response:
        if have and response.status != 206:
            have = 0
        total = have + int(response.headers.get("Content-Length") or 0)
        done, last = have, 0.0
        with open(part, "ab" if have else "wb") as out:
            for chunk in iter(lambda: response.read(4 << 20), b""):
                out.write(chunk)
                done += len(chunk)
                if time.time() - last > 2:
                    last = time.time()
                    say(event="progress", dest=item["dest"], done=done, total=total)
    if item.get("sha256"):
        got = sha256(part)
        if got != item["sha256"]:
            os.remove(part)
            say(event="error", dest=item["dest"], error=f"sha256 mismatch {got}")
            return False
    os.replace(part, dest)
    say(event="done", dest=item["dest"], size=os.path.getsize(dest), sha256=item.get("sha256") or sha256(dest))
    return True


def main():
    sets = set(sys.argv[1:] or ["manga"])
    with open(MANIFEST, encoding="utf-8") as f:
        manifest = json.load(f)
    ok = True
    for item in manifest["models"]:
        if item["set"] in sets:
            try:
                ok = fetch(item) and ok
            except Exception as exc:  # 回線が切れても次へ（再実行で続きから取る）
                ok = False
                say(event="error", dest=item["dest"], error=str(exc)[:300])
    say(event="finished", ok=ok)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
