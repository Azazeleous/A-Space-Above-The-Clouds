#!/usr/bin/env python3
"""Nexus Bitcoin Core miner-node agent.

This first integration performs a live mainnet node/template audit only.
It does not scan nonces, construct candidate blocks, access wallet keys,
or submit blocks. Run it on the same host as a fully synchronized bitcoind.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import platform
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

AGENT_VERSION = "0.1.0"
MAINNET_POW_LIMIT = int("00000000ffff0000000000000000000000000000000000000000000000000000", 16)


def canonical_json(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256d(raw: bytes) -> bytes:
    return hashlib.sha256(hashlib.sha256(raw).digest()).digest()


def read_varint(raw: bytes, offset: int) -> tuple[int, int]:
    if offset >= len(raw):
        raise ValueError("truncated compact-size integer")
    prefix = raw[offset]
    offset += 1
    if prefix < 253:
        return prefix, offset
    size = 2 if prefix == 253 else 4 if prefix == 254 else 8
    end = offset + size
    if end > len(raw):
        raise ValueError("truncated compact-size payload")
    return int.from_bytes(raw[offset:end], "little"), end


def transaction_ids(raw_hex: str) -> tuple[str, str]:
    raw = bytes.fromhex(raw_hex)
    if len(raw) < 10:
        raise ValueError("transaction is too short")

    cursor = 4
    has_witness = len(raw) >= 6 and raw[4] == 0 and raw[5] != 0
    if has_witness:
        cursor = 6

    vin_start = cursor
    input_count, cursor = read_varint(raw, cursor)
    if input_count < 1 or input_count > 100_000:
        raise ValueError("invalid transaction input count")

    for _ in range(input_count):
        if cursor + 36 > len(raw):
            raise ValueError("truncated transaction outpoint")
        cursor += 36
        script_size, cursor = read_varint(raw, cursor)
        cursor += script_size
        if cursor + 4 > len(raw):
            raise ValueError("truncated transaction sequence")
        cursor += 4

    output_count, cursor = read_varint(raw, cursor)
    if output_count < 1 or output_count > 100_000:
        raise ValueError("invalid transaction output count")

    for _ in range(output_count):
        if cursor + 8 > len(raw):
            raise ValueError("truncated transaction output value")
        cursor += 8
        script_size, cursor = read_varint(raw, cursor)
        cursor += script_size
        if cursor > len(raw):
            raise ValueError("truncated transaction output script")

    outputs_end = cursor

    if has_witness:
        for _ in range(input_count):
            item_count, cursor = read_varint(raw, cursor)
            if item_count > 100_000:
                raise ValueError("invalid witness item count")
            for _ in range(item_count):
                item_size, cursor = read_varint(raw, cursor)
                cursor += item_size
                if cursor > len(raw):
                    raise ValueError("truncated witness item")

    locktime_start = cursor
    if cursor + 4 != len(raw):
        raise ValueError("transaction has invalid trailing or missing bytes")
    stripped = raw[:4] + raw[vin_start:outputs_end] + raw[locktime_start:locktime_start + 4]

    txid = sha256d(stripped)[::-1].hex()
    wtxid = sha256d(raw)[::-1].hex()
    return txid, wtxid


def decode_compact_target(bits_hex: str) -> int:
    bits = int(bits_hex, 16)
    exponent = bits >> 24
    mantissa = bits & 0x007FFFFF
    negative = bool(bits & 0x00800000)
    if negative or mantissa == 0:
        raise ValueError("compact target is negative or zero")
    if exponent <= 3:
        target = mantissa >> (8 * (3 - exponent))
    else:
        target = mantissa << (8 * (exponent - 3))
    if target <= 0 or target >= 1 << 256:
        raise ValueError("compact target is outside the 256-bit range")
    return target


def default_cookie_path() -> Path:
    configured = os.environ.get("BITCOIN_COOKIE_FILE")
    if configured:
        return Path(configured).expanduser()
    if os.name == "nt":
        appdata = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming")))
        return appdata / "Bitcoin" / ".cookie"
    return Path.home() / ".bitcoin" / ".cookie"


def rpc_call(method: str, params: list[Any] | None = None) -> Any:
    rpc_url = os.environ.get("BITCOIN_RPC_URL", "http://127.0.0.1:8332").strip()
    parsed = urllib.parse.urlparse(rpc_url)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise RuntimeError("Bitcoin RPC must be plain HTTP bound to loopback; remote RPC endpoints are refused")

    cookie_path = default_cookie_path()
    if not cookie_path.is_file():
        raise RuntimeError("Bitcoin Core cookie file not found: " + str(cookie_path))
    cookie = cookie_path.read_text(encoding="utf-8").strip()
    if ":" not in cookie:
        raise RuntimeError("Bitcoin Core cookie file has an invalid format")

    payload = canonical_json({
        "jsonrpc": "1.0",
        "id": "nexus-mainnet-audit",
        "method": method,
        "params": params or [],
    })
    auth = base64.b64encode(cookie.encode("utf-8")).decode("ascii")
    request = urllib.request.Request(
        rpc_url.rstrip("/"),
        data=payload,
        method="POST",
        headers={
            "Authorization": "Basic " + auth,
            "Content-Type": "application/json",
            "User-Agent": "Nexus-Miner-Node/" + AGENT_VERSION,
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            decoded = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read(1024).decode("utf-8", errors="replace")
        raise RuntimeError("Bitcoin Core RPC HTTP " + str(exc.code) + ": " + detail) from exc
    if decoded.get("error"):
        raise RuntimeError("Bitcoin Core RPC error: " + json.dumps(decoded["error"])[:500])
    return decoded.get("result")


def audit_mainnet_template() -> dict[str, Any]:
    chain = rpc_call("getblockchaininfo")
    network = rpc_call("getnetworkinfo")
    template = rpc_call("getblocktemplate", [{"rules": ["segwit"]}])

    if not isinstance(chain, dict) or not isinstance(network, dict) or not isinstance(template, dict):
        raise RuntimeError("Bitcoin Core returned an unexpected RPC response")

    transactions = template.get("transactions")
    if not isinstance(transactions, list):
        raise RuntimeError("getblocktemplate did not return a transactions array")

    txid_verified = 0
    wtxid_verified = 0
    txid_mismatches = 0
    wtxid_mismatches = 0
    parse_errors = 0
    seen_txids: set[str] = set()
    duplicate_txids = 0
    dependency_errors = 0

    for index, tx in enumerate(transactions, start=1):
        try:
            computed_txid, computed_wtxid = transaction_ids(str(tx["data"]))
            supplied_txid = str(tx.get("txid", "")).lower()
            supplied_wtxid = str(tx.get("hash", supplied_txid)).lower()
            if computed_txid == supplied_txid:
                txid_verified += 1
            else:
                txid_mismatches += 1
            if computed_wtxid == supplied_wtxid:
                wtxid_verified += 1
            else:
                wtxid_mismatches += 1
            if computed_txid in seen_txids:
                duplicate_txids += 1
            seen_txids.add(computed_txid)
            for dependency in tx.get("depends", []):
                if not isinstance(dependency, int) or dependency < 1 or dependency >= index:
                    dependency_errors += 1
        except Exception:
            parse_errors += 1

    bits = str(template.get("bits", ""))
    compact_target = decode_compact_target(bits)
    advertised_target = int(str(template.get("target", "0")), 16)
    target_matches = compact_target == advertised_target
    target_within_mainnet_pow_limit = compact_target <= MAINNET_POW_LIMIT

    witness_commitment = str(template.get("default_witness_commitment", "")).lower()
    witness_commitment_valid = (
        len(witness_commitment) == 76
        and witness_commitment.startswith("6a24aa21a9ed")
    )
    rules = [str(rule).lower() for rule in template.get("rules", [])]
    segwit_rule_present = "segwit" in rules

    blocks = int(chain.get("blocks", -1))
    headers = int(chain.get("headers", -1))
    initial_download = bool(chain.get("initialblockdownload", True))
    verification_progress = float(chain.get("verificationprogress", 0.0))
    chain_name = str(chain.get("chain", "unknown"))
    connections = int(network.get("connections", 0))

    required_template_fields = all([
        isinstance(template.get("height"), int),
        isinstance(template.get("version"), int),
        len(str(template.get("previousblockhash", ""))) == 64,
        len(bits) == 8,
        isinstance(template.get("curtime"), int),
        isinstance(template.get("coinbasevalue"), int),
    ])

    checks = {
        "mainnet_chain": chain_name == "main",
        "fully_synchronized": not initial_download and blocks == headers,
        "verification_progress": verification_progress >= 0.9999,
        "template_required_fields": required_template_fields,
        "transaction_parse_complete": parse_errors == 0,
        "txids_match": txid_mismatches == 0 and txid_verified == len(transactions),
        "wtxids_match": wtxid_mismatches == 0 and wtxid_verified == len(transactions),
        "no_duplicate_txids": duplicate_txids == 0,
        "dependencies_valid": dependency_errors == 0,
        "compact_target_matches": target_matches,
        "target_within_mainnet_pow_limit": target_within_mainnet_pow_limit,
        "segwit_rule_present": segwit_rule_present,
        "witness_commitment_format": witness_commitment_valid,
    }
    passed = all(checks.values())

    return {
        "auditVersion": "mainnet-template-audit/1",
        "network": chain_name,
        "nodeVersion": int(network.get("version", 0)),
        "subversion": str(network.get("subversion", ""))[:120],
        "connections": connections,
        "blocks": blocks,
        "headers": headers,
        "initialBlockDownload": initial_download,
        "verificationProgress": verification_progress,
        "bestBlockHash": str(chain.get("bestblockhash", "")),
        "height": int(template.get("height", -1)),
        "previousBlockHash": str(template.get("previousblockhash", "")),
        "version": int(template.get("version", 0)),
        "bits": bits,
        "target": str(template.get("target", "")),
        "targetMatchesCompactBits": target_matches,
        "targetWithinMainnetPowLimit": target_within_mainnet_pow_limit,
        "coinbaseValueSats": int(template.get("coinbasevalue", 0)),
        "transactionCount": len(transactions),
        "txidVerified": txid_verified,
        "wtxidVerified": wtxid_verified,
        "txidMismatches": txid_mismatches,
        "wtxidMismatches": wtxid_mismatches,
        "transactionParseErrors": parse_errors,
        "duplicateTxids": duplicate_txids,
        "dependencyErrors": dependency_errors,
        "witnessCommitmentPresent": bool(witness_commitment),
        "witnessCommitmentFormatValid": witness_commitment_valid,
        "checks": checks,
        "passed": passed,
        "nonceScanningPerformed": False,
        "blockSubmissionPerformed": False,
        "walletKeyAccessed": False,
        "auditedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def receipt_path() -> Path:
    configured = os.environ.get("NEXUS_MINER_RECEIPT_PATH")
    if configured:
        return Path(configured).expanduser()
    return Path.home() / ".nexus" / "miner" / "mainnet-audit-receipts.jsonl"


def verify_receipt_chain(path: Path) -> str:
    previous = "0" * 64
    if not path.exists():
        return previous
    with path.open("r", encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            record = json.loads(line)
            record_hash = str(record.pop("recordHash", ""))
            if record.get("previousHash") != previous:
                raise RuntimeError("receipt chain predecessor mismatch at line " + str(line_number))
            expected = hashlib.sha256(canonical_json(record)).hexdigest()
            if not hmac.compare_digest(record_hash, expected):
                raise RuntimeError("receipt hash mismatch at line " + str(line_number))
            previous = record_hash
    return previous


def append_receipt(job_id: str, audit: dict[str, Any]) -> dict[str, Any]:
    path = receipt_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    previous = verify_receipt_chain(path)
    record = {
        "schema": "nexus-bitcoin-mainnet-audit-receipt/1",
        "jobId": job_id,
        "nodeId": os.environ["NEXUS_MINER_NODE_ID"],
        "previousHash": previous,
        "audit": audit,
        "recordedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    record_hash = hashlib.sha256(canonical_json(record)).hexdigest()
    sealed = dict(record)
    sealed["recordHash"] = record_hash
    with path.open("a", encoding="utf-8", newline="\n") as stream:
        stream.write(canonical_json(sealed).decode("utf-8") + "\n")
        stream.flush()
        os.fsync(stream.fileno())
    return {"path": str(path), "recordHash": record_hash, "previousHash": previous}


def control_request(method: str, route: str, payload: dict[str, Any] | None = None) -> Any:
    base_url = os.environ["NEXUS_MINER_CONTROL_URL"].rstrip("/")
    secret = os.environ["NEXUS_MINER_AGENT_HMAC_SECRET"].encode("utf-8")
    node_id = os.environ["NEXUS_MINER_NODE_ID"]
    body = canonical_json(payload) if payload is not None else b""
    timestamp = str(int(time.time() * 1000))
    nonce = secrets.token_urlsafe(24)
    body_hash = hashlib.sha256(body).hexdigest()
    canonical = "\n".join([method.upper(), route, timestamp, nonce, body_hash])
    signature = hmac.new(secret, canonical.encode("utf-8"), hashlib.sha256).hexdigest()

    request = urllib.request.Request(
        base_url + route,
        data=body if method.upper() != "GET" else None,
        method=method.upper(),
        headers={
            "Content-Type": "application/json",
            "X-Miner-Node-Id": node_id,
            "X-Miner-Timestamp": timestamp,
            "X-Miner-Nonce": nonce,
            "X-Miner-Signature": signature,
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read(1024).decode("utf-8", errors="replace")
        raise RuntimeError("Control plane HTTP " + str(exc.code) + ": " + detail) from exc


def validate_environment() -> None:
    required = [
        "NEXUS_MINER_CONTROL_URL",
        "NEXUS_MINER_AGENT_HMAC_SECRET",
        "NEXUS_MINER_NODE_ID",
    ]
    missing = [name for name in required if not os.environ.get(name)]
    if missing:
        raise RuntimeError("Missing required environment variables: " + ", ".join(missing))
    if len(os.environ["NEXUS_MINER_AGENT_HMAC_SECRET"]) < 32:
        raise RuntimeError("NEXUS_MINER_AGENT_HMAC_SECRET must be at least 32 characters")
    if not all(ch.isalnum() or ch in "._:-" for ch in os.environ["NEXUS_MINER_NODE_ID"]):
        raise RuntimeError("NEXUS_MINER_NODE_ID contains unsupported characters")

    parsed = urllib.parse.urlparse(os.environ["NEXUS_MINER_CONTROL_URL"])
    local_http = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
    if parsed.scheme != "https" and not local_http:
        raise RuntimeError("The control-plane URL must use HTTPS except for loopback development")


def send_heartbeat() -> None:
    control_request("POST", "/api/miner/agent/heartbeat", {
        "platform": platform.platform()[:80],
        "pythonVersion": platform.python_version(),
        "agentVersion": AGENT_VERSION,
    })


def process_job(job: dict[str, Any]) -> None:
    job_id = str(job.get("id", ""))
    if job.get("operation") != "mainnet_template_audit" or job.get("network") != "main":
        raise RuntimeError("Refusing unsupported miner operation")
    try:
        audit = audit_mainnet_template()
        receipt = append_receipt(job_id, audit)
        audit["localReceipt"] = receipt
        control_request("POST", "/api/miner/agent/result", {
            "jobId": job_id,
            "success": bool(audit["passed"]),
            "audit": audit,
            "error": None if audit["passed"] else "One or more mainnet template audit checks failed",
        })
    except Exception as exc:
        control_request("POST", "/api/miner/agent/result", {
            "jobId": job_id,
            "success": False,
            "audit": {
                "auditVersion": "mainnet-template-audit/1",
                "passed": False,
                "error": str(exc)[:500],
                "nonceScanningPerformed": False,
                "blockSubmissionPerformed": False,
                "walletKeyAccessed": False,
            },
            "error": str(exc)[:500],
        })


def main() -> int:
    validate_environment()
    receipt_path_value = receipt_path()
    verify_receipt_chain(receipt_path_value)
    print("Nexus Miner Node Agent " + AGENT_VERSION)
    print("Mode: authenticated mainnet template audit only")
    print("Nonce scan: disabled | Block submission: disabled | Wallet keys: inaccessible")

    poll_seconds = max(2, min(30, int(os.environ.get("NEXUS_MINER_POLL_SECONDS", "5"))))
    once = "--once" in sys.argv[1:]
    while True:
        try:
            send_heartbeat()
            response = control_request("GET", "/api/miner/agent/next-job")
            job = response.get("job")
            if job:
                print("Received mainnet audit job " + str(job.get("id", "")))
                process_job(job)
                print("Completed audit job " + str(job.get("id", "")))
            elif once:
                return 0
        except KeyboardInterrupt:
            return 0
        except Exception as exc:
            print("Agent warning: " + str(exc)[:500], file=sys.stderr)
        if once:
            return 0
        time.sleep(poll_seconds)


if __name__ == "__main__":
    raise SystemExit(main())
