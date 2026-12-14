"""Receive-only Omni webhook and authenticated inbox for Ly.

No outbound message is sent by this module. Each inbound event is deduplicated,
scoped by channel + sender, persisted, and given a deterministic reply draft.
"""
import json
import os
import sqlite3
import time
from pathlib import Path
from ly_core import LyMemory, reply_for


def open_db(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("""CREATE TABLE IF NOT EXISTS inbound (
      message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, sender_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL, message_text TEXT NOT NULL, reply_draft TEXT NOT NULL,
      intent TEXT NOT NULL, needs_human INTEGER NOT NULL, received_at REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT'
    )""")
    db.commit()
    return db


def parse_inbound(payload):
    """Return normalized inbound text event; ignore own messages/non-text events."""
    if not isinstance(payload, dict):
        return None
    msg = payload.get("message")
    if not isinstance(msg, dict):
        return None
    metadata = msg.get("metadata") or {}
    # Fail closed: only process events explicitly marked as received from contact.
    if metadata.get("from_me") is not False:
        return None
    channel_id = msg.get("channel_id")
    sender = msg.get("sender") or {}
    sender_id = sender.get("identifier")
    message_id = msg.get("_id")
    if not all(isinstance(x, str) and x.strip() for x in (channel_id, sender_id, message_id)):
        return None
    text = None
    for content in msg.get("contents") or []:
        if isinstance(content, dict) and content.get("type") == "TEXT":
            candidate = content.get("message")
            if isinstance(candidate, str) and candidate.strip():
                text = candidate.strip()
                break
    if text is None:
        return None
    return {"message_id": message_id, "channel_id": channel_id,
            "sender_id": sender_id, "text": text}


def ingest(payload, db_path):
    event = parse_inbound(payload)
    if event is None:
        return {"accepted": False, "reason": "ignored"}
    conv_id = f"{event['channel_id']}:{event['sender_id']}"
    db = open_db(db_path)
    try:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT 1 FROM inbound WHERE message_id=?", (event["message_id"],)).fetchone()
        if existing:
            db.rollback()
            return {"accepted": True, "duplicate": True}
        memory = LyMemory(db_path + ".memory")
        if memory.opted_out(conv_id):
            cur = db.execute("""INSERT OR IGNORE INTO inbound
              (message_id, channel_id, sender_id, conversation_id, message_text,
               reply_draft, intent, needs_human, received_at, status)
              VALUES (?, ?, ?, ?, ?, '', 'opt_out', 0, ?, 'SUPPRESSED')""",
              (event["message_id"], event["channel_id"], event["sender_id"], conv_id,
               event["text"], time.time()))
            db.commit()
            return {"accepted": cur.rowcount == 1, "duplicate": cur.rowcount != 1,
                    "status": "SUPPRESSED", "needs_human": False}
        result = reply_for(event["text"], memory, conv_id)
        cur = db.execute("""INSERT OR IGNORE INTO inbound
          (message_id, channel_id, sender_id, conversation_id, message_text,
           reply_draft, intent, needs_human, received_at, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT')""",
          (event["message_id"], event["channel_id"], event["sender_id"], conv_id,
           event["text"], result.text, result.intent, int(result.needs_human), time.time()))
        db.commit()
        return {"accepted": cur.rowcount == 1, "duplicate": cur.rowcount != 1,
                "status": "DRAFT", "needs_human": result.needs_human}
    finally:
        db.close()


def list_inbox(db_path, limit=50):
    db = open_db(db_path)
    try:
        rows = db.execute("SELECT message_id, channel_id, sender_id, message_text, reply_draft, intent, needs_human, received_at, status FROM inbound ORDER BY received_at DESC LIMIT ?", (max(1, min(int(limit), 200)),)).fetchall()
        return [dict(row) for row in rows]
    finally:
        db.close()


def inbox_item(db_path, message_id):
    db = open_db(db_path)
    try:
        row = db.execute("SELECT message_id, channel_id, sender_id, message_text, reply_draft, intent, needs_human, received_at, status FROM inbound WHERE message_id=?", (message_id,)).fetchone()
        return dict(row) if row else None
    finally:
        db.close()
