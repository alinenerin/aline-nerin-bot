import tempfile
import unittest
from pathlib import Path
from omni_gateway import ingest, list_inbox, parse_inbound


def event(mid="m1", channel="c1", sender="5511999999999", text="oi"):
    return {"messageEventType": "NEW_MESSAGE", "message": {
        "_id": mid, "channel_id": channel,
        "metadata": {"from_me": False, "middleware": "META_WHATSAPP"},
        "sender": {"identifier": sender},
        "contents": [{"type": "TEXT", "message": text}]
    }}

class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = str(Path(self.tmp.name) / "inbox.sqlite3")
    def tearDown(self):
        self.tmp.cleanup()
    def test_parse_and_draft_without_send(self):
        result = ingest(event(text="quero saber do pack"), self.db)
        self.assertEqual(result["status"], "DRAFT")
        rows = list_inbox(self.db)
        self.assertEqual(len(rows), 1)
        self.assertIn("R$ 15", rows[0]["reply_draft"])
    def test_duplicate_is_idempotent(self):
        ingest(event(), self.db)
        result = ingest(event(), self.db)
        self.assertTrue(result["duplicate"])
        self.assertEqual(len(list_inbox(self.db)), 1)
    def test_channels_isolate_same_sender(self):
        ingest(event(mid="1", channel="c1"), self.db)
        ingest(event(mid="2", channel="c2"), self.db)
        self.assertEqual(len(list_inbox(self.db)), 2)
        self.assertEqual({r["channel_id"] for r in list_inbox(self.db)}, {"c1", "c2"})
    def test_own_and_non_text_events_ignored(self):
        own = event(); own["message"]["metadata"]["from_me"] = True
        self.assertIsNone(parse_inbound(own))
        nontext = event(); nontext["message"]["contents"] = [{"type": "IMAGE"}]
        self.assertIsNone(parse_inbound(nontext))
    def test_unknown_age_flags_human(self):
        ingest(event(text="tenho 17 anos"), self.db)
        row = list_inbox(self.db)[0]
        self.assertEqual(row["intent"], "menoridade")
        self.assertTrue(row["needs_human"])
    def test_optout_suppresses_future_reply_drafts(self):
        first = ingest(event(mid="stop", text="pare"), self.db)
        second = ingest(event(mid="after", text="oi de novo"), self.db)
        self.assertEqual(first["status"], "DRAFT")
        self.assertEqual(second["status"], "SUPPRESSED")
        rows = {r["message_id"]: r for r in list_inbox(self.db)}
        self.assertEqual(rows["after"]["reply_draft"], "")
    def test_missing_from_me_is_ignored(self):
        e = event(); del e["message"]["metadata"]["from_me"]
        self.assertIsNone(parse_inbound(e))

if __name__ == "__main__":
    unittest.main()
