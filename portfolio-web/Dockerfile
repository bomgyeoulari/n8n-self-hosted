FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY data/sample.json ./data/sample.json
RUN chown -R node:node /app/data
ENV PORT=8080 HOST=0.0.0.0
EXPOSE 8080
USER node
# 내 데이터(portfolio.json·live.json·state.json·history.json)는 볼륨으로: -v $PWD/data:/app/data
VOLUME ["/app/data"]
CMD ["node", "server.js"]
