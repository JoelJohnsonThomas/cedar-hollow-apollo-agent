# Mock payment gateway. Runs anywhere Docker runs (e.g. a private Hugging Face
# Docker Space, which expects port 7860). Set GATEWAY_TOKEN as a secret there.
FROM node:20-alpine
WORKDIR /app
COPY server.mjs core.mjs behaviors.json ./
ENV PORT=7860
EXPOSE 7860
USER node
CMD ["node", "server.mjs"]
