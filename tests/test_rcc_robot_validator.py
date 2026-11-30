import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SKILL = Path(__file__).resolve().parents[1] / "plugins/rcc/skills/rcc-robots"


class RobotValidatorTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.project = Path(directory.name)
        recipe = (SKILL / "SKILL.md").read_text()
        for name in ("robot.yaml", "conda.yaml"):
            block = re.search(rf"`{re.escape(name)}`:\n\n```yaml\n(.*?)```", recipe, re.S)
            self.assertIsNotNone(block, name)
            (self.project / name).write_text(block[1])

    def validate(self):
        return subprocess.run(
            [sys.executable, SKILL / "scripts/validate_robot.py", self.project / "robot.yaml"],
            capture_output=True, text=True, check=False,
        )

    def test_documented_quickstart(self):
        result = self.validate()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_invalid_manifests(self):
        for manifest, diagnostic in [
            ("dependencies: [python=3.12]", "No 'channels' defined"),
            ("channels: [conda-forge]\ndependencies: typo", "'dependencies' must be a list"),
            ("channels: []\ndependencies: [python]", "'channels' is empty"),
            ("dependencies: rcc-provider-plan-v1", "schema-version"),
            ("dependencies: rcc-provider-plan-v1\nrcc: {schema-version: 1, layers: []}", "nonempty list"),
        ]:
            with self.subTest(manifest=manifest):
                (self.project / "conda.yaml").write_text(manifest)
                result = self.validate()
                self.assertEqual(result.returncode, 1)
                self.assertIn(diagnostic, result.stdout)

    def test_legacy_conda_and_uv_native(self):
        for manifest in ("channels: [conda-forge]\ndependencies: [python=3.12]", "dependencies: [python=3.12, uv=0.9.26]"):
            with self.subTest(manifest=manifest):
                (self.project / "conda.yaml").write_text(manifest)
                result = self.validate()
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
