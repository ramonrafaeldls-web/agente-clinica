// Cria uma clínica de exemplo para você testar o painel: npm run seed
import fs from "node:fs";
import { db, CONFIG_PADRAO, agora } from "./db.js";

const existe = db.prepare("SELECT id FROM clinicas WHERE nome = ?").get("Clínica Sorriso Exemplo");
if (existe) {
  console.log("Clínica de exemplo já existe (id " + existe.id + ").");
} else {
  const base = fs.existsSync("data/base.md") ? fs.readFileSync("data/base.md", "utf8") : "";
  const r = db
    .prepare("INSERT INTO clinicas (nome, base, config, bot_ativo, criado_em) VALUES (?, ?, ?, 1, ?)")
    .run("Clínica Sorriso Exemplo", base, JSON.stringify(CONFIG_PADRAO), agora());
  console.log("Clínica de exemplo criada (id " + r.lastInsertRowid + "). Use a aba Testar no painel.");
}
