import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from nexus_bitcoin_core_agent import (  # noqa: E402
    DEFAULT_PAYOUT_ADDRESS,
    build_coinbase_transaction,
    payout_script_pubkey,
    transaction_ids,
)
from cryptic_bitcoin.bitcoin_receipt import (  # noqa: E402
    build_block_170_receipt,
    compact_to_target,
    double_sha256,
    merkle_root,
)


def make_non_witness_transaction() -> bytes:
    version = b"\x01\x00\x00\x00"
    txin = (
        b"\x01"
        + b"\x11" * 32
        + b"\x00\x00\x00\x00"
        + b"\x00"
        + b"\xff\xff\xff\xff"
    )
    txout = b"\x01" + (1000).to_bytes(8, "little") + b"\x00"
    return version + txin + txout + b"\x00" * 4


def make_witness_transaction() -> bytes:
    version = b"\x02\x00\x00\x00"
    marker_flag = b"\x00\x01"
    txin = (
        b"\x01"
        + b"\x22" * 32
        + b"\x01\x00\x00\x00"
        + b"\x00"
        + b"\xff\xff\xff\xff"
    )
    txout = b"\x01" + (2000).to_bytes(8, "little") + b"\x00"
    witness = b"\x01\x01\x42"
    return version + marker_flag + txin + txout + witness + b"\x00" * 4


class BitcoinMinerNodeUnitTests(unittest.TestCase):
    def test_block_170_reference_fixture(self):
        receipt = build_block_170_receipt()
        self.assertEqual(receipt.height, 170)
        self.assertTrue(receipt.target_valid)
        self.assertTrue(receipt.expected_hash_match)

    def test_mainnet_compact_target(self):
        self.assertEqual(
            compact_to_target(0x1D00FFFF),
            int("00000000ffff0000000000000000000000000000000000000000000000000000", 16),
        )

    def test_non_witness_transaction_ids(self):
        raw = make_non_witness_transaction()
        txid, wtxid = transaction_ids(raw.hex())
        self.assertEqual(txid, wtxid)

    def test_witness_transaction_ids(self):
        raw = make_witness_transaction()
        txid, wtxid = transaction_ids(raw.hex())
        self.assertNotEqual(txid, wtxid)
        self.assertEqual(wtxid, double_sha256(raw)[::-1].hex())

    def test_mainnet_payout_address_is_p2sh(self):
        script = payout_script_pubkey(DEFAULT_PAYOUT_ADDRESS, "main")
        self.assertEqual(len(script), 23)
        self.assertEqual(script[:2], b"\xa9\x14")
        self.assertEqual(script[-1:], b"\x87")

    def test_coinbase_txid_reconstruction(self):
        script = payout_script_pubkey(DEFAULT_PAYOUT_ADDRESS, "main")
        coinbase, expected_txid, script_sig_length = build_coinbase_transaction(
            height=900000,
            value=3_125_000_000,
            payout_script=script,
            flags=b"/NEXUS/",
            extranonce=7,
        )
        actual_txid, _ = transaction_ids(coinbase.hex())
        self.assertEqual(actual_txid, expected_txid)
        self.assertGreaterEqual(script_sig_length, 2)
        self.assertLessEqual(script_sig_length, 100)

    def test_witness_commitment_reconstruction_material(self):
        raw = make_witness_transaction()
        _, wtxid = transaction_ids(raw.hex())
        witness_root = merkle_root(["00" * 32, wtxid])
        commitment = double_sha256(bytes.fromhex(witness_root)[::-1] + b"\x00" * 32)
        commitment_script = bytes.fromhex("6a24aa21a9ed") + commitment
        self.assertEqual(len(commitment_script), 38)
        script = payout_script_pubkey(DEFAULT_PAYOUT_ADDRESS, "main")
        coinbase, _, _ = build_coinbase_transaction(
            height=900000,
            value=3_125_000_000,
            payout_script=script,
            witness_commitment=commitment_script.hex(),
        )
        self.assertEqual(len(coinbase) > 0, True)


if __name__ == "__main__":
    unittest.main()
