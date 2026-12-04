FROM node:22-slim

# Chromium é necessário porque o login da B3 é automatizado via Chrome headless (CDP).
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    ca-certificates \
    fonts-liberation \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Instala dependências primeiro para aproveitar cache de build.
COPY package*.json ./
RUN npm ci --omit=dev

# Copia o restante da aplicação.
COPY . .

ENV NODE_ENV=production
ENV CHROME_PATH=/usr/bin/chromium
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
