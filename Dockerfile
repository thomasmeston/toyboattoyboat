FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
COPY client/package*.json ./client/
COPY server/package*.json ./server/
RUN npm ci

COPY . .
RUN npm run build:client

FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
COPY server/package*.json ./server/
RUN npm ci --workspace=server --omit=dev

COPY shared/ ./shared/
COPY server/ ./server/
COPY --from=build /app/client/dist/ ./client/dist/

EXPOSE 3005

CMD ["node", "server/server.js"]
