FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY scripts/ensure-prisma.mjs ./scripts/
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
EXPOSE 3000
CMD ["npm","run","start"]
