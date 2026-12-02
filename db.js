// Banco SQLite embutido no Node (sem instalar nada). Um arquivo: data/app.db
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const arquivo = process.env.DB_PATH || "data/app.db";
if (arquivo !== ":memory:") fs.mkdirSync(path.dirname(arquivo), { recursive: true });
export const db = new DatabaseSync(arquivo);

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS clinicas (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  phone_number_id TEXT UNIQUE,
  whatsapp_token TEXT,
  numero_recepcao TEXT,
  base TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}',
  bot_ativo INTEGER NOT NULL DEFAULT 1,
  criado_em INTEGER
);
CREATE TABLE IF NOT EXISTS contatos (
  clinica_id INTEGER NOT NULL,
  telefone TEXT NOT NULL,
  nome TEXT,
  handoff_ate INTEGER NOT NULL DEFAULT 0,
  historico_ia TEXT NOT NULL DEFAULT '[]',
  ultima_msg_em INTEGER,
  nao_lidas INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (clinica_id, telefone)
);
CREATE TABLE IF NOT EXISTS mensagens (
  id INTEGER PRIMARY KEY,
  clinica_id INTEGER NOT NULL,
  telefone TEXT NOT NULL,
  autor TEXT NOT NULL,            -- paciente | robo | humano | sistema
  texto TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg ON mensagens (clinica_id, telefone, criado_em);
CREATE TABLE IF NOT EXISTS agendamentos (
  id INTEGER PRIMARY KEY,
  clinica_id INTEGER NOT NULL,
  telefone TEXT,
  nome TEXT NOT NULL,
  servico TEXT NOT NULL,
  inicio TEXT NOT NULL,           -- AAAA-MM-DDTHH:MM, hora local da clínica
  status TEXT NOT NULL DEFAULT 'marcado',   -- marcado | cancelado
  origem TEXT NOT NULL DEFAULT 'robo',      -- robo | painel
  criado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ag ON agendamentos (clinica_id, inicio);
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY,
  clinica_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,             -- transferencia | audio | erro_ia
  telefone TEXT,
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS processadas (wa_id TEXT PRIMARY KEY, criado_em INTEGER);
`);

export const agora = () => Date.now();

export const CONFIG_PADRAO = {
  fuso: "-03:00",
  duracao_consulta_min: 30,
  dias_para_frente: 14,
  expediente: {
    1: ["08:00", "12:00", "14:00", "18:00"],
    2: ["08:00", "12:00", "14:00", "18:00"],
    3: ["08:00", "12:00", "14:00", "18:00"],
    4: ["08:00", "12:00", "14:00", "18:00"],
    5: ["08:00", "12:00", "14:00", "17:00"],
    6: ["08:00", "12:00"],
  },
};

export const BASE_PADRAO = `## Endereço e contato
- (preencha)

## Horário
- (preencha)

## Serviços e preços
- (preencha)

## Convênios
- (preencha quais aceita e escreva "demais convênios: não")

## Pagamento
- (preencha)

## Políticas
- (cancelamento, chegada, menores de idade)

## Urgência
- Dor forte, sangramento ou trauma: transferir para a recepção imediatamente.
`;

// --- helpers usados no agente e no painel ---
export function getClinica(id) {
  return db.prepare("SELECT * FROM clinicas WHERE id = ?").get(id);
}
export function getClinicaPorNumero(phoneNumberId) {
  return db.prepare("SELECT * FROM clinicas WHERE phone_number_id = ?").get(phoneNumberId);
}
export function configDe(clinica) {
  return { ...CONFIG_PADRAO, ...JSON.parse(clinica.config || "{}") };
}

export function garantirContato(clinicaId, tel, nome) {
  db.prepare(
    `INSERT INTO contatos (clinica_id, telefone, nome, ultima_msg_em) VALUES (?, ?, ?, ?)
     ON CONFLICT (clinica_id, telefone) DO UPDATE SET nome = COALESCE(excluded.nome, contatos.nome)`
  ).run(clinicaId, tel, nome ?? null, agora());
  return db.prepare("SELECT * FROM contatos WHERE clinica_id = ? AND telefone = ?").get(clinicaId, tel);
}

export function registrarMensagem(clinicaId, tel, autor, texto) {
  const t = agora();
  db.prepare("INSERT INTO mensagens (clinica_id, telefone, autor, texto, criado_em) VALUES (?, ?, ?, ?, ?)").run(clinicaId, tel, autor, texto, t);
  db.prepare(
    `UPDATE contatos SET ultima_msg_em = ?, nao_lidas = nao_lidas + ? WHERE clinica_id = ? AND telefone = ?`
  ).run(t, autor === "paciente" ? 1 : 0, clinicaId, tel);
}

export function registrarEvento(clinicaId, tipo, tel) {
  db.prepare("INSERT INTO eventos (clinica_id, tipo, telefone, criado_em) VALUES (?, ?, ?, ?)").run(clinicaId, tipo, tel ?? null, agora());
}

export const HANDOFF_MS = 12 * 3600 * 1000;
export function setHandoff(clinicaId, tel, ativo) {
  db.prepare("UPDATE contatos SET handoff_ate = ? WHERE clinica_id = ? AND telefone = ?").run(ativo ? agora() + HANDOFF_MS : 0, clinicaId, tel);
}

export function jaProcessada(waId) {
  const r = db.prepare("INSERT OR IGNORE INTO processadas (wa_id, criado_em) VALUES (?, ?)").run(waId, agora());
  if (Math.random() < 0.01) db.prepare("DELETE FROM processadas WHERE criado_em < ?").run(agora() - 7 * 86400000);
  return r.changes === 0;
}
