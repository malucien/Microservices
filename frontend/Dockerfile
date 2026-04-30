FROM node:20-alpine AS b
WORKDIR /a
ARG VITE_JAEGER_UI=http://localhost:16686
ARG VITE_API_BASE=/api
ARG VITE_GW_META=/gmeta
ENV VITE_JAEGER_UI=$VITE_JAEGER_UI
ENV VITE_API_BASE=$VITE_API_BASE
ENV VITE_GW_META=$VITE_GW_META
COPY frontend/package.json ./
RUN npm install && npm cache clean --force
COPY frontend/ ./
RUN npm run build
FROM nginx:1.25-alpine
COPY --from=b /a/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
