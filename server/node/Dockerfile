FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* .npmrc* ./
RUN npm ci --ignore-scripts || npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build || true
EXPOSE 3000
CMD ["npm", "run", "start"]
