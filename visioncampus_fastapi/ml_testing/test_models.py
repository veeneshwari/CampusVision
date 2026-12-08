"""Standalone unittest suite for ML Training & Testing modules."""

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from ml_testing.evaluator import run_model_evaluation_suite
from ml_training.trainer import train_all_models


class TestVisioncampusMLModels(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        train_all_models([], [], [])

    def test_evaluation_suite_passes(self) -> None:
        report = run_model_evaluation_suite()
        self.assertTrue(report["passedAll"], f"Evaluation failed: {report['testCases']}")
        self.assertEqual(len(report["summaries"]), 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
