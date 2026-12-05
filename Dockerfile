FROM node:22-alpine
WORKDIR /app
COPY package.json *.js ./
COPY public ./public
ENV SANTA_DATA_DIR=/data PORT=3000
VOLUME /data
EXPOSE 3000
CMD ["node", "server.js"]
