// Baixa o áudio do WhatsApp e transcreve (ElevenLabs Scribe ou OpenAI).
import { tokenDe } from "./whatsapp.js";

const GRAPH = "https://graph.facebook.com/v21.0";
const MAX_BYTES = 10 * 1024 * 1024;

async function baixarMidia(clinica, mediaId) {
  const auth = { Authorization: `Bearer ${tokenDe(clinica)}` };
  const meta = await fetch(`${GRAPH}/${mediaId}`, { headers: auth }).then((r) => r.json());
  if (!meta.url) throw new Error("mídia sem URL: " + JSON.stringify(meta));
  if (meta.file_size > MAX_BYTES) throw new Error("áudio grande demais");
  const r = await fetch(meta.url, { headers: auth });
  if (!r.ok) throw new Error("falha ao baixar mídia " + r.status);
  return r.blob();
}

async function transcreverElevenLabs(blob) {
  const form = new FormData();
  form.append("file", blob, "audio.ogg");
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v1");
  form.append("language_code", "por");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
    body: form,
  });
  if (!r.ok) throw new Error("ElevenLabs " + r.status + " " + (await r.text()));
  return (await r.json()).text;
}

async function transcreverOpenAI(blob) {
  const form = new FormData();
  form.append("file", blob, "audio.ogg");
  form.append("model", process.env.OPENAI_STT_MODEL || "gpt-4o-mini-transcribe");
  form.append("language", "pt");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form,
  });
  if (!r.ok) throw new Error("OpenAI " + r.status + " " + (await r.text()));
  return (await r.json()).text;
}

// Texto transcrito, ou null se falhar.
export async function transcreverAudio(clinica, mediaId) {
  try {
    const blob = await baixarMidia(clinica, mediaId);
    const texto = process.env.TRANSCRICAO === "openai" ? await transcreverOpenAI(blob) : await transcreverElevenLabs(blob);
    return texto?.trim() || null;
  } catch (e) {
    console.error("Erro na transcrição:", e.message);
    return null;
  }
}
