FROM node:20-alpine as build
WORKDIR /app
ARG VITE_API_URL
ARG VITE_ADMIN_TOKEN
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_ADMIN_TOKEN=${VITE_ADMIN_TOKEN}
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts || npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
