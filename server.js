// Servidor: webhook do WhatsApp (todas as clínicas) + painel administrativo.
import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { getClinicaPorNumero } from "./db.js";
import { tratarMensagem } from "./core.js";
import { api } from "./painel.js";

export const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => (req.rawBody = buf) }));

// ---------- Webhook da Meta ----------
app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  res.sendStatus(403);
});

function assinaturaValida(req) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const esperado = "sha256=" + crypto.createHmac("sha256", secret).update(req.rawBody || "").digest("hex");
  const recebido = req.get("x-hub-signature-256") || "";
  return esperado.length === recebido.length && crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido));
}

app.post("/webhook", (req, res) => {
  if (!assinaturaValida(req)) return res.sendStatus(401);
  res.sendStatus(200); // responde rápido; a Meta reenvia se demorar
  for (const entry of req.body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value || {};
      const clinica = getClinicaPorNumero(v.metadata?.phone_number_id);
      if (!clinica) {
        if (v.messages) console.warn("Mensagem para número sem clínica cadastrada:", v.metadata?.phone_number_id);
        continue;
      }
      const nomes = Object.fromEntries((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages ?? []) {
        tratarMensagem(clinica, { ...m, nome: nomes[m.from] }).catch((e) => console.error("Erro:", e));
      }
    }
  }
});

// ---------- Painel ----------
app.use("/api", api);
app.use(express.static(path.resolve("public")));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ erro: "Erro interno" });
});

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve("src/server.js")) {
  if (!process.env.ADMIN_PASSWORD) console.warn("⚠️  Defina ADMIN_PASSWORD no .env para entrar no painel.");
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Painel: http://localhost:${port}  |  Webhook: /webhook`));
}
