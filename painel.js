// API do painel administrativo (só você, várias clínicas). Login por senha única (ADMIN_PASSWORD).
import crypto from "node:crypto";
import express from "express";
import * as d from "./db.js";
import { db, agora } from "./db.js";
import { horariosLivres, ocupado, hojeLocalIso } from "./tools.js";
import { tratarMensagem } from "./core.js";
import { enviarTexto } from "./whatsapp.js";

export const api = express.Router();

// ---------- autenticação ----------
const SEGREDO = () => process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || "troque-isto";
const assinar = (v) => crypto.createHmac("sha256", SEGREDO()).update(v).digest("hex");
const COOKIE = "painel_sessao";

function sessaoValida(req) {
  const c = (req.headers.cookie || "").split(";").map((s) => s.trim()).find((s) => s.startsWith(COOKIE + "="));
  if (!c) return false;
  const [exp, sig] = decodeURIComponent(c.slice(COOKIE.length + 1)).split(".");
  if (!exp || !sig || Number(exp) < agora()) return false;
  const esperado = assinar(exp);
  return sig.length === esperado.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado));
}

const tentativas = new Map(); // limite simples contra força bruta
api.post("/login", (req, res) => {
  const ip = req.ip;
  const t = tentativas.get(ip) || { n: 0, desde: agora() };
  if (agora() - t.desde > 15 * 60000) Object.assign(t, { n: 0, desde: agora() });
  if (t.n >= 10) return res.status(429).json({ erro: "Muitas tentativas. Espere 15 minutos." });
  const senha = String(req.body?.senha || "");
  const certa = process.env.ADMIN_PASSWORD || "";
  const ok = certa && senha.length === certa.length && crypto.timingSafeEqual(Buffer.from(senha), Buffer.from(certa));
  if (!ok) {
    t.n++;
    tentativas.set(ip, t);
    return res.status(401).json({ erro: "Senha incorreta" });
  }
  tentativas.delete(ip);
  const exp = String(agora() + 7 * 86400000);
  const seguro = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(exp + "." + assinar(exp))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${seguro}`);
  res.json({ ok: true });
});

api.post("/logout", (_req, res) => {
  res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

api.use((req, res, next) => (sessaoValida(req) ? next() : res.status(401).json({ erro: "Faça login" })));
api.get("/me", (_req, res) => res.json({ ok: true }));

// ---------- helpers ----------
const SEM_TESTE = "telefone NOT LIKE 'teste%'";
function clinicaOu404(req, res) {
  const c = d.getClinica(Number(req.params.id));
  if (!c) res.status(404).json({ erro: "Clínica não encontrada" });
  return c;
}
const publica = (c) => ({
  ...c,
  config: d.configDe(c),
  whatsapp_token: undefined,
  tem_token: !!c.whatsapp_token,
});

// ---------- clínicas ----------
api.get("/clinicas", (_req, res) => {
  const inicioDia = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" }) + "T00:00:00-03:00").getTime();
  const lista = db.prepare("SELECT * FROM clinicas ORDER BY nome").all().map((c) => ({
    ...publica(c),
    base: undefined,
    conversas_hoje: db.prepare(`SELECT COUNT(DISTINCT telefone) n FROM mensagens WHERE clinica_id = ? AND autor = 'paciente' AND criado_em >= ? AND ${SEM_TESTE}`).get(c.id, inicioDia).n,
    aguardando_humano: db.prepare(`SELECT COUNT(*) n FROM contatos WHERE clinica_id = ? AND handoff_ate > ? AND ${SEM_TESTE}`).get(c.id, agora()).n,
    nao_lidas: db.prepare(`SELECT COALESCE(SUM(nao_lidas),0) n FROM contatos WHERE clinica_id = ? AND ${SEM_TESTE}`).get(c.id).n,
  }));
  res.json(lista);
});

api.post("/clinicas", (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  if (!nome) return res.status(400).json({ erro: "Informe o nome" });
  const r = db
    .prepare("INSERT INTO clinicas (nome, base, config, bot_ativo, criado_em) VALUES (?, ?, ?, 0, ?)")
    .run(nome, d.BASE_PADRAO, JSON.stringify(d.CONFIG_PADRAO), agora());
  res.json(publica(d.getClinica(r.lastInsertRowid)));
});

api.get("/clinicas/:id", (req, res) => {
  const c = clinicaOu404(req, res);
  if (c) res.json(publica(c));
});

api.put("/clinicas/:id", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const b = req.body || {};
  const campos = {};
  for (const k of ["nome", "phone_number_id", "numero_recepcao", "base"]) if (k in b) campos[k] = String(b[k] ?? "").trim() || null;
  if (b.whatsapp_token) campos.whatsapp_token = String(b.whatsapp_token).trim();
  if ("bot_ativo" in b) campos.bot_ativo = b.bot_ativo ? 1 : 0;
  if (b.config) {
    const cfg = { ...d.configDe(c), ...b.config };
    for (const [dia, faixas] of Object.entries(cfg.expediente || {})) {
      if (!Array.isArray(faixas) || faixas.length % 2 || faixas.some((h) => !/^\d{2}:\d{2}$/.test(h)))
        return res.status(400).json({ erro: `Expediente inválido no dia ${dia}` });
    }
    cfg.duracao_consulta_min = Math.max(5, Math.min(240, Number(cfg.duracao_consulta_min) || 30));
    cfg.dias_para_frente = Math.max(1, Math.min(60, Number(cfg.dias_para_frente) || 14));
    campos.config = JSON.stringify(cfg);
  }
  if (campos.nome === null) return res.status(400).json({ erro: "Nome não pode ficar vazio" });
  if (campos.base === null) campos.base = "";
  const chaves = Object.keys(campos);
  if (chaves.length) {
    try {
      db.prepare(`UPDATE clinicas SET ${chaves.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...chaves.map((k) => campos[k]), c.id);
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) return res.status(400).json({ erro: "Esse Phone number ID já está em outra clínica" });
      throw e;
    }
  }
  res.json(publica(d.getClinica(c.id)));
});

// ---------- conversas ----------
api.get("/clinicas/:id/conversas", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const lista = db
    .prepare(
      `SELECT ct.telefone, ct.nome, ct.handoff_ate, ct.ultima_msg_em, ct.nao_lidas,
        (SELECT texto FROM mensagens m WHERE m.clinica_id = ct.clinica_id AND m.telefone = ct.telefone ORDER BY id DESC LIMIT 1) AS ultima,
        (SELECT autor FROM mensagens m WHERE m.clinica_id = ct.clinica_id AND m.telefone = ct.telefone ORDER BY id DESC LIMIT 1) AS ultima_autor
       FROM contatos ct WHERE ct.clinica_id = ? AND ct.telefone NOT LIKE 'teste%' ORDER BY ct.ultima_msg_em DESC LIMIT 200`
    )
    .all(c.id)
    .map((x) => ({ ...x, humano: x.handoff_ate > agora() }));
  res.json(lista);
});

api.get("/clinicas/:id/conversas/:tel", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const tel = req.params.tel;
  const contato = db.prepare("SELECT telefone, nome, handoff_ate FROM contatos WHERE clinica_id = ? AND telefone = ?").get(c.id, tel);
  if (!contato) return res.status(404).json({ erro: "Conversa não encontrada" });
  db.prepare("UPDATE contatos SET nao_lidas = 0 WHERE clinica_id = ? AND telefone = ?").run(c.id, tel);
  const mensagens = db
    .prepare("SELECT id, autor, texto, criado_em FROM mensagens WHERE clinica_id = ? AND telefone = ? ORDER BY id DESC LIMIT 300")
    .all(c.id, tel)
    .reverse();
  const consultas = db
    .prepare("SELECT id, servico, inicio, status FROM agendamentos WHERE clinica_id = ? AND telefone = ? ORDER BY inicio DESC LIMIT 10")
    .all(c.id, tel);
  res.json({ ...contato, humano: contato.handoff_ate > agora(), mensagens, consultas });
});

api.post("/clinicas/:id/conversas/:tel/assumir", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  d.setHandoff(c.id, req.params.tel, true);
  d.registrarMensagem(c.id, req.params.tel, "sistema", "Você assumiu a conversa (robô pausado por 12h)");
  res.json({ ok: true });
});

api.post("/clinicas/:id/conversas/:tel/devolver", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  d.setHandoff(c.id, req.params.tel, false);
  d.registrarMensagem(c.id, req.params.tel, "sistema", "Conversa devolvida ao robô");
  res.json({ ok: true });
});

api.post("/clinicas/:id/conversas/:tel/responder", async (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const tel = req.params.tel;
  const texto = String(req.body?.texto || "").trim();
  if (!texto) return res.status(400).json({ erro: "Mensagem vazia" });
  if (!tel.startsWith("teste")) {
    if (!c.phone_number_id) return res.status(400).json({ erro: "Configure o WhatsApp desta clínica primeiro" });
    try {
      await enviarTexto(c, tel, texto);
    } catch (e) {
      // Fora da janela de 24h a Meta só aceita modelos aprovados
      return res.status(502).json({ erro: "O WhatsApp recusou a mensagem. Se o paciente não falou nas últimas 24h, só dá pra mandar modelo aprovado. Detalhe: " + e.message });
    }
  }
  d.setHandoff(c.id, tel, true);
  d.registrarMensagem(c.id, tel, "humano", texto);
  res.json({ ok: true });
});

// Simulador: conversa de teste com o robô, sem WhatsApp
api.post("/clinicas/:id/simular", async (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const texto = String(req.body?.texto || "").trim();
  const tel = "teste-" + String(req.body?.sessao || "1").replace(/\W/g, "").slice(0, 20);
  if (!texto) return res.status(400).json({ erro: "Mensagem vazia" });
  try {
    await tratarMensagem({ ...c, bot_ativo: 1 }, { id: null, from: tel, nome: "Teste", type: "text", text: { body: texto } }, { simulado: true });
    res.json({ ok: true, telefone: tel });
  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

api.post("/clinicas/:id/simular/limpar", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  db.prepare("DELETE FROM mensagens WHERE clinica_id = ? AND telefone LIKE 'teste%'").run(c.id);
  db.prepare("DELETE FROM contatos WHERE clinica_id = ? AND telefone LIKE 'teste%'").run(c.id);
  db.prepare("DELETE FROM agendamentos WHERE clinica_id = ? AND telefone LIKE 'teste%'").run(c.id);
  db.prepare("DELETE FROM eventos WHERE clinica_id = ? AND telefone LIKE 'teste%'").run(c.id);
  res.json({ ok: true });
});

// ---------- agenda ----------
api.get("/clinicas/:id/agenda", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const de = String(req.query.de || hojeLocalIso(d.configDe(c)).slice(0, 10));
  const ate = String(req.query.ate || "9999-12-31");
  res.json(
    db
      .prepare("SELECT * FROM agendamentos WHERE clinica_id = ? AND inicio >= ? AND inicio <= ? ORDER BY inicio")
      .all(c.id, de, ate + "T99")
  );
});

api.get("/clinicas/:id/horarios-livres", (req, res) => {
  const c = clinicaOu404(req, res);
  if (c) res.json(horariosLivres(c));
});

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
api.post("/clinicas/:id/agenda", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const { nome, servico, inicio, telefone } = req.body || {};
  if (!nome || !servico || !ISO.test(inicio || "")) return res.status(400).json({ erro: "Preencha nome, serviço, data e hora" });
  if (ocupado(c.id, inicio)) return res.status(409).json({ erro: "Já existe consulta nesse horário" });
  const tel = String(telefone || "").replace(/\D/g, "") || null;
  const r = db
    .prepare("INSERT INTO agendamentos (clinica_id, telefone, nome, servico, inicio, origem, criado_em) VALUES (?, ?, ?, ?, ?, 'painel', ?)")
    .run(c.id, tel, String(nome).trim(), String(servico).trim(), inicio, agora());
  res.json({ id: r.lastInsertRowid });
});

api.put("/clinicas/:id/agenda/:aid", (req, res) => {
  const c = clinicaOu404(req, res);
  if (!c) return;
  const aid = Number(req.params.aid);
  const a = db.prepare("SELECT * FROM agendamentos WHERE id = ? AND clinica_id = ?").get(aid, c.id);
  if (!a) return res.status(404).json({ erro: "Consulta não encontrada" });
  const { inicio, status } = req.body || {};
  if (inicio) {
    if (!ISO.test(inicio)) return res.status(400).json({ erro: "Data/hora inválida" });
    if (ocupado(c.id, inicio, aid)) return res.status(409).json({ erro: "Já existe consulta nesse horário" });
    db.prepare("UPDATE agendamentos SET inicio = ?, status = 'marcado' WHERE id = ?").run(inicio, aid);
  }
  if (status === "cancelado" || status === "marcado") {
    if (status === "marcado" && ocupado(c.id, a.inicio, aid)) return res.status(409).json({ erro: "Horário já foi ocupado" });
    db.prepare("UPDATE agendamentos SET status = ? WHERE id = ?").run(status, aid);
  }
  res.json({ ok: true });
});

// ---------- métricas ----------
function metricas(clinicaId, dias) {
  const desde = agora() - dias * 86400000;
  const q = (sql, ...p) => db.prepare(sql).get(clinicaId, desde, ...p).n;
  const conversas = q(`SELECT COUNT(DISTINCT telefone) n FROM mensagens WHERE clinica_id = ? AND criado_em >= ? AND autor = 'paciente' AND ${SEM_TESTE}`);
  const comHumano = q(
    `SELECT COUNT(DISTINCT telefone) n FROM (
       SELECT telefone FROM eventos WHERE clinica_id = ?1 AND criado_em >= ?2 AND tipo IN ('transferencia','erro_ia') AND ${SEM_TESTE}
       UNION SELECT telefone FROM mensagens WHERE clinica_id = ?1 AND criado_em >= ?2 AND autor = 'humano' AND ${SEM_TESTE})`
  );
  return {
    conversas,
    mensagens_recebidas: q(`SELECT COUNT(*) n FROM mensagens WHERE clinica_id = ? AND criado_em >= ? AND autor = 'paciente' AND ${SEM_TESTE}`),
    respostas_robo: q(`SELECT COUNT(*) n FROM mensagens WHERE clinica_id = ? AND criado_em >= ? AND autor = 'robo' AND ${SEM_TESTE}`),
    agendamentos_robo: q(`SELECT COUNT(*) n FROM agendamentos WHERE clinica_id = ? AND criado_em >= ? AND origem = 'robo' AND ${SEM_TESTE.replace("telefone", "COALESCE(telefone,'')")}`),
    transferencias: q(`SELECT COUNT(*) n FROM eventos WHERE clinica_id = ? AND criado_em >= ? AND tipo = 'transferencia' AND ${SEM_TESTE}`),
    audios: q(`SELECT COUNT(*) n FROM eventos WHERE clinica_id = ? AND criado_em >= ? AND tipo = 'audio' AND ${SEM_TESTE}`),
    erros_ia: q(`SELECT COUNT(*) n FROM eventos WHERE clinica_id = ? AND criado_em >= ? AND tipo = 'erro_ia' AND ${SEM_TESTE}`),
    resolvidas_robo_pct: conversas ? Math.round(((conversas - comHumano) / conversas) * 100) : null,
    por_dia: db
      .prepare(
        `SELECT date(criado_em / 1000, 'unixepoch', '-3 hours') dia, COUNT(DISTINCT telefone) conversas
         FROM mensagens WHERE clinica_id = ? AND criado_em >= ? AND autor = 'paciente' AND ${SEM_TESTE} GROUP BY dia ORDER BY dia`
      )
      .all(clinicaId, desde),
  };
}

api.get("/clinicas/:id/metricas", (req, res) => {
  const c = clinicaOu404(req, res);
  if (c) res.json(metricas(c.id, Math.min(365, Number(req.query.dias) || 7)));
});

api.get("/metricas", (req, res) => {
  const dias = Math.min(365, Number(req.query.dias) || 7);
  res.json(db.prepare("SELECT id, nome FROM clinicas ORDER BY nome").all().map((c) => ({ ...c, ...metricas(c.id, dias) })));
});
