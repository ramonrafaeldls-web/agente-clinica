// Núcleo: o que acontece quando chega uma mensagem de paciente (real ou simulada pelo painel).
import * as d from "./db.js";
import { responder } from "./agent.js";
import { transcreverAudio } from "./audio.js";
import { enviarTexto, marcarLidaDigitando } from "./whatsapp.js";

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// m: { id, from, nome?, type, text?, audio? }   opts.simulado: não fala com o WhatsApp
export async function tratarMensagem(clinica, m, { simulado = false } = {}) {
  if (m.id && d.jaProcessada(m.id)) return;
  const tel = m.from;

  // Comando do celular da recepção: "/bot 5585..." devolve o paciente ao robô
  if (!simulado && clinica.numero_recepcao && tel === clinica.numero_recepcao && m.text?.body?.startsWith("/bot ")) {
    const alvo = m.text.body.slice(5).replace(/\D/g, "");
    d.setHandoff(clinica.id, alvo, false);
    d.registrarMensagem(clinica.id, alvo, "sistema", "Recepção devolveu a conversa ao robô");
    return enviarTexto(clinica, tel, `✅ Robô reativado para +${alvo}`);
  }

  d.garantirContato(clinica.id, tel, m.nome);
  const enviar = async (texto, autor = "robo") => {
    if (!simulado) await enviarTexto(clinica, tel, texto);
    d.registrarMensagem(clinica.id, tel, autor, texto);
  };

  let texto;
  if (m.type === "text") {
    texto = m.text.body;
    d.registrarMensagem(clinica.id, tel, "paciente", texto);
  } else if (m.type === "audio") {
    d.registrarEvento(clinica.id, "audio", tel);
    if (!simulado) await marcarLidaDigitando(clinica, m.id);
    const transcrito = simulado ? m.audio?.transcricao : await transcreverAudio(clinica, m.audio.id);
    d.registrarMensagem(clinica.id, tel, "paciente", transcrito ? `🎤 ${transcrito}` : "🎤 (áudio não transcrito)");
    if (!transcrito) {
      if (deveResponder(clinica, tel)) await enviar("Não consegui ouvir seu áudio direito aqui. Consegue me mandar por escrito?");
      return;
    }
    texto = `[mensagem de áudio transcrita automaticamente, pode ter erros] ${transcrito}`;
  } else {
    d.registrarMensagem(clinica.id, tel, "paciente", `(${m.type} recebido)`);
    if (deveResponder(clinica, tel)) await enviar("Por aqui eu consigo ler texto e ouvir áudio. Me conta por mensagem o que você precisa?");
    return;
  }

  if (!deveResponder(clinica, tel)) return; // humano atendendo ou robô desligado

  if (!simulado) await marcarLidaDigitando(clinica, m.id);
  const ctx = {
    avisarRecepcao: async (aviso) => {
      if (!simulado && clinica.numero_recepcao) await enviarTexto(clinica, clinica.numero_recepcao, aviso).catch(console.error);
    },
  };

  let resposta;
  try {
    resposta = await responder(clinica, tel, texto, ctx);
  } catch (e) {
    console.error("Erro na IA:", e);
    d.registrarEvento(clinica.id, "erro_ia", tel);
    d.setHandoff(clinica.id, tel, true);
    d.registrarMensagem(clinica.id, tel, "sistema", "Erro na IA: conversa passada para atendimento humano");
    await ctx.avisarRecepcao(`⚠️ O robô falhou com +${tel}. Responda pelo painel.`);
    return;
  }

  const partes = (resposta || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, 4);
  for (let i = 0; i < partes.length; i++) {
    if (!simulado) {
      if (i > 0) await marcarLidaDigitando(clinica, m.id);
      await esperar(Math.min(1200 + partes[i].length * 35, 6000));
    }
    await enviar(partes[i]);
  }
}

export function deveResponder(clinica, tel) {
  if (!clinica.bot_ativo) return false;
  const c = d.db.prepare("SELECT handoff_ate FROM contatos WHERE clinica_id = ? AND telefone = ?").get(clinica.id, tel);
  return !(c && c.handoff_ate > d.agora());
}
