"""Parse the published examples with the static validator and optionally RCC."""
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

SKILLS = Path(__file__).resolve().parents[1] / 'skills'
REFERENCE = SKILLS / 'rcc-core/references/package-providers.md'
RELEASED_RCC = os.environ.get('RCC_PROVIDER_PARSER') == '1' and shutil.which('rcc')
spec = importlib.util.spec_from_file_location('robot_validator', SKILLS / 'rcc-robots/scripts/validate_robot.py')
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)


def examples():
    return re.findall(r'```yaml\n(.*?)```', REFERENCE.read_text(), re.S)


def robot_pin_examples():
    guide = (SKILLS / 'rcc-robots/SKILL.md').read_text()
    section = guide.split('## Pin uv for a Python-only robot\n')[1].split('\n## ')[0]
    return re.findall(r'```yaml\n(.*?)```', section, re.S)


class ProviderExampleTests(unittest.TestCase):
    def test_mixed_and_pure_uv_examples_pass_static_validation(self):
        blocks = examples()
        self.assertEqual(len(blocks), 3)
        for block, owner in zip(blocks, ['rattler', 'uv-runtime']):
            with self.subTest(owner=owner), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'conda.yaml'
                path.write_text(block)
                result = validator.ValidationResult()
                data = validator.validate_conda_yaml(path, result)
                self.assertTrue(result.is_valid, result.errors)
                plan = data['rcc']
                self.assertEqual(plan['package-managers'], {'conda': owner, 'pypi': 'uv'})
                self.assertNotIn('layers', plan)
                self.assertEqual(plan['dependencies'][-1], {'pip': ['requests==2.32.5']})
                self.assertFalse(any(isinstance(p, str) and p.split('=')[0] in ('pip', 'uv')
                                     for p in plan['dependencies']))

    def test_robot_pin_examples(self):
        shorthand, explicit = map(yaml.safe_load, robot_pin_examples())
        self.assertEqual(shorthand, yaml.safe_load(examples()[1]))
        self.assertEqual(shorthand['rcc']['uv-version'], '0.13.13')
        self.assertEqual(explicit['rcc']['layers'], [
            {'provider': 'uv-runtime', 'version': '0.13.13', 'packages': ['python=3.12.11']},
            {'provider': 'uv', 'packages': ['requests==2.32.5']},
        ])
        for data in (shorthand, explicit):
            result = validator.ValidationResult()
            validator.validate_provider_plan(data, result)
            self.assertTrue(result.is_valid, result.errors)

    def test_actions_example_uses_mapping_not_robot_list(self):
        data = yaml.safe_load(examples()[2])
        self.assertEqual(data['spec-version'], 'v2')
        self.assertEqual(data['dependencies'], 'rcc-provider-plan-v1')
        self.assertIsInstance(data['rcc']['dependencies'], dict)
        self.assertEqual(set(data['rcc']['dependencies']), {'conda-forge', 'pypi'})

    def test_second_owner_and_missing_guard_are_rejected(self):
        for second_owner, guard in [(True, True), (False, False)]:
            data = {'dependencies': 'rcc-provider-plan-v1', 'rcc': {'schema-version': 1, 'layers': [
                {'provider': 'rattler', 'channels': ['conda-forge'], 'packages': ['python=3.12.15']},
                {'provider': 'uv', 'packages': ['requests==2.32.5']},
            ]}}
            if second_owner:
                data['rcc']['layers'].append(data['rcc']['layers'][0])
            if not guard:
                del data['dependencies']
            result = validator.ValidationResult()
            validator.validate_provider_plan(data, result)
            self.assertFalse(result.is_valid)

    @unittest.skipUnless(RELEASED_RCC, 'set RCC_PROVIDER_PARSER=1 with released RCC v18.20.1')
    def test_released_uv_selection(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'conda.yaml'
            env = dict(os.environ, ROBOCORP_HOME=directory, RCC_HOLOTREE_MODE='private')

            def layers(data):
                path.write_text(yaml.safe_dump(data))
                result = subprocess.run(['rcc', 'ht', 'hash', str(path), '--show-blueprint'],
                                        env=env, capture_output=True, text=True, timeout=30)
                output = result.stdout + result.stderr
                self.assertEqual(result.returncode, 0, output)
                return yaml.safe_load(output.split('Blueprint:\n', 1)[1])['rcc']['layers']

            shorthand, explicit = map(yaml.safe_load, robot_pin_examples())
            pinned = layers(shorthand)
            self.assertEqual(pinned, layers(explicit))
            self.assertEqual([layer['version'] for layer in pinned], ['0.13.13', '0.13.13'])
            del shorthand['rcc']['uv-version']
            self.assertEqual([layer['version'] for layer in layers(shorthand)], ['0.9.26', '0.9.26'])
            explicit['rcc']['layers'][1]['version'] = '0.9.26'
            self.assertEqual([layer['version'] for layer in layers(explicit)], ['0.13.13', '0.9.26'])
            mixed = yaml.safe_load(examples()[0])
            mixed['rcc']['uv-version'] = '0.13.13'
            self.assertEqual(layers(mixed)[1]['version'], '0.13.13')
            action = yaml.safe_load(examples()[2])
            action['rcc']['uv-version'] = '0.13.13'
            path = path.with_name('package.yaml')
            self.assertEqual(layers(action)[1]['version'], '0.13.13')

    @unittest.skipUnless(RELEASED_RCC,
                         'set RCC_PROVIDER_PARSER=1 with released RCC v18.20.1')
    def test_released_rcc_parser_accepts_examples_without_installing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = dict(os.environ, ROBOCORP_HOME=str(root / 'home'), RCC_HOLOTREE_MODE='private')
            version = subprocess.run(['rcc', 'version'], env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(version.returncode, 0, version.stderr)
            self.assertEqual(version.stdout.strip(), 'v18.20.1')
            for index, block in enumerate(examples()):
                with self.subTest(example=index):
                    data = yaml.safe_load(block)
                    path = root / ('package.yaml' if 'spec-version' in data else 'conda.yaml')
                    path.write_text(block)
                    result = subprocess.run(['rcc', 'holotree', 'hash', str(path), '--show-blueprint'],
                                            env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    output = result.stdout + result.stderr
                    self.assertIn('Blueprint:\n', output)
                    blueprint = yaml.safe_load(output.split('Blueprint:\n', 1)[1])
                    layers = blueprint['rcc']['layers']
                    self.assertEqual([l['provider'] for l in layers],
                                     [data['rcc']['package-managers']['conda'], 'uv'])
                    self.assertEqual(layers[1]['version'], data['rcc'].get('uv-version', '0.9.26'))
                    self.assertNotIn('pip=25.0.1', layers[0]['packages'])
                    self.assertIn('requests==2.32.5', layers[1]['packages'])
                    path.write_text(yaml.safe_dump(blueprint))
                    explicit = subprocess.run(['rcc', 'holotree', 'hash', str(path), '--show-blueprint'],
                                              env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(explicit.returncode, 0, explicit.stdout + explicit.stderr)
                    self.assertEqual(yaml.safe_load((explicit.stdout + explicit.stderr).split('Blueprint:\n', 1)[1]),
                                     blueprint)

    @unittest.skipUnless(RELEASED_RCC, 'set RCC_PROVIDER_PARSER=1 with released RCC v18.20.1')
    def test_released_rcc_normalizes_independent_installers_and_task_uv_pin(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = dict(os.environ, ROBOCORP_HOME=str(root / 'home'), RCC_HOLOTREE_MODE='private')
            for owner, installer in [('rattler', 'uv'), ('rattler', 'pip'),
                                     ('micromamba', 'uv'), ('micromamba', 'pip'), ('uv-runtime', 'uv')]:
                with self.subTest(owner=owner, installer=installer):
                    data = yaml.safe_load(examples()[1 if owner == 'uv-runtime' else 0])
                    plan = data['rcc']
                    plan.pop('uv-version', None)
                    plan['package-managers'] = {'conda': owner, 'pypi': installer}
                    if installer == 'pip':
                        plan['dependencies'].insert(1, 'pip=25.0.1')
                    # A task package version must not select the provider executable.
                    plan['dependencies'][-1]['pip'].append('uv==0.9.25')
                    path = root / 'conda.yaml'
                    path.write_text(yaml.safe_dump(data))
                    result = subprocess.run(['rcc', 'ht', 'hash', str(path), '--show-blueprint'],
                                            env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                    layers = yaml.safe_load((result.stdout + result.stderr).split('Blueprint:\n', 1)[1])['rcc']['layers']
                    self.assertEqual([l['provider'] for l in layers], [owner, installer])
                    self.assertEqual(layers[1]['version'], '0.9.26' if installer == 'uv' else '25.0.1')
                    self.assertIn('uv==0.9.25', layers[1]['packages'])

    @unittest.skipUnless(RELEASED_RCC, 'set RCC_PROVIDER_PARSER=1 with released RCC v18.20.1')
    def test_released_rcc_rejects_mixed_shapes_and_ownership_errors(self):
        baseline = yaml.safe_load(examples()[0])
        variants = []
        for pin in ('latest', '0.13', '>=0.13.13'):
            invalid = yaml.safe_load(examples()[1])
            invalid['rcc']['uv-version'] = pin
            variants.append(invalid)
        no_uv = yaml.safe_load(examples()[0])
        no_uv['rcc']['package-managers']['pypi'] = 'pip'
        no_uv['rcc']['dependencies'].insert(1, 'pip=25.0.1')
        no_uv['rcc']['uv-version'] = '0.13.13'
        variants.append(no_uv)
        invalid_layer = yaml.safe_load(robot_pin_examples()[1])
        invalid_layer['rcc']['layers'][0]['version'] = 'latest'
        variants.append(invalid_layer)
        missing_guard = yaml.safe_load(examples()[0])
        del missing_guard['dependencies']
        variants.append(missing_guard)
        wrong_shape = yaml.safe_load(examples()[0])
        wrong_shape['rcc']['dependencies'] = {'conda-forge': ['python=3.12.15']}
        variants.append(wrong_shape)
        mixed_forms = yaml.safe_load(examples()[0])
        mixed_forms['rcc']['layers'] = []
        variants.append(mixed_forms)
        second_owner = {'dependencies': baseline['dependencies'], 'rcc': {'schema-version': 1, 'layers': [
            {'provider': 'rattler', 'channels': ['conda-forge'], 'packages': ['python=3.12.15']},
            {'provider': 'uv-runtime', 'packages': ['python=3.12.11']},
        ]}}
        variants.append(second_owner)
        other_pip = {'dependencies': baseline['dependencies'], 'rcc': {'schema-version': 1, 'layers': [
            {'provider': 'rattler', 'channels': ['conda-forge'],
             'packages': ['python=3.12.15', 'pip=24.3.1']},
            {'provider': 'pip', 'version': '24.3.1', 'packages': ['requests==2.32.5']},
        ]}}
        variants.append(other_pip)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = dict(os.environ, ROBOCORP_HOME=str(root / 'home'), RCC_HOLOTREE_MODE='private')
            for index, data in enumerate(variants):
                with self.subTest(case=index):
                    path = root / 'conda.yaml'
                    path.write_text(yaml.safe_dump(data))
                    result = subprocess.run(['rcc', 'ht', 'hash', str(path)], env=env,
                                            capture_output=True, text=True, timeout=30)
                    self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)

    @unittest.skipUnless(os.environ.get('ACTIONS_PROVIDER_RUNTIME_ROOT'),
                         'set ACTIONS_PROVIDER_RUNTIME_ROOT to extracted 1.2.0, 1.3.0, or 1.4.0 wheel root')
    def test_released_actions_compiler_rewrite_and_rcc_admission(self):
        # Separate process: packaged runtime modules must not contaminate other tests.
        probe = r'''
import copy, os, sys
from pathlib import Path
root = Path(os.environ['ACTIONS_PROVIDER_RUNTIME_ROOT']).resolve()
import actions
actions.__path__.insert(0, str(root / 'actions'))
import actions.server
from actions.server import _rcc_provider_plan as plan, _rcc_runtime_adapter as runtime
from actions.server.deployments import package_revision_compiler as compiler, source_manifest
from actions.server.vendored_deps.action_package_handling import create_conda_contents_from_package_yaml_contents as rewrite
import yaml
assert actions.server.__version__ in ('1.2.0', '1.3.0', '1.4.0')
for module in [actions.server, plan, runtime, compiler]:
    assert Path(module.__file__).resolve().is_relative_to(root), module.__file__
package = yaml.safe_load(sys.stdin.read())
for shape in ['shorthand', 'layers']:
    data = copy.deepcopy(package)
    if shape == 'layers':
        deps = data['rcc']['dependencies']
        data['rcc'] = {'schema-version': 1, 'layers': [
            {'provider': 'rattler', 'channels': ['conda-forge'], 'packages': deps['conda-forge']},
            {'provider': 'uv', 'packages': deps['pypi']}]}
    requirements = plan.validate_provider_plan(data)
    assert rewrite(Path('package.yaml'), data) == data
    def admit(value):
        entries = [source_manifest.SuppliedSourceEntry('package.yaml', 'file', yaml.safe_dump(value).encode(), 0o644),
                   source_manifest.SuppliedSourceEntry('tests/test_check.py', 'file', b'def test_ok(): pass\n', 0o644)]
        return compiler._validate_package_inputs(compiler.snapshot_source_entries(entries, protected_input_names=()))
    try:
        admit(data)
    except ValueError as error:
        assert 'metadata fields are unsupported' in str(error)
    else:
        raise AssertionError('managed compiler unexpectedly admitted local version metadata')
    del data['version']
    assert admit(data) == requirements
    if shape == 'shorthand':
        data['rcc']['uv-version'] = '0.13.13'
        message = 'shorthand contains unsupported fields'
    else:
        data['rcc']['layers'][1]['version'] = '0.13.13'
        assert admit(data) == plan.validate_provider_plan(data)
        assert rewrite(Path('package.yaml'), data) == data
        data['rcc']['layers'] = [
            {'provider': 'uv-runtime', 'version': '0.13.13', 'packages': ['python=3.12.11']},
            {'provider': 'uv', 'packages': deps['pypi']}]
        message = 'unsupported RCC provider version'
    for check in (plan.validate_provider_plan, admit):
        try:
            check(data)
        except ValueError as error:
            assert message in str(error), error
        else:
            raise AssertionError(f'Unexpected Actions admission: {shape}')
bad = copy.deepcopy(package)
bad['rcc']['dependencies'] = ['python=3.12.15', {'pip': ['requests==2.32.5']}]
try:
    plan.validate_provider_plan(bad)
except ValueError:
    pass
else:
    raise AssertionError('Actions admitted robot dependency list')
try:
    runtime.verify_rcc_version(Path(os.environ['ACTIONS_RUNTIME_RCC_BINARY']))
except runtime.RccRuntimeError as error:
    assert 'unsupported RCC version' in str(error) and 'v18.20.1' in str(error), error
else:
    raise AssertionError('Unexpected Actions admission of RCC v18.20.1')
'''
        with tempfile.TemporaryDirectory() as directory:
            env = dict(os.environ, ACTIONS_HOME=directory,
                       ACTIONS_RUNTIME_RCC_BINARY=shutil.which('rcc') or '')
            result = subprocess.run([sys.executable, '-c', probe], input=examples()[2],
                                    env=env, capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
