"""AI-assisted, fail-closed resource policy for Bitcoin nonce scanning.

The policy may change worker count and chunk size only. It cannot change a
Bitcoin header, target, nonce range, digest, or consensus validation result.
AI proposals are advisory inputs and are clamped by deterministic guards.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class ResourceTelemetry:
    cpu_count: int
    cpu_utilization: float
    memory_available_mb: int
    temperature_c: float | None = None
    battery_percent: float | None = None
    on_ac_power: bool = True
    observed_hashes_per_second: float | None = None


@dataclass(frozen=True)
class MiningSchedule:
    workers: int
    chunk_size: int
    target_chunk_seconds: float
    reason: str
    ai_proposal_accepted: bool
    safety_limited: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class AdaptiveMiningPolicy:
    """Bounded resource controller with optional AI-suggested parameters."""

    def __init__(
        self,
        *,
        max_workers: int | None = None,
        min_chunk_size: int = 2_000,
        max_chunk_size: int = 1_000_000,
        target_chunk_seconds: float = 0.20,
        thermal_soft_limit_c: float = 78.0,
        thermal_hard_limit_c: float = 88.0,
    ) -> None:
        if max_workers is not None and max_workers < 1:
            raise ValueError("max_workers must be positive")
        if min_chunk_size < 1 or max_chunk_size < min_chunk_size:
            raise ValueError("invalid chunk-size bounds")
        if target_chunk_seconds <= 0:
            raise ValueError("target_chunk_seconds must be positive")
        if thermal_soft_limit_c >= thermal_hard_limit_c:
            raise ValueError("thermal soft limit must be below hard limit")
        self.max_workers = max_workers
        self.min_chunk_size = min_chunk_size
        self.max_chunk_size = max_chunk_size
        self.target_chunk_seconds = target_chunk_seconds
        self.thermal_soft_limit_c = thermal_soft_limit_c
        self.thermal_hard_limit_c = thermal_hard_limit_c

    def choose(
        self,
        telemetry: ResourceTelemetry,
        *,
        ai_proposal: dict[str, Any] | None = None,
    ) -> MiningSchedule:
        if telemetry.cpu_count < 1 or telemetry.memory_available_mb < 0:
            raise ValueError("invalid resource telemetry")
        if not 0.0 <= telemetry.cpu_utilization <= 1.0:
            raise ValueError("cpu_utilization must be between zero and one")
        if telemetry.temperature_c is not None and telemetry.temperature_c < -20:
            raise ValueError("invalid temperature telemetry")
        if telemetry.battery_percent is not None and not 0 <= telemetry.battery_percent <= 100:
            raise ValueError("invalid battery telemetry")

        worker_cap = min(telemetry.cpu_count, self.max_workers or telemetry.cpu_count)
        # Keep one logical CPU free when possible; high system load reduces
        # the mining share rather than starving the host/Forensics Studio.
        workers = max(1, worker_cap - (1 if worker_cap > 1 else 0))
        if telemetry.cpu_utilization >= 0.90:
            workers = 1
        elif telemetry.cpu_utilization >= 0.75:
            workers = max(1, workers // 2)

        safety_limited = False
        reason = "baseline resource-aware allocation"
        temperature = telemetry.temperature_c
        if temperature is not None:
            if temperature >= self.thermal_hard_limit_c:
                workers = 0
                safety_limited = True
                reason = "thermal hard stop"
            elif temperature >= self.thermal_soft_limit_c:
                workers = max(1, workers // 2)
                safety_limited = True
                reason = "thermal throttling"

        if telemetry.memory_available_mb < 512:
            workers = 0
            safety_limited = True
            reason = "insufficient available memory"
        elif telemetry.memory_available_mb < 1024:
            workers = min(workers, 1)
            safety_limited = True
            reason = "low-memory single-worker mode"

        if telemetry.battery_percent is not None and not telemetry.on_ac_power:
            if telemetry.battery_percent < 15:
                workers = 0
                safety_limited = True
                reason = "low-battery pause"
            elif telemetry.battery_percent < 35:
                workers = min(workers, 1)
                safety_limited = True
                reason = "battery-conservation mode"

        chunk_size = 50_000
        rate = telemetry.observed_hashes_per_second
        if rate is not None and rate > 0:
            chunk_size = int(rate * self.target_chunk_seconds)
        chunk_size = max(self.min_chunk_size, min(self.max_chunk_size, chunk_size))

        proposal_accepted = False
        if ai_proposal is not None:
            ai_proposal = validate_ai_mining_advice(ai_proposal)
        if ai_proposal is not None and not safety_limited:
            try:
                proposed_workers = int(ai_proposal["workers"])
                proposed_chunk = int(ai_proposal["chunk_size"])
                if (
                    1 <= proposed_workers <= workers
                    and self.min_chunk_size <= proposed_chunk <= self.max_chunk_size
                ):
                    workers = proposed_workers
                    chunk_size = proposed_chunk
                    proposal_accepted = True
                    reason = "AI proposal accepted within deterministic resource bounds"
            except (KeyError, TypeError, ValueError):
                reason = "invalid AI proposal rejected; deterministic policy retained"

        return MiningSchedule(
            workers=workers,
            chunk_size=chunk_size,
            target_chunk_seconds=self.target_chunk_seconds,
            reason=reason,
            ai_proposal_accepted=proposal_accepted,
            safety_limited=safety_limited,
        )


def validate_ai_mining_advice(advice: dict[str, Any]) -> dict[str, Any]:
    """Whitelist AI output fields; consensus-affecting fields always fail closed."""
    forbidden = {
        "header", "version", "previousblockhash", "merkleroot", "bits",
        "target", "nonce", "hash", "digest", "transactions", "coinbase",
        "witness_commitment", "submitblock",
    }
    if forbidden.intersection(str(key).lower() for key in advice):
        raise ValueError("AI advice attempted to modify a consensus-controlled field")
    allowed = {"workers", "chunk_size", "reason"}
    unknown = set(advice) - allowed
    if unknown:
        raise ValueError("AI advice contains unsupported fields: " + ", ".join(sorted(unknown)))
    return dict(advice)
