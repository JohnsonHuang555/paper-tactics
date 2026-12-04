# Reproducible engine dev environment. Node major version must match .nvmrc and engine-ci.
FROM node:22-bookworm-slim

WORKDIR /app

# Install dependencies from the lockfile only (no host node_modules involved).
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

CMD ["npm", "run", "test"]
