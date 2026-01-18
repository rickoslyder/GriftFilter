FROM node:20-slim

# Create non-root user for running Claude Code
RUN groupadd -r worker && useradd -r -g worker -m -d /home/worker worker

# Install Claude Code CLI globally
RUN npm install -g @anthropic-ai/claude-code

# Set working directory
WORKDIR /app

# Copy package files
COPY package.json package-lock.json* ./

# Install dependencies
RUN npm install

# Copy source files
COPY tsconfig.json ./
COPY src ./src

# Build TypeScript
RUN npm run build

# Change ownership to worker user
RUN chown -R worker:worker /app

# Create .claude directory for worker user
RUN mkdir -p /home/worker/.claude && chown -R worker:worker /home/worker/.claude

# Switch to non-root user
USER worker

# Expose port
EXPOSE 3001

# Set environment
ENV NODE_ENV=production
ENV PORT=3001
ENV HOME=/home/worker

# Run the worker
CMD ["node", "dist/index.js"]
