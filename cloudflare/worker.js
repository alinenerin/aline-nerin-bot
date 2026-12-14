const MAX_BODY_BYTES = 1_000_000;
const MAX_INBOX_LIMIT = 200;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function secureEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const aa = new Uint8Array(ha), bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

function bearer(request) {
  const value = request.headers.get("authorization") || "";
  const match = /^Bearer ([^\s]+)$/i.exec(value);
  return match ? match[1] : "";
}

export function parseInbound(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const msg = payload.message;
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
  const meta = msg.metadata && typeof msg.metadata === "object" ? msg.metadata : {};
  if (meta.from_me !== false) return null;
  const sender = msg.sender && typeof msg.sender === "object" ? msg.sender : {};
  const channel = msg.channel_id;
  const senderId = sender.identifier;
  const messageId = msg._id;
  if (![channel, senderId, messageId].every(x => typeof x === "string" && x.trim())) return null;
  const contents = Array.isArray(msg.contents) ? msg.contents : [];
  const textItem = contents.find(x => x && x.type === "TEXT" && typeof x.message === "string" && x.message.trim());
  if (!textItem) return null;
  return { message_id: messageId, channel_id: channel, sender_id: senderId, text: textItem.message.trim() };
}

export function classify(text) {
  const t = String(text || "").toLowerCase().trim();
  if (["não quero", "nao quero", "stop", "remover", "unsubscribe"].some(x => t.includes(x)) || /\bpare\b/.test(t)) return "opt_out";
  if (["comprovante", "paguei", "pagamento feito", "payment sent"].some(x => t.includes(x))) return "comprovante";
  if (["golpe", "fake", "fraude", "confiável", "confiavel", "scam"].some(x => t.includes(x))) return "desconfianca";
  if (["amostra", "prévia", "previa", "prova", "mostra"].some(x => t.includes(x))) return "amostra";
  if (["videochamada", "vídeo chamada", "video chamada", "chamada privada", "video call"].some(x => t.includes(x))) return "videochamada";
  if (["vip", "grupo", "diário", "diario"].some(x => t.includes(x))) return "vip";
  if (["pack", "25 fotos", "75 vídeos", "75 videos"].some(x => t.includes(x))) return "pack";
  if (["pix", "vou pagar", "pagar agora", "pay now"].some(x => t.includes(x))) return "pagamento";
  if (["menor", "17 anos", "16 anos", "15 anos", "14 anos", "13 anos", "12 anos", "11 anos", "10 anos", "underage", "i'm 17", "im 17"].some(x => t.includes(x))) return "menoridade";
  return "geral";
}

const WELCOME = `oii, bb 😏 seja bem-vindo ao meu cantinho reservado 🩷\n\nse vc quer algo especial pra curtir com calma, escolhe a opção que combina mais com vc:\n\n📦 PACK — R$ 15\n25 fotos, 75 vídeos e uma videochamada combinada 😏\n\n💎 VIP — R$ 29,90\npagamento único, sem mensalidade, com acesso permanente ao grupo, fotos, vídeos e vídeos ao vivo 🩷\n\nquer um conteúdo fechado e completo? escolhe o PACK.\nquer acompanhar tudo de pertinho e continuar recebendo novidades? entra no VIP.\n\nme diz qual vc quer conhecer melhor: PACK ou VIP? 💋`;

export function createDraft(intent) {
  switch (intent) {
    case "opt_out": return { text: "tudo bem, bb 🩷 se cuida. não vou mais te chamar.", needs_human: false };
    case "menoridade": return { text: "não posso continuar essa conversa. se cuida.", needs_human: true };
    case "comprovante": return { text: "recebi sua mensagem 🩷 o pagamento precisa ser conferido antes da liberação. vou encaminhar pra verificação manual.", needs_human: true };
    case "desconfianca": return { text: "entendo sua preocupação, anjo. prefiro deixar tudo bem claro antes de qualquer pagamento e não quero que vc faça nada sem se sentir confortável.", needs_human: false };
    case "amostra": return { text: "ainda não tenho uma amostra cadastrada pra enviar, bb 🩷 posso te explicar direitinho o que vem no pack.", needs_human: false };
    case "videochamada": return { text: "a videochamada do pack é combinada à parte; preciso confirmar disponibilidade e detalhes antes de te passar certinho 🩷", needs_human: true };
    case "pack": return { text: "o pack custa R$ 15 e vem com 25 fotos, 75 vídeos e uma videochamada combinada 😏", needs_human: false };
    case "vip": return { text: "o vip custa R$ 29,90 em pagamento único, sem mensalidade 🩷 vc fica com acesso permanente ao grupo, com fotos, vídeos e vídeos ao vivo 😏", needs_human: false };
    case "pagamento": return { text: "posso encaminhar seu interesse pra concluir a compra 🩷 não envie dados bancários nem códigos por aqui. a liberação acontece só depois da confirmação do pagamento.", needs_human: true };
    default: return { text: WELCOME, needs_human: false };
  }
}

async function authorized(request, expected) {
  return secureEqual(bearer(request), expected || "");
}

async function saveInbound(db, event) {
  const convId = `${event.channel_id}:${event.sender_id}`;
  const already = await db.prepare("SELECT message_id FROM inbound WHERE message_id = ?1").bind(event.message_id).first();
  if (already) return { accepted: true, duplicate: true };
  const conversation = await db.prepare("SELECT opt_out FROM conversations WHERE id = ?1").bind(convId).first();
  if (conversation?.opt_out) {
    const result = await db.prepare(`INSERT OR IGNORE INTO inbound
      (message_id, channel_id, sender_id, conversation_id, message_text, reply_draft, intent, needs_human, received_at, status)
      VALUES (?1, ?2, ?3, ?4, ?5, '', 'opt_out', 0, ?6, 'SUPPRESSED')`)
      .bind(event.message_id, event.channel_id, event.sender_id, convId, event.text, Date.now()).run();
    return { accepted: result.meta?.changes === 1, duplicate: result.meta?.changes !== 1, status: "SUPPRESSED", needs_human: false };
  }
  const intent = classify(event.text);
  const draft = createDraft(intent);
  const status = "DRAFT";
  const stmts = [
    db.prepare(`INSERT OR IGNORE INTO inbound
      (message_id, channel_id, sender_id, conversation_id, message_text, reply_draft, intent, needs_human, received_at, status)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
      .bind(event.message_id, event.channel_id, event.sender_id, convId, event.text, draft.text, intent, draft.needs_human ? 1 : 0, Date.now(), status),
  ];
  if (intent === "opt_out") {
    stmts.push(db.prepare(`INSERT INTO conversations (id, opt_out, updated_at) VALUES (?1, 1, ?2)
      ON CONFLICT(id) DO UPDATE SET opt_out = 1, updated_at = excluded.updated_at`).bind(convId, Date.now()));
  } else {
    stmts.push(db.prepare(`INSERT INTO conversations (id, opt_out, updated_at) VALUES (?1, 0, ?2)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`).bind(convId, Date.now()));
  }
  const results = await db.batch(stmts);
  const inserted = results?.[0]?.meta?.changes === 1;
  return { accepted: inserted, duplicate: !inserted, status, needs_human: draft.needs_human };
}

async function listInbox(db, limit) {
  const safeLimit = Math.max(1, Math.min(Number.parseInt(limit || "50", 10) || 50, MAX_INBOX_LIMIT));
  const result = await db.prepare(`SELECT message_id, channel_id, sender_id, message_text, reply_draft, intent, needs_human, received_at, status
    FROM inbound ORDER BY received_at DESC LIMIT ?1`).bind(safeLimit).all();
  return result.results || [];
}

async function inboxItem(db, id) {
  return db.prepare(`SELECT message_id, channel_id, sender_id, message_text, reply_draft, intent, needs_human, received_at, status
    FROM inbound WHERE message_id = ?1`).bind(id).first();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, mode: "receive_only", outbound_messages: false });
    if (request.method === "POST" && url.pathname === "/webhook") {
      if (!await authorized(request, env.OMNI_WEBHOOK_TOKEN)) return json({ error: "unauthorized" }, 401);
      const rawLength = request.headers.get("content-length");
      const length = rawLength === null ? null : Number(rawLength);
      if (length !== null && (!Number.isSafeInteger(length) || length < 0 || length > MAX_BODY_BYTES))
        return json({ error: "invalid_payload_size" }, 413);
      if (!request.body) return json({ error: "invalid_payload_size" }, 413);
      const reader = request.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel();
          return json({ error: "invalid_payload_size" }, 413);
        }
        chunks.push(value);
      }
      if (!total) return json({ error: "invalid_payload_size" }, 413);
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      let payload;
      try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
      catch { return json({ error: "invalid_json" }, 400); }
      const event = parseInbound(payload);
      if (!event) return json({ accepted: false, reason: "ignored" }, 202);
      const result = await saveInbound(env.DB, event);
      return json(result, 202);
    }
    if (request.method === "GET" && (url.pathname === "/inbox" || url.pathname.startsWith("/inbox/"))) {
      if (!await authorized(request, env.INBOX_TOKEN)) return json({ error: "unauthorized" }, 401);
      if (url.pathname === "/inbox") return json({ items: await listInbox(env.DB, url.searchParams.get("limit")) });
      const messageId = decodeURIComponent(url.pathname.slice("/inbox/".length));
      if (!messageId || messageId.includes("/")) return json({ error: "not_found" }, 404);
      const item = await inboxItem(env.DB, messageId);
      return item ? json(item) : json({ error: "not_found" }, 404);
    }
    return json({ error: "not_found" }, 404);
  },
};
