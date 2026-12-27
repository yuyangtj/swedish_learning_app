FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.js protocol.js plan.js scenarios.js assignment.js store.js ./
USER node
CMD ["node", "server.js"]
