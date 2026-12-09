import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import unittest

from adaptive_mining_policy import (
    AdaptiveMiningPolicy,
    ResourceTelemetry,
    validate_ai_mining_advice,
)


class AdaptiveMiningPolicyTests(unittest.TestCase):
    def setUp(self):
        self.policy = AdaptiveMiningPolicy(max_workers=8)

    def test_ai_may_reduce_workers_and_adjust_chunks(self):
        telemetry = ResourceTelemetry(8, 0.20, 8192, 55.0, 100.0, True, 500_000)
        schedule = self.policy.choose(
            telemetry, ai_proposal={"workers": 3, "chunk_size": 80_000, "reason": "stable"}
        )
        self.assertEqual(schedule.workers, 3)
        self.assertEqual(schedule.chunk_size, 80_000)
        self.assertTrue(schedule.ai_proposal_accepted)

    def test_ai_cannot_exceed_deterministic_worker_cap(self):
        telemetry = ResourceTelemetry(4, 0.20, 4096)
        schedule = self.policy.choose(telemetry, ai_proposal={"workers": 99, "chunk_size": 20_000})
        self.assertFalse(schedule.ai_proposal_accepted)
        self.assertLessEqual(schedule.workers, 3)

    def test_thermal_hard_stop(self):
        telemetry = ResourceTelemetry(8, 0.10, 8192, 90.0)
        schedule = self.policy.choose(telemetry, ai_proposal={"workers": 1, "chunk_size": 20_000})
        self.assertEqual(schedule.workers, 0)
        self.assertTrue(schedule.safety_limited)
        self.assertFalse(schedule.ai_proposal_accepted)

    def test_memory_guard(self):
        telemetry = ResourceTelemetry(8, 0.10, 256)
        self.assertEqual(self.policy.choose(telemetry).workers, 0)

    def test_ai_cannot_change_bitcoin_consensus(self):
        with self.assertRaises(ValueError):
            validate_ai_mining_advice({"workers": 2, "target": 1})

    def test_advice_whitelist(self):
        self.assertEqual(
            validate_ai_mining_advice({"workers": 2, "chunk_size": 10_000}),
            {"workers": 2, "chunk_size": 10_000},
        )


if __name__ == "__main__":
    unittest.main()
