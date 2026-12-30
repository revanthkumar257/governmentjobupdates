FROM node:24-alpine

WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV AUTO_SYNC_ENABLED=true
ENV AUTO_SYNC_ON_START=true

EXPOSE 3000
CMD ["node", "server.js"]
