FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node package.json server.js supabase-store.js ./
COPY --chown=node:node public ./public
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["npm", "start"]
