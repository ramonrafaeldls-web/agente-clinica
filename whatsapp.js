// Envio pela WhatsApp Cloud API oficial. Cada clínica tem seu número (phone_number_id);
// o token pode ser da clínica ou um token único do seu app (WHATSAPP_TOKEN).
const API = "https://graph.facebook.com/v21.0";

const tokenDe = (clinica) => clinica.whatsapp_token || process.env.WHATSAPP_TOKEN;

async function post(clinica, body) {
  const r = await fetch(`${API}/${clinica.phone_number_id}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenDe(clinica)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
  });
  if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function enviarTexto(clinica, para, texto) {
  return post(clinica, { to: para, type: "text", text: { body: texto.slice(0, 4096) } });
}

// Marca como lida e mostra "digitando..." (some ao enviar ou em ~25s).
export async function marcarLidaDigitando(clinica, messageId) {
  if (!messageId) return;
  await post(clinica, { status: "read", message_id: messageId, typing_indicator: { type: "text" } }).catch(() => {});
}

export { tokenDe };
