"""Publish or fetch the browser catalogue without putting the JSON in Git."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from subprocess import check_output, run
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

if __package__:
    from . import export
else:
    import export

REPO = "iamlemec/hakviz"
DATA = export.OUT
PIN = Path("data-version.txt")
ASSET = "data.zip"


def archive(index):
    # Fixed timestamps keep an unchanged export byte-for-byte reproducible.
    buf = BytesIO()
    with ZipFile(buf, "w") as out:
        for name in ["index.json", *index["pages"]]:
            data = (DATA / name).read_bytes()
            if name != "index.json" and name != f"details-{sha256(data).hexdigest()[:16]}.json":
                raise ValueError(f"Page does not match its content hash: {name}")
            out.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return buf.getvalue()


def publish():
    if check_output(["git", "status", "--porcelain", "--", PIN]):
        sys.exit(f"Commit or restore your changes to {PIN} before publishing.")
    index = json.loads((DATA / "index.json").read_bytes())
    data = archive(index)
    digest = sha256(data).hexdigest()
    date = index["build"]["built"]
    tag = f"data-{date}-{digest[:12]}"
    pin = f"{tag} {digest}\n"
    if PIN.exists() and PIN.read_text() == pin:
        print(f"Already pinned to {tag}")
        return

    with TemporaryDirectory() as tmp:
        path = Path(tmp) / ASSET
        path.write_bytes(data)
        notes = f'{len(index["voyages"]):,} voyages and {len(index["pages"])} detail pages for the Hakviz atlas.'
        run(["gh", "release", "create", tag, path, "--repo", REPO,
             "--title", f"Hakviz catalogue · {date}",
             "--notes", notes], check=True)

    # Commit only the pin. Leave other staged changes and the push to the caller.
    PIN.write_text(pin)
    run(["git", "add", "--", PIN], check=True)
    run(["git", "commit", "--only", "-m", f"Use catalogue {tag}", "--", PIN], check=True)


def fetch():
    tag, digest = PIN.read_text().split()
    url = f"https://github.com/{REPO}/releases/download/{tag}/{ASSET}"
    data = check_output(["curl", "--fail", "--silent", "--show-error", "--location", "--retry", "3", url])
    if sha256(data).hexdigest() != digest:
        sys.exit(f"Checksum mismatch for {tag}")
    with ZipFile(BytesIO(data)) as src:
        index = json.loads(src.read("index.json"))
        if index["format"] != 1 or index["build"]["schema_version"] != 2:
            sys.exit(f"Unsupported catalogue version in {tag}")
        records = {}
        for page in index["pages"]:
            records.update(json.loads(src.read(page)))
    export.write_catalogue(index["build"], index["voyages"], records)
    print(f"Fetched {tag}")


if __name__ == "__main__":
    if sys.argv[1:] == ["publish"]:
        publish()
    elif sys.argv[1:] == ["fetch"]:
        fetch()
    else:
        sys.exit("Usage: python3 scripts/release.py [publish|fetch]")
