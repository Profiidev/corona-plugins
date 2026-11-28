"""Fails when a catalog.toml row's api differs from its plugin's plugin.toml.

Corona decides from the catalog api whether it can install or update a plugin,
then loads the manifest api. Drift between them brings back update errors on
older coronas, or holds an update for no reason.
"""

import sys
import tomllib
from pathlib import Path

root = Path(__file__).resolve().parents[2]
rows = tomllib.loads((root / "catalog.toml").read_text())["plugin"]
errors = []
for row in rows:
    plugin_id = row["id"]
    manifest_path = root / row.get("path", plugin_id) / "plugin.toml"
    if "api" not in row:
        errors.append(f"{plugin_id}: catalog row has no api")
        continue
    if not manifest_path.is_file():
        errors.append(f"{plugin_id}: {manifest_path.relative_to(root)} is missing")
        continue
    # corona counts a manifest without api as API 1
    manifest_api = tomllib.loads(manifest_path.read_text()).get("api", 1)
    if row["api"] != manifest_api:
        errors.append(
            f"{plugin_id}: catalog api {row['api']} != plugin.toml api {manifest_api}"
        )

for error in errors:
    print(f"::error file=catalog.toml::{error}")
if errors:
    sys.exit(1)
print(f"catalog api matches plugin.toml for {len(rows)} plugins")
