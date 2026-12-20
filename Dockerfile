FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN DATABASE_URL=postgresql://localhost/build npm run build && npm run build:jobs
RUN npm prune --omit=dev && rm -rf .next/cache

FROM python:3.11-slim-trixie AS python
COPY backend/requirements.txt /tmp/requirements.txt
RUN python -m venv --without-pip /opt/analytics && pip --python /opt/analytics install --no-cache-dir -r /tmp/requirements.txt

FROM python:3.11-slim-trixie
WORKDIR /app
RUN useradd -m -u 1001 app && pip uninstall -y setuptools wheel pip
COPY --from=python /opt/analytics /opt/analytics
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/build ./build
COPY --from=build /app/package.json ./
COPY drizzle ./drizzle
COPY backend/*.py ./backend/
ENV ANALYTICS_PYTHON=/opt/analytics/bin/python PATH="/app/node_modules/.bin:${PATH}" NEXT_TELEMETRY_DISABLED=1
USER app
EXPOSE 3000
CMD ["next","start"]
