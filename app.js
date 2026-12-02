// Painel administrativo — JavaScript puro, sem build.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

let clinicas = [];
let timer = null;
let sessaoTeste = Math.random().toString(36).slice(2, 8);

// ---------- utilidades ----------
async function api(caminho, opts = {}) {
  const r = await fetch("/api" + caminho, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401 && caminho !== "/login") { mostrarLogin(); throw new Error("Faça login"); }
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(dados.erro || "Erro " + r.status);
  return dados;
}
function toast(msg, erro = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (erro ? " erro" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add("hidden"), 3500);
}
const hora = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
function quando(ms) {
  if (!ms) return "";
  const d = new Date(ms), hoje = new Date();
  if (d.toDateString() === hoje.toDateString()) return hora(ms);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}
const telFmt = (t) => (String(t).startsWith("teste") ? "Conversa de teste" : "+" + t);
function dataLonga(iso) {
  const [a, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  const t = dt.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function hojeIso() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" });
}

// ---------- login ----------
function mostrarLogin() {
  $("#app").classList.add("hidden");
  $("#login").classList.remove("hidden");
  clearInterval(timer);
  $("#senha").focus();
}
$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-erro").textContent = "";
  try {
    await api("/login", { method: "POST", body: { senha: $("#senha").value } });
    $("#senha").value = "";
    iniciar();
  } catch (err) {
    $("#login-erro").textContent = err.message;
  }
});
$("#sair").addEventListener("click", async () => { await api("/logout", { method: "POST" }); mostrarLogin(); });
$("#nova-clinica").addEventListener("click", async () => {
  const nome = prompt("Nome da clínica:");
  if (!nome?.trim()) return;
  try {
    const c = await api("/clinicas", { method: "POST", body: { nome } });
    await carregarClinicas();
    location.hash = `#/c/${c.id}/config`;
    toast("Clínica criada. Preencha a base e o WhatsApp, depois ligue o robô.");
  } catch (e) { toast(e.message, true); }
});

async function iniciar() {
  try { await api("/me"); } catch { return mostrarLogin(); }
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  await carregarClinicas();
  rota();
  clearInterval(timer);
  timer = setInterval(atualizarAoVivo, 4000);
}

// ---------- barra lateral ----------
async function carregarClinicas() {
  clinicas = await api("/clinicas");
  const [, , idAtual] = location.hash.split("/");
  $("#lista-clinicas").innerHTML = clinicas.length
    ? clinicas.map((c) => `
      <a class="nav ${String(c.id) === idAtual ? "ativo" : ""}" href="#/c/${c.id}/conversas" title="${c.bot_ativo ? "Robô ligado" : "Robô desligado"}">
        <span style="display:flex;align-items:center;gap:8px;min-width:0"><span class="ponto ${c.bot_ativo ? "on" : ""}"></span><span class="nome">${esc(c.nome)}</span></span>
        ${c.aguardando_humano ? `<span class="badge ambar" title="Aguardando humano">${c.aguardando_humano}</span>` : c.nao_lidas ? `<span class="badge">${c.nao_lidas}</span>` : ""}
      </a>`).join("")
    : `<p class="ajuda" style="padding:0 10px">Nenhuma clínica ainda.</p>`;
  document.querySelector('[data-rota="geral"]').classList.toggle("ativo", !idAtual);
}

async function atualizarAoVivo() {
  if (document.hidden) return;
  try {
    await carregarClinicas();
    const p = location.hash.split("/");
    if (p[3] === "conversas") await telaConversas(Number(p[2]), p[4] ? decodeURIComponent(p[4]) : null, true);
    if (p[3] === "testar") await atualizarTeste(Number(p[2]));
  } catch {}
}

// ---------- roteamento ----------
window.addEventListener("hashchange", () => { carregarClinicas().catch(() => {}); rota(); });
function rota() {
  const p = location.hash.replace(/^#/, "").split("/");
  if (p[1] !== "c") return telaGeral();
  const id = Number(p[2]);
  const aba = p[3] || "conversas";
  const c = clinicas.find((x) => x.id === id);
  if (!c) return telaGeral();
  const abas = [["conversas", "Conversas"], ["agenda", "Agenda"], ["metricas", "Métricas"], ["config", "Configurações"], ["testar", "Testar robô"]];
  $("#principal").innerHTML = `
    <div class="cabeca">
      <h1>${esc(c.nome)}</h1>
      <span class="badge ${c.bot_ativo ? "" : "cinza"}">${c.bot_ativo ? "Robô ligado" : "Robô desligado"}</span>
      ${c.phone_number_id ? "" : `<span class="badge verm">WhatsApp não configurado</span>`}
    </div>
    <nav class="abas">${abas.map(([k, n]) => `<a href="#/c/${id}/${k}" class="${k === aba ? "ativo" : ""}">${n}</a>`).join("")}</nav>
    <div id="conteudo"></div>`;
  const telas = { conversas: () => telaConversas(id, p[4] ? decodeURIComponent(p[4]) : null), agenda: () => telaAgenda(c), metricas: () => telaMetricas(id), config: () => telaConfig(id), testar: () => telaTestar(id) };
  (telas[aba] || telas.conversas)().catch((e) => toast(e.message, true));
}

// ---------- visão geral ----------
async function telaGeral() {
  const dias = Number(sessionStorage.getItem("dias") || 7);
  const m = await api("/metricas?dias=" + dias);
  const soma = (k) => m.reduce((s, x) => s + (x[k] || 0), 0);
  const conv = soma("conversas");
  const aguardando = clinicas.reduce((s, c) => s + c.aguardando_humano, 0);
  $("#principal").innerHTML = `
    <div class="cabeca"><h1>Visão geral</h1>
      <select id="dias" style="width:auto;margin-left:auto">${[7, 30, 90].map((d) => `<option value="${d}" ${d === dias ? "selected" : ""}>Últimos ${d} dias</option>`).join("")}</select>
    </div>
    <div class="cards">
      ${card("Clínicas", clinicas.length, clinicas.filter((c) => c.bot_ativo).length + " com robô ligado")}
      ${card("Conversas", conv, "pacientes únicos")}
      ${card("Consultas marcadas pelo robô", soma("agendamentos_robo"))}
      ${card("Aguardando humano agora", aguardando, aguardando ? "responda pelo painel" : "nenhuma pendência")}
    </div>
    <div class="painel">
      <h2>Por clínica</h2>
      ${m.length ? `<table>
        <tr><th>Clínica</th><th>Conversas</th><th>Resolvidas pelo robô</th><th>Consultas marcadas</th><th>Transferências</th><th>Erros da IA</th></tr>
        ${m.map((x) => `<tr>
          <td><a href="#/c/${x.id}/metricas">${esc(x.nome)}</a></td><td>${x.conversas}</td>
          <td>${x.resolvidas_robo_pct == null ? "—" : x.resolvidas_robo_pct + "%"}</td>
          <td>${x.agendamentos_robo}</td><td>${x.transferencias}</td>
          <td>${x.erros_ia ? `<span class="badge verm">${x.erros_ia}</span>` : "0"}</td></tr>`).join("")}
      </table>` : `<p class="ajuda">Crie sua primeira clínica em "+ Nova clínica".</p>`}
    </div>`;
  $("#dias").onchange = (e) => { sessionStorage.setItem("dias", e.target.value); telaGeral(); };
}
const card = (rot, val, dica = "") => `<div class="metric"><div class="rot">${esc(rot)}</div><div class="val">${esc(val)}</div>${dica ? `<div class="dica">${esc(dica)}</div>` : ""}</div>`;

// ---------- conversas ----------
async function telaConversas(id, tel, silencioso = false) {
  const cont = $("#conteudo");
  if (!cont) return;
  const lista = await api(`/clinicas/${id}/conversas`);
  if (!silencioso || !$(".chat-wrap")) {
    cont.innerHTML = `<div class="chat-wrap">
      <div class="contatos"><div class="busca"><input id="busca" placeholder="Buscar nome ou número"></div><div id="lista-contatos"></div></div>
      <div class="conversa" id="conversa"><div class="vazio">Escolha uma conversa</div></div></div>`;
    $("#busca").oninput = () => desenharContatos(id, lista, tel);
  }
  desenharContatos(id, lista, tel);
  if (tel) await desenharConversa(id, tel, silencioso);
}

function desenharContatos(id, lista, telAtivo) {
  const f = ($("#busca")?.value || "").toLowerCase();
  const filtrada = lista.filter((c) => !f || (c.nome || "").toLowerCase().includes(f) || c.telefone.includes(f));
  $("#lista-contatos").innerHTML = filtrada.length
    ? filtrada.map((c) => {
        const prefixo = c.ultima_autor === "robo" ? "Robô: " : c.ultima_autor === "humano" ? "Você: " : "";
        return `<a class="contato ${c.telefone === telAtivo ? "ativo" : ""}" href="#/c/${id}/conversas/${encodeURIComponent(c.telefone)}">
          <div class="l1"><span class="n">${esc(c.nome || telFmt(c.telefone))}</span><span class="h">${quando(c.ultima_msg_em)}</span></div>
          <div class="l2"><span class="u">${esc(prefixo + (c.ultima || ""))}</span>
            ${c.humano ? `<span class="badge ambar">humano</span>` : c.nao_lidas && c.telefone !== telAtivo ? `<span class="badge">${c.nao_lidas}</span>` : ""}</div></a>`;
      }).join("")
    : `<p class="ajuda" style="padding:14px">Nenhuma conversa ainda.</p>`;
}

async function desenharConversa(id, tel, silencioso) {
  const c = await api(`/clinicas/${id}/conversas/${encodeURIComponent(tel)}`);
  const box = $("#conversa");
  const assinatura = c.mensagens.length + ":" + (c.mensagens.at(-1)?.id || 0) + ":" + c.humano;
  if (silencioso && box.dataset.assinatura === assinatura && box.dataset.tel === tel) return;
  const rascunho = $("#resposta")?.value || "";
  const msgs = $(".msgs");
  const noFim = !msgs || msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
  const proximas = c.consultas.filter((a) => a.status === "marcado" && a.inicio >= hojeIso());
  box.dataset.assinatura = assinatura;
  box.dataset.tel = tel;
  box.innerHTML = `
    <div class="topo">
      <div class="quem"><b>${esc(c.nome || telFmt(tel))}</b><small>${esc(telFmt(tel))}${proximas.length ? ` · próxima consulta: ${esc(proximas.at(-1).inicio.replace("T", " às "))}` : ""}</small></div>
      ${c.humano
        ? `<span class="badge ambar">Você está atendendo</span><button class="btn peq" id="devolver">Devolver ao robô</button>`
        : `<button class="btn peq" id="assumir">Assumir conversa</button>`}
    </div>
    ${c.humano ? `<div class="aviso">O robô está pausado para este paciente por até 12h ou até você devolver.</div>` : ""}
    <div class="msgs">${c.mensagens.map(bolha).join("")}</div>
    <form class="envio" id="form-resp">
      <textarea id="resposta" rows="1" placeholder="Responder como recepção (pausa o robô)"></textarea>
      <button class="btn prim">Enviar</button>
    </form>`;
  $("#resposta").value = rascunho;
  const m = $(".msgs");
  if (noFim || !silencioso) m.scrollTop = m.scrollHeight;
  const acao = async (a) => { await api(`/clinicas/${id}/conversas/${encodeURIComponent(tel)}/${a}`, { method: "POST" }); desenharConversa(id, tel); };
  $("#assumir") && ($("#assumir").onclick = () => acao("assumir"));
  $("#devolver") && ($("#devolver").onclick = () => acao("devolver"));
  $("#resposta").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#form-resp").requestSubmit(); } };
  $("#form-resp").onsubmit = async (e) => {
    e.preventDefault();
    const texto = $("#resposta").value.trim();
    if (!texto) return;
    try {
      await api(`/clinicas/${id}/conversas/${encodeURIComponent(tel)}/responder`, { method: "POST", body: { texto } });
      $("#resposta").value = "";
      desenharConversa(id, tel);
    } catch (err) { toast(err.message, true); }
  };
}

function bolha(m) {
  if (m.autor === "sistema") return `<div class="sistema">${esc(m.texto)} · ${hora(m.criado_em)}</div>`;
  const autor = m.autor === "robo" ? "Robô" : m.autor === "humano" ? "Recepção" : "";
  return `<div class="bal ${m.autor}">${autor ? `<div class="autor">${autor}</div>` : ""}${esc(m.texto)}<div class="t">${hora(m.criado_em)}</div></div>`;
}

// ---------- agenda ----------
async function telaAgenda(c) {
  const lista = await api(`/clinicas/${c.id}/agenda?de=${hojeIso()}`);
  const porDia = {};
  for (const a of lista) (porDia[a.inicio.slice(0, 10)] ||= []).push(a);
  $("#conteudo").innerHTML = `
    <div class="grid2">
      <div>
        <label class="toggle" style="margin-bottom:12px"><input type="checkbox" id="ver-cancel"> Mostrar canceladas</label>
        <div id="dias-agenda">${Object.keys(porDia).length ? Object.entries(porDia).map(([dia, arr]) => `
          <div class="dia"><h3>${dataLonga(dia)}</h3>${arr.map((a) => `
            <div class="consulta ${a.status}" data-status="${a.status}">
              <div class="hora">${a.inicio.slice(11)}</div>
              <div class="info"><b>${esc(a.nome)}</b> · ${esc(a.servico)}<br><small>${a.telefone ? esc(telFmt(a.telefone)) : "sem telefone"} · ${a.origem === "robo" ? "marcada pelo robô" : "marcada no painel"}${a.status === "cancelado" ? " · cancelada" : ""}</small></div>
              ${a.status === "marcado"
                ? `<button class="btn peq" data-remarcar="${a.id}">Remarcar</button><button class="btn peq perigo" data-cancelar="${a.id}">Cancelar</button>`
                : `<button class="btn peq" data-reativar="${a.id}">Reativar</button>`}
            </div>`).join("")}</div>`).join("") : `<div class="painel"><p class="ajuda">Nenhuma consulta daqui pra frente.</p></div>`}
        </div>
      </div>
      <div class="painel">
        <h2>Nova consulta</h2>
        <form class="form" id="form-ag">
          <label>Nome do paciente<input name="nome" required></label>
          <label>WhatsApp (opcional)<input name="telefone" placeholder="5585999999999"></label>
          <label>Serviço<input name="servico" placeholder="Avaliação" required></label>
          <div class="linha"><label>Data<input type="date" name="data" min="${hojeIso()}" required></label><label>Hora<input type="time" name="hora" step="300" required></label></div>
          <p class="ajuda" id="livres"></p>
          <button class="btn prim">Marcar</button>
        </form>
      </div>
    </div>`;
  const filtrar = () => document.querySelectorAll(".consulta").forEach((el) => el.classList.toggle("hidden", !$("#ver-cancel").checked && el.dataset.status === "cancelado"));
  $("#ver-cancel").onchange = filtrar;
  filtrar();
  const form = $("#form-ag");
  form.data.onchange = async () => {
    const livres = await api(`/clinicas/${c.id}/horarios-livres`);
    const d = livres.find((x) => x.data === form.data.value);
    $("#livres").textContent = d ? "Livres: " + d.horarios.join(", ") : "Sem horários livres no expediente desse dia.";
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/clinicas/${c.id}/agenda`, { method: "POST", body: { nome: form.nome.value, telefone: form.telefone.value, servico: form.servico.value, inicio: `${form.data.value}T${form.hora.value}` } });
      toast("Consulta marcada");
      telaAgenda(c);
    } catch (err) { toast(err.message, true); }
  };
  const put = async (aid, body, msg) => {
    try { await api(`/clinicas/${c.id}/agenda/${aid}`, { method: "PUT", body }); toast(msg); telaAgenda(c); } catch (err) { toast(err.message, true); }
  };
  document.querySelectorAll("[data-cancelar]").forEach((b) => (b.onclick = () => confirm("Cancelar esta consulta?") && put(b.dataset.cancelar, { status: "cancelado" }, "Consulta cancelada")));
  document.querySelectorAll("[data-reativar]").forEach((b) => (b.onclick = () => put(b.dataset.reativar, { status: "marcado" }, "Consulta reativada")));
  document.querySelectorAll("[data-remarcar]").forEach((b) => (b.onclick = () => {
    const novo = prompt("Nova data e hora (AAAA-MM-DD HH:MM):");
    if (novo) put(b.dataset.remarcar, { inicio: novo.trim().replace(" ", "T") }, "Consulta remarcada");
  }));
}

// ---------- métricas ----------
async function telaMetricas(id) {
  const dias = Number(sessionStorage.getItem("dias") || 7);
  const m = await api(`/clinicas/${id}/metricas?dias=${dias}`);
  const max = Math.max(1, ...m.por_dia.map((x) => x.conversas));
  $("#conteudo").innerHTML = `
    <div class="cabeca"><select id="dias" style="width:auto">${[7, 30, 90].map((d) => `<option value="${d}" ${d === dias ? "selected" : ""}>Últimos ${d} dias</option>`).join("")}</select></div>
    <div class="cards">
      ${card("Conversas", m.conversas, "pacientes únicos")}
      ${card("Resolvidas só pelo robô", m.resolvidas_robo_pct == null ? "—" : m.resolvidas_robo_pct + "%", "sem transferência nem resposta humana")}
      ${card("Consultas marcadas pelo robô", m.agendamentos_robo)}
      ${card("Transferências", m.transferencias)}
      ${card("Mensagens recebidas", m.mensagens_recebidas, m.audios + " áudios")}
      ${card("Erros da IA", m.erros_ia, m.erros_ia ? "veja as conversas" : "")}
    </div>
    <div class="painel"><h2>Conversas por dia</h2>
      ${m.por_dia.length ? `<div class="barras" style="margin-bottom:22px">${m.por_dia.map((x) => `<div class="b" style="height:${(x.conversas / max) * 100}%" title="${x.conversas} conversas"><span>${x.dia.slice(8)}/${x.dia.slice(5, 7)}</span></div>`).join("")}</div>` : `<p class="ajuda">Sem conversas no período.</p>`}
    </div>`;
  $("#dias").onchange = (e) => { sessionStorage.setItem("dias", e.target.value); telaMetricas(id); };
}

// ---------- configurações ----------
async function telaConfig(id) {
  const c = await api(`/clinicas/${id}`);
  const cfg = c.config;
  $("#conteudo").innerHTML = `
    <form id="form-cfg" class="grid2">
      <div class="form">
        <div class="painel form">
          <h2>Base de conhecimento</h2>
          <p class="ajuda">O robô só responde o que está aqui. O que não estiver, ele passa para a recepção. Escreva também o que a clínica NÃO faz (ex.: "demais convênios: não").</p>
          <textarea name="base" rows="22" style="font-family:ui-monospace,monospace;font-size:13px">${esc(c.base)}</textarea>
        </div>
        <div class="painel form">
          <h2>Agenda</h2>
          <div class="linha">
            <label>Duração da consulta (min)<input type="number" name="duracao" min="5" max="240" value="${cfg.duracao_consulta_min}"></label>
            <label>Agenda aberta para os próximos (dias)<input type="number" name="diasfrente" min="1" max="60" value="${cfg.dias_para_frente}"></label>
          </div>
          <table class="expediente">
            <tr><th>Dia</th><th>Manhã: de</th><th>até</th><th>Tarde: de</th><th>até</th></tr>
            ${[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const f = cfg.expediente[d] || [];
              return `<tr><td>${DIAS[d]}</td>${[0, 1, 2, 3].map((i) => `<td><input type="time" data-dia="${d}" data-i="${i}" value="${f[i] || ""}"></td>`).join("")}</tr>`;
            }).join("")}
          </table>
          <p class="ajuda">Deixe em branco os dias ou turnos fechados.</p>
        </div>
      </div>
      <div class="form">
        <div class="painel form">
          <h2>Geral</h2>
          <label>Nome da clínica<input name="nome" value="${esc(c.nome)}" required></label>
          <label class="toggle"><input type="checkbox" name="bot_ativo" ${c.bot_ativo ? "checked" : ""}> Robô ligado (responde os pacientes)</label>
          <p class="ajuda">Desligado: as mensagens chegam no painel e você responde manualmente.</p>
        </div>
        <div class="painel form">
          <h2>WhatsApp</h2>
          <label>Phone number ID<input name="phone_number_id" value="${esc(c.phone_number_id || "")}" placeholder="1234567890"></label>
          <label>Token de acesso ${c.tem_token ? "(salvo, preencha só para trocar)" : "(opcional se usar o token geral do .env)"}<input type="password" name="whatsapp_token" autocomplete="off"></label>
          <label>Celular da recepção (avisos de transferência)<input name="numero_recepcao" value="${esc(c.numero_recepcao || "")}" placeholder="5585999999999"></label>
        </div>
        <button class="btn prim">Salvar alterações</button>
        <p class="erro" id="cfg-erro"></p>
      </div>
    </form>`;
  $("#form-cfg").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const expediente = {};
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      const v = [0, 1, 2, 3].map((i) => $(`[data-dia="${d}"][data-i="${i}"]`).value);
      const faixas = [];
      if (v[0] && v[1]) faixas.push(v[0], v[1]);
      if (v[2] && v[3]) faixas.push(v[2], v[3]);
      if (faixas.length) expediente[d] = faixas;
    }
    const body = {
      nome: f.nome.value, base: f.base.value, bot_ativo: f.bot_ativo.checked,
      phone_number_id: f.phone_number_id.value, numero_recepcao: f.numero_recepcao.value.replace(/\D/g, ""),
      config: { duracao_consulta_min: Number(f.duracao.value), dias_para_frente: Number(f.diasfrente.value), expediente },
    };
    if (f.whatsapp_token.value) body.whatsapp_token = f.whatsapp_token.value;
    try {
      await api(`/clinicas/${id}`, { method: "PUT", body });
      $("#cfg-erro").textContent = "";
      toast("Salvo");
      await carregarClinicas();
      rota();
    } catch (err) { $("#cfg-erro").textContent = err.message; }
  };
}

// ---------- testar robô ----------
async function telaTestar(id) {
  $("#conteudo").innerHTML = `
    <div class="chat-wrap" style="grid-template-columns:1fr 280px">
      <div class="conversa" id="teste-box">
        <div class="msgs" id="teste-msgs"><div class="vazio">Escreva como se fosse um paciente. Nada vai para o WhatsApp.</div></div>
        <form class="envio" id="form-teste"><textarea id="teste-txt" rows="1" placeholder="oi, quanto custa a limpeza?"></textarea><button class="btn prim" id="teste-btn">Enviar</button></form>
      </div>
      <div style="padding:16px;border-left:1px solid var(--borda)" class="form">
        <h2>Teste antes de vender</h2>
        <p class="ajuda">Tente quebrar o robô: pergunte preço que não está na base, peça desconto, diga que está com dor, pergunte se ele é robô, marque e cancele consulta.</p>
        <p class="ajuda">Consultas marcadas aqui aparecem na agenda como teste e não contam nas métricas.</p>
        <button class="btn" id="teste-novo">Nova conversa</button>
        <button class="btn perigo" id="teste-limpar">Apagar todos os testes</button>
      </div>
    </div>`;
  await atualizarTeste(id);
  $("#teste-txt").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#form-teste").requestSubmit(); } };
  $("#form-teste").onsubmit = async (e) => {
    e.preventDefault();
    const texto = $("#teste-txt").value.trim();
    if (!texto) return;
    $("#teste-txt").value = "";
    $("#teste-btn").disabled = true;
    $("#teste-btn").textContent = "Pensando...";
    const p = api(`/clinicas/${id}/simular`, { method: "POST", body: { texto, sessao: sessaoTeste } });
    setTimeout(() => atualizarTeste(id), 300);
    try { await p; } catch (err) { toast(err.message, true); }
    $("#teste-btn").disabled = false;
    $("#teste-btn").textContent = "Enviar";
    atualizarTeste(id);
  };
  $("#teste-novo").onclick = () => { sessaoTeste = Math.random().toString(36).slice(2, 8); atualizarTeste(id); };
  $("#teste-limpar").onclick = async () => {
    if (!confirm("Apagar todas as conversas e consultas de teste desta clínica?")) return;
    await api(`/clinicas/${id}/simular/limpar`, { method: "POST" });
    atualizarTeste(id);
  };
}
async function atualizarTeste(id) {
  const box = $("#teste-msgs");
  if (!box) return;
  try {
    const c = await api(`/clinicas/${id}/conversas/teste-${sessaoTeste}`);
    box.innerHTML = c.mensagens.map(bolha).join("");
    box.scrollTop = box.scrollHeight;
  } catch {
    box.innerHTML = `<div class="vazio">Escreva como se fosse um paciente. Nada vai para o WhatsApp.</div>`;
  }
}

iniciar();
