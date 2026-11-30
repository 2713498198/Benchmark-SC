from __future__ import annotations

import importlib.util
import io
import json
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]


def load_builder():
    spec = importlib.util.spec_from_file_location(
        "build_offline_package", ROOT / "scripts/build-offline-package.py"
    )
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class OfflinePackageTest(unittest.TestCase):
    def setUp(self):
        self.builder = load_builder()
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.tasks = self.root / "tasks.json"
        self.tasks.write_text(
            json.dumps({
                "datasetId": "fixture",
                "version": "1.0.0",
                "evaluatorVersion": "fixture-evaluator",
                "tasks": [{"id": "task-1"}],
            }),
            encoding="utf-8",
        )
        self.public = self.root / "public"
        self.public.mkdir()
        (self.public / "question.md").write_text("question\n", encoding="utf-8")

    def tearDown(self):
        self.temporary.cleanup()

    def fake_runner_archive(self, temporary, source_commit):
        archive = temporary / "runner-package" / "fixture-runner.zip"
        archive.parent.mkdir()
        with zipfile.ZipFile(archive, "w") as bundle:
            bundle.writestr("CryptoBench-Runner/cryptobench-runner.cmd", "@echo off\n")
        return archive

    def test_refuses_public_only_package_without_opt_in(self):
        arguments = [
            "build-offline-package.py",
            "--tasks", str(self.tasks),
            "--public-root", str(self.public),
            "--output-dir", str(self.root / "output"),
        ]
        with mock.patch.object(sys, "argv", arguments), self.assertRaises(SystemExit) as raised:
            self.builder.main()
        self.assertIn("--suite", str(raised.exception))

    def test_complete_package_contains_runner_judge_and_agent_templates(self):
        suite = self.root / "suite"
        (suite / "scripts").mkdir(parents=True)
        (suite / "scripts/grade_submission.py").write_text("# judge\n", encoding="utf-8")
        output = self.root / "output"
        arguments = [
            "build-offline-package.py",
            "--tasks", str(self.tasks),
            "--public-root", str(self.public),
            "--suite", str(suite),
            "--output-dir", str(output),
        ]
        with mock.patch.object(sys, "argv", arguments), \
                mock.patch.object(self.builder, "build_runner_archive", self.fake_runner_archive), \
                redirect_stdout(io.StringIO()):
            self.assertEqual(self.builder.main(), 0)

        archive = next(output.glob("CryptoBench-Offline-windows-x64-*.zip"))
        with zipfile.ZipFile(archive) as bundle:
            names = set(bundle.namelist())
            metadata = json.loads(bundle.read("CryptoBench-Offline/offline-package.json"))
        self.assertTrue(metadata["judgeSuiteIncluded"])
        self.assertIn("CryptoBench-Offline/offline-judge/suite/scripts/grade_submission.py", names)
        self.assertIn("CryptoBench-Offline/offline-claude-code.Dockerfile", names)
        self.assertIn("CryptoBench-Offline/offline-deepseek-harness.json", names)


if __name__ == "__main__":
    unittest.main()
