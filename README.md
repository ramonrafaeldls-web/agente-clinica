# Agente de atendimento no WhatsApp + painel para várias clínicas

Um servidor só faz tudo:
- **Robô** que atende pacientes no WhatsApp de cada clínica (responde dúvidas, agenda, cancela, entende áudio e transfere para humano).
- **Painel** (só você, com senha) para gerenciar todas as clínicas: conversas ao vivo, agenda, base de conhecimento, horários, métricas e um simulador para testar o robô.

Requisito: **Node.js 22.13 ou mais novo** (o banco SQLite já vem no Node).

## 1. Rodar no seu computador (10 min)
```bash
npm install
cp .env.example .env       # preencha ADMIN_PASSWORD, SESSION_SECRET e ANTHROPIC_API_KEY
# no .env, troque NODE_ENV=production por NODE_ENV=development enquanto testa localmente
npm run seed               # cria a "Clínica Sorriso Exemplo"
npm start
```
Abra http://localhost:3000, entre com a senha e vá em **Testar robô**. Nada vai para o WhatsApp.

## 2. Cadastrar uma clínica cliente
1. **+ Nova clínica**. Ela nasce com o robô **desligado**.
2. **Configurações**: preencha a base de conhecimento (preços, convênios, endereço, políticas), a duração da consulta e o expediente.
3. **Testar robô**: tente quebrar o agente antes de ligar.
4. **Configurações > WhatsApp**: cole o *Phone number ID* do número da clínica e o celular da recepção. Ligue o robô.

## 3. Colocar no ar
1. Hospede com HTTPS e **disco persistente** (Railway com volume, Render com disk, ou uma VPS). O banco fica em `data/app.db`; faça backup dele.
2. Na Meta (developers.facebook.com), **um app só** atende todas as clínicas:
   - Webhook: `https://SEU-DOMINIO/webhook`, token de verificação = `WHATSAPP_VERIFY_TOKEN`, assine **messages**.
   - Cada número de clínica que você adicionar tem um *Phone number ID*; cole no painel da clínica.
   - Token permanente de usuário do sistema em `WHATSAPP_TOKEN` (ou um token por clínica no painel).
3. Em produção, `WHATSAPP_APP_SECRET` é obrigatório: sem ele o webhook recusa tudo (proteção contra mensagens falsas).

## Como o atendimento humano funciona
- O robô transfere (urgência, reclamação, pergunta fora da base) → a conversa fica marcada **humano** no painel, a recepção recebe aviso no celular e o robô fica calado por 12h com aquele paciente.
- Você responde pelo painel (a mensagem sai pelo WhatsApp da clínica) e clica **Devolver ao robô** quando terminar.
- A recepção também pode devolver mandando `/bot 5585...` para o número da clínica.
- Robô desligado na clínica = tudo chega no painel e você responde manualmente.

## Métricas
- **Resolvidas só pelo robô**: conversas sem transferência, sem erro da IA e sem resposta humana. É o número para mostrar ao cliente na renovação.
- Conversas de teste (aba Testar) não entram nas métricas.

## Limitações conhecidas
- Responder um paciente que não falou nas últimas 24h exige **modelo de mensagem aprovado** pela Meta; o painel mostra o erro nesse caso.
- Agenda é a do próprio sistema. Se a clínica usa outro software de agenda, os dois vão divergir: integre antes de vender para essa clínica.
- Um login só (admin). Acesso para a recepção de cada clínica não existe nesta versão.
- Fotos e documentos não são lidos; o robô pede para escrever.
