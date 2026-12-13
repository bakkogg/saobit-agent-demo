"""Build or verify the self-contained skill published on GitHub Pages."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
from zipfile import ZipFile, ZipInfo

root = Path(__file__).resolve().parent
name = "saobit-release-check"
skill = root / "skills" / name
output = root / "docs" / (name + ".zip")
files = ["SKILL.md", "scripts/check.mjs", "scripts/engine.mjs", "scripts/revision.mjs", "scripts/context.mjs", "scripts/xcstrings.mjs"]
verify = sys.argv[1:] == ["--check"]
if not verify and sys.argv[1:]:
    sys.exit("Use no arguments to build or --check to verify.")

engine = (root / "docs/checks/engine.mjs").read_text(encoding="utf-8")
engine_copy = skill / "scripts/engine.mjs"
if verify:
    if engine_copy.read_text(encoding="utf-8") != engine:
        sys.exit("Skill engine differs from the browser and Actions engine.")
else:
    engine_copy.write_text(engine, encoding="utf-8", newline="\n")

buffer = BytesIO()
with ZipFile(buffer, "w") as archive:
    for path in files:
        entry = ZipInfo(name + "/" + path)
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, (skill / path).read_text(encoding="utf-8").encode())
data = buffer.getvalue()
if verify:
    if output.read_bytes() != data:
        sys.exit("Rebuild the published archive.")
else:
    output.write_bytes(data)
print(sha256(data).hexdigest())
