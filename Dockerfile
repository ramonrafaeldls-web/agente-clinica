FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p src public data && mv agent.js audio.js core.js db.js painel.js seed.js server.js tools.js whatsapp.js src/ && mv app.js index.html estilo.css public/ && mv base.md data/
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
