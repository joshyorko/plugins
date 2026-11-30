"""Parse the published examples with the static validator and optionally RCC."""
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

import yaml

SKILLS = Path(__file__).resolve().parents[1] / 'skills'
REFERENCE = SKILLS / 'rcc-core/references/package-providers.md'
spec = importlib.util.spec_from_file_location('robot_validator', SKILLS / 'rcc-robots/scripts/validate_robot.py')
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)


def examples():
    return re.findall(r'```yaml\n(.*?)```', REFERENCE.read_text(), re.S)


class ProviderExampleTests(unittest.TestCase):
    def test_mixed_and_pure_uv_examples_pass_static_validation(self):
        blocks = examples()
        self.assertEqual(len(blocks), 2)
        for block, owner in zip(blocks, ['rattler', 'uv-runtime']):
            with self.subTest(owner=owner), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'conda.yaml'
                path.write_text(block)
                result = validator.ValidationResult()
                data = validator.validate_conda_yaml(path, result)
                self.assertTrue(result.is_valid, result.errors)
                layers = data['rcc']['layers']
                self.assertEqual([layer['provider'] for layer in layers], [owner, 'uv'])
                self.assertNotIn('version', layers[1])
                self.assertNotIn('pip', str(layers))

    def test_second_owner_and_missing_guard_are_rejected(self):
        for second_owner, guard in [(True, True), (False, False)]:
            data = yaml.safe_load(examples()[0])
            if second_owner:
                data['rcc']['layers'].append(data['rcc']['layers'][0])
            if not guard:
                del data['dependencies']
            result = validator.ValidationResult()
            validator.validate_provider_plan(data, result)
            self.assertFalse(result.is_valid)

    @unittest.skipUnless(os.environ.get('RCC_PROVIDER_PARSER') == '1' and shutil.which('rcc'),
                         'set RCC_PROVIDER_PARSER=1 with released RCC v18.20.0')
    def test_released_rcc_parser_accepts_examples_without_installing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = dict(os.environ, ROBOCORP_HOME=str(root / 'home'), RCC_HOLOTREE_MODE='private')
            version = subprocess.run(['rcc', 'version'], env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(version.returncode, 0, version.stderr)
            self.assertEqual(version.stdout.strip(), 'v18.20.0')
            for index, block in enumerate(examples()):
                with self.subTest(example=index):
                    path = root / 'conda.yaml'
                    path.write_text(block)
                    result = subprocess.run(['rcc', 'holotree', 'hash', str(path), '--show-blueprint'],
                                            env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    self.assertIn('uv', result.stdout + result.stderr)
