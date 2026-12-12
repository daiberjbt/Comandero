#!/usr/bin/env python3
"""Conservative credential detection. Never prints matched text or credential values."""
import argparse
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PATTERNS = {
    "private-key-material": re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----" rb"(?:\\r?\\n|\r?\n[ +]?|[ \t])+" rb"[A-Za-z0-9+/=]{32,}"),
    "github-token": re.compile(rb"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})"),
    "google-oauth-token": re.compile(rb"ya29\.[A-Za-z0-9_-]{30,}"),
    "openai-key": re.compile(rb"(?<![A-Za-z0-9_-])sk-(?:proj-|svcacct-)[A-Za-z0-9_-]{30,}"),
    "payment-secret": re.compile(rb"(?:sk_live_|rk_live_)[A-Za-z0-9]{16,}"),
    "aws-access-key": re.compile(rb"(?:AKIA|ASIA)[A-Z0-9]{16}"),
    "bearer-jwt": re.compile(rb"eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}"),
}
# Firebase web API keys are identifiers, not privileged credentials. They are
# reviewed separately along with restrictions; do not classify all AIza keys as leaks.
def classify(data):
    return [name for name, pattern in PATTERNS.items() if pattern.search(data)]

def tracked():
    names = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).split(b"\0")
    for raw in names:
        if raw:
            yield ROOT / raw.decode("utf-8", errors="surrogateescape")

def forbidden_path(p):
    name = p.name.lower()
    return (
        (name.startswith(".env") and name != ".env.example")
        or name.endswith((".pem", ".key", ".p12", ".pfx"))
        or name.startswith(("service-account", "gha-creds-", "respaldo_comandero_")) and name.endswith(".json")
        or name in {"signing-keys.json", "licensing-store.json", "entitlements.json"}
    )

def scan_files(files):
    findings = 0
    inspected = 0
    for p in files:
        if not p.is_file() or p.is_symlink():
            continue
        inspected += 1
        rel = p.relative_to(ROOT)
        if forbidden_path(p):
            print("Sensitive file type:", rel)
            findings += 1
        data = p.read_bytes()
        if b"\0" in data[:8192]:
            continue
        for pattern in classify(data):
            print("Credential pattern:", pattern, "in", rel)
            findings += 1
    print("Files inspected:", inspected, "| findings:", findings)
    return findings

def scan_history():
    # Examine added and removed text from available Git history, without logging
    # patches or values. Context is retained for multiline PEM material.
    proc = subprocess.Popen(["git", "log", "--all", "--full-history", "-m", "--format=COMMIT %H", "--patch", "--no-ext-diff", "--no-color", "--no-renames"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    findings = set()
    commit = "unknown"
    previous = b""
    assert proc.stdout is not None
    for line in proc.stdout:
        if re.fullmatch(rb"COMMIT [0-9a-f]{40,64}\r?\n", line):
            commit = line.split()[1].decode("ascii")[:12]
            previous = b""
            continue
        if line.startswith(b"diff --git "):
            previous = b""
            continue
        for pattern in classify(previous + line):
            findings.add((commit, pattern))
        previous = line[-512:]
    if proc.wait() != 0:
        raise RuntimeError("Git history scan incomplete")
    for sha, pattern in sorted(findings):
        print("Historical credential pattern:", pattern, "in commit", sha)
    print("History findings:", len(findings))
    return len(findings)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", action="store_true")
    parser.add_argument("--history", action="store_true")
    args = parser.parse_args()
    if args.dist:
        dist = ROOT / "dist"
        if not (dist / "index.html").is_file():
            raise RuntimeError("Production build missing")
        count = scan_files(dist.rglob("*"))
    else:
        count = scan_files(tracked())
    if args.history:
        count += scan_history()
    return 1 if count else 0

if __name__ == "__main__":
    sys.exit(main())
