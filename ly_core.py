"""Núcleo comercial da Ly, sem execução de mensagens no canal."""
from dataclasses import dataclass
from pathlib import Path
import os
import re
import sqlite3
import time

PACK_PRICE = os.getenv("LY_PACK_PRICE", "R$ 15")
VIP_PRICE = os.getenv("LY_VIP_PRICE", "R$ 29,90")

WELCOME = """oii, bb 😏 seja bem-vindo ao meu cantinho reservado 🩷

se vc quer algo especial pra curtir com calma, escolhe a opção que combina mais com vc:

📦 PACK — {pack_price}
25 fotos, 75 vídeos e uma videochamada combinada 😏

💎 VIP — {vip_price}
pagamento único, sem mensalidade, com acesso permanente ao grupo, fotos, vídeos e vídeos ao vivo 🩷

quer um conteúdo fechado e completo? escolhe o PACK.
quer acompanhar tudo de pertinho e continuar recebendo novidades? entra no VIP.

me diz qual vc quer conhecer melhor: PACK ou VIP? 💋""".format(pack_price=PACK_PRICE, vip_price=VIP_PRICE)

@dataclass
class Reply:
    text: str
    intent: str
    needs_human: bool = False

class LyMemory:
    def __init__(self, path="ly_memory.sqlite3"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, summary TEXT DEFAULT '', last_offer TEXT DEFAULT '', opt_out INTEGER DEFAULT 0, updated REAL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS messages (conversation_id TEXT, role TEXT, text TEXT, created REAL)")
        self.db.commit()

    def add(self, conversation_id, role, text):
        self.db.execute("INSERT INTO messages VALUES (?, ?, ?, ?)", (conversation_id, role, text, time.time()))
        self.db.execute("INSERT INTO conversations(id, updated) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated", (conversation_id, time.time()))
        self.db.commit()

    def recent(self, conversation_id, limit=10):
        rows = self.db.execute("SELECT role, text FROM messages WHERE conversation_id=? ORDER BY created DESC LIMIT ?", (conversation_id, limit)).fetchall()
        return list(reversed(rows))

    def set_offer(self, conversation_id, offer):
        self.db.execute("UPDATE conversations SET last_offer=?, updated=? WHERE id=?", (offer, time.time(), conversation_id))
        self.db.commit()

    def opted_out(self, conversation_id):
        row = self.db.execute("SELECT opt_out FROM conversations WHERE id=?", (conversation_id,)).fetchone()
        return bool(row and row[0])

    def opt_out(self, conversation_id):
        self.db.execute("INSERT INTO conversations(id, opt_out, updated) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET opt_out=1, updated=excluded.updated", (conversation_id, time.time()))
        self.db.commit()


def classify(text):
    t = text.lower().strip()
    if any(x in t for x in ("não quero", "nao quero", "stop", "remover", "unsubscribe")) or re.search(r"\bpare\b", t): return "opt_out"
    if any(x in t for x in ("comprovante", "paguei", "pagamento feito", "payment sent")): return "comprovante"
    if any(x in t for x in ("golpe", "fake", "fraude", "confiável", "confiavel", "scam")): return "desconfianca"
    if any(x in t for x in ("amostra", "prévia", "previa", "prova", "mostra")): return "amostra"
    if any(x in t for x in ("videochamada", "vídeo chamada", "video chamada", "chamada privada", "video call")): return "videochamada"
    if any(x in t for x in ("vip", "grupo", "diário", "diario")): return "vip"
    if any(x in t for x in ("pack", "25 fotos", "75 vídeos", "75 videos")): return "pack"
    if any(x in t for x in ("pix", "vou pagar", "pagar agora", "pay now")): return "pagamento"
    if any(x in t for x in ("menor", "17 anos", "16 anos", "15 anos", "14 anos", "13 anos", "12 anos", "11 anos", "10 anos", "underage", "i'm 17", "im 17")): return "menoridade"
    return "geral"


def reply_for(text, memory=None, conversation_id="local"):
    """Retorna rascunho determinístico; pagamento/acesso exigem validação humana."""
    memory = memory or LyMemory(":memory:")
    intent = classify(text)
    if memory.opted_out(conversation_id): return Reply("tudo bem, bb 🩷 não vou mais te chamar.", intent)
    memory.add(conversation_id, "user", text)
    human = False
    if intent == "opt_out":
        memory.opt_out(conversation_id); answer = "tudo bem, bb 🩷 se cuida. não vou mais te chamar."
    elif intent == "menoridade":
        answer = "não posso continuar essa conversa. se cuida."; human = True
    elif intent == "comprovante":
        answer = "recebi sua mensagem 🩷 o pagamento precisa ser conferido antes da liberação. vou encaminhar pra verificação manual."; human = True
    elif intent == "desconfianca":
        answer = "entendo sua preocupação, anjo. prefiro deixar tudo bem claro antes de qualquer pagamento e não quero que vc faça nada sem se sentir confortável."
    elif intent == "amostra":
        answer = "ainda não tenho uma amostra cadastrada pra enviar, bb 🩷 posso te explicar direitinho o que vem no pack."
    elif intent == "videochamada":
        answer = "a videochamada do pack é combinada à parte; preciso confirmar disponibilidade e detalhes antes de te passar certinho 🩷"; human = True
    elif intent == "pack":
        memory.set_offer(conversation_id, "pack")
        answer = f"o pack custa {PACK_PRICE} e vem com 25 fotos, 75 vídeos e uma videochamada combinada 😏"
    elif intent == "vip":
        memory.set_offer(conversation_id, "vip")
        answer = f"o vip custa {VIP_PRICE} em pagamento único, sem mensalidade 🩷 vc fica com acesso permanente ao grupo, com fotos, vídeos e vídeos ao vivo 😏"
    elif intent == "pagamento":
        answer = "posso encaminhar seu interesse pra concluir a compra 🩷 não envie dados bancários nem códigos por aqui. a liberação acontece só depois da confirmação do pagamento."; human = True
    else:
        answer = WELCOME
    memory.add(conversation_id, "assistant", answer)
    return Reply(answer, intent, human)
