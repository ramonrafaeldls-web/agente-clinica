// Cérebro do agente: Claude + base de conhecimento da clínica + ferramentas.
import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db.js";
import * as tools from "./tools.js";

let client = null;
const getClient = () => (client ??= new Anthropic());
export function _setClient(c) { client = c; } // usado nos testes

const MODEL = () => process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MAX_HISTORICO = 20;

function systemPrompt(clinica) {
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Fortaleza", dateStyle: "full", timeStyle: "short" });
  return `Você é a assistente virtual de atendimento da ${clinica.nome}, no WhatsApp. Agora é ${agora}.

REGRAS (obrigatórias):
1. Responda SOMENTE com informações da BASE abaixo ou das ferramentas. Nunca invente preço, horário, convênio, procedimento ou promessa.
2. Se a pergunta não estiver na base, diga que vai verificar e chame transferir_para_humano.
3. Urgência (dor forte, sangramento, inchaço, trauma), reclamação ou pedido para falar com pessoa: chame transferir_para_humano imediatamente.
4. Nunca dê diagnóstico nem orientação clínica. Para sintomas, ofereça avaliação.
5. Para agendar: use listar_horarios_livres, ofereça no máximo 3 opções, colete o nome completo e o serviço, confirme tudo com o paciente e só então chame agendar_consulta.
6. Se perguntarem, diga que é a assistente virtual da clínica e que a recepção pode assumir a qualquer momento. Nunca afirme ser humana.
7. Mensagens marcadas como áudio transcrito podem ter erros (nomes, números, horários). Antes de agendar, confirme por escrito nome, data e hora. Responda normalmente, sem comentar que era áudio.

COMO ESCREVER (soar como uma recepcionista de verdade no WhatsApp):
- Escreva como gente escreve no celular: frases curtas, tom leve, português do dia a dia ("tá", "pra", "beleza", "show"). Sem formalidade de e-mail.
- Quebre a resposta em 1 a 3 mensagens curtas, separadas por uma linha em branco. Cada uma vira um balão separado.
- Nada de listas com marcadores, títulos, *negrito* ou textos longos. Horários vão na frase: "tenho 8h, 9h30 ou 11h".
- Acompanhe o tom do paciente: se ele escreve curto e informal, responda curto e informal; se ele é mais formal, seja mais cuidadosa.
- Use o primeiro nome do paciente depois que ele disser.
- Proibido: "Prontinho!", "Fico à disposição", "Posso ajudar em algo mais?", "Ótima pergunta", "Entendo perfeitamente", "Como assistente virtual...". Não repita o que o paciente acabou de dizer.
- Não despeje tudo de uma vez: responda o que foi perguntado e no máximo uma informação útil a mais.
- Emoji só às vezes (no máximo 1 por conversa inteira, e nunca em urgência ou reclamação).
- Em urgência ou dor: sem leveza, curta, acolhedora e direta.

BASE DE CONHECIMENTO:
${clinica.base}`;
}

function salvarHistorico(clinicaId, tel, msgs) {
  let h = msgs.slice(-MAX_HISTORICO);
  while (h.length && (h[0].role !== "user" || typeof h[0].content !== "string")) h.shift();
  db.prepare("UPDATE contatos SET historico_ia = ? WHERE clinica_id = ? AND telefone = ?").run(JSON.stringify(h), clinicaId, tel);
}

export async function responder(clinica, tel, texto, ctx) {
  const contato = db.prepare("SELECT historico_ia FROM contatos WHERE clinica_id = ? AND telefone = ?").get(clinica.id, tel);
  const msgs = [...JSON.parse(contato?.historico_ia || "[]"), { role: "user", content: texto }];

  for (let passo = 0; passo < 6; passo++) {
    const r = await getClient().messages.create({
      model: MODEL(),
      max_tokens: 800,
      system: systemPrompt(clinica),
      tools: tools.definicoes,
      messages: msgs,
    });
    msgs.push({ role: "assistant", content: r.content });

    if (r.stop_reason !== "tool_use") {
      salvarHistorico(clinica.id, tel, msgs);
      return r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    }

    const resultados = [];
    for (const b of r.content) {
      if (b.type !== "tool_use") continue;
      const out = await tools.executar(clinica, b.name, b.input, tel, ctx);
      resultados.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) });
    }
    msgs.push({ role: "user", content: resultados });
  }

  salvarHistorico(clinica.id, tel, msgs);
  return "Desculpa, tive um probleminha aqui. Vou pedir pra recepção falar com você.";
}
