// Ferramentas do agente, por clínica: horários livres, agendar, ver/cancelar, transferir.
import { db, agora, configDe, setHandoff, registrarEvento, registrarMensagem } from "./db.js";

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const pad = (n) => String(n).padStart(2, "0");
const isoLocal = (d) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

function offsetMin(fuso) {
  const s = fuso.startsWith("-") ? -1 : 1;
  const [h, m] = fuso.slice(1).split(":").map(Number);
  return s * (h * 60 + m);
}
// "Agora" no relógio da clínica (ler com getUTC*)
export function agoraLocal(cfg) {
  return new Date(agora() + offsetMin(cfg.fuso) * 60000);
}
export function hojeLocalIso(cfg) {
  return isoLocal(agoraLocal(cfg));
}

export function ocupado(clinicaId, inicio, ignorarId = null) {
  return !!db
    .prepare("SELECT 1 FROM agendamentos WHERE clinica_id = ? AND inicio = ? AND status = 'marcado' AND id IS NOT ?")
    .get(clinicaId, inicio, ignorarId);
}

export function horariosLivres(clinica, dias) {
  const cfg = configDe(clinica);
  const agoraL = agoraLocal(cfg);
  const ocupados = new Set(
    db.prepare("SELECT inicio FROM agendamentos WHERE clinica_id = ? AND status = 'marcado'").all(clinica.id).map((r) => r.inicio)
  );
  const dur = Number(cfg.duracao_consulta_min) || 30;
  const saida = [];
  for (let i = 0; i < (dias ?? cfg.dias_para_frente); i++) {
    const dia = new Date(Date.UTC(agoraL.getUTCFullYear(), agoraL.getUTCMonth(), agoraL.getUTCDate() + i));
    const faixas = cfg.expediente[String(dia.getUTCDay())];
    if (!faixas?.length) continue;
    const livres = [];
    for (let f = 0; f + 1 < faixas.length; f += 2) {
      const [hi, mi] = faixas[f].split(":").map(Number);
      const [hf, mf] = faixas[f + 1].split(":").map(Number);
      for (let t = hi * 60 + mi; t + dur <= hf * 60 + mf; t += dur) {
        const slot = new Date(dia.getTime() + t * 60000);
        if (slot.getTime() <= agoraL.getTime() + 60 * 60000) continue;
        const iso = isoLocal(slot);
        if (!ocupados.has(iso)) livres.push(iso.slice(11));
      }
    }
    if (livres.length) saida.push({ data: isoLocal(dia).slice(0, 10), dia_semana: DIAS[dia.getUTCDay()], horarios: livres });
  }
  return saida;
}

export const definicoes = [
  {
    name: "listar_horarios_livres",
    description: "Lista os horários livres para consulta nos próximos dias. Use antes de oferecer ou confirmar qualquer horário.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "agendar_consulta",
    description:
      "Agenda uma consulta. Só chame depois que o paciente confirmar explicitamente nome, serviço, data e hora, e o horário constar em listar_horarios_livres.",
    input_schema: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Nome completo do paciente" },
        servico: { type: "string", description: "Ex.: avaliação, limpeza" },
        inicio: { type: "string", description: "Data e hora local no formato AAAA-MM-DDTHH:MM" },
      },
      required: ["nome", "servico", "inicio"],
    },
  },
  {
    name: "meus_agendamentos",
    description: "Lista as consultas futuras deste paciente (pelo número do WhatsApp).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "cancelar_consulta",
    description: "Cancela uma consulta deste paciente. Só chame após o paciente confirmar qual consulta cancelar.",
    input_schema: {
      type: "object",
      properties: { inicio: { type: "string", description: "AAAA-MM-DDTHH:MM da consulta" } },
      required: ["inicio"],
    },
  },
  {
    name: "transferir_para_humano",
    description:
      "Transfere a conversa para a recepção. Use em: urgência (dor forte, sangramento, trauma), reclamação, pedido para falar com pessoa, ou pergunta que não está na base de conhecimento.",
    input_schema: {
      type: "object",
      properties: { motivo: { type: "string", description: "Resumo curto do caso para a recepção" } },
      required: ["motivo"],
    },
  },
];

// ctx.avisarRecepcao(texto) é injetado pelo núcleo (não envia nada em simulação)
export async function executar(clinica, nome, input, tel, ctx) {
  switch (nome) {
    case "listar_horarios_livres":
      return horariosLivres(clinica);

    case "agendar_consulta": {
      const { inicio } = input;
      const livre = horariosLivres(clinica).some((d) => d.data === inicio.slice(0, 10) && d.horarios.includes(inicio.slice(11)));
      if (!livre) return { ok: false, erro: "Horário indisponível. Liste os horários livres de novo." };
      db.prepare(
        "INSERT INTO agendamentos (clinica_id, telefone, nome, servico, inicio, origem, criado_em) VALUES (?, ?, ?, ?, ?, 'robo', ?)"
      ).run(clinica.id, tel, input.nome, input.servico, inicio, agora());
      db.prepare("UPDATE contatos SET nome = COALESCE(nome, ?) WHERE clinica_id = ? AND telefone = ?").run(input.nome, clinica.id, tel);
      registrarMensagem(clinica.id, tel, "sistema", `Consulta marcada: ${input.servico}, ${inicio.replace("T", " às ")}`);
      return { ok: true, inicio };
    }

    case "meus_agendamentos":
      return db
        .prepare("SELECT nome, servico, inicio FROM agendamentos WHERE clinica_id = ? AND telefone = ? AND status = 'marcado' AND inicio >= ? ORDER BY inicio")
        .all(clinica.id, tel, hojeLocalIso(configDe(clinica)));

    case "cancelar_consulta": {
      const r = db
        .prepare("UPDATE agendamentos SET status = 'cancelado' WHERE clinica_id = ? AND telefone = ? AND inicio = ? AND status = 'marcado'")
        .run(clinica.id, tel, input.inicio);
      if (r.changes) registrarMensagem(clinica.id, tel, "sistema", `Consulta cancelada: ${input.inicio.replace("T", " às ")}`);
      return { ok: r.changes > 0 };
    }

    case "transferir_para_humano":
      setHandoff(clinica.id, tel, true);
      registrarEvento(clinica.id, "transferencia", tel);
      registrarMensagem(clinica.id, tel, "sistema", `Transferido para atendimento humano. Motivo: ${input.motivo}`);
      await ctx.avisarRecepcao(`🔔 Atendimento humano necessário\nPaciente: +${tel}\nMotivo: ${input.motivo}\n\nResponda pelo painel ou mande aqui: /bot ${tel} para devolver ao robô.`);
      return { ok: true };

    default:
      return { erro: "ferramenta desconhecida" };
  }
}
